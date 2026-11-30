// SPDX-License-Identifier: MPL-2.0
import { UNANSWERED_MODES, type Clock, type Store } from '@otheater/core';
import { buildDaemonEvent, type DecisionUnattendedPayload } from '@otheater/protocol';
import type { Logger } from '../logger.js';
import type { ChatUnansweredSettings, UnattendedDecisionSettings } from './config.js';
import {
  applyScenarioOverride,
  applyUnansweredRule,
  chatPolicy,
  schedulePolicy,
  type UnattendedPolicy,
} from './policy.js';

/**
 * What the code that holds a question open needs to decide it alone (Phase 9b, P7, N362): the
 * clock of the wait, the rule in force for the scenario and the place to record what was done.
 * Both `ask_producer` (`orchestration/handlers.ts`) and the `approval` step of the workflow engine
 * take it as an optional port: without it, nothing is decided alone and the question waits for the
 * Producer, as before.
 */
export interface UnattendedPort {
  readonly clock: Clock;
  /** The rule in force for a scenario now (configuration, directive and override of the scenario). */
  policyFor(scenarioId: string): Promise<UnattendedPolicy>;
  /**
   * Records `decision.unattended` in the log of the scenario (and of the run, when there is one).
   * Pausing is only this: the question stays open and the event is written.
   *
   * [proposta] Nothing notifies yet: when P6 merges and the `Notifier` port exists, the call for
   * `outcome: paused` is made here, so both origins notify the same way.
   */
  record(scenarioId: string, payload: DecisionUnattendedPayload, playId?: string): Promise<void>;
}

export interface UnattendedOptions {
  readonly store: Store;
  readonly clock: Clock;
  /** The sections of the configuration of now (they can change on a reload). */
  readonly settings: () => {
    readonly chat: ChatUnansweredSettings;
    readonly schedule: UnattendedDecisionSettings;
  };
  /** The value of the rule `chat.unanswered` of the orders in force; `undefined` when there is none. */
  readonly rule?: (
    scenarioId: string,
  ) => Promise<{ mode: string; wait_for?: string | undefined } | undefined>;
  readonly logger?: Logger | undefined;
}

/**
 * The policy of a scenario, from the most specific to the least (architecture 5.17 and 5.20):
 * - a task is a scenario of a scheduled run, where nobody is looking: it follows
 *   `schedule.unattended_decision`, and its `configOverride` can change those keys;
 * - a chat or a project follows `chat.unanswered`, over which an order of the Producer (the rule
 *   key of the same name) and the `configOverride` of the scenario win.
 *
 * [proposta] Which keys a scenario follows is by its kind. A scenario that no longer exists follows
 * the chat keys.
 */
export function createUnattended(options: UnattendedOptions): UnattendedPort {
  const { store, clock, logger } = options;
  return {
    clock,
    async policyFor(scenarioId) {
      const base = options.settings();
      const scenario = await store.scenarios.get(scenarioId).catch(() => undefined);
      const over = applyScenarioOverride(base, scenario?.configOverride);
      for (const problem of over.problems) {
        logger?.warn(
          { scenarioId, key: problem.key, problem: problem.message },
          'unattended: override of the scenario ignored',
        );
      }
      if (scenario?.kind === 'task') return schedulePolicy(over.schedule);
      let chat = over.chat;
      const rule = await options.rule?.(scenarioId).catch(() => undefined);
      if (rule !== undefined && (UNANSWERED_MODES as readonly string[]).includes(rule.mode)) {
        chat = applyUnansweredRule(chat, {
          mode: rule.mode as ChatUnansweredSettings['mode'],
          wait_for: rule.wait_for,
        });
      }
      return chatPolicy(chat, over.schedule.irreversible);
    },
    async record(scenarioId, payload, playId) {
      await store.events.append({
        ...buildDaemonEvent('decision.unattended', payload),
        scenarioId,
        ...(playId === undefined ? {} : { playId }),
      });
    },
  };
}
