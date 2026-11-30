// SPDX-License-Identifier: MPL-2.0
// Fase 9b, P15b: the target of a schedule is a task. The scheduler starts it by the path of
// `run_task` (`createScheduledTasks`), so the run is `run-<task id>-<n>`, with its folder, its record
// and the `task.run.*` events, and the schedule keeps its own rules (overlap, limits, events).
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EventEnvelope, ScheduleRecord } from '@otheater/core';
import pino from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseConfig } from '../config.js';
import { taskBaseIdOf } from '../scenarios/service.js';
import { createScheduledTasks } from '../tasks/scheduled.js';
import { TaskService, taskRunFolderOf } from '../tasks/service.js';
import { DEFAULT_TASK_SETTINGS } from '../tasks/settings.js';
import { TaskStore } from '../tasks/store.js';
import type { StartWorkflowInput, WorkflowRuntime } from '../workflows/runtime.js';
import { makeRuntime, makeWorld, publish, type World } from '../workflows/runtime.test-support.js';
import { GENERIC_STEP_RUNNERS } from '../workflows/steps/index.js';
import type { StepRunner } from '../workflows/steps/types.js';
import { ScheduleManager } from './manage.js';
import { ScheduleRepository } from './schedule-repository.js';
import { SchedulerService } from './service.js';

const CHAT = 'talk-1';
const ARTIFACT = 'summary.md';
const HALF_HOUR = 1_800_000;
const HOUR = 3_600_000;

/** The `code` step of the tests: it writes the artifact into the folder of its run. */
class FakeCode implements StepRunner {
  readonly type = 'code';
  /** A node that waits (until the run is stopped or cancelled) instead of ending. */
  block: string | undefined;

  constructor(private readonly files: TaskStore) {}

  async run(ctx: Parameters<StepRunner['run']>[0]): ReturnType<StepRunner['run']> {
    if (this.block === ctx.node) {
      await new Promise<void>((resolve) => {
        ctx.signal.addEventListener(
          'abort',
          () => {
            resolve();
          },
          { once: true },
        );
      });
      return { kind: 'cancelled' };
    }
    const folder = taskRunFolderOf(this.files, ctx.scenarioId, ctx.runId);
    if (folder !== undefined) await writeFile(join(folder, ARTIFACT), `${ctx.runId}\n`);
    return { kind: 'done', output: {} };
  }
}

function definitionOf(taskId: string): Record<string, unknown> {
  return {
    objective: 'Write the weekly summary',
    artifact: { path: ARTIFACT, description: 'the summary' },
    workflow: {
      id: taskId,
      version: '1.0.0',
      engine: '>=1 <2',
      nodes: { write: { step: 'code', params: { script: 'write.js' } } },
      edges: ['write -> done'],
    },
  };
}

const directories: string[] = [];
const runtimes: WorkflowRuntime[] = [];
const services: TaskService[] = [];

afterEach(async () => {
  for (const service of services.splice(0)) service.stop();
  await Promise.all(runtimes.splice(0).map((runtime) => runtime.stop()));
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'ot-sched-task-'));
  directories.push(dir);
  const world: World = makeWorld();
  const files = new TaskStore({ scenariosDir: dir });
  await world.store.scenarios.create({
    id: CHAT,
    kind: 'chat',
    flowId: 'chat',
    name: 'Talk',
    folder: join(dir, CHAT),
    profile: null,
    baseBranch: null,
  });
  const code = new FakeCode(files);
  const runtime = makeRuntime(world, { steps: [...GENERIC_STEP_RUNNERS, code] });
  runtimes.push(runtime);
  const started: StartWorkflowInput[] = [];
  const realStart = runtime.start.bind(runtime);
  vi.spyOn(runtime, 'start').mockImplementation((input) => {
    started.push(input);
    return realStart(input);
  });
  const service = new TaskService({
    store: world.store,
    files,
    runtime,
    settings: () => ({ ...DEFAULT_TASK_SETTINGS, rehearsal: 'off' }),
    validate: () => ({}),
    createTask: async ({ name, originScenarioId }) => {
      const id = taskBaseIdOf(name);
      const scenario = await world.store.scenarios.create({
        id,
        kind: 'task',
        flowId: 'task.define',
        name,
        folder: files.folderOf(id),
        profile: null,
        baseBranch: null,
        originScenarioId,
      });
      return { scenario };
    },
    prospectiveId: taskBaseIdOf,
    clock: world.clock,
    logger: { warn: () => undefined },
    watch: false,
  });
  services.push(service);

  const repository = new ScheduleRepository({ store: world.store, clock: world.clock });
  const settings = parseConfig('').schedule;
  const scheduledTasks = createScheduledTasks({
    service,
    files,
    scenarios: world.store.scenarios,
  });
  const leases: { release: ReturnType<typeof vi.fn> }[] = [];
  const keepAwake = {
    acquire: vi.fn(() => {
      const lease = { release: vi.fn(() => Promise.resolve()) };
      leases.push(lease);
      return Promise.resolve(lease);
    }),
    releaseAll: vi.fn(() => Promise.resolve()),
  };
  const logger = pino({ level: 'silent' });
  const scheduler = new SchedulerService({
    clock: world.clock,
    repository,
    settings: () => settings,
    runtime,
    library: { resolve: () => Promise.resolve(undefined) },
    taskRunner: scheduledTasks,
    plays: world.store.plays,
    events: world.store.events,
    keepAwake,
    logger,
  });
  const manager = new ScheduleManager({
    clock: world.clock,
    repository,
    scheduler,
    library: { resolve: () => Promise.resolve(undefined) },
    tasks: scheduledTasks,
    events: world.store.events,
    logger,
  });

  /** Promotes the chat to a task and confirms it; the definition is loadable by the runtime. */
  const makeTask = async (name = 'Weekly'): Promise<string> => {
    const taskId = taskBaseIdOf(name);
    const draft = await service.promote({
      originScenarioId: CHAT,
      name,
      definition: definitionOf(taskId) as never,
    });
    await service.confirm(draft.draftId);
    const workflow = definitionOf(taskId).workflow as { id: string; version: string };
    publish(world, workflow);
    return taskId;
  };
  const hourly = (target: string, rules: ScheduleRecord['rules'] = {}, expression = '0 * * * *') =>
    repository.create({
      target,
      spec: { kind: 'cron', expression },
      timezone: 'UTC',
      rules,
    });
  const events = async (): Promise<readonly EventEnvelope[]> =>
    world.store.events.readFrom(0, 10_000);
  const types = async (): Promise<string[]> => (await events()).map((event) => event.type);
  const payloads = async (type: string): Promise<Record<string, unknown>[]> =>
    (await events()).filter((event) => event.type === type).map((event) => event.payload);
  return {
    dir,
    world,
    files,
    code,
    runtime,
    service,
    repository,
    scheduler,
    manager,
    started,
    leases,
    makeTask,
    hourly,
    events,
    types,
    payloads,
  };
}

describe('a schedule whose target is a task', () => {
  it('fires it as run-<task>-<n>, with its folder and the events of both sides', async () => {
    const t = await setup();
    const taskId = await t.makeTask();
    const schedule = await t.hourly(taskId);
    await t.world.clock.advance(HOUR);

    expect(await t.scheduler.tick()).toBe(1);
    const runId = `run-${taskId}-1`;
    const [row] = await t.repository.listRuns({ scheduleId: schedule.id });
    expect(row).toMatchObject({ state: 'fired', workflowRunId: runId });
    // the same limits as for a workflow: the ceiling of the schedule
    expect(t.started).toHaveLength(1);
    expect(t.started[0]).toMatchObject({
      runId,
      scenarioId: taskId,
      limits: {
        budget_usd: { ceiling: 5, source: 'schedule' },
        max_duration: { ceiling: 3_600_000, source: 'schedule' },
      },
    });
    expect(await t.payloads('schedule.fired')).toMatchObject([
      { schedule: schedule.id, target: taskId, origin: 'time' },
    ]);
    expect(await t.payloads('schedule.run_started')).toMatchObject([
      { schedule: schedule.id, workflowRun: runId, target: taskId },
    ]);
    expect(await t.payloads('task.run.started')).toMatchObject([{ taskId, runId, n: 1 }]);
    expect(t.leases).toHaveLength(1);

    // the engine runs the task: its folder has the artifact, and the record settles
    await t.runtime.idle();
    const record = await t.service.settle(taskId, 1);
    expect(record).toMatchObject({ status: 'done', runId });
    expect(await readFile(join(t.files.runFolder(taskId, 1), ARTIFACT), 'utf8')).toBe(`${runId}\n`);

    // the next look closes the row and lets the machine sleep
    await t.scheduler.tick();
    const [closed] = await t.repository.listRuns({ scheduleId: schedule.id });
    expect(closed).toMatchObject({ state: 'finished', workflowRunId: runId });
    expect(await t.payloads('schedule.run_finished')).toMatchObject([
      { schedule: schedule.id, workflowRun: runId },
    ]);
    expect(await t.types()).toContain('task.run.finished');
    expect(t.leases[0]?.release).toHaveBeenCalledTimes(1);
  });

  it('numbers the runs of the task one after the other, by hand or by the schedule', async () => {
    const t = await setup();
    const taskId = await t.makeTask();
    const schedule = await t.hourly(taskId);
    const first = await t.service.run({ taskId });
    await t.runtime.idle();
    await t.service.settle(taskId, first.n);
    await t.world.clock.advance(HOUR);
    await t.scheduler.tick();
    const [row] = await t.repository.listRuns({ scheduleId: schedule.id });
    expect(row?.workflowRunId).toBe(`run-${taskId}-2`);
  });

  it('skips the moment while the previous run of the task goes (overlap: skip)', async () => {
    const t = await setup();
    const taskId = await t.makeTask();
    t.code.block = 'write';
    // every 30 minutes: the second moment comes before the hour that the run is allowed to last
    const schedule = await t.hourly(taskId, {}, '*/30 * * * *');
    await t.world.clock.advance(HALF_HOUR);
    expect(await t.scheduler.tick()).toBe(1);
    await t.world.clock.advance(HALF_HOUR);
    expect(await t.scheduler.tick()).toBe(0);

    expect(t.started).toHaveLength(1);
    const runs = await t.repository.listRuns({ scheduleId: schedule.id });
    expect(runs.map((run) => run.state)).toEqual(['fired', 'skipped']);
    expect(await t.payloads('schedule.skipped')).toMatchObject([{ reason: 'overlap' }]);
    // no second folder was made
    expect(await t.payloads('task.run.started')).toHaveLength(1);
    await t.runtime.cancel(`run-${taskId}-1`);
  });

  it('does not start a task that has no saved version, and says so', async () => {
    const t = await setup();
    // a task scenario with no definition saved
    await t.world.store.scenarios.create({
      id: 'task-empty',
      kind: 'task',
      flowId: 'task.define',
      name: 'Empty',
      folder: t.files.folderOf('task-empty'),
      profile: null,
      baseBranch: null,
    });
    await mkdir(t.files.folderOf('task-empty'), { recursive: true });
    const schedule = await t.hourly('task-empty');
    await t.world.clock.advance(HOUR);

    expect(await t.scheduler.tick()).toBe(0);
    const [row] = await t.repository.listRuns({ scheduleId: schedule.id });
    expect(row).toMatchObject({ state: 'failed', workflowRunId: null });
    expect(await t.payloads('schedule.run_failed')).toMatchObject([
      { schedule: schedule.id, phase: 'start' },
    ]);
    expect(t.started).toHaveLength(0);
    // the lease taken for the run is given back
    for (const lease of t.leases) expect(lease.release).toHaveBeenCalledTimes(1);
  });

  it('keeps a target that is not a task on the library, as before', async () => {
    const t = await setup();
    const schedule = await t.hourly('nightly', { scenario: 'scn-1' });
    await t.world.clock.advance(HOUR);
    // the library has no "nightly": the moment fails to start, and no task is touched
    expect(await t.scheduler.tick()).toBe(0);
    const [row] = await t.repository.listRuns({ scheduleId: schedule.id });
    expect(row?.state).not.toBe('fired');
    expect(await t.types()).not.toContain('task.run.started');
  });
});

describe('ScheduleManager with a task as the target', () => {
  const cron = { kind: 'cron', expression: '0 9 * * *' } as const;

  it('creates it with no rules.scenario and calculates the next moment', async () => {
    const t = await setup();
    const taskId = await t.makeTask();
    const outcome = await t.manager.create(
      { target: taskId, trigger: cron, timezone: 'UTC', rules: { inputs: { edition: 'x' } } },
      { confirm: true },
    );
    expect(outcome.confirmed).toBe(true);
    expect(outcome.schedule).toMatchObject({ target: taskId, state: 'active' });
    expect(outcome.schedule?.nextFireAt).toBeGreaterThan(t.world.clock.now());
    expect(await t.payloads('schedule.created')).toMatchObject([{ target: taskId }]);
  });

  it('refuses a task that does not exist, one with no saved version and a range no version matches', async () => {
    const t = await setup();
    const taskId = await t.makeTask();
    const input = { trigger: cron, timezone: 'UTC' } as const;
    await expect(
      t.manager.create({ ...input, target: 'task-ghost' }, { confirm: true }),
    ).rejects.toThrow(/task-ghost/);

    await t.world.store.scenarios.create({
      id: 'task-empty',
      kind: 'task',
      flowId: 'task.define',
      name: 'Empty',
      folder: t.files.folderOf('task-empty'),
      profile: null,
      baseBranch: null,
    });
    await expect(
      t.manager.create({ ...input, target: 'task-empty' }, { confirm: true }),
    ).rejects.toThrow(/no saved definition/);

    await expect(
      t.manager.create(
        { ...input, target: taskId, rules: { version_range: '>=2' } },
        { confirm: true },
      ),
    ).rejects.toThrow(/matches/);
    // a range the saved version satisfies is fine
    const ok = await t.manager.create(
      { ...input, target: taskId, rules: { version_range: '^1' } },
      { confirm: true },
    );
    expect(ok.confirmed).toBe(true);
    expect(await t.repository.list({})).toHaveLength(1);
  });

  it('still asks a workflow of the library for rules.scenario', async () => {
    const t = await setup();
    await expect(
      t.manager.create({ target: 'nightly', trigger: cron, timezone: 'UTC' }, { confirm: true }),
    ).rejects.toThrow();
  });
});
