// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { SCHEDULE_KINDS, ScheduleSpecSchema, TimezoneSchema } from '../schedule/spec.js';
import { EpochMsSchema, JsonObjectSchema, RecordIdSchema } from './store-schemas.js';

/**
 * The `schedules` and `schedule_runs` tables (Phase 9b, P1; architecture section 7 and 5.20): what
 * runs when, and what came of each moment. Nothing here fires anything: the loop is P6, the
 * calculation of the next moment is `scheduler/next-fire.ts` in the daemon. [proposta] The
 * columns below.
 */

/** Schedule ids are `SCH<n>`, numbered across the whole store from 1. */
export const SCHEDULE_ID_PATTERN = /^SCH[1-9][0-9]*$/;
/** Ids of the runs of a schedule are `SCR<n>`. */
export const SCHEDULE_RUN_ID_PATTERN = /^SCR[1-9][0-9]*$/;

/**
 * `active` is waiting for its next moment; `paused` is kept but does not fire; `completed` is
 * done for good (a `once` that fired) and can no longer change.
 */
export const SCHEDULE_STATES = ['active', 'paused', 'completed'] as const;
export type ScheduleState = (typeof SCHEDULE_STATES)[number];

const text = z.string().min(1);

/** One row of `schedules`. */
export const ScheduleRecordSchema = z.strictObject({
  /** `SCH<n>`, assigned by the store. */
  id: z.string().regex(SCHEDULE_ID_PATTERN),
  seq: z.int().min(1),
  /** What the schedule starts: the id of a workflow or of a task. */
  target: RecordIdSchema,
  kind: z.enum(SCHEDULE_KINDS),
  /** The parameters of the kind (`at`, `expression`, `everyMs`...); `scheduleSpecFrom` rebuilds the spec. */
  params: JsonObjectSchema,
  /** IANA time zone, always explicit. */
  timezone: text,
  state: z.enum(SCHEDULE_STATES),
  /** The rules of this task (overlap, catch-up, quiet hours...) as JSON; P6 defines their keys. */
  rules: JsonObjectSchema,
  /** The next moment, epoch ms, already calculated and kept so it survives a restart; null when there is none. */
  nextFireAt: EpochMsSchema.nullable(),
  createdAt: EpochMsSchema,
  updatedAt: EpochMsSchema,
});
export type ScheduleRecord = z.infer<typeof ScheduleRecordSchema>;

/** What a caller writes; the store assigns `id`, `seq` and the dates. */
export const NewScheduleSchema = z.strictObject({
  target: RecordIdSchema,
  spec: ScheduleSpecSchema,
  timezone: TimezoneSchema,
  rules: JsonObjectSchema.optional(),
  /** Starts `active` unless said otherwise. */
  state: z.enum(['active', 'paused']).optional(),
  nextFireAt: EpochMsSchema.nullable().optional(),
});
export type NewSchedule = z.input<typeof NewScheduleSchema>;

/** Fields `update` may change. Changing `spec` changes `kind` and `params` together. */
export const SchedulePatchSchema = z.strictObject({
  spec: ScheduleSpecSchema.optional(),
  timezone: TimezoneSchema.optional(),
  rules: JsonObjectSchema.optional(),
  state: z.enum(SCHEDULE_STATES).optional(),
  nextFireAt: EpochMsSchema.nullable().optional(),
});
export type SchedulePatch = z.input<typeof SchedulePatchSchema>;

export interface ScheduleListFilter {
  readonly target?: string;
  readonly kind?: (typeof SCHEDULE_KINDS)[number];
  /** Only schedules in one of these states. Omitted means all. */
  readonly states?: readonly ScheduleState[];
  /** Schedules whose next moment is at or before this one (epoch ms): the ones that are due. */
  readonly dueBy?: number;
}

/**
 * Registry of schedules, part of `Store`. Contract (`describeScheduleConformance`):
 * - `create` validates (`InvalidInput`: unknown time zone, bad kind or parameters), assigns
 *   `SCH<n>` and stores the schedule `active` (or `paused`) with the `nextFireAt` given (default
 *   null: the caller, which knows the calendar, calculates it).
 * - `get` and `list`; `list` is ordered by `nextFireAt` (none first), then `seq`.
 * - `update(id, patch)`: `NotFound` for an unknown id, `InvalidInput` for a bad patch,
 *   `Conflict` for any change to a `completed` schedule.
 * - `remove(id)`: `NotFound` for an unknown id. The runs of the schedule go with it, so a new
 *   schedule that gets the same id (the numbering restarts after the last one) starts clean.
 */
export interface ScheduleRegistry {
  create(input: NewSchedule): Promise<ScheduleRecord>;
  get(id: string): Promise<ScheduleRecord | undefined>;
  list(filter?: ScheduleListFilter): Promise<readonly ScheduleRecord[]>;
  update(id: string, patch: SchedulePatch): Promise<ScheduleRecord>;
  remove(id: string): Promise<void>;
}

/**
 * What came of a moment: `fired` started the target; `skipped` was not run on purpose (the
 * previous one still running, a quiet hour); `deferred` was put off to later; `missed` passed with
 * the daemon down; `finished` and `failed` are how a fired run ended.
 */
export const SCHEDULE_RUN_STATES = [
  'fired',
  'skipped',
  'deferred',
  'missed',
  'finished',
  'failed',
] as const;
export type ScheduleRunState = (typeof SCHEDULE_RUN_STATES)[number];

/** States a run never leaves. `fired` and `deferred` are still open. */
export const SCHEDULE_RUN_FINAL_STATES: readonly ScheduleRunState[] = [
  'skipped',
  'missed',
  'finished',
  'failed',
];

/** One row of `schedule_runs`. */
export const ScheduleRunRecordSchema = z.strictObject({
  /** `SCR<n>`, assigned by the store. */
  id: z.string().regex(SCHEDULE_RUN_ID_PATTERN),
  seq: z.int().min(1),
  scheduleId: RecordIdSchema,
  /** The moment the schedule meant to fire, epoch ms. */
  scheduledFor: EpochMsSchema,
  /** When it really fired (null for a moment that did not run). */
  firedAt: EpochMsSchema.nullable(),
  /** When the execution ended (null while open): an `interval` counts from here. */
  finishedAt: EpochMsSchema.nullable(),
  state: z.enum(SCHEDULE_RUN_STATES),
  /** Why it was skipped, deferred, missed or failed. */
  reason: text.nullable(),
  /** The id of the workflow run it started, when it did. */
  workflowRunId: text.nullable(),
  createdAt: EpochMsSchema,
  updatedAt: EpochMsSchema,
});
export type ScheduleRunRecord = z.infer<typeof ScheduleRunRecordSchema>;

/** What a caller writes; the store assigns `id`, `seq` and the dates. */
export const NewScheduleRunSchema = z.strictObject({
  scheduleId: RecordIdSchema,
  scheduledFor: EpochMsSchema,
  state: z.enum(SCHEDULE_RUN_STATES),
  firedAt: EpochMsSchema.nullable().optional(),
  finishedAt: EpochMsSchema.nullable().optional(),
  reason: text.nullable().optional(),
  workflowRunId: text.nullable().optional(),
});
export type NewScheduleRun = z.infer<typeof NewScheduleRunSchema>;

/** Fields `update` may change on a run that is still open. */
export const ScheduleRunPatchSchema = z.strictObject({
  state: z.enum(SCHEDULE_RUN_STATES).optional(),
  firedAt: EpochMsSchema.nullable().optional(),
  finishedAt: EpochMsSchema.nullable().optional(),
  reason: text.nullable().optional(),
  workflowRunId: text.nullable().optional(),
});
export type ScheduleRunPatch = z.infer<typeof ScheduleRunPatchSchema>;

export interface ScheduleRunListFilter {
  readonly scheduleId?: string;
  /** Only runs in one of these states. Omitted means all. */
  readonly states?: readonly ScheduleRunState[];
  /** Moments (`scheduledFor`) at or after this one, epoch ms. */
  readonly from?: number;
  /** Moments (`scheduledFor`) at or before this one, epoch ms. */
  readonly to?: number;
  /** Newest moment first. Default: oldest first. */
  readonly newestFirst?: boolean;
  readonly limit?: number;
}

/**
 * Registry of the runs of the schedules, part of `Store`. Contract (`describeScheduleConformance`):
 * - `create` validates (`InvalidInput`), assigns `SCR<n>`. A run created `fired`, `finished` or
 *   `failed` without `firedAt` gets the time of the transaction; one `finished` or `failed`
 *   without `finishedAt` gets it too.
 * - `get` and `list`; `list` is ordered by `scheduledFor`, then `seq`.
 * - `update(id, patch)`: `NotFound` for an unknown id, `InvalidInput` for a bad patch,
 *   `Conflict` for any change to a run that is in a final state (`SCHEDULE_RUN_FINAL_STATES`).
 *   Moving to `fired`, `finished` or `failed` fills `firedAt` and `finishedAt` as `create` does.
 */
export interface ScheduleRunRegistry {
  create(input: NewScheduleRun): Promise<ScheduleRunRecord>;
  get(id: string): Promise<ScheduleRunRecord | undefined>;
  list(filter?: ScheduleRunListFilter): Promise<readonly ScheduleRunRecord[]>;
  update(id: string, patch: ScheduleRunPatch): Promise<ScheduleRunRecord>;
}
