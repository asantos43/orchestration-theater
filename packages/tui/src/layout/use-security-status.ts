// SPDX-License-Identifier: MPL-2.0
import { bannerOf, type ApiClient, type DaemonStores, type SecurityBanner } from '@otheater/client';
import { API_ROUTES, type ApiSecurityStatus } from '@otheater/protocol';
import { useEffect, useEffectEvent, useState } from 'react';

export { bannerOf };
export type { SecurityBanner };

/**
 * Reads what the daemon says of layer 3 and of `security.unenforced` when the link comes up and at
 * each `daemon.notice` event. A daemon that answers no `security` (an old one) or an error leaves
 * the screen without the row.
 */
export function useSecurityStatus(
  client: ApiClient | undefined,
  stores: Pick<DaemonStores, 'events'>,
  live: boolean,
): ApiSecurityStatus | undefined {
  const [status, setStatus] = useState<ApiSecurityStatus | undefined>(undefined);
  const load = useEffectEvent((): void => {
    if (client === undefined) return;
    void Promise.resolve()
      .then(() => client.call(API_ROUTES.getStatus))
      .then(
        (answer) => {
          setStatus(answer.security);
        },
        () => undefined,
      );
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
        if (event.type === 'daemon.notice') changed = true;
      }
      if (changed) load();
    });
  }, [stores]);
  return status;
}
