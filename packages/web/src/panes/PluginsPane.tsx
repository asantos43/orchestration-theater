// SPDX-License-Identifier: MPL-2.0
import { useApiClient } from '../api-context.js';
import { LivePlugins } from './plugins/live.js';
import { SamplePlugins } from './plugins/sample-plugins.js';

/**
 * The "Plugins" tab. With the daemon (`api` mode) it lists the installed plugins, turns them on
 * and off in a project and draws their declared panels (P9 of docs/32); with no daemon (`sample`
 * mode) it keeps the mockup's example cards, unchanged.
 */
export function PluginsPane() {
  const client = useApiClient();
  return client === undefined ? <SamplePlugins /> : <LivePlugins client={client} />;
}
