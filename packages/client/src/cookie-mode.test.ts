// SPDX-License-Identifier: MPL-2.0
import { API_ROUTES } from '@otheater/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient } from './client.js';
import type { FetchLike } from './http.js';
import { FakeWebSocket } from './fake-websocket.test-support.js';
import { createTestClock, waitFor } from './test-clock.test-support.js';
import { envelopeOf, frameOf } from './test-stream-server.test-support.js';

/**
 * The client with no token (P2b of docs/32): the web interface. The browser attaches the session
 * cookie, so the client sends no `Authorization` and asks `fetch` for `credentials: same-origin`.
 */

interface Seen {
  readonly url: string;
  readonly headers: Headers;
  readonly credentials: RequestCredentials | undefined;
}

function recorder(answer: () => Response): { fetch: FetchLike; seen: Seen[] } {
  const seen: Seen[] = [];
  return {
    seen,
    fetch: (url, init) => {
      seen.push({ url, headers: new Headers(init.headers), credentials: init.credentials });
      return Promise.resolve(answer());
    },
  };
}

const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

const open: { close(): void }[] = [];
afterEach(() => {
  for (const connection of open.splice(0)) connection.close();
});

describe('ApiClient with no token (cookie mode)', () => {
  it('sends no Authorization and asks for same-origin credentials', async () => {
    const { fetch, seen } = recorder(() => json({ items: [], nextCursor: null }));
    const client = new ApiClient({ url: 'http://127.0.0.1:7777', fetch });
    expect(client.auth).toBe('cookie');
    await client.call(API_ROUTES.listScenarios);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers.has('authorization')).toBe(false);
    expect(seen[0]?.credentials).toBe('same-origin');
    expect(seen[0]?.url).toBe('http://127.0.0.1:7777/v1/scenarios');
  });

  it('keeps the bearer mode as it was when there is a token', async () => {
    const { fetch, seen } = recorder(() => json({ items: [], nextCursor: null }));
    const client = new ApiClient({ url: 'http://127.0.0.1:7777', token: 'secret', fetch });
    expect(client.auth).toBe('bearer');
    await client.call(API_ROUTES.listScenarios);
    expect(seen[0]?.headers.get('authorization')).toBe('Bearer secret');
    expect(seen[0]?.credentials).toBeUndefined();
  });

  it('reads the event stream with no Authorization and with same-origin credentials', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(frameOf(envelopeOf(1), '4b9f6f64-5f0b-4e5e-9a43-3a1f2b0c9d11')),
        );
      },
    });
    const { fetch, seen } = recorder(
      () =>
        new Response(body, {
          status: 200,
          headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        }),
    );
    const client = new ApiClient({ url: 'http://127.0.0.1:7777', fetch });
    const stream = client.events({ clock: createTestClock() });
    open.push(stream);
    const ids: number[] = [];
    stream.onMessage((message) => {
      ids.push(message.data.id);
    });
    stream.start();
    await waitFor(() => ids.length === 1, 'the event');
    expect(seen[0]?.url).toBe('http://127.0.0.1:7777/v1/events');
    expect(seen[0]?.headers.has('authorization')).toBe(false);
    expect(seen[0]?.credentials).toBe('same-origin');
  });

  it('gets the chat ticket with the cookie and opens the socket with it', async () => {
    const ticket = 'a'.repeat(32);
    const { fetch, seen } = recorder(() => json({ ticket, expiresInMs: 30_000 }));
    const client = new ApiClient({ url: 'http://127.0.0.1:7777', fetch });
    const sockets: FakeWebSocket[] = [];
    const chat = client.chat('S1', {
      clock: createTestClock(),
      webSocket: class extends FakeWebSocket {
        constructor(url: string) {
          super(url);
          sockets.push(this);
        }
      },
    });
    open.push(chat);
    chat.start();
    await waitFor(() => sockets.length === 1, 'the socket');
    expect(seen[0]?.url).toBe('http://127.0.0.1:7777/v1/chat-tickets');
    expect(seen[0]?.headers.has('authorization')).toBe(false);
    expect(seen[0]?.credentials).toBe('same-origin');
    expect(sockets[0]?.url).toBe(`ws://127.0.0.1:7777/v1/scenarios/S1/chat?ticket=${ticket}`);
  });
});
