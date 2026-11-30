// SPDX-License-Identifier: MPL-2.0
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EventEnvelope } from '@otheater/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { taskBaseIdOf } from '../scenarios/service.js';
import type { WorkflowRuntime } from '../workflows/runtime.js';
import { makeRuntime, makeWorld, publish, type World } from '../workflows/runtime.test-support.js';
import { GENERIC_STEP_RUNNERS } from '../workflows/steps/index.js';
import type { StepRunner } from '../workflows/steps/types.js';
import { ToolFailure } from '../mcp/handlers.js';
import {
  TaskService,
  taskRunFolderOf,
  taskRunIdOf,
  type TaskRehearse,
  type TaskServiceOptions,
} from './service.js';
import { DEFAULT_TASK_SETTINGS, type TaskSettings } from './settings.js';
import { TASK_STEP_FAILED_KIND } from './step-failed.js';
import { TaskStore } from './store.js';

const CHAT = 'talk-1';
const ARTIFACT = 'summary.md';

/** The `code` step of the tests: it writes the artifact into the folder of its run. */
class FakeCode implements StepRunner {
  readonly type = 'code';
  /** The nodes that ran, in order, over every run. */
  readonly ran: string[] = [];
  /** A node that waits (until the run is stopped or cancelled) instead of ending. */
  block: string | undefined;
  /** No artifact is written. */
  noArtifact = false;
  /** A node that fails. */
  failAt: string | undefined;

  constructor(private readonly files: TaskStore) {}

  async run(ctx: Parameters<StepRunner['run']>[0]): ReturnType<StepRunner['run']> {
    this.ran.push(`${ctx.runId}:${ctx.node}`);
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
    if (this.failAt === ctx.node) return { kind: 'failed', reason: 'code_exit_nonzero' };
    const folder = taskRunFolderOf(this.files, ctx.scenarioId, ctx.runId);
    if (folder !== undefined && !this.noArtifact) {
      await writeFile(join(folder, ARTIFACT), `${ctx.runId} ${ctx.node}\n`);
    }
    return { kind: 'done', output: {} };
  }
}

/** The definition of a task: its workflow runs the nodes in order. */
function definitionOf(
  taskId: string,
  version: string,
  nodes: readonly string[] = ['write'],
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    objective: 'Write the weekly summary',
    artifact: { path: ARTIFACT, description: 'the summary' },
    workflow: {
      id: taskId,
      version,
      engine: '>=1 <2',
      ...extra,
      nodes: Object.fromEntries(
        nodes.map((node) => [node, { step: 'code', params: { script: `${node}.js` } }]),
      ),
      edges: [...nodes.map((node, i) => `${node} -> ${nodes[i + 1] ?? 'done'}`)],
    },
  };
}

interface Harness {
  readonly world: World;
  readonly files: TaskStore;
  readonly code: FakeCode;
  readonly dir: string;
  settings: TaskSettings;
  runtime: WorkflowRuntime;
  service: TaskService;
  /** A service and a runtime over the same world and folders: the daemon after a restart. */
  restart: () => Promise<{ service: TaskService; runtime: WorkflowRuntime; code: FakeCode }>;
}

const directories: string[] = [];
const runtimes: WorkflowRuntime[] = [];
const services: TaskService[] = [];

afterEach(async () => {
  for (const service of services.splice(0)) service.stop();
  await Promise.all(runtimes.splice(0).map((runtime) => runtime.stop()));
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function harness(extra: Partial<TaskServiceOptions> = {}): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'ot-tasks-'));
  directories.push(dir);
  const world = makeWorld();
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
  const build = (runtime: WorkflowRuntime | undefined) => {
    const service = new TaskService({
      store: world.store,
      files,
      runtime,
      settings: () => h.settings,
      validate: () => ({}),
      createTask: async ({ name, originScenarioId }) => {
        const base = taskBaseIdOf(name);
        let id = base;
        for (let n = 2; (await world.store.scenarios.get(id)) !== undefined; n += 1) {
          id = `${base}-${String(n)}`;
        }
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
      ...extra,
    });
    services.push(service);
    return service;
  };
  const make = (): { code: FakeCode; runtime: WorkflowRuntime } => {
    const code = new FakeCode(files);
    const runtime = makeRuntime(world, { steps: [...GENERIC_STEP_RUNNERS, code] });
    runtimes.push(runtime);
    return { code, runtime };
  };
  const first = make();
  const h: Harness = {
    world,
    files,
    code: first.code,
    dir,
    settings: { ...DEFAULT_TASK_SETTINGS, rehearsal: 'off' },
    runtime: first.runtime,
    service: undefined as unknown as TaskService,
    restart: () => {
      const next = make();
      const service = build(next.runtime);
      return Promise.resolve({ service, runtime: next.runtime, code: next.code });
    },
  };
  h.service = build(first.runtime);
  return h;
}

/** Promotes the chat to a task with a first definition and confirms it; returns the task id. */
async function makeTask(h: Harness, nodes: readonly string[] = ['write'], name = 'Weekly') {
  const taskId = taskBaseIdOf(name);
  const draft = await h.service.promote({
    originScenarioId: CHAT,
    name,
    definition: definitionOf(taskId, '1.0.0', nodes) as never,
  });
  const done = await h.service.confirm(draft.draftId);
  expect(done.taskId).toBe(taskId);
  publishVersion(h, definitionOf(taskId, '1.0.0', nodes));
  return taskId;
}

/** Makes a workflow loadable by the runtime of the harness (a resume reads it back). */
function publishVersion(h: Harness, definition: Record<string, unknown>): void {
  publish(h.world, definition.workflow as { id: string; version: string });
  h.world.definitions.set(
    `${(definition.workflow as { id: string }).id}@${(definition.workflow as { version: string }).version}`,
    definition.workflow,
  );
}

async function eventTypes(world: World): Promise<string[]> {
  const all: readonly EventEnvelope[] = await world.store.events.readFrom(0, 10_000);
  return all.map((event) => event.type).filter((type) => type.startsWith('task.'));
}

async function failureOf(work: Promise<unknown>): Promise<ToolFailure> {
  try {
    await work;
  } catch (error) {
    if (error instanceof ToolFailure) return error;
    throw error;
  }
  throw new Error('it did not refuse');
}

/** Runs a task to its end and writes its record. */
async function runToEnd(h: Harness, taskId: string, inputs?: Record<string, unknown>) {
  const started = await h.service.run({ taskId, ...(inputs === undefined ? {} : { inputs }) });
  await h.runtime.idle();
  const record = await h.service.settle(taskId, started.n);
  return { started, record };
}

describe('the drafts: nothing is saved before the Producer confirms', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await harness();
  });

  it('a promotion makes no task and saves nothing until it is confirmed', async () => {
    const draft = await h.service.promote({
      originScenarioId: CHAT,
      name: 'Weekly',
      summary: 'every Monday',
      definition: definitionOf('x', '1.0.0') as never,
    });
    expect(draft).toMatchObject({
      kind: 'promotion',
      taskId: 'task-weekly',
      version: '1.0.0',
      name: 'Weekly',
      artifactPath: ARTIFACT,
    });
    expect(await h.world.store.scenarios.get('task-weekly')).toBeUndefined();
    expect(await h.files.versions('task-weekly')).toEqual([]);
    expect((await h.service.listDrafts()).map((d) => d.draftId)).toEqual([draft.draftId]);
    expect(await eventTypes(h.world)).toEqual(['task.draft.proposed']);
  });

  it('confirming a promotion makes the task and saves the first version', async () => {
    const draft = await h.service.promote({
      originScenarioId: CHAT,
      name: 'Weekly',
      definition: definitionOf('x', '1.0.0') as never,
    });
    const confirmed = await h.service.confirm(draft.draftId);
    expect(confirmed).toEqual({ kind: 'promotion', taskId: 'task-weekly', version: '1.0.0' });
    const task = await h.world.store.scenarios.get('task-weekly');
    expect(task).toMatchObject({ kind: 'task', originScenarioId: CHAT });
    expect(await h.files.versions('task-weekly')).toEqual(['1.0.0']);
    // The id of the workflow is the id of the task, whatever the chat wrote.
    expect(await h.files.readVersion('task-weekly', '1.0.0')).toMatchObject({
      workflow: { id: 'task-weekly' },
    });
    expect((await h.world.store.decisions.get(draft.draftId))?.state).toBe('decided');
    expect(await h.service.listDrafts()).toEqual([]);
    expect(await eventTypes(h.world)).toEqual([
      'task.draft.proposed',
      'task.definition.saved',
      'task.promotion.confirmed',
    ]);
  });

  it('a cancelled promotion leaves nothing, and cannot be confirmed afterwards', async () => {
    const draft = await h.service.promote({ originScenarioId: CHAT, name: 'Weekly' });
    await h.service.cancel(draft.draftId);
    expect(await h.world.store.scenarios.get('task-weekly')).toBeUndefined();
    expect((await h.world.store.decisions.get(draft.draftId))?.state).toBe('cancelled');
    expect((await failureOf(h.service.confirm(draft.draftId))).code).toBe('conflict');
    expect(await eventTypes(h.world)).toEqual(['task.draft.proposed', 'task.draft.cancelled']);
  });

  it('a promotion without a definition makes a task with no version, and a name taken gets -2', async () => {
    const first = await h.service.promote({ originScenarioId: CHAT, name: 'Weekly' });
    expect(first.version).toBeUndefined();
    await h.service.confirm(first.draftId);
    expect(await h.files.versions('task-weekly')).toEqual([]);
    const second = await h.service.promote({ originScenarioId: CHAT, name: 'Weekly' });
    expect(second.taskId).toBe('task-weekly-2');
    expect((await h.service.confirm(second.draftId)).taskId).toBe('task-weekly-2');
  });

  it('refuses to promote what is not a chat, and a chat that is not there', async () => {
    const taskId = await makeTask(h);
    expect(
      (await failureOf(h.service.promote({ originScenarioId: taskId, name: 'Other' }))).code,
    ).toBe('invalid_input');
    expect(
      (await failureOf(h.service.promote({ originScenarioId: 'nope', name: 'Other' }))).code,
    ).toBe('not_found');
  });

  it('a definition is saved as the new version only when confirmed, and must go up', async () => {
    const taskId = await makeTask(h);
    const draft = await h.service.define({
      taskId,
      definition: definitionOf(taskId, '1.1.0'),
    });
    expect(draft).toMatchObject({ kind: 'definition', taskId, version: '1.1.0' });
    expect(await h.files.versions(taskId)).toEqual(['1.0.0']);
    await h.service.confirm(draft.draftId);
    expect(await h.files.versions(taskId)).toEqual(['1.0.0', '1.1.0']);

    const same = await failureOf(
      h.service.define({ taskId, definition: definitionOf(taskId, '1.1.0') }),
    );
    expect(same.code).toBe('version_not_newer');
    const older = await failureOf(
      h.service.define({ taskId, definition: definitionOf(taskId, '0.9.0') }),
    );
    expect(older.code).toBe('version_not_newer');
  });

  it('refuses an invalid definition and a task that does not exist', async () => {
    const taskId = await makeTask(h);
    const broken = definitionOf(taskId, '1.1.0');
    (broken.workflow as { edges: string[] }).edges = ['write -> nowhere'];
    expect((await failureOf(h.service.define({ taskId, definition: broken }))).code).toBe(
      'invalid_definition',
    );
    expect(
      (
        await failureOf(
          h.service.define({ taskId, definition: definitionOf('task-other', '2.0.0') }),
        )
      ).code,
    ).toBe('invalid_definition');
    expect(
      (
        await failureOf(
          h.service.define({ taskId: 'task-none', definition: definitionOf('task-none', '1.0.0') }),
        )
      ).code,
    ).toBe('not_found');
    expect(await h.service.listDrafts()).toEqual([]);
  });

  it('checks the definition again at the confirmation: a version taken in between refuses it', async () => {
    const taskId = await makeTask(h);
    const first = await h.service.define({ taskId, definition: definitionOf(taskId, '1.1.0') });
    const second = await h.service.define({ taskId, definition: definitionOf(taskId, '1.1.0') });
    await h.service.confirm(first.draftId);
    expect((await failureOf(h.service.confirm(second.draftId))).code).toBe('version_not_newer');
    // A refusal leaves the draft waiting for the Producer.
    expect((await h.world.store.decisions.get(second.draftId))?.state).toBe('pending');
  });
});

describe('the rehearsal of task.define', () => {
  const finished: TaskRehearse = () => Promise.resolve({ ok: true, status: 'done', steps: 2 });
  const broken: TaskRehearse = () => Promise.resolve({ ok: false, detail: 'the fake agent fell' });

  it('advisory: the draft goes along with the result, even a failed one', async () => {
    const h = await harness({ rehearse: broken });
    h.settings = { ...h.settings, rehearsal: 'advisory' };
    const draft = await h.service.promote({
      originScenarioId: CHAT,
      name: 'Weekly',
      definition: definitionOf('x', '1.0.0') as never,
    });
    expect(draft.rehearsal).toEqual({ status: 'failed', steps: 0, detail: 'the fake agent fell' });
    expect(await eventTypes(h.world)).toContain('task.rehearsal.finished');
  });

  it('required: a rehearsal that does not finish refuses the draft', async () => {
    const h = await harness({ rehearse: broken });
    h.settings = { ...h.settings, rehearsal: 'required' };
    const refused = await failureOf(
      h.service.promote({
        originScenarioId: CHAT,
        name: 'Weekly',
        definition: definitionOf('x', '1.0.0') as never,
      }),
    );
    expect(refused.code).toBe('rehearsal_failed');
    expect(await h.service.listDrafts()).toEqual([]);
  });

  it('required: a rehearsal that finishes lets the draft through, with its steps', async () => {
    const h = await harness({ rehearse: finished });
    h.settings = { ...h.settings, rehearsal: 'required' };
    const draft = await h.service.promote({
      originScenarioId: CHAT,
      name: 'Weekly',
      definition: definitionOf('x', '1.0.0') as never,
    });
    expect(draft.rehearsal).toEqual({ status: 'done', steps: 2 });
  });

  it('required with nothing to rehearse with refuses; off does not rehearse at all', async () => {
    const h = await harness();
    h.settings = { ...h.settings, rehearsal: 'required' };
    const input = {
      originScenarioId: CHAT,
      name: 'Weekly',
      definition: definitionOf('x', '1.0.0') as never,
    };
    expect((await failureOf(h.service.promote(input))).code).toBe('rehearsal_failed');
    h.settings = { ...h.settings, rehearsal: 'off' };
    expect((await h.service.promote(input)).rehearsal).toBeNull();
  });
});

describe('the runs: a folder per run, a workflow of the engine', () => {
  it('each run gets its folder, its record and its artifact', async () => {
    const h = await harness();
    const taskId = await makeTask(h);
    const one = await runToEnd(h, taskId);
    const two = await runToEnd(h, taskId);
    expect([one.started.n, two.started.n]).toEqual([1, 2]);
    expect(one.started.runId).toBe(taskRunIdOf(taskId, 1));
    expect(one.started.folder).toBe(join(h.dir, taskId, 'runs', '1'));
    expect(one.record).toMatchObject({
      status: 'done',
      n: 1,
      version: '1.0.0',
      compacted: 'whole',
    });
    expect(one.record?.artifact?.path).toBe(ARTIFACT);
    expect(await readFile(join(h.dir, taskId, 'runs', '2', ARTIFACT), 'utf8')).toContain(
      taskRunIdOf(taskId, 2),
    );
    expect((await h.files.listRuns(taskId)).map((r) => r.n)).toEqual([1, 2]);
    // The run is a play of the engine, with the need that tells it from another workflow.
    expect(await h.world.store.plays.get(taskRunIdOf(taskId, 1))).toMatchObject({
      scenarioId: taskId,
      need: `task:${taskId}`,
      flowId: taskId,
      state: 'done',
    });
    expect(await eventTypes(h.world)).toEqual(
      expect.arrayContaining(['task.run.started', 'task.run.finished']),
    );
  });

  it('a number is never given twice, not even after its folder is gone', async () => {
    const h = await harness();
    const taskId = await makeTask(h);
    await runToEnd(h, taskId);
    await rm(join(h.dir, taskId, 'runs', '1'), { recursive: true });
    expect((await runToEnd(h, taskId)).started.n).toBe(2);
  });

  it('runs the newest version, or the one asked for', async () => {
    const h = await harness();
    const taskId = await makeTask(h);
    const next = definitionOf(taskId, '1.1.0');
    await h.service.confirm((await h.service.define({ taskId, definition: next })).draftId);
    publishVersion(h, next);
    expect((await runToEnd(h, taskId)).record?.version).toBe('1.1.0');
    const old = await h.service.run({ taskId, version: '1.0.0' });
    await h.runtime.idle();
    expect((await h.service.settle(taskId, old.n))?.version).toBe('1.0.0');
  });

  it('a run with no artifact written is done, with an event that says it is missing', async () => {
    const h = await harness();
    const taskId = await makeTask(h);
    h.code.noArtifact = true;
    const { record } = await runToEnd(h, taskId);
    expect(record).toMatchObject({ status: 'done', artifact: null });
    expect(await eventTypes(h.world)).toContain('task.run.artifact_missing');
  });

  it('a failed step ends the run failed, and the record says why', async () => {
    const h = await harness();
    const taskId = await makeTask(h);
    h.code.failAt = 'write';
    const { record } = await runToEnd(h, taskId);
    expect(record?.status).toBe('failed');
    expect(record?.finishedAt).not.toBeNull();
    const finished = (await h.world.store.events.readFrom(0, 1000)).find(
      (event) => event.type === 'task.run.finished',
    );
    expect(finished?.payload).toMatchObject({ status: 'failed', artifact: false });
  });

  it('settle leaves an open run alone and a settled one as it is', async () => {
    const h = await harness();
    const taskId = await makeTask(h);
    h.code.block = 'write';
    const started = await h.service.run({ taskId });
    expect((await h.service.settle(taskId, started.n))?.status).toBe('running');
    expect(await h.service.cancelRun(taskId, started.n)).toBe(true);
    const record = await h.files.readRun(taskId, started.n);
    expect(record?.status).toBe('cancelled');
    const before = (await eventTypes(h.world)).filter((t) => t === 'task.run.finished').length;
    await h.service.settle(taskId, started.n);
    expect((await eventTypes(h.world)).filter((t) => t === 'task.run.finished')).toHaveLength(
      before,
    );
    expect(await h.service.cancelRun(taskId, started.n)).toBe(false);
  });

  it('the inputs are checked against the workflow, and the refusal is an event', async () => {
    const h = await harness();
    const taskId = await makeTask(h, ['write']);
    const withInput = definitionOf(taskId, '1.1.0', ['write'], {
      inputs: { week: { type: 'number', default: 1 } },
    });
    await h.service.confirm((await h.service.define({ taskId, definition: withInput })).draftId);
    publishVersion(h, withInput);
    const refused = await failureOf(h.service.run({ taskId, inputs: { week: 'soon' } }));
    expect(refused.code).toBe('invalid_input');
    expect(await h.files.listRuns(taskId)).toEqual([]);
    expect(await eventTypes(h.world)).toContain('task.run.refused');
    const ok = await runToEnd(h, taskId, { week: 7 });
    expect(ok.record?.inputs).toEqual({ week: 7 });
  });

  it('refuses a task with no definition, a task that is not there and an engine that is not there', async () => {
    const h = await harness();
    const bare = await h.service.promote({ originScenarioId: CHAT, name: 'Bare' });
    await h.service.confirm(bare.draftId);
    expect((await failureOf(h.service.run({ taskId: 'task-bare' }))).code).toBe('no_definition');
    expect((await failureOf(h.service.run({ taskId: 'task-nope' }))).code).toBe('not_found');
    expect((await failureOf(h.service.run({ taskId: CHAT }))).code).toBe('not_found');
    const none = await harness({ runtime: undefined });
    const taskId = await makeTask(none);
    expect((await failureOf(none.service.run({ taskId }))).code).toBe('unavailable');
    const reasons = (await h.world.store.events.readFrom(0, 1000))
      .filter((event) => event.type === 'task.run.refused')
      .map((event) => event.payload.reason);
    expect(reasons).toEqual(['no_definition', 'no_definition', 'no_definition']);
  });
});

describe('resume: a run goes on from its last finished step', () => {
  it('a restart runs only the steps that did not finish', async () => {
    const h = await harness();
    const taskId = await makeTask(h, ['first', 'second']);
    h.code.block = 'second';
    const started = await h.service.run({ taskId });
    await waitFor(() => h.code.ran.includes(`${started.runId}:second`));
    await h.runtime.stop();
    h.service.stop();
    expect((await h.files.readRun(taskId, started.n))?.status).toBe('running');
    expect(await h.world.store.plays.get(started.runId)).toMatchObject({ finishedAt: null });

    const after = await h.restart();
    expect(await after.service.reconcile()).toEqual([started.runId]);
    await after.runtime.idle();
    const record = await after.service.settle(taskId, started.n);
    expect(record).toMatchObject({ status: 'done' });
    expect(record?.artifact?.path).toBe(ARTIFACT);
    // `first` ran once, in the first process; `second` ran in both.
    expect(h.code.ran.filter((r) => r.endsWith(':first'))).toHaveLength(1);
    expect(after.code.ran).toEqual([`${started.runId}:second`]);
  });

  it('reconcile settles a run whose play ended while the daemon was down', async () => {
    const h = await harness();
    const taskId = await makeTask(h);
    const started = await h.service.run({ taskId });
    await h.runtime.idle();
    // The daemon went down before it wrote the record.
    const after = await h.restart();
    expect(await after.service.reconcile()).toEqual([]);
    expect((await h.files.readRun(taskId, started.n))?.status).toBe('done');
  });

  it('reconcile closes a run whose play was never made, failed and not_started', async () => {
    const h = await harness();
    const taskId = await makeTask(h);
    const n = await h.files.allocateRun(taskId);
    await h.files.writeRun({
      n,
      runId: taskRunIdOf(taskId, n),
      taskId,
      version: '1.0.0',
      status: 'running',
      inputs: {},
      startedAt: 1,
      finishedAt: null,
      artifact: null,
      compacted: 'whole',
    });
    expect(await h.service.reconcile()).toEqual([]);
    expect(await h.files.readRun(taskId, n)).toMatchObject({
      status: 'failed',
      reason: 'not_started',
    });
  });
});

describe('retention', () => {
  it('definition_versions all keeps every version', async () => {
    const h = await harness();
    const taskId = await makeTask(h);
    for (const version of ['1.1.0', '1.2.0', '1.3.0']) {
      await h.service.confirm(
        (await h.service.define({ taskId, definition: definitionOf(taskId, version) })).draftId,
      );
    }
    expect(await h.files.versions(taskId)).toEqual(['1.0.0', '1.1.0', '1.2.0', '1.3.0']);
    expect(await eventTypes(h.world)).not.toContain('task.definition.pruned');
  });

  it('definition_versions last_n lets the older ones go and tells it', async () => {
    const h = await harness();
    h.settings = {
      ...h.settings,
      definitionVersions: { mode: 'last_n', keep: 2 },
    };
    const taskId = await makeTask(h);
    for (const version of ['1.1.0', '1.2.0', '1.3.0']) {
      await h.service.confirm(
        (await h.service.define({ taskId, definition: definitionOf(taskId, version) })).draftId,
      );
    }
    expect(await h.files.versions(taskId)).toEqual(['1.2.0', '1.3.0']);
    const pruned = (await h.world.store.events.readFrom(0, 1000)).filter(
      (event) => event.type === 'task.definition.pruned',
    );
    expect(pruned.flatMap((event) => event.payload.versions as string[])).toEqual([
      '1.0.0',
      '1.1.0',
    ]);
  });

  it('last_n never takes a version an open run is using', async () => {
    const h = await harness();
    h.settings = { ...h.settings, definitionVersions: { mode: 'last_n', keep: 1 } };
    const taskId = await makeTask(h);
    h.code.block = 'write';
    await h.service.run({ taskId });
    for (const version of ['1.1.0', '1.2.0']) {
      await h.service.confirm(
        (await h.service.define({ taskId, definition: definitionOf(taskId, version) })).draftId,
      );
    }
    expect(await h.files.versions(taskId)).toEqual(['1.0.0', '1.2.0']);
  });

  it.each([
    ['artifact_and_record', ['run.json', ARTIFACT], 'artifact_and_record'],
    ['record_only', ['run.json'], 'record_only'],
  ] as const)(
    'runs: the ones past keep_full become %s, the newest stay whole',
    async (older, left, compacted) => {
      const h = await harness();
      h.settings = { ...h.settings, runs: { ...h.settings.runs, keepFull: 1, older } };
      const taskId = await makeTask(h);
      for (let i = 0; i < 3; i += 1) await runToEnd(h, taskId);
      const records = await h.files.listRuns(taskId);
      expect(records.map((r) => [r.n, r.compacted])).toEqual([
        [1, compacted],
        [2, compacted],
        [3, 'whole'],
      ]);
      // Only what the mode keeps stays in an old run.
      expect((await readdir(join(h.dir, taskId, 'runs', '1'))).sort()).toEqual([...left].sort());
      expect((await readdir(join(h.dir, taskId, 'runs', '3'))).sort()).toEqual(
        ['run.json', ARTIFACT].sort(),
      );
      expect(await eventTypes(h.world)).toContain('task.run.pruned');
    },
  );

  it('runs: older delete removes the folder of the old ones', async () => {
    const h = await harness();
    h.settings = { ...h.settings, runs: { ...h.settings.runs, keepFull: 2, older: 'delete' } };
    const taskId = await makeTask(h);
    for (let i = 0; i < 4; i += 1) await runToEnd(h, taskId);
    expect((await h.files.listRuns(taskId)).map((r) => r.n)).toEqual([3, 4]);
    expect((await readdir(join(h.dir, taskId, 'runs'))).sort()).toEqual(['.last', '3', '4']);
  });

  it('runs: the default keeps thirty whole', () => {
    expect(DEFAULT_TASK_SETTINGS.runs.keepFull).toBe(30);
    expect(DEFAULT_TASK_SETTINGS.definitionVersions.mode).toBe('all');
  });

  it('keeps the files a script left in a run that stays whole', async () => {
    const h = await harness();
    const taskId = await makeTask(h);
    const started = await h.service.run({ taskId });
    await h.runtime.idle();
    await mkdir(join(started.folder, 'notes'), { recursive: true });
    await writeFile(join(started.folder, 'notes', 'log.txt'), 'x');
    await h.service.settle(taskId, started.n);
    expect(await readdir(join(started.folder, 'notes'))).toEqual(['log.txt']);
  });
});

// ---- Phase 9b, P14: a failed `code` step is the judgment point `task_step_failed` ----

interface FakeDirector {
  readonly woken: { readonly scenarioId: string; readonly text: string }[];
  /** Makes the next wakes fail (a Director whose session cannot be opened). */
  failing: boolean;
  readonly port: NonNullable<TaskServiceOptions['director']>;
}

function fakeDirector(): FakeDirector {
  const director: FakeDirector = {
    woken: [],
    failing: false,
    port: {
      wake: (input) => {
        if (director.failing) return Promise.reject(new Error('no session'));
        director.woken.push(input);
        return Promise.resolve();
      },
    },
  };
  return director;
}

async function eventsOf(world: World, type: string) {
  return (await world.store.events.readFrom(0, 10_000)).filter((event) => event.type === type);
}

async function judgmentsOf(world: World, states: readonly ('pending' | 'decided' | 'cancelled')[]) {
  return await world.store.decisions.list({ kinds: [TASK_STEP_FAILED_KIND], states });
}

describe('a failed code step: the judgment point task_step_failed', () => {
  async function failing(extra: Partial<TaskServiceOptions> = {}) {
    const director = fakeDirector();
    const h = await harness({ director: director.port, ...extra });
    const taskId = await makeTask(h);
    h.code.failAt = 'write';
    return { h, taskId, director };
  }

  it('opens the decision, wakes the Director and writes the failure in the record', async () => {
    const { h, taskId, director } = await failing();
    const { record } = await runToEnd(h, taskId, {});
    expect(record).toMatchObject({
      status: 'failed',
      failure: { node: 'write', reason: 'code_exit_nonzero' },
    });
    const [decision, ...rest] = await judgmentsOf(h.world, ['pending']);
    expect(rest).toEqual([]);
    expect(decision).toMatchObject({
      id: `${record?.runId ?? ''}:judge:task_step_failed`,
      scenarioId: taskId,
      playId: null,
      kind: TASK_STEP_FAILED_KIND,
      input: {
        taskId,
        runId: record?.runId,
        n: 1,
        version: '1.0.0',
        node: 'write',
        reason: 'code_exit_nonzero',
        streak: 1,
        retriesLeft: 2,
        maxRetries: 2,
        nodeDefinition: { step: 'code' },
      },
    });
    expect(director.woken).toHaveLength(1);
    expect(director.woken[0]?.scenarioId).toBe(taskId);
    expect(director.woken[0]?.text).toContain(decision?.id ?? 'no decision');
    const [event] = await eventsOf(h.world, 'task.step.failed');
    expect(event?.payload).toMatchObject({
      taskId,
      node: 'write',
      reason: 'code_exit_nonzero',
      streak: 1,
      outcome: 'director_woken',
      decisionId: decision?.id,
    });
    // The record is written once, so a second settle neither wakes nor opens another.
    await h.service.settle(taskId, 1);
    expect(director.woken).toHaveLength(1);
    expect(await judgmentsOf(h.world, ['pending'])).toHaveLength(1);
  });

  it('a run that does not fail wakes nobody', async () => {
    const director = fakeDirector();
    const h = await harness({ director: director.port });
    const taskId = await makeTask(h);
    await runToEnd(h, taskId);
    expect(director.woken).toEqual([]);
    expect(await eventsOf(h.world, 'task.step.failed')).toEqual([]);
  });

  it('wake_after: below the streak only the event, at the streak the Director is woken', async () => {
    const { h, taskId, director } = await failing();
    h.settings = { ...h.settings, stepFailed: { ...h.settings.stepFailed, wakeAfter: 2 } };
    await runToEnd(h, taskId);
    expect(director.woken).toEqual([]);
    expect(await judgmentsOf(h.world, ['pending'])).toEqual([]);
    expect((await eventsOf(h.world, 'task.step.failed')).map((e) => e.payload)).toMatchObject([
      { streak: 1, outcome: 'below_threshold' },
    ]);
    await runToEnd(h, taskId);
    expect(director.woken).toHaveLength(1);
    const [decision] = await judgmentsOf(h.world, ['pending']);
    expect(decision?.input).toMatchObject({ n: 2, streak: 2 });
  });

  it('a run that did not fail at the node breaks the streak', async () => {
    const { h, taskId, director } = await failing();
    h.settings = { ...h.settings, stepFailed: { ...h.settings.stepFailed, wakeAfter: 2 } };
    await runToEnd(h, taskId);
    h.code.failAt = undefined;
    await runToEnd(h, taskId);
    h.code.failAt = 'write';
    await runToEnd(h, taskId);
    expect(director.woken).toEqual([]);
    expect((await eventsOf(h.world, 'task.step.failed')).map((e) => e.payload)).toMatchObject([
      { n: 1, streak: 1, outcome: 'below_threshold' },
      { n: 3, streak: 1, outcome: 'below_threshold' },
    ]);
  });

  it('mode record_only: the event and nothing else', async () => {
    const { h, taskId, director } = await failing();
    h.settings = { ...h.settings, stepFailed: { ...h.settings.stepFailed, mode: 'record_only' } };
    await runToEnd(h, taskId);
    expect(director.woken).toEqual([]);
    expect(await judgmentsOf(h.world, ['pending'])).toEqual([]);
    expect((await eventsOf(h.world, 'task.step.failed')).map((e) => e.payload)).toMatchObject([
      { outcome: 'record_only' },
    ]);
  });

  it('without a way to wake the Director, the failure is an event and no decision opens', async () => {
    const h = await harness();
    const taskId = await makeTask(h);
    h.code.failAt = 'write';
    await runToEnd(h, taskId);
    expect(await judgmentsOf(h.world, ['pending'])).toEqual([]);
    expect((await eventsOf(h.world, 'task.step.failed')).map((e) => e.payload)).toMatchObject([
      { outcome: 'director_unavailable' },
    ]);
  });

  it('a Director that cannot be woken leaves the decision open, and the next start tells it again', async () => {
    const { h, taskId, director } = await failing();
    director.failing = true;
    await runToEnd(h, taskId);
    expect(await judgmentsOf(h.world, ['pending'])).toHaveLength(1);
    expect((await eventsOf(h.world, 'task.step.failed')).map((e) => e.payload)).toMatchObject([
      { outcome: 'director_unavailable' },
    ]);
    director.failing = false;
    await h.service.reconcile();
    await waitFor(() => director.woken.length === 1);
    expect(director.woken[0]?.text).toContain('#ot-task-step-failed');
  });

  it('a new failure cancels the decision of the older one that still waits', async () => {
    const { h, taskId } = await failing();
    await runToEnd(h, taskId);
    await runToEnd(h, taskId);
    const pending = await judgmentsOf(h.world, ['pending']);
    expect(pending.map((d) => d.input.n)).toEqual([2]);
    expect((await judgmentsOf(h.world, ['cancelled'])).map((d) => d.input.n)).toEqual([1]);
  });

  describe('the answers', () => {
    async function judged() {
      const world = await failing();
      await runToEnd(world.h, world.taskId, {});
      const [decision] = await judgmentsOf(world.h.world, ['pending']);
      if (decision === undefined) throw new Error('no decision');
      return { ...world, decision };
    }

    it('retry: a new run with the same inputs, and the decision is settled', async () => {
      const { h, taskId, decision } = await judged();
      const result = await h.service.answerStepFailed(decision, { action: 'retry' });
      expect(result).toMatchObject({ ok: true, outcome: 'run_started', n: 2 });
      const settled = await h.world.store.decisions.get(decision.id);
      expect(settled).toMatchObject({
        state: 'decided',
        decidedBy: 'director',
        answer: { action: 'retry' },
      });
      expect((await h.files.readRun(taskId, 2))?.status).toBe('running');
      expect((await eventsOf(h.world, 'task.step.judged')).map((e) => e.payload)).toMatchObject([
        { decisionId: decision.id, action: 'retry', outcome: 'run_started', runN: 2 },
      ]);
    });

    it('retry: no more than tasks.step_failed.max_retries for one streak of failures', async () => {
      const { h, taskId } = await failing();
      h.settings = { ...h.settings, stepFailed: { ...h.settings.stepFailed, maxRetries: 1 } };
      await runToEnd(h, taskId);
      const [first] = await judgmentsOf(h.world, ['pending']);
      if (first === undefined) throw new Error('no decision');
      await h.service.answerStepFailed(first, { action: 'retry' });
      await h.runtime.idle();
      await h.service.settle(taskId, 2);
      const [second] = await judgmentsOf(h.world, ['pending']);
      if (second === undefined) throw new Error('no second decision');
      expect(second.input).toMatchObject({ n: 2, streak: 2, retriesLeft: 0 });
      const refused = await failureOf(h.service.answerStepFailed(second, { action: 'retry' }));
      expect(refused.code).toBe('retry_limit');
      expect((await h.world.store.decisions.get(second.id))?.state).toBe('pending');
      expect(await h.files.readRun(taskId, 3)).toBeUndefined();
      expect((await eventsOf(h.world, 'task.step.judged')).map((e) => e.payload)).toMatchObject([
        { outcome: 'run_started' },
        { outcome: 'refused', action: 'retry' },
      ]);
    });

    it('retry: a run that went through starts the count over', async () => {
      const { h, taskId } = await failing();
      h.settings = { ...h.settings, stepFailed: { ...h.settings.stepFailed, maxRetries: 1 } };
      await runToEnd(h, taskId);
      const [first] = await judgmentsOf(h.world, ['pending']);
      if (first === undefined) throw new Error('no decision');
      await h.service.answerStepFailed(first, { action: 'retry' });
      await h.runtime.idle();
      await h.service.settle(taskId, 2);
      h.code.failAt = undefined;
      await runToEnd(h, taskId);
      h.code.failAt = 'write';
      await runToEnd(h, taskId);
      const [latest] = await judgmentsOf(h.world, ['pending']);
      expect(latest?.input).toMatchObject({ n: 4, streak: 1, retriesLeft: 1 });
    });

    it('fix_definition: runs define over the definition and leaves a draft for the Producer', async () => {
      const { h, taskId, decision } = await judged();
      const result = await h.service.answerStepFailed(decision, {
        action: 'fix_definition',
        definition: definitionOf(taskId, '1.0.1') as never,
      });
      expect(result).toMatchObject({ ok: true, outcome: 'draft_opened' });
      const [draft] = await h.service.listDrafts();
      expect(draft).toMatchObject({ taskId, version: '1.0.1' });
      expect(result.draftId).toBe(draft?.draftId);
      expect(await h.files.versions(taskId)).toEqual(['1.0.0']);
      expect((await h.world.store.decisions.get(decision.id))?.state).toBe('decided');
      expect((await eventsOf(h.world, 'task.step.judged')).map((e) => e.payload)).toMatchObject([
        { action: 'fix_definition', outcome: 'draft_opened', draftId: draft?.draftId },
      ]);
    });

    it('fix_definition: a definition that is not valid or not newer is refused, and the decision stays', async () => {
      const { h, taskId, decision } = await judged();
      const same = await failureOf(
        h.service.answerStepFailed(decision, {
          action: 'fix_definition',
          definition: definitionOf(taskId, '1.0.0') as never,
        }),
      );
      expect(same.code).toBe('version_not_newer');
      const broken = await failureOf(
        h.service.answerStepFailed(decision, {
          action: 'fix_definition',
          definition: { workflow: { id: taskId } },
        }),
      );
      expect(broken.code).toBe('invalid_definition');
      const missing = await failureOf(
        h.service.answerStepFailed(decision, { action: 'fix_definition' }),
      );
      expect(missing.code).toBe('invalid_answer');
      expect((await h.world.store.decisions.get(decision.id))?.state).toBe('pending');
      expect(await h.service.listDrafts()).toEqual([]);
      const outcomes = (await eventsOf(h.world, 'task.step.judged')).map(
        (e) => (e.payload as { outcome: string }).outcome,
      );
      expect(outcomes).toEqual(['refused', 'refused', 'refused']);
    });

    it('stop: settles the decision and starts nothing', async () => {
      const { h, taskId, decision } = await judged();
      expect(await h.service.answerStepFailed(decision, { action: 'stop' })).toMatchObject({
        ok: true,
        outcome: 'stopped',
      });
      expect((await h.world.store.decisions.get(decision.id))?.state).toBe('decided');
      expect(await h.files.readRun(taskId, 2)).toBeUndefined();
      expect(await h.service.listDrafts()).toEqual([]);
    });

    it('skip: refused, the engine cannot jump over a step', async () => {
      const { h, decision } = await judged();
      const refused = await failureOf(h.service.answerStepFailed(decision, { action: 'skip' }));
      expect(refused.code).toBe('unsupported');
      expect((await h.world.store.decisions.get(decision.id))?.state).toBe('pending');
      expect((await eventsOf(h.world, 'task.step.judged')).map((e) => e.payload)).toMatchObject([
        { action: 'skip', outcome: 'refused' },
      ]);
    });

    it('refuses a decision that is not a failed step', async () => {
      const { h, decision } = await judged();
      const other = await h.world.store.decisions.create({
        id: 'other-1',
        scenarioId: decision.scenarioId,
        kind: 'judge.actor_timeout',
        input: {},
      });
      const refused = await failureOf(h.service.answerStepFailed(other, { action: 'stop' }));
      expect(refused.code).toBe('unsupported');
    });
  });
});

async function waitFor(condition: () => boolean, ms = 3000): Promise<void> {
  const until = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > until) throw new Error('waited too long');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
