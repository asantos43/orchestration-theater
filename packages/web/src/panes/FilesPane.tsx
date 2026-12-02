// SPDX-License-Identifier: MPL-2.0
import { useApiClient } from '../api-context.js';
import { ApiFiles } from '../files/ApiFiles.js';
import { SampleFiles } from '../files/SampleFiles.js';

/**
 * The "Files" tab (P12c of docs/32): the worktree of the scenario, with the viewers of
 * `@otheater/file-viewers` and an editor. In the `sample` data mode it is the "4. Arquivos" screen
 * of the mockup with its example data; in the `api` mode it reads the daemon.
 */
export function FilesPane() {
  const client = useApiClient();
  return client === undefined ? <SampleFiles /> : <ApiFiles client={client} />;
}
