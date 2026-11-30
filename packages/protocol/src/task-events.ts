// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the events of the tasks on the workflow engine (Phase 9b, P8; architecture 5.20,
 * N356). Registered in `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; strict
 * objects. [proposta] The names of the types and of the fields.
 *
 * A task is a folder (`scenarios/<id>/`) with a versioned definition and one folder per run
 * (`runs/<n>/`). What the daemon would only log (a run refused, an artifact that did not appear,
 * a version or a run thrown away by the retention) is also an event, for hooks and plugins.
 */

const id = z.string().min(1).max(256);
const version = z.string().min(1).max(64);

/** Where a definition came from. */
export const TASK_DEFINITION_ORIGINS = ['define', 'promotion'] as const;

/** What the rehearsal (the short piece of 5.20) did: the status of the simulation. */
export const TASK_REHEARSAL_STATUSES = ['done', 'failed', 'cancelled', 'truncated'] as const;

/** What a draft waiting for the Producer is for. */
export const TASK_DRAFT_KINDS = ['definition', 'promotion'] as const;

/** Why a run did not start. */
export const TASK_RUN_REFUSALS = [
  'unavailable',
  'no_definition',
  'invalid_definition',
  'invalid_inputs',
  'runtime_refused',
] as const;

/** What the daemon did when a `code` step of a task run failed (`task.step.failed`). */
export const TASK_STEP_FAILED_OUTCOMES = [
  /** The Director was woken with the judgment point `task_step_failed`. */
  'director_woken',
  /** Fewer failures in a row than `tasks.step_failed.wake_after`: only recorded. */
  'below_threshold',
  /** `tasks.step_failed.mode` is `record_only`: only recorded. */
  'record_only',
  /** The Director could not be woken (no orchestration, or the prompt did not go in). */
  'director_unavailable',
] as const;

/** What the Director answered at `task_step_failed`, and what came of it. */
export const TASK_STEP_JUDGED_ACTIONS = ['fix_definition', 'retry', 'skip', 'stop'] as const;
export const TASK_STEP_JUDGED_OUTCOMES = [
  'run_started',
  'draft_opened',
  'stopped',
  'refused',
] as const;

/** How a finished run ended. */
export const TASK_RUN_STATUSES = ['done', 'failed', 'cancelled'] as const;

/** What `tasks.runs.older` does with the runs past `tasks.runs.keep_full`. */
export const TASK_RUN_RETENTION_MODES = ['artifact_and_record', 'record_only', 'delete'] as const;

/** `task.definition.saved`: a version was saved (after the Producer confirmed) and is the active one. */
export const TaskDefinitionSavedPayloadSchema = z.strictObject({
  taskId: id,
  version,
  /** The version that was the active one before, when there was one. */
  previous: version.optional(),
  origin: z.enum(TASK_DEFINITION_ORIGINS),
});

/** `task.definition.pruned`: `tasks.definition_versions` threw old versions away. */
export const TaskDefinitionPrunedPayloadSchema = z.strictObject({
  taskId: id,
  versions: z.array(version).min(1).max(1000),
});

/** `task.rehearsal.finished`: the rehearsal of a definition ended. */
export const TaskRehearsalFinishedPayloadSchema = z.strictObject({
  taskId: id,
  version,
  status: z.enum(TASK_REHEARSAL_STATUSES),
  /** How many steps the simulated run went through. */
  steps: z.int().min(0),
});

/** `task.draft.proposed`: a definition or a promotion waits for the confirmation of the Producer. */
export const TaskDraftProposedPayloadSchema = z.strictObject({
  draftId: id,
  kind: z.enum(TASK_DRAFT_KINDS),
  /** The task the draft is for; for a promotion, the id the task will have. */
  taskId: id,
  version: version.optional(),
});

/** `task.draft.cancelled`: the Producer dropped a draft; nothing was saved. */
export const TaskDraftCancelledPayloadSchema = z.strictObject({
  draftId: id,
  kind: z.enum(TASK_DRAFT_KINDS),
  taskId: id,
});

/** `task.promotion.confirmed`: the Producer confirmed; the task exists now. */
export const TaskPromotionConfirmedPayloadSchema = z.strictObject({
  draftId: id,
  taskId: id,
  originScenarioId: id,
  /** The first version of the definition, when the promotion brought one. */
  version: version.optional(),
});

/** `task.run.started`: a run got its folder and began on the engine. */
export const TaskRunStartedPayloadSchema = z.strictObject({
  taskId: id,
  runId: id,
  n: z.int().min(1),
  version,
});

/** `task.run.finished`: a run ended; `artifact` says whether the file the definition promised exists. */
export const TaskRunFinishedPayloadSchema = z.strictObject({
  taskId: id,
  runId: id,
  n: z.int().min(1),
  version,
  status: z.enum(TASK_RUN_STATUSES),
  artifact: z.boolean(),
});

/** `task.run.refused`: a run was asked for and did not start. */
export const TaskRunRefusedPayloadSchema = z.strictObject({
  taskId: id,
  reason: z.enum(TASK_RUN_REFUSALS),
  detail: z.string().max(500).optional(),
});

/** `task.run.artifact_missing`: the run ended `done` but its artifact is not in the run folder. */
export const TaskRunArtifactMissingPayloadSchema = z.strictObject({
  taskId: id,
  runId: id,
  n: z.int().min(1),
  /** The path the definition promised, relative to the run folder. */
  path: z.string().min(1).max(512),
});

/** `task.run.pruned`: `tasks.runs` cleared the old runs (what it kept is in `mode`). */
export const TaskRunPrunedPayloadSchema = z.strictObject({
  taskId: id,
  runs: z.array(z.int().min(1)).min(1).max(10_000),
  mode: z.enum(TASK_RUN_RETENTION_MODES),
});

/**
 * `task.step.failed`: a `code` step of a task run failed and the run ended `failed` (the engine of
 * the workflows has no pause). `outcome` says what the daemon did about it (see
 * {@link TASK_STEP_FAILED_OUTCOMES}); `streak` counts the runs of the task in a row that failed at
 * the same node, this one included. [proposta]
 */
export const TaskStepFailedPayloadSchema = z.strictObject({
  taskId: id,
  runId: id,
  n: z.int().min(1),
  version,
  /** The node of the definition that failed. */
  node: z.string().min(1).max(256),
  /** The reason of the step (`code_exit_nonzero`, `code_timeout`, ...). */
  reason: z.string().min(1).max(500),
  streak: z.int().min(1),
  outcome: z.enum(TASK_STEP_FAILED_OUTCOMES),
  /** The decision the Director settles, when it was woken. */
  decisionId: id.optional(),
});

/**
 * `task.step.judged`: the Director answered `task_step_failed`. `outcome`: `run_started` (retry,
 * `runN` is the new run), `draft_opened` (fix_definition, `draftId` waits for the Producer),
 * `stopped` (stop) or `refused` (the answer could not be applied; the decision stays open and
 * `detail` says why). [proposta]
 */
export const TaskStepJudgedPayloadSchema = z.strictObject({
  taskId: id,
  runId: id,
  decisionId: id,
  action: z.enum(TASK_STEP_JUDGED_ACTIONS),
  outcome: z.enum(TASK_STEP_JUDGED_OUTCOMES),
  runN: z.int().min(1).optional(),
  draftId: id.optional(),
  detail: z.string().max(500).optional(),
});
