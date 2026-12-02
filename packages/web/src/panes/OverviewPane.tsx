// SPDX-License-Identifier: MPL-2.0
import { useDaemonStores } from '../api-context.js';
import { CardsToolbar } from '../components/Card.js';
import { ApiOverview } from './overview/ApiOverview.js';
import { SampleOverview } from './overview/SampleOverview.js';

export const OVERVIEW_CARDS = [
  'overview.pipeline',
  'overview.dag',
  'overview.events',
  'overview.actors',
  'overview.quotas',
] as const;

/**
 * The "Overview" tab (P8 of docs/32). With the daemon (`api` data mode) it shows the pipeline, the
 * graph of the demands, the events, the Actors and the quotas of the selected scenario; in the
 * `sample` mode it draws the mockup's example bodies.
 */
export function OverviewPane() {
  const stores = useDaemonStores();
  return (
    <>
      <CardsToolbar ids={OVERVIEW_CARDS} />
      {stores === undefined ? <SampleOverview /> : <ApiOverview stores={stores} />}
    </>
  );
}
