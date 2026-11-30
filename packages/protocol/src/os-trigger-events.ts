// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the events about the wake-up trigger of the operating system (Phase 9b, P9; plan
 * `docs/30`, "Eventos"; architecture 5.15). Registered in `DAEMON_EVENT_DEFINITIONS` (events.ts) at
 * `schemaVersion` 1; strict objects. [proposta] The fields beyond `system` and `error`.
 *
 * Never a path of the user's folder or a value of the environment: the trigger id, the system, the
 * moment and the error the system printed (masked and cut).
 */

/** Which system scheduler holds the trigger (`none`: this platform has no adapter). */
export const OS_TRIGGER_SYSTEMS = ['systemd', 'task', 'launchd', 'fake', 'none'] as const;
export type OsTriggerSystem = (typeof OS_TRIGGER_SYSTEMS)[number];

/** What the daemon was doing when it failed: writing a trigger, deleting one, or listing them. */
export const OS_TRIGGER_ACTIONS = ['set', 'remove', 'list'] as const;
export type OsTriggerAction = (typeof OS_TRIGGER_ACTIONS)[number];

/**
 * `schedule.os_trigger_set`: a trigger was written (or rewritten, because the next moment changed)
 * in the system. `trigger` is its id in the product, `at` the absolute moment it rings (epoch ms,
 * to the minute) and `schedule` the schedule it is for (`per_task` only; the shared trigger of
 * `next_due` has none).
 */
export const ScheduleOsTriggerSetPayloadSchema = z.strictObject({
  system: z.enum(OS_TRIGGER_SYSTEMS),
  trigger: z.string().min(1).max(64),
  at: z.int().min(0),
  schedule: z.string().min(1).max(256).optional(),
});
export type ScheduleOsTriggerSetPayload = z.infer<typeof ScheduleOsTriggerSetPayloadSchema>;

/**
 * `schedule.os_trigger_failed`: the system refused or could not do what the daemon asked (no user
 * session, a program missing, an error of the scheduler), or there is no adapter for this platform.
 * The daemon goes on; the schedule still fires while the daemon is up.
 */
export const ScheduleOsTriggerFailedPayloadSchema = z.strictObject({
  system: z.enum(OS_TRIGGER_SYSTEMS),
  error: z.string().min(1).max(512),
  action: z.enum(OS_TRIGGER_ACTIONS),
  trigger: z.string().min(1).max(64).optional(),
});
export type ScheduleOsTriggerFailedPayload = z.infer<typeof ScheduleOsTriggerFailedPayloadSchema>;
