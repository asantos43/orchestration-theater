// SPDX-License-Identifier: MPL-2.0
import {
  ApiClient,
  ApiNetworkError,
  ApiProtocolError,
  ApiRequestError,
  type FetchLike,
  type ReconnectOptions,
} from '@otheater/client';
import {
  API_ROUTES,
  DesktopUpdateQuitRequestedPayloadSchema,
  type ClientEvent,
  type DesktopEventStreamFailedPayload,
  type DesktopUpdateQuitRequestedPayload,
} from '@otheater/protocol';

/**
 * The app's side of the API of the daemon (Phase 13, P5). The app has no token: the web page
 * trades the one-use code of `ot web --json` for the cookie `ot_session` (HttpOnly), and the app
 * reads that cookie from the session of its own window to call the same API the page calls. A call
 * with the cookie and no `Authorization` needs an `Origin` equal to the daemon's, which the app
 * sets itself (it is not a browser, so nothing adds one). [N] Whether the `fetch` of Node lets the
 * process set `Origin` and `Cookie` is checked on the machine of the owner, with the real app.
 */

/** The name of the cookie of the web session (`POST /v1/web/session`). */
export const SESSION_COOKIE = 'ot_session';

export interface CookieFetchOptions {
  /** The origin of the daemon (`http://127.0.0.1:41500`). */
  readonly origin: string;
  /** The value of the session cookie now, or `undefined` while the page has not got it yet. */
  readonly readCookie: () => Promise<string | undefined>;
  /** The `fetch` underneath; the one of Node by default. */
  readonly fetch?: FetchLike | undefined;
}

/** A `fetch` that adds the cookie of the web session and the `Origin` the daemon asks for. */
export function createCookieFetch(options: CookieFetchOptions): FetchLike {
  const base: FetchLike = options.fetch ?? ((url, init) => globalThis.fetch(url, init));
  return async (url, init) => {
    const headers = new Headers(init.headers);
    const cookie = await options.readCookie();
    if (cookie !== undefined) headers.set('cookie', `${SESSION_COOKIE}=${cookie}`);
    headers.set('origin', options.origin);
    return base(url, { ...init, headers });
  };
}

export interface WaitForCookieOptions {
  readonly attempts?: number;
  readonly delayMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * Waits for the page to get its cookie: it trades the code after it loads, so the cookie shows up
 * a moment after `loadUrl` resolved. [proposta] 25 tries, 200 ms apart (5 s).
 */
export async function waitForCookie(
  read: () => Promise<string | undefined>,
  options: WaitForCookieOptions = {},
): Promise<string | undefined> {
  const attempts = options.attempts ?? 25;
  const delay = options.delayMs ?? 200;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const value = await read();
    if (value !== undefined) return value;
    if (attempt < attempts - 1) await sleep(delay);
  }
  return undefined;
}

/** The name of the event with which the daemon asks the app to quit for an update (P8). */
export const QUIT_REQUEST_EVENT = 'desktop.update.quit_requested';

/** A request of the daemon to quit for an update: the payload of the event and when the daemon wrote it. */
export interface QuitRequest extends DesktopUpdateQuitRequestedPayload {
  /** The time of the event, in epoch milliseconds (the clock of the daemon, which is the machine's). */
  readonly at: number;
}

/** Why the event stream failed (`desktop.event_stream_failed`): no answer, refused, or unreadable. */
export type StreamProblem = DesktopEventStreamFailedPayload['reason'];

export interface QuitWatchHandlers {
  /** A request arrived; each one is told once, in order. */
  readonly onRequest: (request: QuitRequest) => void;
  /**
   * The stream failed. Told once per outage (at the first failure, not at every try), and once for
   * the whole life of the stream for an event it cannot read; a connection that comes back re-arms it.
   */
  readonly onProblem: (problem: StreamProblem) => void;
}

/** What the app calls on the daemon. */
export interface DaemonApi {
  /** `GET /v1/config`: the effective configuration, as a tree. */
  getConfig(): Promise<Readonly<Record<string, unknown>>>;
  /** `POST /v1/client-events`: one event of the app. */
  sendEvent(event: ClientEvent): Promise<void>;
  /**
   * `GET /v1/events` filtered to `desktop.update.quit_requested` (P8b): hears the daemon ask the app to
   * quit for an update. It starts at the newest event (no history) and reconnects by itself, with the
   * backoff and the cursor of the client. Returns the function that stops listening.
   */
  watchQuitRequests(handlers: QuitWatchHandlers): () => void;
}

export interface DaemonApiOptions extends CookieFetchOptions {
  /** How the event stream tries again (backoff, clock); the defaults of the client. The tests give a clock that does not wait. */
  readonly stream?: ReconnectOptions | undefined;
}

/** The failure of a stream as one of the three reasons of the event. */
export function streamProblemOf(error: unknown): StreamProblem {
  if (error instanceof ApiRequestError) return 'rejected';
  if (error instanceof ApiProtocolError) {
    // An error status with a body that is not the envelope (a proxy page, an empty body) is still a refusal or an outage.
    if (error.reason === 'invalid_error_body')
      return error.status >= 500 ? 'unreachable' : 'rejected';
    return 'invalid';
  }
  if (error instanceof ApiNetworkError) return 'unreachable';
  return 'unreachable';
}

export function createDaemonApi(options: DaemonApiOptions): DaemonApi {
  const client = new ApiClient({ url: options.origin, fetch: createCookieFetch(options) });
  return {
    watchQuitRequests(handlers) {
      const stream = client.events({
        ...options.stream,
        types: QUIT_REQUEST_EVENT,
        invalidMessages: 'skip',
      });
      let down = false;
      let invalidTold = false;
      const invalid = (): void => {
        if (invalidTold) return;
        invalidTold = true;
        handlers.onProblem('invalid');
      };
      stream.onMessage((message) => {
        if (message.event !== QUIT_REQUEST_EVENT) return;
        const payload = DesktopUpdateQuitRequestedPayloadSchema.safeParse(message.data.payload);
        if (!payload.success) {
          invalid();
          return;
        }
        handlers.onRequest({ ...payload.data, at: message.data.timestamp });
      });
      stream.onInvalid(invalid);
      stream.onState((state, detail) => {
        if (state === 'open') {
          down = false;
        } else if (
          (state === 'retrying' || (state === 'closed' && detail.error !== undefined)) &&
          !down
        ) {
          down = true;
          handlers.onProblem(streamProblemOf(detail.error));
        }
      });
      stream.start();
      return () => {
        stream.close();
      };
    },
    async getConfig() {
      const answer = await client.call(API_ROUTES.getConfig, {});
      return answer.config;
    },
    async sendEvent(event) {
      await client.call(API_ROUTES.postClientEvent, { body: event });
    },
  };
}
