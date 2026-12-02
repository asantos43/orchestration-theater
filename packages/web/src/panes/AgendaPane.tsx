// SPDX-License-Identifier: MPL-2.0
import { useApiClient } from '../api-context.js';
import { LiveAgenda } from './agenda/live.js';
import { SampleAgenda } from './agenda/sample-agenda.js';

/**
 * The "Agenda" tab. With the daemon (`api` mode) it lists the scheduled tasks, pauses and resumes
 * them and runs them now (P9 of docs/32); with no daemon (`sample` mode) it keeps the mockup's
 * example tasks.
 */
export function AgendaPane() {
  const client = useApiClient();
  return client === undefined ? <SampleAgenda /> : <LiveAgenda client={client} />;
}
