// SPDX-License-Identifier: MPL-2.0
import { useApiClient } from '../api-context.js';
import { LiveDirect } from './direct/live.js';
import { SampleDirect } from './direct/sample-direct.js';

/**
 * The "Sessão direta" tab (N394). With the daemon (`api` mode) it opens, talks to, stops and closes
 * direct sessions with an Actor and forwards the result (P9 of docs/32); with no daemon (`sample`
 * mode) it keeps the mockup's example sessions.
 */
export function DirectPane() {
  const client = useApiClient();
  return client === undefined ? <SampleDirect /> : <LiveDirect client={client} />;
}
