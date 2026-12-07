// SPDX-License-Identifier: MPL-2.0
import type { FetchLike } from '@otheater/client';
import { describe, expect, it } from 'vitest';
import { createCookieFetch, createDaemonApi, SESSION_COOKIE, waitForCookie } from './daemon-api.js';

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
