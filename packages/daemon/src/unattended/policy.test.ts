// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { DaemonConfigSchema } from '../config.js';
import {
  applyScenarioOverride,
  applyUnansweredRule,
  chatPolicy,
  decideCall,
  decideQuestion,
  schedulePolicy,
  type UnattendedPolicy,
  type UnattendedQuestion,
} from './policy.js';

const OPTIONS = ['Merge', 'Wait'];

function question(extra: Partial<UnattendedQuestion> = {}): UnattendedQuestion {
  return { question: 'Merge it?', options: OPTIONS, recommended: 'Wait', ...extra };
}

function policy(extra: Partial<UnattendedPolicy> = {}): UnattendedPolicy {
  return {
    source: 'schedule',
    mode: 'wait_then_recommended',
    waitMs: 3_600_000,
    irreversible: 'safe_option',
    ...extra,
  };
}

describe('the keys of the decision nobody answers', () => {
  it('has the defaults of the plan: chat 30 min recommended, task 1 h recommended, irreversible safe_option', () => {
    const config = DaemonConfigSchema.parse({});
    expect(config.chat.unanswered).toEqual({ mode: 'wait_then_recommended', wait_for: 1_800_000 });
    expect(config.schedule.unattended_decision).toEqual({
      mode: 'wait_then_recommended',
      wait_for: 3_600_000,
      irreversible: 'safe_option',
    });
  });

  it('reads the durations and the modes of the file; chat wait_for 0 waits with no deadline', () => {
    const config = DaemonConfigSchema.parse({
      chat: { unanswered: { mode: 'recommended_now', wait_for: 0 } },
      schedule: {
        unattended_decision: { mode: 'pause_notify', wait_for: '2h', irreversible: 'pause_notify' },
      },
    });
    expect(config.chat.unanswered).toEqual({ mode: 'recommended_now', wait_for: null });
    expect(config.schedule.unattended_decision).toEqual({
      mode: 'pause_notify',
      wait_for: 7_200_000,
      irreversible: 'pause_notify',
    });
  });

  it('refuses a zero wait of a task, an unknown mode and an unknown key', () => {
    const bad = (schedule: unknown): boolean => DaemonConfigSchema.safeParse({ schedule }).success;
    expect(bad({ unattended_decision: { wait_for: 0 } })).toBe(false);
    expect(bad({ unattended_decision: { mode: 'now' } })).toBe(false);
    expect(bad({ unattended_decision: { irreversible: 'merge' } })).toBe(false);
    expect(bad({ unattended_decision: { extra: 1 } })).toBe(false);
  });
});

describe('the policy of the keys', () => {
  it('turns chat.unanswered into a mode and a wait', () => {
    expect(chatPolicy({ mode: 'wait_then_recommended', wait_for: 60_000 }, 'safe_option')).toEqual({
      source: 'chat',
      mode: 'wait_then_recommended',
      waitMs: 60_000,
      irreversible: 'safe_option',
    });
    expect(chatPolicy({ mode: 'recommended_now', wait_for: 60_000 }, 'safe_option').waitMs).toBe(0);
    expect(chatPolicy({ mode: 'wait', wait_for: 60_000 }, 'safe_option').mode).toBe('wait');
    // `wait_for: 0` (null once read) is waiting with no deadline.
    expect(chatPolicy({ mode: 'wait_then_recommended', wait_for: null }, 'safe_option').mode).toBe(
      'wait',
    );
  });

  it('turns schedule.unattended_decision into a mode, a wait and the irreversible rule', () => {
    expect(
      schedulePolicy({
        mode: 'wait_then_recommended',
        wait_for: 5_000,
        irreversible: 'safe_option',
      }),
    ).toEqual({
      source: 'schedule',
      mode: 'wait_then_recommended',
      waitMs: 5_000,
      irreversible: 'safe_option',
    });
    expect(
      schedulePolicy({ mode: 'pause_notify', wait_for: 5_000, irreversible: 'pause_notify' }),
    ).toMatchObject({ mode: 'pause_notify', irreversible: 'pause_notify' });
  });
});

describe('decideQuestion', () => {
  it('goes on with the recommended option when the rule decides', () => {
    expect(decideQuestion(policy(), question())).toEqual({
      kind: 'chosen',
      chosen: 'Wait',
      reason: 'recommended',
    });
    expect(
      decideQuestion(policy({ mode: 'recommended_now', waitMs: 0 }), question()),
    ).toMatchObject({ kind: 'chosen', chosen: 'Wait' });
  });

  it('pauses, and says why, when the rule never decides', () => {
    expect(decideQuestion(policy({ mode: 'pause_notify' }), question())).toEqual({
      kind: 'paused',
      reason: 'mode_pause_notify',
    });
    expect(decideQuestion(policy({ mode: 'wait' }), question())).toEqual({
      kind: 'paused',
      reason: 'mode_wait',
    });
  });

  it('pauses with no recommended option, with one that is not an option, and on an open question', () => {
    const none = { kind: 'paused', reason: 'no_recommended' };
    expect(decideQuestion(policy(), question({ recommended: undefined }))).toEqual(none);
    expect(decideQuestion(policy(), question({ recommended: 'Maybe' }))).toEqual(none);
    expect(decideQuestion(policy(), question({ open: true, options: [] }))).toEqual(none);
  });

  it('an irreversible question goes on only with its safe option, never the recommended one', () => {
    expect(
      decideQuestion(
        policy(),
        question({ irreversible: true, recommended: 'Merge', safeOption: 'Wait' }),
      ),
    ).toEqual({ kind: 'chosen', chosen: 'Wait', reason: 'safe_option' });
  });

  it('an irreversible question with no safe option pauses, whatever it recommends', () => {
    const verdict = { kind: 'paused', reason: 'irreversible_no_safe_option' };
    expect(
      decideQuestion(policy(), question({ irreversible: true, recommended: 'Merge' })),
    ).toEqual(verdict);
    // a safe option that is not one of the options is no safe option
    expect(
      decideQuestion(policy(), question({ irreversible: true, safeOption: 'Elsewhere' })),
    ).toEqual(verdict);
  });

  it('irreversible: pause_notify pauses an irreversible question even with a safe option', () => {
    expect(
      decideQuestion(
        policy({ irreversible: 'pause_notify' }),
        question({ irreversible: true, safeOption: 'Wait' }),
      ),
    ).toEqual({ kind: 'paused', reason: 'irreversible_pause' });
  });
});

describe('decideCall', () => {
  it('answers when every question can be answered, with the reason of the first', () => {
    const verdict = decideCall(policy(), [
      question(),
      question({ irreversible: true, safeOption: 'Wait' }),
    ]);
    expect(verdict.outcome).toBe('chosen');
    expect(verdict.reason).toBe('recommended');
    expect(verdict.verdicts.map((each) => each.kind)).toEqual(['chosen', 'chosen']);
  });

  it('one question that pauses pauses the whole call', () => {
    const verdict = decideCall(policy(), [question(), question({ irreversible: true })]);
    expect(verdict).toMatchObject({ outcome: 'paused', reason: 'irreversible_no_safe_option' });
  });
});

describe('the override of a scenario', () => {
  const base = {
    chat: { mode: 'wait_then_recommended' as const, wait_for: 1_800_000 as number | null },
    schedule: {
      mode: 'wait_then_recommended' as const,
      wait_for: 3_600_000,
      irreversible: 'safe_option' as const,
    },
  };

  it('puts the dotted keys of the scenario over the file', () => {
    const over = applyScenarioOverride(base, {
      'schedule.unattended_decision.mode': 'pause_notify',
      'schedule.unattended_decision.wait_for': '10m',
      'schedule.unattended_decision.irreversible': 'pause_notify',
      'chat.unanswered.mode': 'wait',
      'chat.unanswered.wait_for': '0',
    });
    expect(over.problems).toEqual([]);
    expect(over.schedule).toEqual({
      mode: 'pause_notify',
      wait_for: 600_000,
      irreversible: 'pause_notify',
    });
    expect(over.chat).toEqual({ mode: 'wait', wait_for: null });
  });

  it('leaves out a value that does not fit its key and says which', () => {
    const over = applyScenarioOverride(base, {
      'schedule.unattended_decision.mode': 'sometimes',
      'schedule.unattended_decision.wait_for': '0',
    });
    expect(over.schedule).toEqual(base.schedule);
    expect(over.problems.map((problem) => problem.key)).toEqual([
      'schedule.unattended_decision.mode',
      'schedule.unattended_decision.wait_for',
    ]);
  });

  it('changes nothing without an override', () => {
    expect(applyScenarioOverride(base, undefined)).toEqual({ ...base, problems: [] });
  });
});

describe('the order of the Producer over chat.unanswered', () => {
  it('changes the mode and, when it gives one, the wait', () => {
    const base = { mode: 'wait_then_recommended' as const, wait_for: 1_800_000 as number | null };
    expect(applyUnansweredRule(base, { mode: 'wait' })).toEqual({
      mode: 'wait',
      wait_for: 1_800_000,
    });
    expect(applyUnansweredRule(base, { mode: 'wait_then_recommended', wait_for: '5m' })).toEqual({
      mode: 'wait_then_recommended',
      wait_for: 300_000,
    });
    expect(applyUnansweredRule(base, { mode: 'wait_then_recommended', wait_for: '0' })).toEqual({
      mode: 'wait_then_recommended',
      wait_for: null,
    });
  });
});
