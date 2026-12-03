// SPDX-License-Identifier: MPL-2.0
import { useApiClient, useDaemonStores } from '../api-context.js';
import { ApiChanges } from './changes/ApiChanges.js';
import { SampleChanges } from './changes/SampleChanges.js';

/**
 * The "Changes" tab (P11 of docs/32): the diff of the integration branch or of a demand, with the
 * navigation between files and hunks and a comment on a line that becomes a `code_snippet` in the
 * tray of the chat. In the `sample` data mode it is the "3. Mudanças" screen of the mockup with its
 * example data; in the `api` mode it reads the daemon.
 */
export function ChangesPane() {
  const client = useApiClient();
  const stores = useDaemonStores();
  return client === undefined || stores === undefined ? (
    <SampleChanges />
  ) : (
    <ApiChanges client={client} stores={stores} />
  );
}
