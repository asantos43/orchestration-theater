// SPDX-License-Identifier: MPL-2.0
import { Agent, request as httpsRequest, type RequestOptions } from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { connect, type TLSSocket } from 'node:tls';
import type { FetchLike } from '../http.js';

/**
 * A `fetch` that trusts one certificate and no other (Phase 12, P18a, docs/32 P18). The daemon on a VPN
 * (`api.remote: vpn`) has a certificate it made itself, so there is no authority to ask: what the
 * person saves with the daemon (`DaemonConnection.fingerprint`) is the SHA-256 of that certificate, and
 * the connection is made only to a server that shows exactly it. Pass it to `ApiClient` through its
 * `fetch` option (and to `EventStreamClient`, which takes the same): the clients are not changed.
 *
 * What is checked, and what is not:
 * - the fingerprint of the certificate the server shows, after the handshake and BEFORE any byte of the
 *   request (the token is in the `Authorization` header) is written: the socket is handed to the request
 *   only once it has matched. A mismatch destroys the socket and fails the call with `code`
 *   `OT_TLS_FINGERPRINT_MISMATCH`.
 * - not the chain, the dates or the name. [proposta] A certificate is trusted by being the one that was
 *   pinned, so a pin outlives the validity date the daemon wrote and an address change does not break
 *   it. When the daemon makes a new certificate (it is damaged or expired), the pin no longer matches:
 *   that is the point, and the person pairs again or updates the fingerprint.
 * - an `http:` address is refused: a pin on a connection with no TLS would protect nothing.
 *
 * Redirects are not followed. The body of the answer is a stream, so an event stream works.
 */

/** The `code` a call fails with when the certificate is not the pinned one. */
export const FINGERPRINT_MISMATCH = 'OT_TLS_FINGERPRINT_MISMATCH';
/** The `code` of a call refused before any connection: the address is not `https:`, or the pin is not a SHA-256. */
export const PIN_NOT_APPLICABLE = 'OT_TLS_PIN_NOT_APPLICABLE';

export class PinnedFetchError extends Error {
  readonly code: typeof FINGERPRINT_MISMATCH | typeof PIN_NOT_APPLICABLE;

  constructor(code: PinnedFetchError['code'], message: string) {
    super(message);
    this.name = 'PinnedFetchError';
    this.code = code;
  }
}

/**
 * A fingerprint as 64 lower-case hex digits: `AA:BB:..` (what OpenSSL and the browsers print),
 * `aabb..` and `sha256:aabb..` are all taken. `undefined` for anything that is not a SHA-256.
 */
export function normalizePin(raw: string): string | undefined {
  const hex = raw
    .trim()
    .replace(/^sha-?256[:=\s]*/i, '')
    .replace(/[:\s]/g, '')
    .toLowerCase();
  return /^[0-9a-f]{64}$/.test(hex) ? hex : undefined;
}

/** The agent that checks the SHA-256 of the certificate before any byte goes out; the pinned `WebSocket` uses it too. */
export class PinnedAgent extends Agent {
  readonly #pin: string;

  constructor(pin: string) {
    super({ keepAlive: false });
    this.#pin = pin;
  }

  /**
   * Opens the TLS connection by hand, checks the certificate and only then gives the socket to the
   * request. It returns nothing: the agent takes the socket from the callback.
   */
  override createConnection(
    options: RequestOptions,
    callback?: (error: Error | null, stream: TLSSocket) => void,
  ): undefined {
    const host = options.host ?? options.hostname ?? 'localhost';
    const done = once(callback);
    const socket = connect({
      host,
      port: Number(options.port),
      ...(isIP(host) === 0 ? { servername: host } : {}),
      // The chain is not the trust: the fingerprint below is. Nothing is sent before it matches.
      rejectUnauthorized: false,
      ALPNProtocols: ['http/1.1'],
      minVersion: 'TLSv1.2',
    });
    socket.once('error', (error: Error) => {
      done(error, socket);
    });
    socket.once('secureConnect', () => {
      const shown = normalizePin(
        (socket.getPeerCertificate() as { fingerprint256?: string }).fingerprint256 ?? '',
      );
      if (shown !== this.#pin) {
        socket.destroy();
        done(
          new PinnedFetchError(
            FINGERPRINT_MISMATCH,
            'The certificate of the server is not the one that was pinned',
          ),
          socket,
        );
        return;
      }
      done(null, socket);
    });
    return undefined;
  }
}

function once(
  callback: ((error: Error | null, stream: TLSSocket) => void) | undefined,
): (error: Error | null, stream: TLSSocket) => void {
  let called = false;
  return (error, stream) => {
    if (called) return;
    called = true;
    callback?.(error, stream);
  };
}

/** The statuses whose `Response` must have no body. */
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

/** A `fetch` for `ApiClient` that only talks to a server whose certificate has this SHA-256. */
export function pinnedFetch(fingerprint: string): FetchLike {
  const pin = normalizePin(fingerprint);
  // One agent, so the pin is read once; it keeps no connection (`keepAlive: false`).
  const agent = pin === undefined ? undefined : new PinnedAgent(pin);
  return (url, init) =>
    new Promise<Response>((resolve, reject) => {
      if (agent === undefined) {
        reject(new PinnedFetchError(PIN_NOT_APPLICABLE, 'The pinned fingerprint is not a SHA-256'));
        return;
      }
      const target = new URL(url);
      if (target.protocol !== 'https:') {
        reject(
          new PinnedFetchError(PIN_NOT_APPLICABLE, 'A pinned fingerprint needs an https address'),
        );
        return;
      }
      const headers: Record<string, string> = {};
      new Headers(init.headers).forEach((value, name) => {
        headers[name] = value;
      });
      const body = bodyOf(init.body);
      if (body === undefined && init.body !== undefined && init.body !== null) {
        reject(new TypeError('The body of a pinned request must be a string or bytes'));
        return;
      }
      if (body !== undefined && !('content-length' in headers)) {
        headers['content-length'] = String(body.byteLength);
      }
      const request = httpsRequest(
        target,
        {
          method: init.method ?? 'GET',
          headers,
          agent,
          ...(init.signal === null || init.signal === undefined ? {} : { signal: init.signal }),
        },
        (response) => {
          const out = new Headers();
          for (const [name, value] of Object.entries(response.headers)) {
            if (value === undefined) continue;
            for (const each of Array.isArray(value) ? value : [value]) out.append(name, each);
          }
          const status = response.statusCode ?? 502;
          resolve(
            new Response(
              NULL_BODY_STATUS.has(status)
                ? null
                : (Readable.toWeb(response) as unknown as ReadableStream<Uint8Array>),
              { status, statusText: response.statusMessage ?? '', headers: out },
            ),
          );
        },
      );
      request.once('error', reject);
      request.end(body);
    });
}

function bodyOf(body: RequestInit['body']): Uint8Array | undefined {
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  return undefined;
}
