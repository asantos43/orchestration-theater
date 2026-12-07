// SPDX-License-Identifier: MPL-2.0
import { ApiClient, type FetchLike } from '@otheater/client';
import { API_ROUTES, type ClientEvent } from '@otheater/protocol';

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

/** What the app calls on the daemon. */
export interface DaemonApi {
  /** `GET /v1/config`: the effective configuration, as a tree. */
  getConfig(): Promise<Readonly<Record<string, unknown>>>;
  /** `POST /v1/client-events`: one event of the app. */
  sendEvent(event: ClientEvent): Promise<void>;
}

export function createDaemonApi(options: CookieFetchOptions): DaemonApi {
  const client = new ApiClient({ url: options.origin, fetch: createCookieFetch(options) });
  return {
    async getConfig() {
      const answer = await client.call(API_ROUTES.getConfig, {});
      return answer.config;
    },
    async sendEvent(event) {
      await client.call(API_ROUTES.postClientEvent, { body: event });
    },
  };
}
