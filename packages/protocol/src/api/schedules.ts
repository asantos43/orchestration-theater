// SPDX-License-Identifier: MPL-2.0
import {
  EpochMsSchema,
  JsonObjectSchema,
  SCHEDULE_ID_PATTERN,
  SCHEDULE_RUN_ID_PATTERN,
  SCHEDULE_RUN_STATES,
  SCHEDULE_STATES,
  ScheduleSpecSchema,
  TimezoneSchema,
} from '@otheater/core';
import { z } from 'zod';
import { IdempotencyHeadersSchema, PageQuerySchema, pageOf } from './page.js';
import { defineRoute, defineRoutes } from './route.js';

/**
 * The schedules over REST (Phase 9b, P10; plan `docs/30`: "as rotas da agenda (criar, listar,
 * pausar, retomar, apagar e rodar agora), sempre com confirmação explícita ao criar"). The names of
 * the routes, the body of each one and the shape of a draft are [proposta]; what the plan fixes is
 * that creating asks for an explicit confirmation (criterion 6 of the phase): a create without
 * `confirm: true` answers a draft, with the next moment already calculated, and writes nothing.
 * `POST /v1/schedules/fire` (the entry of `ot run`, P9) is not here: it is mounted by hand.
 */

export const ScheduleParamsSchema = z.strictObject({
  scheduleId: z.string().regex(SCHEDULE_ID_PATTERN),
});

/** What a schedule starts: the id of a workflow of the library. */
const TargetSchema = z.string().min(1).max(256);

/** A schedule as the API shows it: the trigger is the validated spec, not `kind` and `params`. */
export const ApiScheduleSchema = z.strictObject({
  id: z.string().regex(SCHEDULE_ID_PATTERN),
  target: TargetSchema,
  trigger: ScheduleSpecSchema,
  timezone: z.string().min(1),
  state: z.enum(SCHEDULE_STATES),
  /** `scenario`, `inputs`, `version_range`, `overlap`, `missed_mode`, `missed_window`, `quota_max_delay`, `os_trigger`. */
  rules: JsonObjectSchema,
  nextFireAt: EpochMsSchema.nullable(),
  createdAt: EpochMsSchema,
  updatedAt: EpochMsSchema,
});
export type ApiSchedule = z.infer<typeof ApiScheduleSchema>;

/** What a create would save, before the Producer confirms. */
export const ApiScheduleDraftSchema = z.strictObject({
  target: TargetSchema,
  trigger: ScheduleSpecSchema,
  timezone: z.string().min(1),
  state: z.enum(['active', 'paused']),
  rules: JsonObjectSchema,
  /** The first moment it would fire; `null` when the trigger gives none yet (an `after_reset` before a known reset). */
  nextFireAt: EpochMsSchema.nullable(),
});
export type ApiScheduleDraft = z.infer<typeof ApiScheduleDraftSchema>;

export const CreateScheduleBodySchema = z.strictObject({
  target: TargetSchema,
  trigger: ScheduleSpecSchema,
  /** Always explicit: the schedule never depends on the zone of the machine. */
  timezone: TimezoneSchema,
  rules: JsonObjectSchema.optional(),
  /** Save it paused: it is kept but does not fire until it is resumed. */
  paused: z.boolean().optional(),
  /** `true` saves; absent or `false` only answers the draft and writes nothing. */
  confirm: z.boolean().optional(),
});
export type CreateScheduleBody = z.infer<typeof CreateScheduleBodySchema>;

export const CreateScheduleResultSchema = z.strictObject({
  /** Whether the schedule was saved (`confirm: true`). */
  confirmed: z.boolean(),
  draft: ApiScheduleDraftSchema,
  /** The saved schedule; absent for a draft. */
  schedule: ApiScheduleSchema.optional(),
});
export type CreateScheduleResult = z.infer<typeof CreateScheduleResultSchema>;

export const UpdateScheduleBodySchema = z
  .strictObject({
    trigger: ScheduleSpecSchema.optional(),
    timezone: TimezoneSchema.optional(),
    /** Replaces the rules as a whole. */
    rules: JsonObjectSchema.optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'Say what to change: trigger, timezone or rules',
  });
export type UpdateScheduleBody = z.infer<typeof UpdateScheduleBodySchema>;

export const ScheduleListQuerySchema = PageQuerySchema.extend({
  state: z.enum(SCHEDULE_STATES).optional(),
  target: TargetSchema.optional(),
});

/** One moment of a schedule and what came of it (a row of `schedule_runs`). */
export const ApiScheduleRunSchema = z.strictObject({
  id: z.string().regex(SCHEDULE_RUN_ID_PATTERN),
  scheduleId: z.string().regex(SCHEDULE_ID_PATTERN),
  /** The moment the schedule meant to fire. */
  scheduledFor: EpochMsSchema,
  /** When it really fired; `null` for a moment that did not run. */
  firedAt: EpochMsSchema.nullable(),
  /** When the execution ended; `null` while open. */
  finishedAt: EpochMsSchema.nullable(),
  state: z.enum(SCHEDULE_RUN_STATES),
  /** Why it was skipped, deferred, missed or failed. */
  reason: z.string().nullable(),
  /** The id of the workflow run it started, when it did. */
  workflowRunId: z.string().nullable(),
});
export type ApiScheduleRun = z.infer<typeof ApiScheduleRunSchema>;

export const ScheduleRunListQuerySchema = PageQuerySchema.extend({
  state: z.enum(SCHEDULE_RUN_STATES).optional(),
});

export const RunScheduleResultSchema = z.strictObject({
  schedule: z.string().regex(SCHEDULE_ID_PATTERN),
  /** The runs it started: 1, or 0 when the moment was skipped, deferred or failed to start (the events say which). */
  started: z.int().min(0),
});
export type RunScheduleResult = z.infer<typeof RunScheduleResultSchema>;

export const createSchedule = defineRoute({
  id: 'createSchedule',
  scope: 'operate', // [proposta] a schedule runs work on its own later
  method: 'POST',
  path: '/v1/schedules',
  summary:
    'Creates a schedule. Without `confirm: true` it answers the draft (with the next moment) and writes nothing; with it, the schedule is saved',
  headers: IdempotencyHeadersSchema,
  body: CreateScheduleBodySchema,
  response: CreateScheduleResultSchema,
  errors: ['invalid_input', 'unavailable'],
});

export const listSchedules = defineRoute({
  id: 'listSchedules',
  scope: 'use',
  method: 'GET',
  path: '/v1/schedules',
  summary: 'The schedules, the oldest first, optionally by state and by target',
  query: ScheduleListQuerySchema,
  response: pageOf(ApiScheduleSchema),
  errors: ['invalid_input', 'unavailable'],
});

export const getSchedule = defineRoute({
  id: 'getSchedule',
  scope: 'use',
  method: 'GET',
  path: '/v1/schedules/:scheduleId',
  summary: 'One schedule',
  params: ScheduleParamsSchema,
  response: z.strictObject({ schedule: ApiScheduleSchema }),
  errors: ['not_found', 'unavailable'],
});

export const updateSchedule = defineRoute({
  id: 'updateSchedule',
  scope: 'operate', // [proposta] like createSchedule
  method: 'PATCH',
  path: '/v1/schedules/:scheduleId',
  summary:
    'Changes the trigger, the time zone or the rules of a schedule; the next moment is calculated again. 409 `conflict` for a completed schedule',
  headers: IdempotencyHeadersSchema,
  params: ScheduleParamsSchema,
  body: UpdateScheduleBodySchema,
  response: z.strictObject({ schedule: ApiScheduleSchema }),
  errors: ['invalid_input', 'not_found', 'conflict', 'unavailable'],
});

export const pauseSchedule = defineRoute({
  id: 'pauseSchedule',
  scope: 'use', // [proposta] stops activity: allowed to a device
  method: 'POST',
  path: '/v1/schedules/:scheduleId/pause',
  summary: 'Stops a schedule from firing, keeping it; pausing a paused schedule changes nothing',
  headers: IdempotencyHeadersSchema,
  params: ScheduleParamsSchema,
  response: z.strictObject({ schedule: ApiScheduleSchema }),
  errors: ['not_found', 'conflict', 'unavailable'],
});

export const resumeSchedule = defineRoute({
  id: 'resumeSchedule',
  scope: 'use', // [proposta] restarts a schedule that already exists
  method: 'POST',
  path: '/v1/schedules/:scheduleId/resume',
  summary: 'Makes a paused schedule fire again; the next moment is calculated from now',
  headers: IdempotencyHeadersSchema,
  params: ScheduleParamsSchema,
  response: z.strictObject({ schedule: ApiScheduleSchema }),
  errors: ['not_found', 'conflict', 'unavailable'],
});

export const deleteSchedule = defineRoute({
  id: 'deleteSchedule',
  scope: 'operate', // [proposta] like createSchedule
  method: 'DELETE',
  path: '/v1/schedules/:scheduleId',
  summary: 'Removes a schedule and the history of its moments',
  headers: IdempotencyHeadersSchema,
  params: ScheduleParamsSchema,
  response: z.strictObject({ removed: z.string() }),
  errors: ['not_found', 'unavailable'],
});

export const runSchedule = defineRoute({
  id: 'runSchedule',
  scope: 'operate', // [proposta] like createSchedule
  method: 'POST',
  path: '/v1/schedules/:scheduleId/run',
  summary:
    'Fires a schedule now, whatever its next moment (a paused one only records the skip); its own next moment is kept',
  headers: IdempotencyHeadersSchema,
  params: ScheduleParamsSchema,
  response: RunScheduleResultSchema,
  errors: ['not_found', 'unavailable'],
});

export const listScheduleRuns = defineRoute({
  id: 'listScheduleRuns',
  scope: 'use',
  method: 'GET',
  path: '/v1/schedules/:scheduleId/runs',
  summary:
    'The history of the moments of a schedule (what each one came of), the newest moment first, optionally by state',
  params: ScheduleParamsSchema,
  query: ScheduleRunListQuerySchema,
  response: pageOf(ApiScheduleRunSchema),
  errors: ['invalid_input', 'not_found', 'unavailable'],
});

export const SCHEDULE_ROUTES = defineRoutes(
  createSchedule,
  listSchedules,
  getSchedule,
  updateSchedule,
  pauseSchedule,
  resumeSchedule,
  deleteSchedule,
  runSchedule,
  listScheduleRuns,
);
