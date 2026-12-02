// SPDX-License-Identifier: MPL-2.0
import {
  bannerOf,
  hintOf,
  type ApiClient,
  type DaemonStores,
  type SecurityBanner,
  type UpdateHint,
  type UpdateStatusLike,
} from '@otheater/client';
import { API_ROUTES, type ApiSecurityStatus } from '@otheater/protocol';
import { useEffect, useRef, useState } from 'react';

/**
 * Reads something of the daemon when the link comes up and again at each event of `type` of the
 * log (`daemon.update`, `daemon.notice`); an error (an old daemon, the service off) leaves the last
 * answer as it was. The event ids already in the store when it starts are not news.
 */
function useReadAtEvent<Value>(
  read: () => Promise<Value>,
  stores: Pick<DaemonStores, 'events'>,
  type: string,
  live: boolean,
): Value | undefined {
  const [value, setValue] = useState<Value | undefined>(undefined);
  const latest = useRef(read);
  latest.current = read;
  const load = useRef((): void => {
    void Promise.resolve()
      .then(() => latest.current())
      .then(setValue, () => undefined);
  });
  useEffect(() => {
    if (live) load.current();
  }, [live]);
  useEffect(() => {
    let last = stores.events.getState().events.reduce((top, event) => Math.max(top, event.id), 0);
    return stores.events.subscribe((state) => {
      let changed = false;
      for (const event of state.events) {
        if (event.id <= last) continue;
        last = event.id;
        if (event.type === type) changed = true;
      }
      if (changed) load.current();
    });
  }, [stores, type]);
  return value;
}

/** The notice of a new version (`GET /v1/updates`), refreshed at `daemon.update` (the TUI's, N334 of docs/13). */
export function useUpdateHint(
  client: ApiClient,
  stores: Pick<DaemonStores, 'events'>,
  live: boolean,
): UpdateHint | undefined {
  const status = useReadAtEvent<UpdateStatusLike>(
    () => client.call(API_ROUTES.getUpdateStatus),
    stores,
    'daemon.update',
    live,
  );
  return hintOf(status);
}

/** The notice of the protection missing (`GET /v1/status`, N334), refreshed at `daemon.notice`. */
export function useSecurityBanner(
  client: ApiClient,
  stores: Pick<DaemonStores, 'events'>,
  live: boolean,
  mode: Parameters<typeof bannerOf>[1],
): SecurityBanner | undefined {
  const status = useReadAtEvent<ApiSecurityStatus | undefined>(
    () => client.call(API_ROUTES.getStatus).then((answer) => answer.security),
    stores,
    'daemon.notice',
    live,
  );
  return bannerOf(status, mode);
}
