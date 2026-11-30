// SPDX-License-Identifier: MPL-2.0
import { KEEP_AWAKE_FAILURE_REASONS } from '@otheater/core';
import { z } from 'zod';

/**
 * Payloads of the events of "keep the machine awake" (Phase 9b, P4; D6/N361). Registered in
 * `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; strict objects. [proposta] The names
 * and the fields.
 *
 * The daemon holds the machine awake only while a scheduled workflow runs (`schedule.keep_awake:
 * while_running`). Several workflows at once share one hold: `started` is written when the hold
 * begins and `released` when the last of them lets go. `why` is what the hold is for (the first
 * holder's reason, cut); `adapter` is the id of the adapter that holds it (`systemd-inhibit`,
 * `caffeinate`, `powershell`).
 */

const why = z.string().min(1).max(160);
const adapter = z.string().min(1).max(64);

/** `schedule.keep_awake_started`: the system now has an inhibitor (or its equivalent) for the daemon. */
export const ScheduleKeepAwakeStartedPayloadSchema = z.strictObject({
  adapter,
  why,
});

/**
 * `schedule.keep_awake_released`: the last holder let go and the machine is free to sleep again.
 * `heldMs` is how long the hold lasted; `lost` is `true` when it had already ended by itself before
 * (`schedule.keep_awake_failed` with `reason: lost` was written then).
 */
export const ScheduleKeepAwakeReleasedPayloadSchema = z.strictObject({
  adapter,
  why,
  heldMs: z.int().min(0),
  lost: z.boolean(),
});

/**
 * `schedule.keep_awake_failed`: the machine could not be held, or the hold ended by itself. The
 * workflow goes on either way: the event is the whole consequence. `reason` is one of
 * `KEEP_AWAKE_FAILURE_REASONS` (core); `adapter` is `null` when there was none to try
 * (`unsupported_platform`, `no_launcher`); `detail` is what the system said, cut.
 */
export const ScheduleKeepAwakeFailedPayloadSchema = z.strictObject({
  adapter: adapter.nullable(),
  why,
  reason: z.enum(KEEP_AWAKE_FAILURE_REASONS),
  detail: z.string().min(1).max(512),
});
