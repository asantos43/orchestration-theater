// SPDX-License-Identifier: MPL-2.0
import { WebSocket } from 'ws';
import type { WebSocketConstructor } from '../chat-socket.js';
import { normalizePin, PIN_NOT_APPLICABLE, PinnedAgent, PinnedFetchError } from './pinned-fetch.js';

/**
 * A `WebSocket` class that trusts one certificate and no other (Phase 12, P21c, A6; N439): the twin of
 * `pinnedFetch` for the chat, the terminal and the browser sockets that the TUI and the CLI open on
 * Node. The `ws` library makes the upgrade through the same pinned agent, so the TLS handshake is
 * checked against the SHA-256 and a mismatch destroys the socket BEFORE the upgrade request (the ticket
 * is in its URL) is written. A mismatch comes out as the `error` event of the socket.
 *
 * Pass it to `ApiClient` through its `webSocket` option; the three sockets take it from there.
 * [N] A browser cannot do this: its `WebSocket` has no hook on the certificate, so the web interface is
 * covered by the usual chain of the page that loaded it, and not by a pin.
 *
 * The constructor throws `PinnedFetchError` (`OT_TLS_PIN_NOT_APPLICABLE`) when the pin is not a
 * SHA-256 or the address is not `wss:`: a pin on a connection with no TLS would protect nothing.
 */
export function pinnedWebSocket(fingerprint: string): WebSocketConstructor {
  const pin = normalizePin(fingerprint);
  // One agent, so the pin is read once; it keeps no connection (`keepAlive: false`).
  const agent = pin === undefined ? undefined : new PinnedAgent(pin);
  return class PinnedWebSocket extends WebSocket {
    constructor(url: string) {
      if (agent === undefined) {
        throw new PinnedFetchError(PIN_NOT_APPLICABLE, 'The pinned fingerprint is not a SHA-256');
      }
      if (new URL(url).protocol !== 'wss:') {
        throw new PinnedFetchError(PIN_NOT_APPLICABLE, 'A pinned fingerprint needs a wss address');
      }
      super(url, { agent });
    }
  };
}
