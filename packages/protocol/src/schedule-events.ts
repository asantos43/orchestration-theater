// SPDX-License-Identifier: MPL-2.0
import { SCHEDULE_KINDS } from '@otheater/core';
import { z } from 'zod';

/**
 * Payloads of the events of the scheduler (Phase 9b, P6; plan `docs/30`, "Eventos"; architecture
 * 5.15 and 5.20). Registered in `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; strict
 * objects. The names and the `reason` values of `schedule.skipped` are the plan's; the fields beyond
 * them are [proposta]. The events of the registry of schedules (`schedule.created`, `.updated`,
 * `.paused`, `.resumed`, `.deleted`, P10) close this file: they say what a person or a tool did to
 * the registry, never that a moment fired.
 *
 * Every payload names the schedule (`SCH<n>`) and the moment it meant to fire (`scheduledFor`, epoch
 * ms), so the history of a schedule reads from its events. `run` is the record of that moment in
 * `schedule_runs` (`SCR<n>`); `workflowRun` is the run of the engine it started.
 */

const scheduleId = z.string().min(1).max(256);
const runId = z.string().min(1).max(256);
const moment = z.int().min(0);
const milliseconds = z.int().min(0);

/** What made a moment fire (`schedule.fired`). */
export const SCHEDULE_FIRE_ORIGINS = ['time', 'manual', 'missed', 'queue', 'quota'] as const;
export type ScheduleFireOrigin = (typeof SCHEDULE_FIRE_ORIGINS)[number];

/**
 * `schedule.fired`: a moment was accepted and its target is about to start. `origin`: `time` (on
 * time), `manual` (`ot run <task>` or the route), `missed` (a late moment that the window let
 * run), `queue` (it waited for the previous run, `overlap: queue`) or `quota` (it waited for the
 * quota to come back). `lateMs` is how long after the moment it fired.
 */
export const ScheduleFiredPayloadSchema = z.strictObject({
  schedule: scheduleId,
  target: z.string().min(1).max(256),
  scheduledFor: moment,
  run: runId,
  origin: z.enum(SCHEDULE_FIRE_ORIGINS),
  lateMs: milliseconds,
});
export type ScheduleFiredPayload = z.infer<typeof ScheduleFiredPayloadSchema>;

/** Why a moment did not run. */
export const SCHEDULE_SKIP_REASONS = ['overlap', 'missed_window', 'quota', 'paused'] as const;
export type ScheduleSkipReason = (typeof SCHEDULE_SKIP_REASONS)[number];

/**
 * `schedule.skipped`: a moment was dropped on purpose. `overlap`: the previous run was still going
 * and `schedule.overlap` is `skip`; `missed_window`: it was late by more than
 * `schedule.missed.window`; `quota`: the quota did not come back within `schedule.quota.max_delay`;
 * `paused`: the schedule was paused when its moment came. `run` is its record in `schedule_runs`.
 */
export const ScheduleSkippedPayloadSchema = z.strictObject({
  schedule: scheduleId,
  scheduledFor: moment,
  reason: z.enum(SCHEDULE_SKIP_REASONS),
  run: runId.optional(),
  detail: z.string().min(1).max(400).optional(),
});
export type ScheduleSkippedPayload = z.infer<typeof ScheduleSkippedPayloadSchema>;

/** What a deferred moment is waiting for. */
export const SCHEDULE_DEFER_REASONS = ['quota', 'queue', 'catch_up'] as const;
export type ScheduleDeferReason = (typeof SCHEDULE_DEFER_REASONS)[number];

/**
 * `schedule.deferred`: a moment was put off to later. `quota`: the quota is exhausted and the
 * moment waits for its reset (`until`, epoch ms, `null` when no source says when) up to `deadline`
 * (`null` for no deadline); `queue`: it waits for the previous run (`overlap: queue`); `catch_up`:
 * it is one of several late moments that `missed.mode: run_all` runs one after the other.
 */
export const ScheduleDeferredPayloadSchema = z.strictObject({
  schedule: scheduleId,
  scheduledFor: moment,
  reason: z.enum(SCHEDULE_DEFER_REASONS),
  run: runId,
  until: moment.nullable(),
  deadline: moment.nullable(),
});
export type ScheduleDeferredPayload = z.infer<typeof ScheduleDeferredPayloadSchema>;

/** What the daemon decided about a late moment. */
export const SCHEDULE_MISSED_DECISIONS = ['run', 'queue', 'skip'] as const;
export type ScheduleMissedDecision = (typeof SCHEDULE_MISSED_DECISIONS)[number];

/**
 * `schedule.missed`: a moment passed with nobody to fire it (the daemon was down, or the loop was
 * late by more than `schedule.missed.grace`). `lateMs` is how late it was found, `windowMs` the
 * `schedule.missed.window` in force, `mode` the `schedule.missed.mode`, and `decision` what came of
 * it: `run` (it runs now), `queue` (it runs after the one before it, `run_all`) or `skip`.
 */
export const ScheduleMissedPayloadSchema = z.strictObject({
  schedule: scheduleId,
  scheduledFor: moment,
  lateMs: milliseconds,
  windowMs: milliseconds,
  mode: z.enum(['run_once', 'skip', 'run_all']),
  decision: z.enum(SCHEDULE_MISSED_DECISIONS),
  run: runId.optional(),
});
export type ScheduleMissedPayload = z.infer<typeof ScheduleMissedPayloadSchema>;

/** `schedule.run_started`: the target of a moment began to run (the run of the engine exists). */
export const ScheduleRunStartedPayloadSchema = z.strictObject({
  schedule: scheduleId,
  run: runId,
  workflowRun: runId,
  target: z.string().min(1).max(256),
  scheduledFor: moment,
});
export type ScheduleRunStartedPayload = z.infer<typeof ScheduleRunStartedPayloadSchema>;

/** `schedule.run_finished`: the run of a moment ended well. */
export const ScheduleRunFinishedPayloadSchema = z.strictObject({
  schedule: scheduleId,
  run: runId,
  workflowRun: runId,
  scheduledFor: moment,
  durationMs: milliseconds,
});
export type ScheduleRunFinishedPayload = z.infer<typeof ScheduleRunFinishedPayloadSchema>;

/** Where a run failed: before it began (`start`) or while it ran (`run`). */
export const SCHEDULE_RUN_FAILED_PHASES = ['start', 'run'] as const;
export type ScheduleRunFailedPhase = (typeof SCHEDULE_RUN_FAILED_PHASES)[number];

/**
 * `schedule.run_failed`: a moment fired but its run did not end well. `phase: start`: the target
 * could not begin (no such workflow, no scenario, the engine refused); `phase: run`: it began and
 * ended `failed` or `cancelled`. `workflowRun` is absent when nothing started.
 */
export const ScheduleRunFailedPayloadSchema = z.strictObject({
  schedule: scheduleId,
  run: runId,
  workflowRun: runId.optional(),
  scheduledFor: moment,
  phase: z.enum(SCHEDULE_RUN_FAILED_PHASES),
  reason: z.string().min(1).max(512),
});
export type ScheduleRunFailedPayload = z.infer<typeof ScheduleRunFailedPayloadSchema>;

/** Who changed the registry: the REST API, the CLI (through it), an MCP tool or the Agenda tab. */
export const SCHEDULE_CHANGE_SOURCES = ['api', 'cli', 'mcp', 'tui', 'daemon'] as const;
export type ScheduleChangeSource = (typeof SCHEDULE_CHANGE_SOURCES)[number];

/**
 * `schedule.created`: a schedule was saved, after the Producer's confirmation (a draft writes
 * nothing and emits nothing). `nextFireAt` is its first moment (`null` when the trigger gives none,
 * as `after_reset` before the first reset).
 */
export const ScheduleCreatedPayloadSchema = z.strictObject({
  schedule: scheduleId,
  target: z.string().min(1).max(256),
  kind: z.enum(SCHEDULE_KINDS),
  timezone: z.string().min(1).max(64),
  nextFireAt: moment.nullable(),
  source: z.enum(SCHEDULE_CHANGE_SOURCES),
});
export type ScheduleCreatedPayload = z.infer<typeof ScheduleCreatedPayloadSchema>;

/**
 * `schedule.updated`: the definition of a schedule changed. `changed` names the parts (`trigger`,
 * `timezone`, `rules`); `nextFireAt` is the moment it will fire next after the change.
 */
export const ScheduleUpdatedPayloadSchema = z.strictObject({
  schedule: scheduleId,
  changed: z.array(z.enum(['trigger', 'timezone', 'rules'])).min(1),
  nextFireAt: moment.nullable(),
  source: z.enum(SCHEDULE_CHANGE_SOURCES),
});
export type ScheduleUpdatedPayload = z.infer<typeof ScheduleUpdatedPayloadSchema>;

/** `schedule.paused`: a schedule stopped firing until it is resumed. */
export const SchedulePausedPayloadSchema = z.strictObject({
  schedule: scheduleId,
  source: z.enum(SCHEDULE_CHANGE_SOURCES),
});
export type SchedulePausedPayload = z.infer<typeof SchedulePausedPayloadSchema>;

/** `schedule.resumed`: a paused schedule is active again; `nextFireAt` is its next moment. */
export const ScheduleResumedPayloadSchema = z.strictObject({
  schedule: scheduleId,
  nextFireAt: moment.nullable(),
  source: z.enum(SCHEDULE_CHANGE_SOURCES),
});
export type ScheduleResumedPayload = z.infer<typeof ScheduleResumedPayloadSchema>;

/** `schedule.deleted`: a schedule left the registry (its history of runs goes with it). */
export const ScheduleDeletedPayloadSchema = z.strictObject({
  schedule: scheduleId,
  target: z.string().min(1).max(256),
  source: z.enum(SCHEDULE_CHANGE_SOURCES),
});
export type ScheduleDeletedPayload = z.infer<typeof ScheduleDeletedPayloadSchema>;
