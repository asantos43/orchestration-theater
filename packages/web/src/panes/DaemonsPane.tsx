// SPDX-License-Identifier: MPL-2.0
import { useApiClient } from '../api-context.js';
import { LiveDaemons } from './daemons/live.js';
import { SampleDaemons } from './daemons/sample-daemons.js';

/**
 * The "Daemons" tab. With the daemon (`api` mode) it shows the daemon of this page, the pairing
 * code with its time left and the paired devices, which it revokes after asking (P18b of
 * docs/32); with no daemon (`sample` mode) it keeps the mockup's example screen.
 */
export function DaemonsPane() {
  const client = useApiClient();
  return client === undefined ? <SampleDaemons /> : <LiveDaemons client={client} />;
}
