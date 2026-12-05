// SPDX-License-Identifier: MPL-2.0
import { parseDaemonAddress } from './address.js';
import { checkProof, makeNonce } from './challenge.js';
import { clip, parseServerFrame, type ClientFrame, type ServerFrame } from './frames.js';
import type { Settings } from './settings.js';

/**
 * The link to the daemon (Phase 12, P17 part a). [proposta]
 *
 * - Authentication: the device token (`Authorization: Bearer`) trades for a one-use ticket, and the
 *   ticket (never the token, never in a URL that is kept) opens the WebSocket on the local API. No
 *   native messaging.
 * - Reconnection with a growing backoff: 1 s, 2 s, 4 s ... up to 30 s, with up to half of it
 *   shaved off at random; it goes back to 1 s once the daemon said `ready`. A browser that put the
 *   service worker to sleep loses the timers, so the alarm of the extension calls {@link Link.ensure}
 *   too.
 * - The daemon proves itself first (P21b, N439): with the daemon's id and the key the pairing gave,
 *   the link sends a nonce to `/v1/extension/challenge` and checks, in constant time, the HMAC the
 *   daemon answers. Only then does the token leave the extension. A daemon that does not prove
 *   itself (a process that took the port, or another daemon) gets no token: the state is `unverified`
 *   and the link tries again with the backoff. An extension with no key (paired before P21b) skips it.
 * - A `401` on the ticket means the daemon revoked the device: the credentials are dropped and the
 *   link stays down until the Producer pairs again. Any other failure is retried.
 */

export type LinkState =
  'unpaired' | 'connecting' | 'connected' | 'waiting' | 'revoked' | 'unverified';

export interface LinkStatus {
  readonly state: LinkState;
  /** Failed attempts since the last `ready`. */
  readonly attempts: number;
  /** The last reason a connection failed, for the popup; never a token. */
  readonly lastError: string | undefined;
}

/** The part of a `WebSocket` the link uses. */
export interface SocketLike {
  readonly readyState: number;
  onopen: (() => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: ((event: { readonly code: number }) => void) | null;
  onerror: (() => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface LinkDeps {
  readonly fetch: (
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string },
  ) => Promise<{ readonly status: number; readonly ok: boolean; json(): Promise<unknown> }>;
  readonly createSocket: (url: string) => SocketLike;
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
  readonly random: () => number;
}

export interface LinkHandlers {
  /** The socket opened: the `hello` to send first. */
  hello(): Promise<ClientFrame>;
  /** A frame of the daemon (after `ready`, which the link handles). */
  frame(frame: ServerFrame): void;
  /** The `ready` of the daemon arrived. */
  ready(frame: Extract<ServerFrame, { type: 'ready' }>): void;
  /** The socket ended (or never opened): nothing may stay attached. */
  closed(): void;
  /** The state changed. */
  changed(): void;
}

const OPEN = 1;
const MIN_DELAY_MS = 1000;
const MAX_DELAY_MS = 30_000;

/** The delay before the attempt after `attempts` failures, in ms. */
export function backoffDelay(attempts: number, random: () => number): number {
  const base = Math.min(MAX_DELAY_MS, MIN_DELAY_MS * 2 ** Math.max(0, attempts));
  return Math.round(base * (1 - random() * 0.5));
}

export class Link {
  readonly #deps: LinkDeps;
  readonly #settings: Settings;
  readonly #handlers: LinkHandlers;
  #state: LinkState = 'unpaired';
  #attempts = 0;
  #lastError: string | undefined;
  #socket: SocketLike | undefined;
  #timer: unknown;
  #busy = false;
  /** Bumped by `stop`, so an attempt that was in flight when the Producer unpaired gives up. */
  #epoch = 0;

  constructor(deps: LinkDeps, settings: Settings, handlers: LinkHandlers) {
    this.#deps = deps;
    this.#settings = settings;
    this.#handlers = handlers;
  }

  get status(): LinkStatus {
    return { state: this.#state, attempts: this.#attempts, lastError: this.#lastError };
  }

  get connected(): boolean {
    return this.#socket?.readyState === OPEN;
  }

  /** Connects if there are credentials and nothing is going on. Safe to call at any time. */
  async ensure(): Promise<void> {
    if (this.#busy || this.#socket !== undefined || this.#state === 'revoked') return;
    if (this.#timer !== undefined) {
      this.#deps.clearTimeout(this.#timer);
      this.#timer = undefined;
    }
    await this.#attempt();
  }

  /** Sends a frame; `false` when the socket is not open. */
  send(frame: ClientFrame): boolean {
    const socket = this.#socket;
    if (socket?.readyState !== OPEN) return false;
    socket.send(JSON.stringify(frame));
    return true;
  }

  /** Ends the link and forgets the credentials: the Producer unpaired. */
  async unpair(): Promise<void> {
    this.#halt();
    await this.#settings.clearCredentials();
    this.#set('unpaired');
  }

  // ---- inside ----

  #halt(): void {
    this.#epoch += 1;
    if (this.#timer !== undefined) {
      this.#deps.clearTimeout(this.#timer);
      this.#timer = undefined;
    }
    const socket = this.#socket;
    this.#socket = undefined;
    if (socket !== undefined) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      try {
        socket.close(1000, 'closed');
      } catch {
        // Already closed.
      }
      this.#handlers.closed();
    }
    this.#attempts = 0;
  }

  async #attempt(): Promise<void> {
    this.#busy = true;
    const epoch = this.#epoch;
    try {
      const credentials = await this.#settings.credentials();
      if (epoch !== this.#epoch) return;
      const address =
        credentials === undefined ? undefined : parseDaemonAddress(credentials.address);
      if (credentials === undefined || address === undefined) {
        this.#set('unpaired');
        return;
      }
      this.#set('connecting');
      if (credentials.key !== undefined && credentials.daemonId !== undefined) {
        const proven = await this.#proveDaemon(address.http, credentials);
        if (epoch !== this.#epoch) return;
        if (!proven) {
          this.#lastError =
            'The daemon on this address did not prove it is the one that paired this extension; the token was not sent.';
          this.#retry('unverified');
          return;
        }
      }
      const response = await this.#deps.fetch(`${address.http}/v1/extension/tickets`, {
        method: 'POST',
        headers: { authorization: `Bearer ${credentials.token}` },
      });
      if (epoch !== this.#epoch) return;
      if (response.status === 401) {
        await this.#settings.clearCredentials();
        this.#lastError = 'The daemon revoked this extension; pair it again.';
        this.#set('revoked');
        return;
      }
      if (response.status === 403) {
        // The daemon asks for the proof and this extension has no key (paired before P21b).
        this.#lastError = 'The daemon wants to be verified first; pair this extension again.';
        this.#retry('unverified');
        return;
      }
      if (!response.ok)
        throw new Error(`The daemon answered ${String(response.status)} to the ticket`);
      const body = await response.json();
      const ticket = ticketOf(body);
      if (ticket === undefined) throw new Error('The daemon sent no ticket');
      if (epoch !== this.#epoch) return;
      this.#open(`${address.ws}/v1/extension/socket?ticket=${encodeURIComponent(ticket)}`, epoch);
    } catch (error) {
      if (epoch !== this.#epoch) return;
      this.#lastError = clip(error instanceof Error ? error.message : String(error), 200);
      this.#retry();
    } finally {
      this.#busy = false;
    }
  }

  /**
   * The challenge, before the token: a fresh nonce out, the daemon's id and HMAC back. A refusal,
   * an answer that is not JSON or a wrong proof is `false`; only a network failure throws (the
   * daemon is down: the same retry as for the ticket).
   */
  async #proveDaemon(
    http: string,
    credentials: { readonly deviceId: string; readonly daemonId?: string; readonly key?: string },
  ): Promise<boolean> {
    if (credentials.key === undefined || credentials.daemonId === undefined) return false;
    const nonce = makeNonce();
    const response = await this.#deps.fetch(`${http}/v1/extension/challenge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId: credentials.deviceId, nonce }),
    });
    if (!response.ok) return false;
    try {
      return await checkProof(credentials.key, credentials.daemonId, nonce, await response.json());
    } catch {
      return false;
    }
  }

  #open(url: string, epoch: number): void {
    const socket = this.#deps.createSocket(url);
    this.#socket = socket;
    socket.onopen = () => {
      this.#handlers
        .hello()
        .then((hello) => {
          if (this.#socket === socket) socket.send(JSON.stringify(hello));
        })
        .catch(() => {
          socket.close(1011, 'hello failed');
        });
    };
    socket.onmessage = (event) => {
      if (typeof event.data !== 'string') return;
      const frame = parseServerFrame(event.data);
      if (frame === undefined) return;
      if (frame.type === 'ready') {
        this.#attempts = 0;
        this.#lastError = undefined;
        this.#set('connected');
        this.#handlers.ready(frame);
        return;
      }
      this.#handlers.frame(frame);
    };
    socket.onerror = () => {
      this.#lastError ??= 'The connection to the daemon failed';
    };
    socket.onclose = (event) => {
      if (this.#socket !== socket || epoch !== this.#epoch) return;
      this.#socket = undefined;
      if (event.code === 1008) this.#lastError = 'The daemon closed the link (policy)';
      this.#handlers.closed();
      this.#retry();
    };
  }

  #retry(state: LinkState = 'waiting'): void {
    const delay = backoffDelay(this.#attempts, this.#deps.random);
    this.#attempts += 1;
    this.#set(state);
    this.#timer = this.#deps.setTimeout(() => {
      this.#timer = undefined;
      void this.ensure();
    }, delay);
  }

  #set(state: LinkState): void {
    if (this.#state === state) return;
    this.#state = state;
    this.#handlers.changed();
  }
}

function ticketOf(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const ticket = (body as Record<string, unknown>).ticket;
  return typeof ticket === 'string' && ticket.length >= 16 && ticket.length <= 256
    ? ticket
    : undefined;
}
