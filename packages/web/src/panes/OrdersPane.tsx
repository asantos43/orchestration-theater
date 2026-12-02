// SPDX-License-Identifier: MPL-2.0
import { useApiClient } from '../api-context.js';
import { LiveOrders } from './orders/live.js';
import { SampleOrders } from './orders/sample-orders.js';

/**
 * The "Ordens" tab. With the daemon (`api` mode) it lists the orders of the Producer, gives new
 * ones and extends, suspends and revokes them (P9 of docs/32); with no daemon (`sample` mode) it
 * keeps the mockup's example orders.
 */
export function OrdersPane() {
  const client = useApiClient();
  return client === undefined ? <SampleOrders /> : <LiveOrders client={client} />;
}
