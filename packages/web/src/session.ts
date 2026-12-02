// SPDX-License-Identifier: MPL-2.0
import {
  ApiClient,
  ApiRequestError,
  DaemonStores,
  type DaemonStoresOptions,
  type FetchLike,
} from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';

/*
 * How the page signs in (P2b of docs/32, over P4): `ot web` opens `/?code=<one-use code>`; the page
 * trades the code for the `ot_session` cookie at `POST /v1/web/session`, takes the code out of the
 * address, and from then on the browser sends the cookie by itself.
 */

/** The query parameter `ot web` puts the code in. */
export const CODE_PARAM = 'code';

/** What the page keeps while it is open: the client of the daemon and its stores. */
export interface ApiSession {
  readonly client: ApiClient;
  /** The hub the panels read: scenarios, plays, decisions, quotas and the like, kept by the event stream. */
  readonly stores: DaemonStores;
}

/**
 * Takes `?code=` out of the address, keeping the rest. It runs always, also when the trade fails:
 * a used or expired code must not stay in the history or in a copied link.
 */
export function removeCodeFromAddress(
  location: Pick<Location, 'pathname' | 'search' | 'hash'>,
  history: Pick<History, 'replaceState' | 'state'>,
): void {
  const params = new URLSearchParams(location.search);
  if (!params.has(CODE_PARAM)) return;
  params.delete(CODE_PARAM);
  const search = params.toString();
  history.replaceState(
    history.state,
    '',
    `${location.pathname}${search === '' ? '' : `?${search}`}${location.hash}`,
  );
}

/** Why the page could not start: the code did not work, or there is no session at all. */
export type SessionFailure = 'code_rejected' | 'no_session';

export type SessionStart =
  | { readonly ok: true; readonly session: ApiSession }
  | { readonly ok: false; readonly failure: SessionFailure };

export interface StartSessionOptions {
  /** The page's address, `location`. */
  readonly location: Pick<Location, 'origin' | 'pathname' | 'search' | 'hash'>;
  readonly history: Pick<History, 'replaceState' | 'state'>;
  readonly fetch?: FetchLike | undefined;
  readonly stores?: DaemonStoresOptions | undefined;
}

/** What the page asks of the hub: scenarios, plays, decisions, quotas, and (P8) the demands and the Actors of the open plays. [proposta] */
export const WEB_STORES_OPTIONS: DaemonStoresOptions = { demands: 'open', activity: 'open' };

function isRefusal(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.status === 401 || error.status === 403);
}

/**
 * Trades the code (when the address has one), takes it out of the address, and checks that the
 * session works. The stores are created and started here, not awaited: a panel reads their state
 * and the connection (`useApiConnection`). A code the daemon refuses, or a page opened with no code
 * and no cookie, ends as a `SessionFailure` for the screen that asks to run `ot web` again.
 */
export async function startSession(options: StartSessionOptions): Promise<SessionStart> {
  const code = new URLSearchParams(options.location.search).get(CODE_PARAM);
  const client = new ApiClient({
    url: options.location.origin,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  try {
    if (code !== null) {
      try {
        await client.call(API_ROUTES.createWebSession, { body: { code } });
      } catch (error) {
        // Expired, used or unknown (401), or from the wrong origin (403): ask for a new one.
        if (isRefusal(error)) return { ok: false, failure: 'code_rejected' };
        // The daemon did not answer or answered nonsense: not a session problem. The connection
        // indicator shows it, and the stores below try again by themselves.
      }
    }
  } finally {
    removeCodeFromAddress(options.location, options.history);
  }
  try {
    await client.status();
  } catch (error) {
    if (isRefusal(error)) {
      return { ok: false, failure: code === null ? 'no_session' : 'code_rejected' };
    }
  }
  const stores = new DaemonStores(client, { ...WEB_STORES_OPTIONS, ...options.stores });
  stores.start().catch(() => {
    // The failure is in `stores.status` (phase `failed`), which `useApiConnection` reads.
  });
  return { ok: true, session: { client, stores } };
}
