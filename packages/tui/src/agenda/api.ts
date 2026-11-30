// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '@otheater/client';
import type { ApiSchedule, ApiScheduleRun } from '@otheater/protocol';
import { randomUUID } from 'node:crypto';

/**
 * What the tab Agenda asks of the daemon (P12 of Phase 9b): the routes of `/v1/schedules` that read
 * the list and the history of a task and that pause, resume and run it. Creating and deleting a
 * task stay in the terminal (`ot schedule add|rm`): the tab only drives what exists. A thin, typed
 * face over the client, so a test can put a fake in its place and the screen never sees the client.
 * [proposta] Every command carries its own `Idempotency-Key`: a retry of the client does not repeat
 * the effect, and two presses of a key are two commands.
 */
export interface AgendaApi {
  /** Every scheduled task, in the order the daemon lists them. */
  list(): Promise<readonly ApiSchedule[]>;
  /** The latest moments of one task, the newest first, at most `limit`. */
  runs(scheduleId: string, limit: number): Promise<readonly ApiScheduleRun[]>;
  /** The task stops firing until it is resumed. */
  pause(scheduleId: string): Promise<ApiSchedule>;
  /** A paused task fires again. */
  resume(scheduleId: string): Promise<ApiSchedule>;
  /** Fires the task now; `started` is 1, or 0 when the moment only left a record (paused, overlap...). */
  runNow(scheduleId: string): Promise<number>;
}

function key(): { readonly idempotencyKey: string } {
  return { idempotencyKey: randomUUID() };
}

/** Size of a page of the list; the tasks of a person are few, so a page or two are the whole of it. */
const PAGE = 200;

/** The agenda API over the typed client of the daemon. */
export function apiOf(client: ApiClient): AgendaApi {
  return {
    list: async () => {
      const found: ApiSchedule[] = [];
      let after: string | undefined;
      do {
        const page = await client.listSchedules(
          after === undefined ? { limit: PAGE } : { limit: PAGE, after },
        );
        found.push(...page.items);
        after = page.nextCursor ?? undefined;
      } while (after !== undefined);
      return found;
    },
    runs: async (scheduleId, limit) => (await client.listScheduleRuns(scheduleId, { limit })).items,
    pause: async (scheduleId) => (await client.pauseSchedule(scheduleId, key())).schedule,
    resume: async (scheduleId) => (await client.resumeSchedule(scheduleId, key())).schedule,
    runNow: async (scheduleId) => (await client.runSchedule(scheduleId, key())).started,
  };
}
