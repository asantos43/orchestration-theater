// SPDX-License-Identifier: MPL-2.0
import { randomUUID } from 'node:crypto';
import {
  type Clock,
  type DecisionRecord,
  type JsonObject,
  type JsonValue,
  type ScenarioRecord,
  type Store,
} from '@otheater/core';
import {
  buildDaemonEvent,
  TASK_DRAFT_KINDS,
  TASK_REHEARSAL_STATUSES,
  type DaemonEventPayloads,
  type DaemonEventType,
  TASK_RUN_REFUSALS,
} from '@otheater/protocol';
import {
  isNewerVersion,
  isTaskId,
  validateTaskDefinition,
  type ValidateOptions,
} from '@otheater/workflows';
import { z } from 'zod';
import type { Logger } from '../logger.js';
import { ToolFailure } from '../mcp/handlers.js';
import { resolveRunInputs, type WorkflowRuntime } from '../workflows/runtime.js';
import type { TaskRunRecord } from './records.js';
import type { TaskSettings } from './settings.js';
import type { TaskStore } from './store.js';

/** The kinds of the pending rows of `decisions` the tasks use (what the Producer has to confirm). */
export const TASK_DEFINITION_DRAFT_KIND = 'task_definition_draft';
export const TASK_PROMOTION_DRAFT_KIND = 'task_promotion_draft';

/** The run id on the engine: `run-<task id>-<n>`. */
export function taskRunIdOf(taskId: string, n: number): string {
  return `run-${taskId}-${String(n)}`;
}

/**
 * The folder of the run an engine run id names (`run-<task id>-<n>`), when the run is of that task;
 * none for a run of another workflow. The `code` step hands it to the script (`OT_RUN_DIR`).
 */
export function taskRunFolderOf(
  files: Pick<TaskStore, 'runFolder'>,
  scenarioId: string,
  runId: string,
): string | undefined {
  const prefix = `run-${scenarioId}-`;
  if (!isTaskId(scenarioId) || !runId.startsWith(prefix)) return undefined;
  const digits = runId.slice(prefix.length);
  if (!/^[1-9][0-9]*$/.test(digits)) return undefined;
  return files.runFolder(scenarioId, Number(digits));
}

/** The `need` of the play of a run: how the daemon tells a run of a task from another workflow. */
export const TASK_NEED_PREFIX = 'task:';

type TaskRunRefusalReason = (typeof TASK_RUN_REFUSALS)[number];

/** What a rehearsal of a definition came to (the simulation of the engine over the fake agent). */
export type RehearsalOutcome =
  | {
      readonly ok: true;
      readonly status: (typeof TASK_REHEARSAL_STATUSES)[number];
      readonly steps: number;
    }
  | { readonly ok: false; readonly detail: string };

/** Runs the workflow of a task over the fake agent; nothing it does leaves the simulation. */
export type TaskRehearse = (workflow: unknown) => Promise<RehearsalOutcome>;

const RehearsalViewSchema = z.strictObject({
  status: z.enum(TASK_REHEARSAL_STATUSES),
  steps: z.int().min(0),
  detail: z.string().max(500).optional(),
});
export type RehearsalView = z.infer<typeof RehearsalViewSchema>;

const JsonRecord = z.record(z.string(), z.json());

const DefinitionDraftSchema = z.strictObject({
  taskId: z.string().min(1),
  version: z.string().min(1),
  definition: JsonRecord,
  rehearsal: RehearsalViewSchema.nullable(),
});

const PromotionDraftSchema = z.strictObject({
  /** The id the task will have if nothing takes it before the Producer confirms. */
  taskId: z.string().min(1),
  name: z.string().min(1),
  summary: z.string().optional(),
  originScenarioId: z.string().min(1),
  definition: JsonRecord.optional(),
  version: z.string().min(1).optional(),
  rehearsal: RehearsalViewSchema.nullable(),
});

/** What the Producer sees of a draft before confirming it. */
export interface TaskDraftView {
  readonly draftId: string;
  readonly kind: (typeof TASK_DRAFT_KINDS)[number];
  /** The scenario the draft is filed under: the task, or the chat of a promotion. */
  readonly scenarioId: string;
  /** The task; for a promotion, the id it will have if nothing takes it first. */
  readonly taskId: string;
  readonly version: string | undefined;
  readonly name: string | undefined;
  readonly summary: string | undefined;
  readonly objective: string | undefined;
  readonly artifactPath: string | undefined;
  readonly rehearsal: RehearsalView | null;
  readonly createdAt: number;
}

export interface TaskRunStarted {
  readonly runId: string;
  readonly n: number;
  readonly taskId: string;
  readonly version: string;
  /** The folder of the run: where its artifact goes. */
  readonly folder: string;
}

export interface TaskServiceOptions {
  readonly store: Pick<Store, 'events' | 'decisions' | 'plays' | 'scenarios'>;
  readonly files: TaskStore;
  /** The engine of the tasks; absent (a daemon with no workflows) the runs are refused `unavailable`. */
  readonly runtime: Pick<WorkflowRuntime, 'start' | 'resume' | 'cancel'> | undefined;
  readonly settings: () => TaskSettings;
  /** `workflows.validateOptions()`: the step types and what else the validator needs. */
  readonly validate: () => ValidateOptions;
  /** Makes the scenario of a task (`ScenarioService.createTask`). */
  readonly createTask: (input: {
    readonly name: string;
    readonly originScenarioId: string;
  }) => Promise<{ readonly scenario: ScenarioRecord }>;
  /** The id a task named like this would get (before a name that is taken makes it `-2`). */
  readonly prospectiveId: (name: string) => string;
  /** The rehearsal of `task.define`; absent, `tasks.rehearsal` has nothing to run. */
  readonly rehearse?: TaskRehearse | undefined;
  readonly clock: Clock;
  readonly logger: Pick<Logger, 'warn'>;
  /**
   * Whether the service looks at its open runs by itself, every `tasks.runs.settle_poll`, to write
   * their records when they end. A test turns it off and calls `settle`. Default `true`.
   */
  readonly watch?: boolean | undefined;
}

function refuse(code: string, message: string, details: Record<string, unknown> = {}): never {
  throw new ToolFailure(code, message, details);
}

const asJson = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue;

/** The definition with the id of its workflow set (a promotion learns the id when it is confirmed). */
function stamped(definition: JsonObject, taskId: string): JsonObject {
  const workflow = definition.workflow;
  if (typeof workflow !== 'object' || workflow === null || Array.isArray(workflow)) {
    return definition;
  }
  return { ...definition, workflow: { ...workflow, id: taskId } };
}

/** The version a definition says it has (the `workflow.version`), when it says one. */
function versionOf(definition: JsonObject): string | undefined {
  const workflow = definition.workflow;
  if (typeof workflow !== 'object' || workflow === null || Array.isArray(workflow)) {
    return undefined;
  }
  const { version } = workflow;
  return typeof version === 'string' ? version : undefined;
}

/**
 * The tasks on the workflow engine (Phase 9b, P8; architecture 5.20, D1/N356). A task is a
 * scenario of the kind `task` with a folder: a versioned definition, and one folder per run.
 *
 * - `define` and `promote` never save: they leave a draft (a pending row of `decisions`, the same
 *   mechanism as the drafts of the orders) that the Producer confirms or cancels. The definition is
 *   saved, and the task made, only on `confirm`.
 * - Before a definition is shown it is validated, and `tasks.rehearsal` says whether it is also
 *   rehearsed: run by the engine over the fake agent, in a store that is thrown away. The result
 *   goes with the draft.
 * - `run` makes the folder of the run, writes its record and starts a workflow of the engine of
 *   Phase 11b with the id of the task. The engine resumes a run from its last finished step, so a
 *   task resumes too (`reconcile` takes the open ones up again at the start of the daemon). When the
 *   play ends, `settle` writes the record (status, artifact) and the retention runs.
 * - [proposta] Everything above; the architecture fixes the shape of the task, not these calls.
 */
export class TaskService {
  readonly #options: TaskServiceOptions;
  readonly #watching = new Map<string, NodeJS.Timeout>();
  #chain: Promise<unknown> = Promise.resolve();
  #stopped = false;

  constructor(options: TaskServiceOptions) {
    this.#options = options;
  }

  /** Stops looking at the open runs; what is saved stays as it is. */
  stop(): void {
    this.#stopped = true;
    for (const timer of this.#watching.values()) clearTimeout(timer);
    this.#watching.clear();
  }

  // ---- drafts ----

  /**
   * `task.define`: checks a definition for an existing task, rehearses it by `tasks.rehearsal` and
   * leaves a draft for the Producer. Nothing is saved.
   */
  async define(input: {
    readonly taskId: string;
    readonly definition: unknown;
    readonly playId?: string | undefined;
  }): Promise<TaskDraftView> {
    const task = await this.#task(input.taskId);
    const { definition, version } = await this.#checked(task.id, input.definition);
    const rehearsal = await this.#rehearse(task.id, version, definition, task.id);
    const draft = await this.#options.store.decisions.create({
      id: `draft-${randomUUID().slice(0, 12)}`,
      scenarioId: task.id,
      ...(input.playId === undefined ? {} : { playId: input.playId }),
      kind: TASK_DEFINITION_DRAFT_KIND,
      input: asJson({
        taskId: task.id,
        version,
        definition,
        rehearsal,
      }) as JsonObject,
    });
    await this.#emit(
      'task.draft.proposed',
      { draftId: draft.id, kind: 'definition', taskId: task.id, version },
      task.id,
    );
    return this.#view(draft);
  }

  /**
   * The Director proposes to make a task of a chat (the `promote` tool): a draft with the name, what
   * it is for and, when it comes along, the first definition (already checked and rehearsed). The
   * task does not exist until the Producer confirms.
   */
  async promote(input: {
    readonly originScenarioId: string;
    readonly name: string;
    readonly summary?: string | undefined;
    readonly definition?: JsonObject | undefined;
    readonly playId?: string | undefined;
  }): Promise<TaskDraftView> {
    const { store } = this.#options;
    const origin = await store.scenarios.get(input.originScenarioId);
    if (origin === undefined) {
      refuse('not_found', `There is no scenario ${input.originScenarioId}.`);
    }
    if (origin.kind !== 'chat') {
      refuse('invalid_input', 'Only a chat can be promoted to a task.', { kind: origin.kind });
    }
    const name = input.name.trim();
    if (name === '') refuse('invalid_input', 'A task needs a name.');
    // The id the task will get: a name that is taken gets `-2`, `-3`... (as `createTask` does).
    const base = this.#options.prospectiveId(name);
    let taskId = base;
    for (let n = 2; (await store.scenarios.get(taskId)) !== undefined; n += 1) {
      if (n > 99) refuse('conflict', `Too many tasks are named like "${name}".`);
      taskId = `${base}-${String(n)}`;
    }
    let checked: { definition: JsonObject; version: string } | undefined;
    let rehearsal: RehearsalView | null = null;
    if (input.definition !== undefined) {
      checked = await this.#checked(taskId, stamped(input.definition, taskId), true);
      rehearsal = await this.#rehearse(taskId, checked.version, checked.definition, origin.id);
    }
    const draft = await store.decisions.create({
      id: `draft-${randomUUID().slice(0, 12)}`,
      scenarioId: origin.id,
      ...(input.playId === undefined ? {} : { playId: input.playId }),
      kind: TASK_PROMOTION_DRAFT_KIND,
      input: asJson({
        taskId,
        name,
        ...(input.summary === undefined ? {} : { summary: input.summary }),
        originScenarioId: origin.id,
        ...(checked === undefined
          ? {}
          : { definition: checked.definition, version: checked.version }),
        rehearsal,
      }) as JsonObject,
    });
    await this.#emit(
      'task.draft.proposed',
      {
        draftId: draft.id,
        kind: 'promotion',
        taskId,
        ...(checked === undefined ? {} : { version: checked.version }),
      },
      origin.id,
    );
    return this.#view(draft);
  }

  /** The drafts that wait for the Producer, oldest first. */
  async listDrafts(scenarioId?: string): Promise<readonly TaskDraftView[]> {
    const pending = await this.#options.store.decisions.list({
      kinds: [TASK_DEFINITION_DRAFT_KIND, TASK_PROMOTION_DRAFT_KIND],
      states: ['pending'],
      ...(scenarioId === undefined ? {} : { scenarioId }),
    });
    return pending.map((decision) => this.#view(decision));
  }

  /**
   * The Producer confirms a draft. A definition is saved as the new active version; a promotion
   * makes the task (its scenario and folder) and, when it carried a definition, saves it as the first
   * version. The definition is checked again: the world may have changed since the draft was made.
   * A refusal leaves the draft pending.
   */
  confirm(draftId: string): Promise<{
    readonly kind: (typeof TASK_DRAFT_KINDS)[number];
    readonly taskId: string;
    readonly version: string | undefined;
  }> {
    return this.#exclusive(async () => {
      const { store } = this.#options;
      const decision = await this.#pending(draftId);
      if (decision.kind === TASK_DEFINITION_DRAFT_KIND) {
        const draft = DefinitionDraftSchema.parse(decision.input);
        await this.#task(draft.taskId);
        const { definition, version } = await this.#checked(draft.taskId, draft.definition);
        await this.#save(draft.taskId, version, definition, 'define');
        await store.decisions.decide(draftId, {
          answer: { confirmed: true, taskId: draft.taskId, version },
          decidedBy: 'producer',
        });
        await this.#prune(draft.taskId);
        return { kind: 'definition', taskId: draft.taskId, version };
      }
      const draft = PromotionDraftSchema.parse(decision.input);
      const origin = await store.scenarios.get(draft.originScenarioId);
      if (origin?.kind !== 'chat') {
        refuse('conflict', `The chat ${draft.originScenarioId} is not there to be promoted.`);
      }
      if (draft.definition !== undefined) {
        // The definition is checked before the task is made: a refusal leaves nothing behind.
        await this.#checked(draft.taskId, stamped(draft.definition, draft.taskId), true);
      }
      const { scenario } = await this.#options.createTask({
        name: draft.name,
        originScenarioId: draft.originScenarioId,
      });
      let version: string | undefined;
      if (draft.definition !== undefined) {
        const final = await this.#checked(scenario.id, stamped(draft.definition, scenario.id));
        await this.#save(scenario.id, final.version, final.definition, 'promotion');
        version = final.version;
      }
      await store.decisions.decide(draftId, {
        answer: {
          confirmed: true,
          taskId: scenario.id,
          ...(version === undefined ? {} : { version }),
        },
        decidedBy: 'producer',
      });
      await this.#emit(
        'task.promotion.confirmed',
        {
          draftId,
          taskId: scenario.id,
          originScenarioId: draft.originScenarioId,
          ...(version === undefined ? {} : { version }),
        },
        scenario.id,
      );
      return { kind: 'promotion', taskId: scenario.id, version };
    });
  }

  /** The Producer drops a draft. Nothing was saved, and nothing is. */
  cancel(draftId: string): Promise<void> {
    return this.#exclusive(async () => {
      const decision = await this.#pending(draftId);
      await this.#options.store.decisions.cancel(draftId);
      const kind = decision.kind === TASK_DEFINITION_DRAFT_KIND ? 'definition' : 'promotion';
      const taskId = z.object({ taskId: z.string() }).parse(decision.input).taskId;
      await this.#emit('task.draft.cancelled', { draftId, kind, taskId }, decision.scenarioId);
    });
  }

  // ---- runs ----

  /**
   * `run_task`: runs the newest version of the definition (or the one asked for). The run gets the
   * next folder, `runs/<n>/`, and a record that says `running`; then the engine starts it.
   */
  async run(input: {
    readonly taskId: string;
    readonly inputs?: Readonly<Record<string, unknown>> | undefined;
    readonly version?: string | undefined;
  }): Promise<TaskRunStarted> {
    const { files, runtime, clock } = this.#options;
    const refused = async (
      reason: TaskRunRefusalReason,
      code: string,
      message: string,
    ): Promise<never> => {
      await this.#emit(
        'task.run.refused',
        { taskId: input.taskId, reason, detail: message.slice(0, 500) },
        input.taskId,
      );
      return refuse(code, message);
    };
    if (runtime === undefined) {
      return await refused('unavailable', 'unavailable', 'This daemon has no workflow engine.');
    }
    const task = await this.#options.store.scenarios.get(input.taskId);
    if (task?.kind !== 'task') {
      return await refused('no_definition', 'not_found', `There is no task ${input.taskId}.`);
    }
    const found =
      input.version === undefined
        ? await files.latest(task.id)
        : { version: input.version, definition: await files.readVersion(task.id, input.version) };
    if (found?.definition === undefined) {
      return await refused(
        'no_definition',
        'no_definition',
        `The task ${task.id} has no definition.`,
      );
    }
    const checked = validateTaskDefinition(found.definition, {
      ...this.#options.validate(),
      expectedId: task.id,
    });
    if (!checked.ok) {
      return await refused(
        'invalid_definition',
        'invalid_definition',
        `The definition ${found.version} of ${task.id} is not valid: ${checked.errors[0]?.message ?? ''}`,
      );
    }
    const resolved = resolveRunInputs(checked.workflow, input.inputs);
    if (!resolved.ok) return await refused('invalid_inputs', 'invalid_input', resolved.detail);

    const n = await files.allocateRun(task.id);
    const runId = taskRunIdOf(task.id, n);
    const record: TaskRunRecord = {
      n,
      runId,
      taskId: task.id,
      version: checked.workflow.version,
      status: 'running',
      inputs: resolved.inputs,
      startedAt: clock.now(),
      finishedAt: null,
      artifact: null,
      compacted: 'whole',
    };
    await files.writeRun(record);
    const started = await runtime.start({
      runId,
      scenarioId: task.id,
      definition: checked.definition.workflow,
      inputs: resolved.inputs,
      need: `${TASK_NEED_PREFIX}${task.id}`,
    });
    if (!started.ok) {
      await files.writeRun({
        ...record,
        status: 'failed',
        finishedAt: clock.now(),
        reason: started.refusal,
      });
      return await refused('runtime_refused', 'runtime_refused', started.detail);
    }
    await this.#emit(
      'task.run.started',
      { taskId: task.id, runId, n, version: record.version },
      task.id,
      runId,
    );
    this.#watch(task.id, n);
    return {
      runId,
      n,
      taskId: task.id,
      version: record.version,
      folder: files.runFolder(task.id, n),
    };
  }

  /** Cancels an open run; the record is written when the engine says it ended. */
  async cancelRun(taskId: string, n: number): Promise<boolean> {
    const record = await this.#options.files.readRun(taskId, n);
    if (record?.status !== 'running' || this.#options.runtime === undefined) return false;
    const cancelled = await this.#options.runtime.cancel(record.runId, 'cancelled by the producer');
    await this.settle(taskId, n);
    return cancelled;
  }

  /**
   * Writes the record of a run whose play ended: status, artifact (found on disk, and an event when
   * the definition promised one that is not there), then the retention. A run still going is left
   * alone, and so is one already written, so it is safe to call again. `lost` says that a play that
   * is not in the store is a run that never started (the start-up uses it).
   */
  settle(
    taskId: string,
    n: number,
    options: { lost?: boolean } = {},
  ): Promise<TaskRunRecord | undefined> {
    return this.#exclusive(async () => {
      const { files, store, clock } = this.#options;
      const record = await files.readRun(taskId, n);
      if (record?.status !== 'running') return record;
      const play = await store.plays.get(record.runId);
      if (play === undefined) {
        if (options.lost !== true) return record;
        const lost = {
          ...record,
          status: 'failed',
          finishedAt: clock.now(),
          reason: 'not_started',
        } satisfies TaskRunRecord;
        await files.writeRun(lost);
        await this.#emit(
          'task.run.finished',
          {
            taskId,
            runId: record.runId,
            n,
            version: record.version,
            status: 'failed',
            artifact: false,
          },
          taskId,
          record.runId,
        );
        return lost;
      }
      if (play.finishedAt === null) return record;
      const status =
        play.state === 'done' ? 'done' : play.state === 'cancelled' ? 'cancelled' : 'failed';
      const promised = await this.#promisedArtifact(taskId, record.version);
      const artifact =
        promised === undefined ? undefined : await files.artifactOf(taskId, n, promised);
      if (status === 'done' && promised !== undefined && artifact === undefined) {
        await this.#emit(
          'task.run.artifact_missing',
          { taskId, runId: record.runId, n, path: promised },
          taskId,
          record.runId,
        );
      }
      const settled: TaskRunRecord = {
        ...record,
        status,
        finishedAt: play.finishedAt,
        artifact: artifact ?? null,
        ...(status === 'done' ? {} : { reason: play.state }),
      };
      await files.writeRun(settled);
      await this.#emit(
        'task.run.finished',
        {
          taskId,
          runId: record.runId,
          n,
          version: record.version,
          status,
          artifact: artifact !== undefined,
        },
        taskId,
        record.runId,
      );
      await this.#prune(taskId);
      return settled;
    });
  }

  /**
   * At the start of the daemon, after the engine took its open runs up again: every task run the
   * folders say is open is settled (a play that ended while the daemon was down) or watched. A run
   * whose play does not exist is closed `failed` (`not_started`). Returns the ids still going.
   */
  async reconcile(): Promise<string[]> {
    const { store, files, runtime } = this.#options;
    const going: string[] = [];
    const tasks = await store.scenarios.list({ kinds: ['task'] });
    for (const task of tasks) {
      for (const record of await files.listRuns(task.id)) {
        if (record.status !== 'running') continue;
        const settled = await this.settle(task.id, record.n, { lost: true });
        if (settled?.status !== 'running') continue;
        if (runtime !== undefined) await runtime.resume(record.runId);
        this.#watch(task.id, record.n);
        going.push(record.runId);
      }
    }
    return going;
  }

  // ---- retention ----

  /** The versions of the definition and the runs that `tasks.*` says to let go. */
  async #prune(taskId: string): Promise<void> {
    await this.#pruneVersions(taskId);
    await this.#pruneRuns(taskId);
  }

  async #pruneVersions(taskId: string): Promise<void> {
    const { files } = this.#options;
    const { mode, keep } = this.#options.settings().definitionVersions;
    if (mode === 'all') return;
    const versions = await files.versions(taskId);
    const inUse = new Set(
      (await files.listRuns(taskId))
        .filter((record) => record.status === 'running')
        .map((record) => record.version),
    );
    const newest = new Set(versions.slice(-keep));
    const doomed = versions.filter((version) => !newest.has(version) && !inUse.has(version));
    if (doomed.length === 0) return;
    await files.removeVersions(taskId, doomed);
    await this.#emit('task.definition.pruned', { taskId, versions: doomed }, taskId);
  }

  async #pruneRuns(taskId: string): Promise<void> {
    const { files } = this.#options;
    const { keepFull, older } = this.#options.settings().runs;
    const records = await files.listRuns(taskId);
    const aged = records.slice(0, Math.max(0, records.length - keepFull));
    const touched: number[] = [];
    for (const record of aged) {
      if (record.status === 'running') continue;
      if (older === 'delete') {
        await files.compactRun(record, 'delete');
        touched.push(record.n);
        continue;
      }
      // `record_only` is the further of the two: a run already there does not go back.
      if (record.compacted === 'record_only' || record.compacted === older) continue;
      await files.compactRun(record, older);
      await files.writeRun({ ...record, compacted: older });
      touched.push(record.n);
    }
    if (touched.length > 0)
      await this.#emit('task.run.pruned', { taskId, runs: touched, mode: older }, taskId);
  }

  // ---- internals ----

  /** A task the service knows: a scenario of the kind `task`. */
  async #task(taskId: string): Promise<ScenarioRecord> {
    const task = await this.#options.store.scenarios.get(taskId);
    if (task?.kind !== 'task') refuse('not_found', `There is no task ${taskId}.`);
    return task;
  }

  /**
   * Validates a definition for a task and checks that its version goes up. `fresh` is a task that
   * does not exist yet (a promotion), which has no version before.
   */
  async #checked(
    taskId: string,
    input: unknown,
    fresh = false,
  ): Promise<{ definition: JsonObject; version: string }> {
    const result = validateTaskDefinition(input, {
      ...this.#options.validate(),
      expectedId: taskId,
    });
    if (!result.ok) {
      const first = result.errors[0];
      refuse(
        'invalid_definition',
        `The definition is not valid: ${first?.path ?? ''} ${first?.message ?? ''}`.trim(),
        {
          errors: result.errors
            .slice(0, 20)
            .map((e) => ({ path: e.path, code: e.code, message: e.message })),
        },
      );
    }
    const definition = asJson(input) as JsonObject;
    const version = versionOf(definition) ?? result.workflow.version;
    if (!fresh) {
      const last = (await this.#options.files.versions(taskId)).at(-1);
      if (!isNewerVersion(version, last)) {
        refuse(
          'version_not_newer',
          `The version ${version} is not newer than ${last ?? ''}; a new definition needs a higher version.`,
          { version, last: last ?? null },
        );
      }
    }
    return { definition, version };
  }

  async #rehearse(
    taskId: string,
    version: string,
    definition: JsonObject,
    scenarioId: string,
  ): Promise<RehearsalView | null> {
    const mode = this.#options.settings().rehearsal;
    if (mode === 'off') return null;
    const { rehearse } = this.#options;
    let outcome: RehearsalOutcome;
    if (rehearse === undefined) {
      outcome = { ok: false, detail: 'This daemon has no way to rehearse a definition.' };
    } else {
      try {
        outcome = await rehearse(definition.workflow);
      } catch (error) {
        outcome = {
          ok: false,
          detail: error instanceof Error ? error.message.slice(0, 300) : 'the rehearsal failed',
        };
      }
    }
    const view: RehearsalView = outcome.ok
      ? { status: outcome.status, steps: outcome.steps }
      : { status: 'failed', steps: 0, detail: outcome.detail.slice(0, 500) };
    await this.#emit(
      'task.rehearsal.finished',
      { taskId, version, status: view.status, steps: view.steps },
      scenarioId,
    );
    if (mode === 'required' && view.status !== 'done') {
      refuse(
        'rehearsal_failed',
        `The rehearsal of ${taskId}@${version} ended ${view.status}; tasks.rehearsal is required.`,
        { rehearsal: view },
      );
    }
    return view;
  }

  /** Saves a version (the file, then the event). */
  async #save(
    taskId: string,
    version: string,
    definition: JsonObject,
    origin: 'define' | 'promotion',
  ): Promise<void> {
    const { files } = this.#options;
    const previous = (await files.versions(taskId)).at(-1);
    await files.saveVersion(taskId, version, definition);
    await this.#emit(
      'task.definition.saved',
      { taskId, version, ...(previous === undefined ? {} : { previous }), origin },
      taskId,
    );
  }

  async #promisedArtifact(taskId: string, version: string): Promise<string | undefined> {
    const definition = await this.#options.files.readVersion(taskId, version);
    const parsed = z.object({ artifact: z.object({ path: z.string() }) }).safeParse(definition);
    return parsed.success ? parsed.data.artifact.path : undefined;
  }

  async #pending(draftId: string): Promise<DecisionRecord> {
    const decision = await this.#options.store.decisions.get(draftId);
    if (
      decision?.kind !== TASK_DEFINITION_DRAFT_KIND &&
      decision?.kind !== TASK_PROMOTION_DRAFT_KIND
    ) {
      refuse('not_found', `There is no draft ${draftId}.`);
    }
    if (decision.state !== 'pending') {
      refuse('conflict', `The draft ${draftId} is already ${decision.state}.`);
    }
    return decision;
  }

  #view(decision: DecisionRecord): TaskDraftView {
    if (decision.kind === TASK_DEFINITION_DRAFT_KIND) {
      const draft = DefinitionDraftSchema.parse(decision.input);
      return {
        draftId: decision.id,
        kind: 'definition',
        scenarioId: decision.scenarioId,
        taskId: draft.taskId,
        version: draft.version,
        name: undefined,
        summary: undefined,
        objective: stringAt(draft.definition, 'objective'),
        artifactPath: artifactPathOf(draft.definition),
        rehearsal: draft.rehearsal,
        createdAt: decision.createdAt,
      };
    }
    const draft = PromotionDraftSchema.parse(decision.input);
    return {
      draftId: decision.id,
      kind: 'promotion',
      scenarioId: decision.scenarioId,
      taskId: draft.taskId,
      version: draft.version,
      name: draft.name,
      summary: draft.summary,
      objective:
        draft.definition === undefined ? undefined : stringAt(draft.definition, 'objective'),
      artifactPath: draft.definition === undefined ? undefined : artifactPathOf(draft.definition),
      rehearsal: draft.rehearsal,
      createdAt: decision.createdAt,
    };
  }

  async #emit<T extends DaemonEventType>(
    type: T,
    payload: DaemonEventPayloads[T],
    scenarioId: string,
    playId?: string,
  ): Promise<void> {
    await this.#options.store.events.append({
      ...buildDaemonEvent(type, payload),
      scenarioId,
      ...(playId === undefined ? {} : { playId }),
    });
  }

  /** Looks at an open run every `tasks.runs.settle_poll` until it is settled. */
  #watch(taskId: string, n: number): void {
    if (this.#options.watch === false || this.#stopped) return;
    const key = `${taskId}/${String(n)}`;
    if (this.#watching.has(key)) return;
    const tick = (): void => {
      this.#watching.delete(key);
      this.settle(taskId, n)
        .then((record) => {
          if (record?.status === 'running') this.#schedule(key, tick);
        })
        .catch((error: unknown) => {
          this.#options.logger.warn({ err: error, taskId, n }, 'a task run could not be settled');
          this.#schedule(key, tick);
        });
    };
    this.#schedule(key, tick);
  }

  #schedule(key: string, tick: () => void): void {
    if (this.#stopped) return;
    const timer = setTimeout(tick, this.#options.settings().runs.settlePollMs);
    timer.unref();
    this.#watching.set(key, timer);
  }

  #exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#chain.then(work, work);
    this.#chain = next.catch(() => undefined);
    return next;
  }
}

function stringAt(definition: JsonObject, key: string): string | undefined {
  const value = definition[key];
  return typeof value === 'string' ? value : undefined;
}

function artifactPathOf(definition: JsonObject): string | undefined {
  const artifact = definition.artifact;
  if (typeof artifact !== 'object' || artifact === null || Array.isArray(artifact))
    return undefined;
  const { path } = artifact;
  return typeof path === 'string' ? path : undefined;
}
