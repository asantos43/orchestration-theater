// SPDX-License-Identifier: MPL-2.0
import {
  hintOf,
  type ApiClient,
  type DaemonStores,
  type UpdateHint,
  type UpdateStatusLike,
} from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';
import { useEffect, useEffectEvent, useState } from 'react';

export { hintOf };
export type { UpdateHint, UpdateStatusLike };

// The pure side (`hintOf`, the types) is in `@otheater/client`, shared with the web.

/**
 * Reads the state of the updates when the link comes up and again at each `daemon.update` event. A
 * daemon that answers an error (an old one, or the service off) leaves the header as it was.
 */
export function useUpdateHint(
  client: ApiClient | undefined,
  stores: Pick<DaemonStores, 'events'>,
  live: boolean,
): UpdateHint | undefined {
  const [status, setStatus] = useState<UpdateStatusLike | undefined>(undefined);
  const load = useEffectEvent((): void => {
    if (client === undefined) return;
    void Promise.resolve()
      .then(() => client.call(API_ROUTES.getUpdateStatus))
      .then(setStatus, () => undefined);
  });
  useEffect(() => {
    if (live) load();
  }, [live]);
  useEffect(() => {
    let last = stores.events.getState().events.reduce((top, event) => Math.max(top, event.id), 0);
    return stores.events.subscribe((state) => {
      let changed = false;
      for (const event of state.events) {
        if (event.id <= last) continue;
        last = event.id;
        if (event.type === 'daemon.update') changed = true;
      }
      if (changed) load();
    });
  }, [stores]);
  return hintOf(status);
}
