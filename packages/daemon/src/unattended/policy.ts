// SPDX-License-Identifier: MPL-2.0
import type { JsonObject } from '@otheater/core';
import type { UnattendedOutcome, UnattendedReason } from '@otheater/protocol';
import { DurationTextSchema } from '@otheater/protocol';
import { z } from 'zod';
import {
  UNATTENDED_DECISION_MODES,
  UNATTENDED_IRREVERSIBLE_MODES,
  type ChatUnansweredSettings,
  type UnattendedDecisionSettings,
  type UnattendedIrreversibleMode,
} from './config.js';

/**
 * What the daemon does with a question nobody answers (Phase 9b, P7, N362; architecture 5.3 and
 * 5.15). The module is pure: it turns the keys into a {@link UnattendedPolicy} and a
 * {@link UnattendedPolicy} plus the facts of a question into a verdict. The waiting, the answering
 * and the event are the caller's (`ask_producer` in `orchestration/handlers.ts`, the `approval`
 * step in `workflows/steps/approval.ts`).
 */

/**
 * What to do when the time of a question is up:
 * - `wait_then_recommended`: after `waitMs`, go on with the recommended option;
 * - `recommended_now`: the same, at once (`waitMs` is 0);
 * - `wait`: never decide, the Producer is the one to answer (chat: `chat.unanswered: wait`);
 * - `pause_notify`: never decide, and say so (scheduled task: `schedule.unattended_decision.mode:
 *   pause_notify`).
 */
export type UnattendedMode = 'wait_then_recommended' | 'recommended_now' | 'wait' | 'pause_notify';

/** The rule in force for one scenario at one moment. */
export interface UnattendedPolicy {
  /** Whose keys it came from: the chat of a project or a chat (`chat.unanswered`) or a task. */
  readonly source: 'chat' | 'schedule';
  readonly mode: UnattendedMode;
  /** How long the question waits for the Producer before the daemon decides (0: at once). */
  readonly waitMs: number;
  /** What an irreversible decision does (`schedule.unattended_decision.irreversible`). */
  readonly irreversible: UnattendedIrreversibleMode;
}

/** The facts of one question that the verdict depends on. */
export interface UnattendedQuestion {
  readonly question: string;
  /** The labels of the options (none for an `open` question). */
  readonly options: readonly string[];
  readonly recommended?: string | undefined;
  /** The question is `open`: it does not fit options. */
  readonly open?: boolean | undefined;
  readonly irreversible?: boolean | undefined;
  readonly safeOption?: string | undefined;
}

/** What the policy says about one question. */
export type QuestionVerdict =
  | {
      readonly kind: 'chosen';
      readonly chosen: string;
      readonly reason: 'recommended' | 'safe_option';
    }
  | { readonly kind: 'paused'; readonly reason: PausedReason };

export type PausedReason = Exclude<UnattendedReason, 'recommended' | 'safe_option'>;

/** What the policy says about a whole call (every question of it, answered together). */
export interface CallVerdict {
  readonly outcome: UnattendedOutcome;
  /** Why: the reason of the first question that paused, or of the first one that was chosen. */
  readonly reason: UnattendedReason;
  readonly verdicts: readonly QuestionVerdict[];
}

/** The mode of the policy of the keys of a chat. A `wait_for` of `null` is `wait`. */
export function chatPolicy(
  chat: ChatUnansweredSettings,
  irreversible: UnattendedIrreversibleMode,
): UnattendedPolicy {
  if (chat.mode === 'recommended_now') {
    return { source: 'chat', mode: 'recommended_now', waitMs: 0, irreversible };
  }
  if (chat.mode === 'wait' || chat.wait_for === null) {
    return { source: 'chat', mode: 'wait', waitMs: 0, irreversible };
  }
  return { source: 'chat', mode: 'wait_then_recommended', waitMs: chat.wait_for, irreversible };
}

/** The mode of the policy of the keys of a scheduled task. */
export function schedulePolicy(unattended: UnattendedDecisionSettings): UnattendedPolicy {
  const { irreversible } = unattended;
  return unattended.mode === 'pause_notify'
    ? { source: 'schedule', mode: 'pause_notify', waitMs: 0, irreversible }
    : {
        source: 'schedule',
        mode: 'wait_then_recommended',
        waitMs: unattended.wait_for,
        irreversible,
      };
}

/** What a policy that never decides records as the reason. */
function pausedReasonOf(mode: UnattendedMode): PausedReason {
  return mode === 'pause_notify' ? 'mode_pause_notify' : 'mode_wait';
}

/**
 * The verdict of one question, in this order:
 * 1. a policy that never decides pauses (`wait`, `pause_notify`);
 * 2. an irreversible question goes on only with its safe option (`irreversible: safe_option`), and
 *    pauses when it declared none, or when the key says `pause_notify`;
 * 3. any other question goes on with the recommended option, and pauses when it has none or is
 *    `open` (a question without options always waits for the Producer: architecture 5.3).
 *
 * The option the daemon picks is always a label that exists in `options`.
 */
export function decideQuestion(
  policy: UnattendedPolicy,
  question: UnattendedQuestion,
): QuestionVerdict {
  if (policy.mode === 'wait' || policy.mode === 'pause_notify') {
    return { kind: 'paused', reason: pausedReasonOf(policy.mode) };
  }
  if (question.irreversible === true) {
    if (policy.irreversible === 'pause_notify') {
      return { kind: 'paused', reason: 'irreversible_pause' };
    }
    const { safeOption } = question;
    if (safeOption === undefined || !question.options.includes(safeOption)) {
      return { kind: 'paused', reason: 'irreversible_no_safe_option' };
    }
    return { kind: 'chosen', chosen: safeOption, reason: 'safe_option' };
  }
  const { recommended } = question;
  if (
    question.open === true ||
    recommended === undefined ||
    !question.options.includes(recommended)
  ) {
    return { kind: 'paused', reason: 'no_recommended' };
  }
  return { kind: 'chosen', chosen: recommended, reason: 'recommended' };
}

/**
 * The verdict of a call: the daemon answers only when it can answer every question. One that pauses
 * pauses the whole call, because the answers go back together.
 */
export function decideCall(
  policy: UnattendedPolicy,
  questions: readonly UnattendedQuestion[],
): CallVerdict {
  const verdicts = questions.map((question) => decideQuestion(policy, question));
  const paused = verdicts.find((verdict) => verdict.kind === 'paused');
  if (paused !== undefined) return { outcome: 'paused', reason: paused.reason, verdicts };
  const first = verdicts[0];
  return {
    outcome: 'chosen',
    reason: first?.kind === 'chosen' ? first.reason : 'recommended',
    verdicts,
  };
}

// ---- the override of a scenario ---------------------------------------------------------------

const WAIT_FOR = z.union([
  z.literal(0).transform(() => null),
  z.literal('0').transform(() => null),
  DurationTextSchema.refine((ms) => ms > 0),
]);

/**
 * The keys a scenario can override in its `configOverride` (dotted, as `ideas.drain`; [proposta]).
 * `chat.unanswered.*` for a chat and a project, `schedule.unattended_decision.*` for a task.
 */
const CHAT_OVERRIDES = {
  'chat.unanswered.mode': z.enum(['wait_then_recommended', 'wait', 'recommended_now']),
  'chat.unanswered.wait_for': WAIT_FOR,
} as const;

const SCHEDULE_OVERRIDES = {
  'schedule.unattended_decision.mode': z.enum(UNATTENDED_DECISION_MODES),
  'schedule.unattended_decision.wait_for': DurationTextSchema.refine((ms) => ms > 0),
  'schedule.unattended_decision.irreversible': z.enum(UNATTENDED_IRREVERSIBLE_MODES),
} as const;

/** The problems of an override that did not fit its key, for the caller to log. */
export interface OverrideProblem {
  readonly key: string;
  readonly message: string;
}

/**
 * The keys of the file with the override of the scenario put over them. A value that does not fit
 * its key is left out and comes back in `problems`.
 */
export function applyScenarioOverride(
  base: {
    readonly chat: ChatUnansweredSettings;
    readonly schedule: UnattendedDecisionSettings;
  },
  override: JsonObject | undefined,
): {
  chat: ChatUnansweredSettings;
  schedule: UnattendedDecisionSettings;
  problems: OverrideProblem[];
} {
  const chat: Record<string, unknown> = { ...base.chat };
  const schedule: Record<string, unknown> = { ...base.schedule };
  const problems: OverrideProblem[] = [];
  const read = (
    schemas: Readonly<Record<string, z.ZodType>>,
    prefix: string,
    into: Record<string, unknown>,
  ): void => {
    for (const [key, schema] of Object.entries(schemas)) {
      const given = override?.[key];
      if (given === undefined) continue;
      const parsed = schema.safeParse(given);
      if (!parsed.success) {
        problems.push({
          key,
          message: parsed.error.issues.map((issue) => issue.message).join('; '),
        });
        continue;
      }
      into[key.slice(prefix.length)] = parsed.data;
    }
  };
  read(CHAT_OVERRIDES, 'chat.unanswered.', chat);
  read(SCHEDULE_OVERRIDES, 'schedule.unattended_decision.', schedule);
  return {
    chat: chat as ChatUnansweredSettings,
    schedule: schedule as UnattendedDecisionSettings,
    problems,
  };
}

/** The value of the rule `chat.unanswered` of a directive over the settings of a chat (5.17). */
export function applyUnansweredRule(
  base: ChatUnansweredSettings,
  rule: { readonly mode: ChatUnansweredSettings['mode']; readonly wait_for?: string | undefined },
): ChatUnansweredSettings {
  if (rule.wait_for === undefined) return { ...base, mode: rule.mode };
  const parsed = WAIT_FOR.safeParse(rule.wait_for);
  return { mode: rule.mode, wait_for: parsed.success ? parsed.data : base.wait_for };
}
