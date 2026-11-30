// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-unsafe-member-access -- the answers of the API are read as loose JSON */
// The acceptance of Phase 9b (P15, docs/30): the criteria of the plan, one `it` for each, named
// `criterion N: ...`. Nothing here sleeps in real time and nothing leaves the machine: the clock is a
// `FakeClock`, the agent is the fake agent, the code host and the e-mail plugin are the fakes.
//
// - Criteria 1 to 5 go through the real scheduler and the real workflow engine, behind the real REST
//   routes of the schedules, over workflows of a library of the test (`phase9b-acceptance.test-support`).
// - Criteria 6 to 8 go through the service of the tasks with the two examples of `examples/tasks/`
//   (`tasks/examples.test-support`). Criteria 7 and 8 run the scripts of the examples as real
//   processes, so they run only where the launcher exists (`launcher-fixture`). Criterion 6 also goes
//   through the MCP tools of the agenda (`schedule`, `pause_schedule`), and criterion 7 starts the two
//   examples with the scheduler (P15b), as `run-<taskId>-<n>`.
// - Criterion 9 is the scheduled-task case of `chaos/daemon-killed.chaos.test.ts` (P14); it is not
//   repeated here. `docs/reference/phase9b-acceptance.md` has the survey of every criterion.
//
// What stays for the Windows script (docs/30, criterion 1): the locked screen and Modern Standby.
import pino from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import type { AskApproval } from './browser/approval.js';
import { itWithLauncher } from './launcher-fixture.js';
import { ToolHandlers } from './mcp/handlers.js';
import {
  DAILY_REPORT,
  DAY,
  FIRST_MOMENT,
  GATED_PUBLISH,
  GATED_PUBLISH_IRREVERSIBLE,
  HELD_REPORT,
  HOUR,
  MINUTE,
  SAO_PAULO,
  TASK_SCENARIO,
  WORLD_START,
  closeSchedulerRigs,
  makeSchedulerRig,
  type SchedulerRig,
} from './phase9b-acceptance.test-support.js';
import { ScheduleManager } from './scheduler/manage.js';
import { CANCEL_LABEL, PAUSE_LABEL, SAVE_LABEL, ScheduleTools } from './scheduler/tools.js';
import {
  entriesOfZip,
  exampleDefinition,
  exampleHarness,
  fixtureServer,
  rssOf,
  scheduleOver,
  zipOf,
  type ExampleHarness,
  type FixtureServer,
} from './tasks/examples.test-support.js';
import { TASK_STEP_FAILED_KIND } from './tasks/step-failed.js';

const harnesses: ExampleHarness[] = [];
const servers: FixtureServer[] = [];

afterEach(async () => {
  await closeSchedulerRigs();
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(harnesses.splice(0).map((harness) => harness.close()));
});

/** The id of the workflow run the scheduler started for the first moment that ran. */
async function workflowRunOf(rig: SchedulerRig, scheduleId = 'SCH1'): Promise<string> {
  const run = (await rig.runs(scheduleId)).find((row) => row.workflowRunId !== null);
  if (run?.workflowRunId == null) throw new Error('the scheduler started no run');
  return run.workflowRunId;
}

describe('criterion 1: a daily task fires on time and opens the pull request', () => {
  it('criterion 1: nothing fires before the moment, the task fires at it and opens the pull request at the code host', async () => {
    const rig = await makeSchedulerRig();
    // Saved through the API, with the Producer's confirmation (criterion 6 looks at the other side).
    const id = await rig.create(rig.body(DAILY_REPORT));
    expect(id).toBe('SCH1');
    const before = await rig.api.call('GET', `/v1/schedules/${id}`);
    expect(before.json.schedule.nextFireAt).toBe(FIRST_MOMENT);

    // One millisecond before: nothing.
    await rig.world.clock.advance(FIRST_MOMENT - WORLD_START - 1);
    expect(await rig.scheduler.tick()).toBe(0);
    expect(await rig.runs()).toEqual([]);
    expect(rig.pullRequests()).toEqual([]);

    // At the moment: one run, on time.
    await rig.world.clock.advance(1);
    expect(await rig.scheduler.tick()).toBe(1);
    await rig.idle();

    const runId = await workflowRunOf(rig);
    expect(await rig.playState(runId)).toBe('done');
    expect(rig.pullRequests()).toMatchObject([
      { headBranch: 'reports/2026-01-01', baseBranch: 'main', title: 'Daily report 2026-01-01' },
    ]);
    expect(rig.tools.calls).toEqual(['codehost__open_pr']);

    // The machine was held awake for the run, and given back when the run was seen to end.
    expect(rig.keepAwake.acquire).toHaveBeenCalledTimes(1);
    expect(rig.keepAwake.leases[0]?.release).not.toHaveBeenCalled();
    expect(await rig.scheduler.tick()).toBe(0);
    expect(rig.keepAwake.leases[0]?.release).toHaveBeenCalledTimes(1);
    expect((await rig.runs()).map((row) => row.state)).toEqual(['finished']);

    const fired = await rig.events('schedule.fired');
    expect(fired.map((event) => event.payload)).toMatchObject([
      { schedule: id, target: DAILY_REPORT, scheduledFor: FIRST_MOMENT, origin: 'time', lateMs: 0 },
    ]);
    expect((await rig.events('schedule.run_started')).map((event) => event.payload)).toMatchObject([
      { schedule: id, workflowRun: runId, scheduledFor: FIRST_MOMENT },
    ]);
    expect((await rig.events('schedule.run_finished')).map((event) => event.payload)).toMatchObject(
      [{ schedule: id, workflowRun: runId }],
    );

    // The next day is already scheduled.
    const after = await rig.api.call('GET', `/v1/schedules/${id}`);
    expect(after.json.schedule.nextFireAt).toBe(FIRST_MOMENT + DAY);
  });
});

describe('criterion 2: a missed run with the daemon down', () => {
  it('criterion 2: the moment inside the window runs once on return, the ones outside it are skipped and recorded', async () => {
    const rig = await makeSchedulerRig();
    const id = await rig.create(rig.body(DAILY_REPORT));
    // The daemon is down for two days and 14 hours: three moments (Jan 1, 2 and 3 at 12:00Z) passed.
    // The window is 12 h (the preset): only the last one, 2 h late, is inside it.
    await rig.world.clock.advance(2 * DAY + 14 * HOUR);
    await rig.scheduler.start();
    await rig.idle();

    const rows = await rig.runs(id);
    expect(rows.map((row) => [row.scheduledFor, row.state])).toEqual([
      [FIRST_MOMENT, 'missed'],
      [FIRST_MOMENT + DAY, 'missed'],
      [FIRST_MOMENT + 2 * DAY, 'fired'],
    ]);
    // One run, not three.
    expect(rig.pullRequests()).toHaveLength(1);
    expect(rig.tools.calls).toEqual(['codehost__open_pr']);
    expect(await rig.playState(await workflowRunOf(rig, id))).toBe('done');

    const fired = await rig.events('schedule.fired');
    expect(fired.map((event) => event.payload)).toMatchObject([
      { scheduledFor: FIRST_MOMENT + 2 * DAY, origin: 'missed', lateMs: 2 * HOUR },
    ]);
    const missed = await rig.events('schedule.missed');
    expect(missed.map((event) => event.payload)).toMatchObject([
      { scheduledFor: FIRST_MOMENT, decision: 'skip' },
      { scheduledFor: FIRST_MOMENT + DAY, decision: 'skip' },
      { scheduledFor: FIRST_MOMENT + 2 * DAY, decision: 'run' },
    ]);
    const skipped = await rig.events('schedule.skipped');
    expect(skipped.map((event) => event.payload)).toMatchObject([
      { scheduledFor: FIRST_MOMENT, reason: 'missed_window' },
      { scheduledFor: FIRST_MOMENT + DAY, reason: 'missed_window' },
    ]);
  });

  it('criterion 2: a moment found later than the window runs nothing, is recorded, and the next one is on time', async () => {
    const rig = await makeSchedulerRig();
    const id = await rig.create(rig.body(DAILY_REPORT));
    // 13 h after the moment, the window being 12 h.
    await rig.world.clock.advance(FIRST_MOMENT - WORLD_START + 13 * HOUR);
    expect(await rig.scheduler.tick()).toBe(0);
    await rig.idle();
    expect((await rig.runs(id)).map((row) => [row.scheduledFor, row.state])).toEqual([
      [FIRST_MOMENT, 'missed'],
    ]);
    expect(rig.pullRequests()).toEqual([]);
    expect(rig.keepAwake.acquire).not.toHaveBeenCalled();
    expect((await rig.events('schedule.skipped')).map((event) => event.payload)).toMatchObject([
      { schedule: id, reason: 'missed_window' },
    ]);

    // The miss does not stop the schedule: the next day runs on time.
    await rig.world.clock.advance(DAY - 13 * HOUR);
    expect(await rig.scheduler.tick()).toBe(1);
    await rig.idle();
    expect(rig.pullRequests()).toHaveLength(1);
    expect((await rig.events('schedule.fired')).map((event) => event.payload)).toMatchObject([
      { scheduledFor: FIRST_MOMENT + DAY, origin: 'time', lateMs: 0 },
    ]);
  });
});

describe('criterion 3: an overlapping run', () => {
  it('criterion 3: a moment that comes while the last run is still going is skipped and recorded', async () => {
    const rig = await makeSchedulerRig();
    // Every hour; the workflow waits for an answer with no deadline, so the first run stays open.
    const id = await rig.create(
      rig.body(HELD_REPORT, { trigger: { kind: 'cron', expression: '0 * * * *' } }),
    );
    await rig.world.clock.advance(HOUR);
    expect(await rig.scheduler.tick()).toBe(1);
    await rig.untilAsking(1);
    const firstRun = await workflowRunOf(rig, id);
    expect(await rig.playState(firstRun)).toBe('ask');

    // The next hour: the first run still waits.
    await rig.world.clock.advance(HOUR);
    expect(await rig.scheduler.tick()).toBe(0);
    const rows = await rig.runs(id);
    expect(rows.map((row) => [row.scheduledFor, row.state])).toEqual([
      [WORLD_START + HOUR, 'fired'],
      [WORLD_START + 2 * HOUR, 'skipped'],
    ]);
    expect(rows[1]?.reason).toMatch(/still going/);
    expect(rows[1]?.workflowRunId).toBeNull();
    expect((await rig.events('schedule.skipped')).map((event) => event.payload)).toMatchObject([
      { schedule: id, scheduledFor: WORLD_START + 2 * HOUR, reason: 'overlap' },
    ]);
    // Only one run exists, and the machine was held once.
    expect(rig.world.asks.opened).toHaveLength(1);
    expect(rig.keepAwake.acquire).toHaveBeenCalledTimes(1);
    expect(await rig.playState(firstRun)).toBe('ask');

    // The first run ends: the schedule is free again, and the skipped moment is not run later.
    rig.world.asks.opened[0]?.answer('Allow');
    await rig.idle();
    expect(await rig.playState(firstRun)).toBe('done');
    expect(await rig.scheduler.tick()).toBe(0);
    expect((await rig.runs(id)).map((row) => row.state)).toEqual(['finished', 'skipped']);
  });
});

describe('criterion 4: the quota is exhausted', () => {
  it('criterion 4: the task is deferred until the reset, within the maximum delay, and runs after it', async () => {
    const rig = await makeSchedulerRig();
    const id = await rig.create(rig.body(DAILY_REPORT));
    // Every subscription is exhausted; it comes back 2 h after the moment (the maximum delay is 6 h).
    const resetsAt = FIRST_MOMENT + 2 * HOUR;
    rig.quota.state = 'exhausted';
    rig.quota.untilReset = resetsAt;

    await rig.world.clock.advance(FIRST_MOMENT - WORLD_START);
    expect(await rig.scheduler.tick()).toBe(0);
    let rows = await rig.runs(id);
    expect(rows.map((row) => [row.scheduledFor, row.state])).toEqual([[FIRST_MOMENT, 'deferred']]);
    expect(rig.pullRequests()).toEqual([]);
    expect(rig.keepAwake.acquire).not.toHaveBeenCalled();
    expect((await rig.events('schedule.deferred')).map((event) => event.payload)).toMatchObject([
      {
        schedule: id,
        scheduledFor: FIRST_MOMENT,
        reason: 'quota',
        until: resetsAt,
        deadline: FIRST_MOMENT + 6 * HOUR,
      },
    ]);

    // An hour later it still waits, and says nothing more.
    await rig.world.clock.advance(HOUR);
    expect(await rig.scheduler.tick()).toBe(0);
    expect(await rig.events('schedule.deferred')).toHaveLength(1);
    expect(rig.pullRequests()).toEqual([]);

    // The quota comes back: the same row runs, with the origin `quota`.
    rig.quota.state = 'ok';
    rig.quota.untilReset = null;
    await rig.world.clock.advance(HOUR);
    expect(await rig.scheduler.tick()).toBe(1);
    await rig.idle();
    rows = await rig.runs(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ scheduledFor: FIRST_MOMENT, state: 'fired' });
    expect(rig.pullRequests()).toHaveLength(1);
    expect((await rig.events('schedule.fired')).map((event) => event.payload)).toMatchObject([
      { scheduledFor: FIRST_MOMENT, origin: 'quota', lateMs: 2 * HOUR },
    ]);
    expect(await rig.scheduler.tick()).toBe(0);
    expect((await rig.runs(id)).map((row) => row.state)).toEqual(['finished']);
    expect(rig.notifier.notify).not.toHaveBeenCalled();
  });

  it('criterion 4: a reset beyond the maximum delay skips the moment, records it and tells the owner', async () => {
    const rig = await makeSchedulerRig();
    const id = await rig.create(rig.body(DAILY_REPORT));
    // It comes back 10 h after the moment; the maximum delay is 6 h.
    rig.quota.state = 'exhausted';
    rig.quota.untilReset = FIRST_MOMENT + 10 * HOUR;
    await rig.world.clock.advance(FIRST_MOMENT - WORLD_START);
    expect(await rig.scheduler.tick()).toBe(0);

    const rows = await rig.runs(id);
    expect(rows.map((row) => [row.scheduledFor, row.state])).toEqual([[FIRST_MOMENT, 'skipped']]);
    expect(rows[0]?.reason).toMatch(/quota did not come back/);
    expect((await rig.events('schedule.skipped')).map((event) => event.payload)).toMatchObject([
      { schedule: id, scheduledFor: FIRST_MOMENT, reason: 'quota' },
    ]);
    expect(rig.notifier.notify).toHaveBeenCalledTimes(1);
    expect(rig.notifier.notify).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'failed', severity: 'warning' }),
    );
    expect(rig.pullRequests()).toEqual([]);
    expect(await rig.events('schedule.deferred')).toEqual([]);
  });
});

describe('criterion 5: a decision with nobody looking', () => {
  it('criterion 5: it waits for the deadline and goes on with the recommended option', async () => {
    const rig = await makeSchedulerRig();
    await rig.create(rig.body(GATED_PUBLISH));
    await rig.world.clock.advance(FIRST_MOMENT - WORLD_START);
    expect(await rig.scheduler.tick()).toBe(1);
    await rig.untilDeadlineSet();
    const runId = await workflowRunOf(rig);

    // Before the deadline (30 min): still waiting, nothing published.
    await rig.world.clock.advance(30 * MINUTE - 1);
    expect(await rig.playState(runId)).toBe('ask');
    expect(rig.pullRequests()).toEqual([]);

    // At the deadline: the daemon answers for the Producer with the recommended option.
    await rig.world.clock.advance(1);
    await rig.idle();
    expect(await rig.playState(runId)).toBe('done');
    expect(rig.pullRequests()).toMatchObject([{ headBranch: 'reports/2026-01-01' }]);
    expect((await rig.events('decision.unattended', runId)).map((e) => e.payload)).toMatchObject([
      {
        origin: 'approval',
        node: 'ask',
        outcome: 'chosen',
        reason: 'recommended',
        waitedMs: 30 * MINUTE,
        choices: [{ chosen: 'Allow', recommended: 'Allow' }],
      },
    ]);
    expect(
      (await rig.events('workflow.approval.resolved', runId)).map((event) => event.payload),
    ).toMatchObject([{ approved: true, by: 'timeout' }]);
  });

  it('criterion 5: an irreversible decision goes on only with the safe option', async () => {
    const rig = await makeSchedulerRig();
    await rig.create(rig.body(GATED_PUBLISH_IRREVERSIBLE));
    await rig.world.clock.advance(FIRST_MOMENT - WORLD_START);
    expect(await rig.scheduler.tick()).toBe(1);
    await rig.untilDeadlineSet();
    const runId = await workflowRunOf(rig);

    await rig.world.clock.advance(30 * MINUTE);
    await rig.idle();
    // The recommended option was Allow; the safe option is Deny, and that is the one taken.
    expect(await rig.playState(runId)).toBe('cancelled');
    expect(rig.pullRequests()).toEqual([]);
    expect(rig.tools.calls).toEqual([]);
    expect((await rig.events('decision.unattended', runId)).map((e) => e.payload)).toMatchObject([
      {
        outcome: 'chosen',
        reason: 'safe_option',
        choices: [{ chosen: 'Deny', recommended: 'Allow', safeOption: 'Deny', irreversible: true }],
      },
    ]);
    expect(
      (await rig.events('workflow.approval.resolved', runId)).map((event) => event.payload),
    ).toMatchObject([{ approved: false, by: 'timeout' }]);
  });
});

describe('criterion 6: a task created from the chat is saved only after the Producer confirms', () => {
  it('criterion 6: POST /v1/schedules without confirm answers the draft and writes nothing; with confirm it saves', async () => {
    const rig = await makeSchedulerRig();
    const body = rig.body(DAILY_REPORT);

    const draft = await rig.api.call('POST', '/v1/schedules', body);
    expect(draft.status).toBe(200);
    expect(draft.json).toMatchObject({
      confirmed: false,
      draft: { target: DAILY_REPORT, state: 'active' },
    });
    expect(draft.json.draft.nextFireAt).toBe(FIRST_MOMENT);
    expect(draft.json.schedule).toBeUndefined();
    expect((await rig.api.call('GET', '/v1/schedules')).json.items).toEqual([]);
    expect(await rig.repository.list()).toEqual([]);
    expect(await rig.events('schedule.created')).toEqual([]);
    // An unconfirmed draft never fires: its moment comes and nothing runs.
    await rig.world.clock.advance(FIRST_MOMENT - WORLD_START);
    expect(await rig.scheduler.tick()).toBe(0);
    expect(rig.pullRequests()).toEqual([]);

    const saved = await rig.api.call('POST', '/v1/schedules', { ...body, confirm: true });
    expect(saved.json).toMatchObject({
      confirmed: true,
      schedule: { id: 'SCH1', target: DAILY_REPORT, state: 'active' },
    });
    expect((await rig.api.call('GET', '/v1/schedules')).json.items).toHaveLength(1);
    expect(await rig.events('schedule.created')).toHaveLength(1);
  });

  it('criterion 6: the MCP tools schedule and pause_schedule save and pause only after the Producer answers Save or Pause', async () => {
    // The same manager as the REST route, behind the tools of the Director (P11): one call that asks
    // the Producer and waits; the Director has no argument that confirms by itself.
    const rig = await makeSchedulerRig();
    const { world } = rig;
    await world.store.scenarios.create({
      id: 'talk-agenda',
      kind: 'chat',
      flowId: 'chat',
      name: 'Talk',
      folder: '/tmp/ot-acceptance/talk-agenda',
      profile: null,
      baseBranch: null,
    });
    await world.store.plays.create({
      id: 'play-agenda',
      scenarioId: 'talk-agenda',
      need: 'chat',
      flowId: 'chat',
      flowVersion: 1,
      state: 'open',
      snapshot: {},
      counters: {},
      parentPlayId: null,
    });
    const asked: { question: string; labels: string[] }[] = [];
    const answers: string[] = [];
    const ask: AskApproval = (_scenarioId, input) => {
      const [question] = input.questions;
      asked.push({
        question: question?.question ?? '',
        labels: (question?.options ?? []).map((option) => option.label),
      });
      return Promise.resolve({
        decisionId: `d${String(asked.length)}`,
        answer: Promise.resolve(answers.shift() ?? CANCEL_LABEL),
      });
    };
    const handlers = new ToolHandlers();
    const tools = new ScheduleTools(world.store, () => ask);
    tools.register(handlers);
    tools.bind(
      new ScheduleManager({
        clock: world.clock,
        repository: rig.repository,
        scheduler: rig.scheduler,
        library: {
          resolve: (id) => Promise.resolve(id === DAILY_REPORT ? ({ id } as never) : undefined),
        },
        events: world.store.events,
        logger: pino({ level: 'silent' }),
      }),
    );
    const call = async (tool: string, input: unknown): Promise<Record<string, unknown>> => {
      const handler = handlers.get(tool);
      if (handler === undefined) throw new Error(`no handler ${tool}`);
      return (await handler({
        tool: { name: tool } as never,
        input,
        caller: {
          role: 'director',
          attemptId: 'attempt-1',
          sessionId: undefined,
          correlation: { playId: 'play-agenda' },
          record: () => Promise.resolve(),
        },
      })) as Record<string, unknown>;
    };
    const input = {
      target: DAILY_REPORT,
      scenario: TASK_SCENARIO,
      kind: 'cron',
      cron: '0 9 * * *',
      timezone: SAO_PAULO,
      inputs: { edition: '2026-01-01', file: rig.reportFile },
    } as const;

    // The Producer says Cancel: the Director gets the draft back, and nothing is written, not even an event.
    answers.push(CANCEL_LABEL);
    expect(await call('schedule', input)).toMatchObject({ saved: false });
    expect(asked[0]?.labels).toEqual([SAVE_LABEL, CANCEL_LABEL]);
    expect(asked[0]?.question).toContain(DAILY_REPORT);
    expect(await rig.repository.list()).toEqual([]);
    expect(await rig.events('schedule.created')).toEqual([]);

    // Only the exact Save saves it, and the event says the MCP did it.
    answers.push(SAVE_LABEL);
    expect(await call('schedule', input)).toMatchObject({
      saved: true,
      scheduleId: 'SCH1',
      nextFireAt: FIRST_MOMENT,
    });
    expect((await rig.events('schedule.created')).map((event) => event.payload)).toMatchObject([
      { schedule: 'SCH1', target: DAILY_REPORT, source: 'mcp' },
    ]);

    // The pause is the same: Cancel leaves it as it is, Pause pauses.
    answers.push(CANCEL_LABEL);
    expect(await call('pause_schedule', { scheduleId: 'SCH1' })).toMatchObject({
      paused: false,
      state: 'active',
    });
    expect(asked[2]?.labels).toEqual([PAUSE_LABEL, CANCEL_LABEL]);
    expect(await rig.events('schedule.paused')).toEqual([]);
    answers.push(PAUSE_LABEL);
    expect(await call('pause_schedule', { scheduleId: 'SCH1' })).toMatchObject({
      paused: true,
      state: 'paused',
    });
    expect((await rig.events('schedule.paused')).map((event) => event.payload)).toMatchObject([
      { schedule: 'SCH1', source: 'mcp' },
    ]);

    // A paused schedule does not fire: its moment comes and nothing runs.
    await world.clock.advance(FIRST_MOMENT - WORLD_START);
    expect(await rig.scheduler.tick()).toBe(0);
    expect(rig.pullRequests()).toEqual([]);
  });

  it('criterion 6: task.define and the promotion of a chat leave a draft, and nothing is saved before the confirmation', async () => {
    // The same rule at the service of the tasks, which `task.define` and `promote` call.
    const harness = await exampleHarness();
    harnesses.push(harness);
    const definition = await exampleDefinition('daily-consolidation');

    // A promotion: the task does not exist until the Producer confirms.
    const promotion = await harness.service.promote({
      originScenarioId: 'talk-examples',
      name: 'daily consolidation',
      definition,
    });
    expect(promotion).toMatchObject({ kind: 'promotion', taskId: 'task-daily-consolidation' });
    expect(await harness.world.store.scenarios.get('task-daily-consolidation')).toBeUndefined();
    expect(await harness.files.versions('task-daily-consolidation')).toEqual([]);
    expect((await harness.service.listDrafts()).map((draft) => draft.draftId)).toEqual([
      promotion.draftId,
    ]);
    await harness.service.confirm(promotion.draftId);
    expect(await harness.files.versions('task-daily-consolidation')).toEqual(['1.0.0']);
    expect(await harness.service.listDrafts()).toEqual([]);

    // A new version by `task.define`: a draft too, and the version is saved only on the confirmation.
    const next = structuredClone(definition) as { workflow: { version: string } };
    next.workflow.version = '1.0.1';
    const draft = await harness.service.define({
      taskId: 'task-daily-consolidation',
      definition: next,
    });
    expect(draft).toMatchObject({ taskId: 'task-daily-consolidation', version: '1.0.1' });
    expect(await harness.files.versions('task-daily-consolidation')).toEqual(['1.0.0']);
    await harness.service.confirm(draft.draftId);
    expect(await harness.files.versions('task-daily-consolidation')).toEqual(['1.0.0', '1.0.1']);
  });
});

const NOVEMBER_2 = (hour: string): string => `Mon, 02 Nov 2026 ${hour}:00:00 GMT`;

const SUMMARY = {
  title: 'The day in one line',
  sections: [
    {
      heading: 'Morning',
      summary: 'Bravo.',
      links: ['https://one.example.invalid/bravo'],
    },
  ],
};

const GOOD_CSV = 'date,item,amount\n2026-11-02,Coffee,3.10\n2026-11-01,"Tea, green",0.20\n';

/** A Director that only records the times it is woken. */
function fakeDirector(): {
  readonly woken: { readonly scenarioId: string; readonly text: string }[];
  readonly port: { wake: (input: { scenarioId: string; text: string }) => Promise<void> };
} {
  const woken: { scenarioId: string; text: string }[] = [];
  return {
    woken,
    port: {
      wake: (input) => {
        woken.push(input);
        return Promise.resolve();
      },
    },
  };
}

async function serverOf(routes: Parameters<typeof fixtureServer>[0]): Promise<FixtureServer> {
  const server = await fixtureServer(routes);
  servers.push(server);
  return server;
}

describe('criterion 7: the two example tasks', () => {
  itWithLauncher(
    'criterion 7: daily-headlines and daily-consolidation pass the rehearsal, run to the end and deliver the artifact, with the Director asleep',
    async () => {
      const director = fakeDirector();
      const harness = await exampleHarness({ director: director.port });
      harnesses.push(harness);
      const server = await serverOf({
        '/one.xml': {
          type: 'application/rss+xml',
          body: rssOf('Portal One', [
            {
              title: 'Bravo story',
              link: 'https://one.example.invalid/bravo',
              published: NOVEMBER_2('09'),
            },
          ]),
        },
        '/daily.zip': {
          type: 'application/zip',
          body: zipOf([{ name: 'one.csv', data: GOOD_CSV }]),
        },
      });

      // The rehearsal of `task.define` (required) is passed by both before they are saved.
      const headlines = await harness.makeTask('daily-headlines');
      const consolidation = await harness.makeTask('daily-consolidation');
      expect(headlines.rehearsal).toMatchObject({ status: 'done' });
      expect(consolidation.rehearsal).toMatchObject({ status: 'done' });
      // The rehearsal runs no script and sends nothing.
      expect(harness.tools.calls).toEqual([]);
      expect(harness.tools.mail.outbox).toEqual([]);

      harness.port.answer('summarize', { result: SUMMARY });
      const first = await harness.runToEnd(headlines.taskId, {
        sources: [`${server.origin}/one.xml`],
        edition: '2026-11-02',
      });
      const second = await harness.runToEnd(consolidation.taskId, {
        url: `${server.origin}/daily.zip`,
      });
      expect(first.record).toMatchObject({ status: 'done', artifact: { path: 'report.html' } });
      expect(second.record).toMatchObject({
        status: 'done',
        artifact: { path: 'consolidated.zip' },
      });

      // The artifacts were delivered by the fake e-mail plugin, to the recipient fixed in each task.
      expect(harness.tools.mail.outbox.map((mail) => [mail.to, mail.name])).toEqual([
        ['reader@example.invalid', 'report.html'],
        ['owner@example.invalid', 'consolidated.zip'],
      ]);
      const [, consolidated] = harness.tools.mail.outbox;
      expect([...entriesOfZip(consolidated?.body ?? Buffer.alloc(0)).keys()].sort()).toEqual([
        'consolidated.csv',
        'summary.txt',
      ]);
      expect(harness.tools.codeHost.host.pullRequests()).toMatchObject([
        { headBranch: 'headlines/2026-11-02' },
      ]);

      // The Director slept through both runs: no run failed, so nobody was woken and no judgment
      // was opened.
      expect(director.woken).toEqual([]);
      expect(await harness.events('task.step.failed')).toEqual([]);
      expect(await harness.world.store.decisions.list({ kinds: [TASK_STEP_FAILED_KIND] })).toEqual(
        [],
      );
    },
  );

  // P15b: the scheduler starts a task by the path of `run_task` (`TaskService.run`), so the run is
  // `run-<taskId>-<n>`, with its folder (`OT_RUN_DIR`), its `run.json` and the `task.run.*` events,
  // next to the `schedule.*` ones. The schedules are saved by the manager (the door of the REST
  // route and of the MCP tools): a task is the target and `rules.scenario` is not needed.
  itWithLauncher(
    'criterion 7: daily-headlines and daily-consolidation, started by the scheduler with the fake clock, deliver the artifact as run-<taskId>-<n>',
    async () => {
      const harness = await exampleHarness();
      harnesses.push(harness);
      const server = await serverOf({
        '/one.xml': {
          type: 'application/rss+xml',
          body: rssOf('Portal One', [
            {
              title: 'Bravo story',
              link: 'https://one.example.invalid/bravo',
              published: NOVEMBER_2('09'),
            },
          ]),
        },
        '/daily.zip': {
          type: 'application/zip',
          body: zipOf([{ name: 'one.csv', data: GOOD_CSV }]),
        },
      });
      const headlines = await harness.makeTask('daily-headlines');
      const consolidation = await harness.makeTask('daily-consolidation');
      harness.port.answer('summarize', { result: SUMMARY });

      const { repository, scheduler, manager } = scheduleOver(harness);
      const trigger = { kind: 'cron', expression: '0 6 * * *' } as const;
      const first = await manager.create(
        {
          target: headlines.taskId,
          trigger,
          timezone: 'UTC',
          rules: { inputs: { sources: [`${server.origin}/one.xml`], edition: '2026-11-02' } },
        },
        { confirm: true },
      );
      const second = await manager.create(
        {
          target: consolidation.taskId,
          trigger,
          timezone: 'UTC',
          rules: { inputs: { url: `${server.origin}/daily.zip` } },
        },
        { confirm: true },
      );
      const firstId = first.schedule?.id ?? '';
      const secondId = second.schedule?.id ?? '';
      const moment = first.schedule?.nextFireAt ?? 0;
      expect(second.schedule?.nextFireAt).toBe(moment);

      // One millisecond before: nothing.
      const clock = harness.world.clock;
      await clock.advance(moment - clock.now() - 1);
      expect(await scheduler.tick()).toBe(0);
      expect(harness.tools.calls).toEqual([]);

      // At the moment: both fire, each as the run of its task.
      await clock.advance(1);
      expect(await scheduler.tick()).toBe(2);
      await harness.runtime.idle();
      const [firstRun] = await repository.listRuns({ scheduleId: firstId });
      const [secondRun] = await repository.listRuns({ scheduleId: secondId });
      expect(firstRun).toMatchObject({
        state: 'fired',
        workflowRunId: `run-${headlines.taskId}-1`,
      });
      expect(secondRun).toMatchObject({
        state: 'fired',
        workflowRunId: `run-${consolidation.taskId}-1`,
      });

      const done = [
        await harness.service.settle(headlines.taskId, 1),
        await harness.service.settle(consolidation.taskId, 1),
      ];
      expect(done[0]).toMatchObject({ status: 'done', artifact: { path: 'report.html' } });
      expect(done[1]).toMatchObject({ status: 'done', artifact: { path: 'consolidated.zip' } });
      expect(harness.tools.mail.outbox.map((mail) => mail.name).sort()).toEqual([
        'consolidated.zip',
        'report.html',
      ]);
      expect(harness.tools.codeHost.host.pullRequests()).toMatchObject([
        { headBranch: 'headlines/2026-11-02' },
      ]);

      // The next look closes both rows, and the events of the two sides are in the log.
      await scheduler.tick();
      for (const scheduleId of [firstId, secondId]) {
        expect((await repository.listRuns({ scheduleId })).map((row) => row.state)).toEqual([
          'finished',
        ]);
      }
      expect(
        (await harness.events('schedule.run_finished')).map((event) => event.payload),
      ).toMatchObject([
        { schedule: firstId, workflowRun: `run-${headlines.taskId}-1` },
        { schedule: secondId, workflowRun: `run-${consolidation.taskId}-1` },
      ]);
      expect(
        (await harness.events('task.run.started')).map((event) => event.payload),
      ).toMatchObject([{ taskId: headlines.taskId }, { taskId: consolidation.taskId }]);
      expect(await harness.events('task.run.finished')).toHaveLength(2);
      expect(await harness.events('schedule.fired')).toHaveLength(2);
    },
  );
});

describe('criterion 8: a failed code step wakes the Director', () => {
  itWithLauncher(
    'criterion 8: the failed step of a task opens the judgment, wakes the Director and its answer opens the correction of the definition',
    async () => {
      const director = fakeDirector();
      const harness = await exampleHarness({ director: director.port });
      harnesses.push(harness);
      const server = await serverOf({});
      const { taskId } = await harness.makeTask('daily-headlines');

      // The source does not answer: the `fetch` step (a script) fails.
      const { record } = await harness.runToEnd(taskId, {
        sources: [`${server.origin}/missing.xml`],
      });
      expect(record).toMatchObject({ status: 'failed', failure: { node: 'fetch' } });
      expect(harness.tools.calls).toEqual([]);
      expect(harness.tools.mail.outbox).toEqual([]);

      // The Director was woken, once, with the id of the judgment.
      const [decision, ...others] = await harness.world.store.decisions.list({
        kinds: [TASK_STEP_FAILED_KIND],
        states: ['pending'],
      });
      expect(others).toEqual([]);
      expect(decision).toMatchObject({
        scenarioId: taskId,
        kind: TASK_STEP_FAILED_KIND,
        input: { taskId, node: 'fetch', streak: 1 },
      });
      expect(director.woken).toHaveLength(1);
      expect(director.woken[0]?.scenarioId).toBe(taskId);
      expect(director.woken[0]?.text).toContain(decision?.id ?? 'no decision');
      expect(
        (await harness.events('task.step.failed')).map((event) => event.payload),
      ).toMatchObject([
        { taskId, node: 'fetch', outcome: 'director_woken', decisionId: decision?.id },
      ]);

      // The Director answers with the corrected definition: the correction is a draft for the
      // Producer, and the saved versions do not change until the Producer confirms.
      if (decision === undefined) throw new Error('no judgment was opened');
      const corrected = await exampleDefinition('daily-headlines');
      (corrected.workflow as { version: string; id: string }).id = taskId;
      (corrected.workflow as { version: string }).version = '1.0.1';
      const result = await harness.service.answerStepFailed(decision, {
        action: 'fix_definition',
        definition: corrected,
      });
      expect(result).toMatchObject({ ok: true, outcome: 'draft_opened' });
      const [draft] = await harness.service.listDrafts();
      expect(draft).toMatchObject({ taskId, version: '1.0.1' });
      expect(result.draftId).toBe(draft?.draftId);
      expect(await harness.files.versions(taskId)).toEqual(['1.0.0']);
      expect((await harness.world.store.decisions.get(decision.id))?.state).toBe('decided');
      expect(
        (await harness.events('task.step.judged')).map((event) => event.payload),
      ).toMatchObject([
        { action: 'fix_definition', outcome: 'draft_opened', draftId: draft?.draftId },
      ]);
    },
  );
});

// Criterion 9 (the scheduled-task case of `daemon-killed.chaos.test.ts` runs and passes) is the case
// of P14 in `chaos/daemon-killed.chaos.test.ts`, run by the chaos suite (`vitest.chaos.config.ts`).
// It is not repeated here; `docs/reference/phase9b-acceptance.md` points to it.
