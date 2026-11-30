// SPDX-License-Identifier: MPL-2.0
import {
  EpochMsSchema,
  JsonObjectSchema,
  SCHEDULE_ID_PATTERN,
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

export const RunScheduleResultSchema = z.strictObject({
  schedule: z.string().regex(SCHEDULE_ID_PATTERN),
  /** The runs it started: 1, or 0 when the moment was skipped, deferred or failed to start (the events say which). */
  started: z.int().min(0),
});
export type RunScheduleResult = z.infer<typeof RunScheduleResultSchema>;

export const createSchedule = defineRoute({
  id: 'createSchedule',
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
  method: 'GET',
  path: '/v1/schedules',
  summary: 'The schedules, the oldest first, optionally by state and by target',
  query: ScheduleListQuerySchema,
  response: pageOf(ApiScheduleSchema),
  errors: ['invalid_input', 'unavailable'],
});

export const getSchedule = defineRoute({
  id: 'getSchedule',
  method: 'GET',
  path: '/v1/schedules/:scheduleId',
  summary: 'One schedule',
  params: ScheduleParamsSchema,
  response: z.strictObject({ schedule: ApiScheduleSchema }),
  errors: ['not_found', 'unavailable'],
});

export const updateSchedule = defineRoute({
  id: 'updateSchedule',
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
  method: 'POST',
  path: '/v1/schedules/:scheduleId/run',
  summary:
    'Fires a schedule now, whatever its next moment (a paused one only records the skip); its own next moment is kept',
  headers: IdempotencyHeadersSchema,
  params: ScheduleParamsSchema,
  response: RunScheduleResultSchema,
  errors: ['not_found', 'unavailable'],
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
);
