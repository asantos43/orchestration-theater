// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payload of the event of a decision nobody watched (Phase 9b, P7, N362). Registered in
 * `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; a strict object. The name of the
 * event is the plan's; the fields and the reasons are [proposta].
 */

/** What asked: the `ask_producer` tool of the Director, or the `approval` step of a workflow. */
export const UNATTENDED_ORIGINS = ['ask_producer', 'approval'] as const;
export type UnattendedOrigin = (typeof UNATTENDED_ORIGINS)[number];

/** `chosen`: the daemon answered by itself; `paused`: it did not, and the question stays open. */
export const UNATTENDED_OUTCOMES = ['chosen', 'paused'] as const;
export type UnattendedOutcome = (typeof UNATTENDED_OUTCOMES)[number];

/**
 * Why the daemon did what it did:
 * - `recommended`: the deadline passed and it went on with the recommended option;
 * - `safe_option`: the decision is irreversible and it went on with the option the question
 *   declared as safe;
 * - `mode_wait`: the rule says to wait for the Producer, with no answer by itself;
 * - `mode_pause_notify`: the scheduled task pauses and notifies instead of deciding;
 * - `no_recommended`: there is no recommended option to follow (or the question is open);
 * - `irreversible_no_safe_option`: irreversible, and the question declared no safe option;
 * - `irreversible_pause`: irreversible, and `irreversible: pause_notify` says to pause.
 */
export const UNATTENDED_REASONS = [
  'recommended',
  'safe_option',
  'mode_wait',
  'mode_pause_notify',
  'no_recommended',
  'irreversible_no_safe_option',
  'irreversible_pause',
] as const;
export type UnattendedReason = (typeof UNATTENDED_REASONS)[number];

/** What happened to one question of the decision. */
export const UnattendedChoiceSchema = z.strictObject({
  /** The question, cut to 200 characters. */
  question: z.string().max(200),
  /** The label the daemon answered with; `null` when it did not answer. */
  chosen: z.string().nullable(),
  /** The recommended option of the question, if it has one. */
  recommended: z.string().nullable(),
  /** The safe option the question declared, if it declared one. */
  safeOption: z.string().nullable(),
  /** Whether the question is marked as irreversible. */
  irreversible: z.boolean(),
});

/** `decision.unattended`: a decision found nobody to answer it and the daemon did what the rule says. */
export const DecisionUnattendedPayloadSchema = z.strictObject({
  /** The decision of the prompt queue. */
  decisionId: z.string().min(1),
  origin: z.enum(UNATTENDED_ORIGINS),
  outcome: z.enum(UNATTENDED_OUTCOMES),
  reason: z.enum(UNATTENDED_REASONS),
  /** The rule in force (`wait_then_recommended`, `wait` or `recommended_now`). */
  mode: z.string().min(1),
  /** How long the question waited for the Producer, in milliseconds. */
  waitedMs: z.number().min(0),
  /** The `approval` node, when the origin is `approval`. */
  node: z.string().min(1).optional(),
  choices: z.array(UnattendedChoiceSchema),
});
