// SPDX-License-Identifier: MPL-2.0
import { UNANSWERED_MODES } from '@otheater/core';
import { DurationTextSchema } from '@otheater/protocol';
import { z } from 'zod';

/**
 * The keys of the decision that nobody answers (Phase 9b, P7; architecture 5.3 and 5.15, N13, N30
 * and N362). The names, modes and defaults of `chat.unanswered` and of `schedule.unattended_decision`
 * come from the architecture and the plan; what the plan does not say is [proposta].
 *
 * `chat.unanswered` (5.3, N30): the rule of the questions of a chat. It is also a rule key a
 * directive can change per scenario (`rule-keys.ts`); the value of the file is what comes back when
 * no order is in force.
 * - `mode: wait_then_recommended` (default): waits `wait_for` and then answers with the recommended
 *   option. `wait`: waits for the Producer for ever. `recommended_now`: answers at once.
 * - `wait_for` (default 30 min): `0` waits with no deadline, which is `mode: wait`.
 *
 * `schedule.unattended_decision` (5.15, N13 and N30): the same, for the scenarios of a scheduled
 * task, where nobody is looking by definition.
 * - `mode: recommended` (default): waits `wait_for` and then goes on with the recommended option.
 *   `pause_notify`: does not decide; the question stays open, the daemon records
 *   `decision.unattended` (`paused`) and, once the `Notifier` of P6 is wired, notifies.
 * - `wait_for` (default 1 h, the `balanced` preset): how long to wait before following the
 *   recommended option. [proposta] It must be greater than zero (a zero here would read as "at
 *   once" in one place and "for ever" in the other).
 * - `irreversible: safe_option` (default, N30): a decision marked as irreversible only goes on with
 *   the safe option the question declared, and pauses when it declared none. `pause_notify`: an
 *   irreversible decision always pauses. [proposta] The name of the key and its second mode; the
 *   default is the plan's.
 */
export const UNATTENDED_DECISION_MODES = ['recommended', 'pause_notify'] as const;
export type UnattendedDecisionMode = (typeof UNATTENDED_DECISION_MODES)[number];

export const UNATTENDED_IRREVERSIBLE_MODES = ['safe_option', 'pause_notify'] as const;
export type UnattendedIrreversibleMode = (typeof UNATTENDED_IRREVERSIBLE_MODES)[number];

export type UnansweredMode = (typeof UNANSWERED_MODES)[number];

/** A `wait_for` of the chat: a duration, or `0` for no deadline (`null` once parsed). */
const ChatWaitForSchema = z.union([
  z.literal(0).transform(() => null),
  z.literal('0').transform(() => null),
  DurationTextSchema.refine((ms) => ms > 0, { message: 'expected a duration greater than zero' }),
]);

/** `chat.unanswered`: see the head of this file. */
export const ChatUnansweredConfigSchema = z
  .strictObject({
    mode: z.enum(UNANSWERED_MODES).default('wait_then_recommended'),
    wait_for: ChatWaitForSchema.prefault('30m'),
  })
  .prefault({});

/** `schedule.unattended_decision`: see the head of this file. */
export const UnattendedDecisionConfigSchema = z
  .strictObject({
    mode: z.enum(UNATTENDED_DECISION_MODES).default('recommended'),
    wait_for: DurationTextSchema.refine((ms) => ms > 0, {
      message: 'expected a duration greater than zero',
    }).prefault('1h'),
    irreversible: z.enum(UNATTENDED_IRREVERSIBLE_MODES).default('safe_option'),
  })
  .prefault({});

/** `schedule`: the group of the keys of the scheduler that this phase declares so far. */
export const ScheduleConfigSchema = z
  .strictObject({
    unattended_decision: UnattendedDecisionConfigSchema,
  })
  .prefault({});

export type ChatUnansweredSettings = z.infer<typeof ChatUnansweredConfigSchema>;
export type UnattendedDecisionSettings = z.infer<typeof UnattendedDecisionConfigSchema>;
