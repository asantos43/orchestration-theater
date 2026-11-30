// SPDX-License-Identifier: MPL-2.0
import type { ScheduleManager } from '../../scheduler/manage.js';
import { ApiFailure, type ApiHandlers } from '../handlers.js';
import type { CommandRegistrar } from './command.js';
import type { CommandRouteDeps, ReadRouteDeps } from './deps.js';
import { paginate } from './paging.js';

/**
 * The schedules over REST (Phase 9b, P10). Every rule below that the plan does not state is
 * [proposta]:
 * - the routes are thin: every change goes through {@link ScheduleManager}, the one door of the
 *   registry (it validates, rewrites the trigger of the system, wakes the scheduler and emits the
 *   event), so the CLI, the MCP tools and the Agenda tab leave the same traces;
 * - a daemon that composes no scheduler (no workflow engine) answers 503 `unavailable`;
 * - a create without `confirm: true` answers the draft and writes nothing (criterion 6 of the phase).
 */

function managerOf(deps: { readonly schedules?: ScheduleManager | undefined }): ScheduleManager {
  const manager = deps.schedules;
  if (manager === undefined) {
    throw new ApiFailure('unavailable', 'This daemon runs no scheduler');
  }
  return manager;
}

export function registerScheduleRoutes(handlers: ApiHandlers, deps: ReadRouteDeps): void {
  handlers.register('listSchedules', async ({ query }) => {
    const rows = await managerOf(deps).list({
      ...(query.state === undefined ? {} : { state: query.state }),
      ...(query.target === undefined ? {} : { target: query.target }),
    });
    return paginate(rows, (item) => [item.createdAt, item.id], query);
  });

  handlers.register('getSchedule', async ({ params }) => ({
    schedule: await managerOf(deps).get(params.scheduleId),
  }));

  // The history of one schedule, the newest moment first: the key is negative so the one
  // ascending order of `paginate` reads newest to oldest. [proposta] read-only, for the tab Agenda.
  handlers.register('listScheduleRuns', async ({ params, query }) => {
    await managerOf(deps).get(params.scheduleId);
    const rows = await deps.store.scheduleRuns.list({
      scheduleId: params.scheduleId,
      ...(query.state === undefined ? {} : { states: [query.state] }),
    });
    const page = paginate(rows, (run) => [-run.scheduledFor, -run.seq], query);
    return {
      items: page.items.map((run) => ({
        id: run.id,
        scheduleId: run.scheduleId,
        scheduledFor: run.scheduledFor,
        firedAt: run.firedAt,
        finishedAt: run.finishedAt,
        state: run.state,
        reason: run.reason,
        workflowRunId: run.workflowRunId,
      })),
      nextCursor: page.nextCursor,
    };
  });
}

export function registerScheduleCommands(register: CommandRegistrar, deps: CommandRouteDeps): void {
  register('createSchedule', async ({ body }) => {
    return managerOf(deps).create(
      {
        target: body.target,
        trigger: body.trigger,
        timezone: body.timezone,
        ...(body.rules === undefined ? {} : { rules: body.rules }),
        ...(body.paused === undefined ? {} : { paused: body.paused }),
      },
      { confirm: body.confirm === true, source: 'api' },
    );
  });

  register('updateSchedule', async ({ params, body }) => ({
    schedule: await managerOf(deps).update(
      params.scheduleId,
      {
        ...(body.trigger === undefined ? {} : { trigger: body.trigger }),
        ...(body.timezone === undefined ? {} : { timezone: body.timezone }),
        ...(body.rules === undefined ? {} : { rules: body.rules }),
      },
      { source: 'api' },
    ),
  }));

  register('pauseSchedule', async ({ params }) => ({
    schedule: await managerOf(deps).pause(params.scheduleId, { source: 'api' }),
  }));

  register('resumeSchedule', async ({ params }) => ({
    schedule: await managerOf(deps).resume(params.scheduleId, { source: 'api' }),
  }));

  register('deleteSchedule', async ({ params }) =>
    managerOf(deps).remove(params.scheduleId, { source: 'api' }),
  );

  register('runSchedule', async ({ params }) => managerOf(deps).runNow(params.scheduleId));
}
