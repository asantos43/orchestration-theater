// SPDX-License-Identifier: MPL-2.0
import { FilesShownPayloadSchema } from '@otheater/protocol';
import { useEffect, useEffectEvent } from 'react';
import { useDaemonStores } from '../api-context.js';
import { useShell } from '../context.js';
import { requestOpenFile } from './open-request.js';

/**
 * `show_file` on the web (P12c of docs/32): at each new `files.shown` event with the outcome
 * `shown`, opens the Files tab on that file. It draws nothing and lives in the shell, so the tab can
 * be closed when the event comes. Events already in the store when the page opens are not replayed
 * (the same choice as the terminal's `useShownFiles`).
 */
export function FilesShownWatcher() {
  const stores = useDaemonStores();
  const shell = useShell();
  const show = useEffectEvent((request: Parameters<typeof requestOpenFile>[0]): void => {
    requestOpenFile(request);
    shell.openTab('files');
  });
  useEffect(() => {
    if (stores === undefined) return undefined;
    let last = stores.events.getState().events.reduce((top, event) => Math.max(top, event.id), 0);
    return stores.events.subscribe((state) => {
      for (const event of state.events) {
        if (event.id <= last) continue;
        last = event.id;
        if (event.type !== 'files.shown') continue;
        const parsed = FilesShownPayloadSchema.safeParse(event.payload);
        if (!parsed.success || parsed.data.outcome !== 'shown') continue;
        const { scenarioId, playId, demandId, path, line } = parsed.data;
        show({ scenarioId, path, line, playId, demandId });
      }
    });
  }, [stores]);
  return null;
}
