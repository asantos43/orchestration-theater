// SPDX-License-Identifier: MPL-2.0
import { useApiClient } from '../api-context.js';
import { ApiBrowser } from '../browser/ApiBrowser.js';
import { SampleBrowser } from '../browser/SampleBrowser.js';

/**
 * The "Browser" tab (P16 of docs/32): the page the agent works in. In the `sample` data mode it is
 * the "2. Navegador" screen of the mockup with its example shop; in the `api` mode it opens
 * `WS /v1/scenarios/{id}/browser` and draws the frames of the screencast.
 */
export function BrowserPane() {
  const client = useApiClient();
  return client === undefined ? <SampleBrowser /> : <ApiBrowser client={client} />;
}
