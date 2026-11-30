// SPDX-License-Identifier: MPL-2.0
import type { askProducerInput } from '@otheater/core';
import type { DecisionUnattendedPayload, UnattendedOrigin } from '@otheater/protocol';
import type { z } from 'zod';
import { sleepOrAbort } from '../workflows/steps/support.js';
import {
  decideCall,
  type CallVerdict,
  type UnattendedPolicy,
  type UnattendedQuestion,
} from './policy.js';
import type { UnattendedPort } from './service.js';

/** The facts of the questions of `ask_producer` that the verdict depends on. */
export function questionsOfInput(input: z.infer<typeof askProducerInput>): UnattendedQuestion[] {
  return input.questions.map((question) => ({
    question: question.question,
    options: (question.options ?? []).map((option) => option.label),
    recommended: question.recommended,
    open: question.open,
    irreversible: question.irreversible,
    safeOption: question.safe_option,
  }));
}

/** The payload of `decision.unattended` for a verdict. */
export function unattendedPayload(args: {
  readonly decisionId: string;
  readonly origin: UnattendedOrigin;
  readonly policy: UnattendedPolicy;
  readonly questions: readonly UnattendedQuestion[];
  readonly verdict: CallVerdict;
  readonly waitedMs: number;
  readonly node?: string | undefined;
}): DecisionUnattendedPayload {
  const { verdict } = args;
  return {
    decisionId: args.decisionId,
    origin: args.origin,
    outcome: verdict.outcome,
    reason: verdict.reason,
    mode: args.policy.mode,
    waitedMs: args.waitedMs,
    ...(args.node === undefined ? {} : { node: args.node }),
    choices: args.questions.map((question, index) => {
      const each = verdict.verdicts[index];
      return {
        question: question.question.slice(0, 200),
        chosen: each?.kind === 'chosen' && verdict.outcome === 'chosen' ? each.chosen : null,
        recommended: question.recommended ?? null,
        safeOption: question.safeOption ?? null,
        irreversible: question.irreversible === true,
      };
    }),
  };
}

/** What a watched question of the prompt queue gives the watcher. */
export interface WatchedQuestion {
  readonly scenarioId: string;
  readonly decisionId: string;
  readonly origin: UnattendedOrigin;
  readonly questions: readonly UnattendedQuestion[];
  /**
   * Answers the question for the daemon, one text per question. `false` when it was answered or
   * withdrawn in the meantime (the Producer won the race).
   */
  readonly answer: (answers: readonly string[]) => Promise<boolean>;
}

/**
 * Watches one open question of the prompt queue under the rule of its scenario (Phase 9b, P7,
 * N362). It writes `decision.unattended` and answers for the daemon when the rule says so:
 * - `wait`: nothing, the question waits for the Producer as it always did;
 * - `pause_notify`: records `paused` at once and leaves the question open (no timer);
 * - `wait_then_recommended` and `recommended_now`: after `waitMs` (0: at once), answers with the
 *   recommended option, or with the safe option of an irreversible question, and records
 *   `chosen`; when the verdict is to pause (an irreversible question with no safe option, one with
 *   no recommended option), it records `paused` and leaves the question open for good.
 *
 * `stop()` ends the watch (the question was answered, or the daemon is stopping); it is safe to
 * call it more than once. A failure of the watcher never reaches the Director's call: it is
 * reported to `onError` and the question simply keeps waiting.
 */
export function watchQuestion(
  port: UnattendedPort,
  watched: WatchedQuestion,
  onError: (error: unknown) => void,
): { stop(): void } {
  const controller = new AbortController();
  const stop = (): void => {
    controller.abort();
  };
  void (async () => {
    const policy = await port.policyFor(watched.scenarioId);
    if (policy.mode === 'wait' || controller.signal.aborted) return;
    const startedAt = port.clock.now();
    const verdict = decideCall(policy, watched.questions);
    const record = async (waitedMs: number): Promise<void> => {
      await port.record(
        watched.scenarioId,
        unattendedPayload({
          decisionId: watched.decisionId,
          origin: watched.origin,
          policy,
          questions: watched.questions,
          verdict,
          waitedMs,
        }),
      );
    };
    if (policy.mode === 'pause_notify') {
      await record(0);
      return;
    }
    if (!(await sleepOrAbort(port.clock, policy.waitMs, controller.signal))) return;
    const waitedMs = Math.max(0, port.clock.now() - startedAt);
    if (verdict.outcome === 'paused') {
      await record(waitedMs);
      return;
    }
    const answers = verdict.verdicts.map((each) => (each.kind === 'chosen' ? each.chosen : ''));
    // The Producer may have answered while the daemon thought: then there is nothing to record.
    if (await watched.answer(answers)) await record(waitedMs);
  })().catch(onError);
  return { stop };
}
