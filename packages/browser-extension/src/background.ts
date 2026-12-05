// SPDX-License-Identifier: MPL-2.0
import { Agent, browserName } from './agent.js';
import type { SocketLike } from './link.js';

/**
 * The entry of the service worker (Phase 12, P17 part a). It makes the {@link Agent} with the real
 * `chrome`, `fetch` and `WebSocket` and registers its listeners at the top level, as Manifest V3
 * asks of a worker the browser wakes up for an event.
 */
/** Wraps the browser's WebSocket in the narrow {@link SocketLike} the link uses. */
function openSocket(url: string): SocketLike {
  const socket = new WebSocket(url);
  const adapter: SocketLike = {
    get readyState() {
      return socket.readyState;
    },
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send: (data) => {
      socket.send(data);
    },
    close: (code, reason) => {
      socket.close(code, reason);
    },
  };
  socket.onopen = () => adapter.onopen?.();
  socket.onmessage = (event: MessageEvent<unknown>) => adapter.onmessage?.({ data: event.data });
  socket.onclose = (event) => adapter.onclose?.({ code: event.code });
  socket.onerror = () => adapter.onerror?.();
  return adapter;
}

const agent = new Agent({
  chrome,
  browser: browserName(navigator.userAgent),
  link: {
    fetch: async (url, init) => {
      const response = await fetch(url, init);
      return {
        status: response.status,
        ok: response.ok,
        json: () => response.json() as Promise<unknown>,
      };
    },
    createSocket: openSocket,
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    },
    random: () => Math.random(),
  },
});
agent.start();
