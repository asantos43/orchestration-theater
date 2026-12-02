// SPDX-License-Identifier: MPL-2.0
import { useApiClient, useDaemonStores } from '../api-context.js';
import { CardsToolbar } from '../components/Card.js';
import { ApiUsage } from './usage/ApiUsage.js';
import { SampleUsage } from './usage/SampleUsage.js';

export const USAGE_CARDS = [
  'usage.by-role',
  'usage.by-subscription',
  'usage.signal-sources',
] as const;

/**
 * The "Usage" tab (P8 of docs/32). With the daemon (`api` data mode) it reads the consumption and
 * the spending caps (`/v1/usage`, `/v1/budget`) and shows the quota signals the stores hold; in the
 * `sample` mode it draws the mockup's example tables.
 */
export function UsagePane() {
  const stores = useDaemonStores();
  const client = useApiClient();
  return (
    <>
      <CardsToolbar ids={USAGE_CARDS} />
      {stores === undefined || client === undefined ? (
        <SampleUsage />
      ) : (
        <ApiUsage stores={stores} client={client} />
      )}
    </>
  );
}
