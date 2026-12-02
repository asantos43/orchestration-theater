// SPDX-License-Identifier: MPL-2.0
import { useApiClient } from '../api-context.js';
import { LiveBundles } from './bundles/live.js';
import { SampleBundles } from './bundles/sample-bundles.js';

/**
 * The "Bundles" tab. With the daemon (`api` mode) it installs, updates, turns on and off and
 * removes bundles with the preview and the approval of the TUI (P9 of docs/32); with no daemon
 * (`sample` mode) it keeps the mockup's example bundles.
 */
export function BundlesPane() {
  const client = useApiClient();
  return client === undefined ? <SampleBundles /> : <LiveBundles client={client} />;
}
