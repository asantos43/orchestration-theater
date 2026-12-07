// SPDX-License-Identifier: MPL-2.0
import type { Clock, FetchLike } from '@otheater/client';
import { describe, expect, it } from 'vitest';
import {
  createCookieFetch,
  createDaemonApi,
  SESSION_COOKIE,
  streamProblemOf,
  waitForCookie,
} from './daemon-api.js';

const ORIGIN = 'http://127.0.0.1:41500';

interface Seen {
  url: string;
  method: string | undefined;
  headers: Headers;
  body: unknown;
}

function fakeFetch(answer: (seen: Seen) => unknown): { fetch: FetchLike; seen: Seen[] } {
  const seen: Seen[] = [];
  const fetch: FetchLike = (url, init) => {
    const entry: Seen = {
      url,
      method: init.method,
      headers: new Headers(init.headers),
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    };
    seen.push(entry);
    return Promise.resolve(
      new Response(JSON.stringify(answer(entry)), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { fetch, seen };
}

describe('createCookieFetch', () => {
  it('adds the session cookie and the origin of the daemon', async () => {
    const { fetch, seen } = fakeFetch(() => ({}));
    const wrapped = createCookieFetch({
      origin: ORIGIN,
      readCookie: () => Promise.resolve('abc'),
      fetch,
    });
    await wrapped(`${ORIGIN}/v1/config`, {
      method: 'GET',
      headers: { accept: 'application/json' },
    });
    expect(seen[0]?.headers.get('cookie')).toBe(`${SESSION_COOKIE}=abc`);
    expect(seen[0]?.headers.get('origin')).toBe(ORIGIN);
    expect(seen[0]?.headers.get('accept')).toBe('application/json');
    expect(seen[0]?.headers.has('authorization')).toBe(false);
  });

  it('sends no cookie while the page has none, and reads it again at each call', async () => {
    const { fetch, seen } = fakeFetch(() => ({}));
    const cookie: { value: string | undefined } = { value: undefined };
    const wrapped = createCookieFetch({
      origin: ORIGIN,
      readCookie: () => Promise.resolve(cookie.value),
      fetch,
    });
    await wrapped(`${ORIGIN}/x`, {});
    cookie.value = 'later';
    await wrapped(`${ORIGIN}/x`, {});
    expect(seen[0]?.headers.has('cookie')).toBe(false);
    expect(seen[1]?.headers.get('cookie')).toBe(`${SESSION_COOKIE}=later`);
  });
});

describe('waitForCookie', () => {
  it('returns the cookie as soon as it shows up', async () => {
    let reads = 0;
    const sleeps: number[] = [];
    const value = await waitForCookie(
      () => {
        reads += 1;
        return Promise.resolve(reads === 3 ? 'ok' : undefined);
      },
      { attempts: 10, delayMs: 7, sleep: (ms) => Promise.resolve(void sleeps.push(ms)) },
    );
    expect(value).toBe('ok');
    expect(reads).toBe(3);
    expect(sleeps).toEqual([7, 7]);
  });

  it('gives up after the attempts, without a last sleep', async () => {
    let reads = 0;
    const sleeps: number[] = [];
    const value = await waitForCookie(
      () => {
        reads += 1;
        return Promise.resolve(undefined);
      },
      { attempts: 3, delayMs: 1, sleep: (ms) => Promise.resolve(void sleeps.push(ms)) },
    );
    expect(value).toBeUndefined();
    expect(reads).toBe(3);
    expect(sleeps).toHaveLength(2);
  });
});

describe('createDaemonApi', () => {
  it('reads the config tree and posts an event with the session', async () => {
    const { fetch, seen } = fakeFetch((request) =>
      request.method === 'GET'
        ? { config: { app: { desktop: { close: 'quit' } } }, redactedPaths: [] }
        : { recorded: true },
    );
    const api = createDaemonApi({
      origin: ORIGIN,
      readCookie: () => Promise.resolve('abc'),
      fetch,
    });
    await expect(api.getConfig()).resolves.toEqual({ app: { desktop: { close: 'quit' } } });
    await api.sendEvent({ type: 'desktop.closed_to_tray', data: {} });
    expect(seen).toHaveLength(2);
    expect(new URL(seen[0]?.url ?? '').pathname).toBe('/v1/config');
    expect(new URL(seen[1]?.url ?? '').pathname).toBe('/v1/client-events');
    expect(seen[1]?.method).toBe('POST');
    expect(seen[1]?.body).toEqual({ type: 'desktop.closed_to_tray', data: {} });
    for (const request of seen) {
      expect(request.headers.get('cookie')).toBe(`${SESSION_COOKIE}=abc`);
      expect(request.headers.get('origin')).toBe(ORIGIN);
    }
  });
});

describe('createDaemonApi: the quit requests of the daemon (P8b)', () => {
  const DAEMON = '4b9f6f64-5f0b-4e5e-9a43-3a1f2b0c9d11';
  const clock: Clock = { sleep: () => Promise.resolve() };

  function frame(id: number, payload: unknown, timestamp = 1_700_000_000_000): string {
    const type = 'desktop.update.quit_requested';
    const data = { id, timestamp, type, schemaVersion: 1, payload, daemonId: DAEMON };
    return `id: ${String(id)}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  }

  /** A fetch that answers each call with the next response of `answers` (the last one repeats). */
  function sse(answers: (() => Response)[]): { fetch: FetchLike; seen: Seen[] } {
    const seen: Seen[] = [];
    let index = 0;
    const fetch: FetchLike = (url, init) => {
      seen.push({ url, method: init.method, headers: new Headers(init.headers), body: undefined });
      const answer = answers[Math.min(index, answers.length - 1)];
      index += 1;
      return Promise.resolve(answer?.() ?? new Response(null, { status: 500 }));
    };
    return { fetch, seen };
  }

  /** An open stream that sends `text` and stays open. */
  const stream =
    (text: string): (() => Response) =>
    () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(text));
          },
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } },
      );

  const quit = { version: '1.2.3', mode: 'ask', timeoutMs: 300_000 };

  async function until(check: () => boolean): Promise<void> {
    for (let i = 0; i < 1000 && !check(); i += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 2));
    }
    expect(check()).toBe(true);
  }

  function watch(fetch: FetchLike, cookie: string | undefined = 'abc') {
    const api = createDaemonApi({
      origin: ORIGIN,
      readCookie: () => Promise.resolve(cookie),
      fetch,
      stream: { clock, jitter: 0 },
    });
    const requests: unknown[] = [];
    const problems: string[] = [];
    const stop = api.watchQuitRequests({
      onRequest: (request) => requests.push(request),
      onProblem: (reason) => problems.push(reason),
    });
    return { requests, problems, stop };
  }

  it('asks only for the quit requests, with the cookie, and hands over the payload and the time', async () => {
    const { fetch, seen } = sse([stream(frame(1, quit, 1_700_000_000_123))]);
    const { requests, problems, stop } = watch(fetch);
    await until(() => requests.length === 1);
    stop();
    expect(requests).toEqual([{ ...quit, at: 1_700_000_000_123 }]);
    expect(problems).toEqual([]);
    const url = new URL(seen[0]?.url ?? '');
    expect(url.pathname).toBe('/v1/events');
    expect(url.searchParams.get('types')).toBe('desktop.update.quit_requested');
    expect(seen[0]?.headers.get('cookie')).toBe(`${SESSION_COOKIE}=abc`);
    expect(seen[0]?.headers.has('authorization')).toBe(false);
  });

  it('tells an outage once, however many times it tries again', async () => {
    const down = (): Response => new Response(null, { status: 503 });
    const { fetch, seen } = sse([down, down, down, stream(frame(1, quit))]);
    const { requests, problems, stop } = watch(fetch);
    await until(() => requests.length === 1);
    stop();
    expect(seen.length).toBeGreaterThanOrEqual(4);
    expect(problems).toEqual(['unreachable']);
  });

  it('tells a refusal (a 4xx is not tried again) as rejected', async () => {
    const { fetch, seen } = sse([() => new Response(null, { status: 401 })]);
    const { problems, stop } = watch(fetch, undefined);
    await until(() => problems.length === 1);
    stop();
    expect(problems).toEqual(['rejected']);
    expect(seen).toHaveLength(1);
  });

  it('tells a payload it cannot read once, and goes on listening', async () => {
    const bad = { version: '1', mode: 'now', timeoutMs: 5 };
    const { fetch } = sse([stream(frame(1, bad) + frame(2, bad) + frame(3, quit))]);
    const { requests, problems, stop } = watch(fetch);
    await until(() => requests.length === 1);
    stop();
    expect(problems).toEqual(['invalid']);
  });

  it('gives a failure that is none of the known ones as unreachable', () => {
    expect(streamProblemOf(new Error('x'))).toBe('unreachable');
  });
});
