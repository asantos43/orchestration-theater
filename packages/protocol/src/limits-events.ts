// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * The event of the limits of a workflow definition (Phase 9b, P5; architecture 5.15 and 5.20,
 * `limits.budget_usd`, `limits.max_duration` and `limits.max_steps`). The run is in the envelope
 * (`playId` is the run's id there). [proposta] The name of the event and of its fields.
 */

/** The three limits of a definition that are not loop counters. */
export const LIMIT_KINDS = ['budget_usd', 'max_duration', 'max_steps'] as const;
export type LimitKind = (typeof LIMIT_KINDS)[number];

/**
 * `limits.exceeded`: a run reached a limit of its definition and was stopped (it ends `failed`,
 * with the reason `limit_exceeded:<limit>`). `value` is what was measured and `ceiling` the limit,
 * both in the unit of the limit: US dollars for `budget_usd`, milliseconds for `max_duration` and
 * the number of steps run for `max_steps`. `node` is the node the run was in, or about to enter.
 * `source` says where the ceiling came from: `definition` (the `limits` of the definition) or
 * `schedule` (the ceiling of `schedule.budget.*`, combined by `schedule.budget.combine`).
 */
export const LimitsExceededPayloadSchema = z.strictObject({
  runId: z.string().min(1),
  workflow: z.strictObject({ id: z.string().min(1), version: z.string().min(1) }),
  limit: z.enum(LIMIT_KINDS),
  value: z.number().min(0),
  ceiling: z.number().positive(),
  node: z.string().min(1),
  source: z.enum(['definition', 'schedule']),
});
