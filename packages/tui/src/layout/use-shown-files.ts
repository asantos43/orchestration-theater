// SPDX-License-Identifier: MPL-2.0
import type { ApiClient, DaemonStores } from '@otheater/client';
import { useEffect, useEffectEvent, useMemo } from 'react';
import {
  openShownFile,
  shownFileOf,
  systemOpenFilePorts,
  type OpenFileOutcome,
  type OpenFilePorts,
  type ShownFile,
} from '../open-file.js';

/**
 * `show_file` in the terminal (Phase 12, P12b; N376). [proposta] At each new `files.shown` event
 * with the outcome `shown`, the notice line says which file the Actor offered, and the terminal
 * tries to open a copy of it (see `openShownFile`); the second call of `onShown` says how that
 * went. Events already in the store when the screen opens are not replayed, so a file shown while
 * the terminal was closed does not open on its own later.
 */
export function useShownFiles(
  client: ApiClient | undefined,
  stores: Pick<DaemonStores, 'events'>,
  onShown: (file: ShownFile, outcome: OpenFileOutcome | undefined) => void,
  portsOverride?: OpenFilePorts,
): void {
  const ports = useMemo(
    () => portsOverride ?? (client === undefined ? undefined : systemOpenFilePorts(client)),
    [portsOverride, client],
  );
  const handle = useEffectEvent((file: ShownFile): void => {
    onShown(file, undefined);
    if (ports === undefined) return;
    void openShownFile(file, ports).then((outcome) => {
      onShown(file, outcome);
    });
  });
  useEffect(() => {
    let last = stores.events.getState().events.reduce((top, event) => Math.max(top, event.id), 0);
    return stores.events.subscribe((state) => {
      for (const event of state.events) {
        if (event.id <= last) continue;
        last = event.id;
        const file = shownFileOf(event);
        if (file !== undefined) handle(file);
      }
    });
  }, [stores]);
}
