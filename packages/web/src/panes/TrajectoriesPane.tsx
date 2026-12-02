// SPDX-License-Identifier: MPL-2.0
import { useApiClient, useDaemonStores } from '../api-context.js';
import { ApiTrajectories } from './trajectories/ApiTrajectories.js';
import { SampleTrajectories } from './trajectories/SampleTrajectories.js';

/**
 * The "Trajectories" tab (P8 of docs/32): the attempts at the left, the steps of the one chosen at
 * the right. With the daemon (`api` data mode) it follows the latest play of the selected
 * scenario; in the `sample` mode it draws the mockup's example.
 */
export function TrajectoriesPane() {
  const stores = useDaemonStores();
  const client = useApiClient();
  return stores === undefined ? (
    <SampleTrajectories />
  ) : (
    <ApiTrajectories stores={stores} client={client} />
  );
}
