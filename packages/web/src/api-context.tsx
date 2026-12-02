// SPDX-License-Identifier: MPL-2.0
import type { ApiClient, ConnectionState, DaemonStores } from '@otheater/client';
import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import type { ApiSession } from './session.js';

/*
 * The panels of the web (P8, P9, P12c, P13b, P15b) read the daemon through these hooks (P2b of
 * docs/32). There is one session per page: the `ApiClient` in cookie mode and the `DaemonStores`
 * hub that follows the event stream. In the `sample` data mode (`vite dev` with no daemon and the
 * fidelity comparison) there is no session: the hooks answer `undefined` and a panel shows the
 * example data of `sample.ts`.
 */

export const ApiContext = createContext<ApiSession | undefined>(undefined);

/** The REST client of the daemon, in cookie mode; `undefined` in the `sample` data mode. */
export function useApiClient(): ApiClient | undefined {
  return useContext(ApiContext)?.client;
}

/**
 * The stores of the daemon (scenarios, plays, decisions, quotas, orders, events...), kept right by
 * the event stream, as the TUI reads them; `undefined` in the `sample` data mode. Read one with
 * `useStore(stores.scenarios, selector)` (zustand), or `useSyncExternalStore` on its `subscribe`.
 */
export function useDaemonStores(): DaemonStores | undefined {
  return useContext(ApiContext)?.stores;
}

/** What the hooks need of a zustand store of the client (`stores.scenarios` and the others). */
export interface ReadableStore<State> {
  getState(): State;
  subscribe(listener: () => void): () => void;
}

/**
 * The state of one store of the hub, live: the component renders again when the store changes.
 * `undefined` for no store (the `sample` data mode). The snapshot is the store's own state object,
 * which only changes when the state does, so derive lists with `useMemo` on it.
 */
export function useStoreState<State>(store: ReadableStore<State> | undefined): State | undefined {
  const subscribe = useCallback(
    (listener: () => void) => store?.subscribe(listener) ?? noop,
    [store],
  );
  const read = useCallback(() => store?.getState(), [store]);
  return useSyncExternalStore(subscribe, read, read);
}

/** The state of the connection when the data comes from the daemon. */
export type ApiConnectionState = ConnectionState;

/**
 * The state of the event stream (`connecting`, `open`, `retrying`, `closed`), live; `undefined` in
 * the `sample` data mode. A hub that failed to start (`phase: failed`) reads as `closed`.
 */
export function useApiConnection(): ApiConnectionState | undefined {
  const state = useStoreState(useDaemonStores()?.status);
  if (state === undefined) return undefined;
  return state.phase === 'failed' || state.phase === 'closed' ? 'closed' : state.connection;
}

function noop(): void {
  // Nothing to watch in the sample data mode.
}
