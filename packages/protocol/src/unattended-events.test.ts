// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { DAEMON_EVENT_TYPES } from './events.js';
import { DecisionUnattendedPayloadSchema, UNATTENDED_REASONS } from './unattended-events.js';

const chosen = {
  decisionId: 's1:ask:1a2b3c4d',
  origin: 'ask_producer',
  outcome: 'chosen',
  reason: 'safe_option',
  mode: 'wait_then_recommended',
  waitedMs: 3_600_000,
  choices: [
    {
      question: 'Merge it?',
      chosen: 'Wait',
      recommended: 'Merge',
      safeOption: 'Wait',
      irreversible: true,
    },
  ],
};

describe('decision.unattended (Phase 9b, P7, N362)', () => {
  it('is a registered event with a strict payload', () => {
    expect(DAEMON_EVENT_TYPES['decision.unattended'].payload).toBe(DecisionUnattendedPayloadSchema);
  });

  it('takes a choice made by the daemon and a pause of an approval node', () => {
    expect(DecisionUnattendedPayloadSchema.parse(chosen)).toEqual(chosen);
    const paused = {
      ...chosen,
      origin: 'approval',
      outcome: 'paused',
      reason: 'irreversible_no_safe_option',
      node: 'ask',
      choices: [{ ...chosen.choices[0], chosen: null, safeOption: null }],
    };
    expect(DecisionUnattendedPayloadSchema.parse(paused)).toEqual(paused);
  });

  it('refuses an unknown origin, outcome or reason, a negative wait and a field it does not know', () => {
    const bad = (extra: object): boolean =>
      DecisionUnattendedPayloadSchema.safeParse({ ...chosen, ...extra }).success;
    expect(bad({ origin: 'chat' })).toBe(false);
    expect(bad({ outcome: 'skipped' })).toBe(false);
    expect(bad({ reason: 'whim' })).toBe(false);
    expect(bad({ waitedMs: -1 })).toBe(false);
    expect(bad({ extra: true })).toBe(false);
    expect(bad({ choices: [{ question: 'x' }] })).toBe(false);
  });

  it('lists a reason for every way the daemon decides or does not', () => {
    expect([...UNATTENDED_REASONS]).toEqual([
      'recommended',
      'safe_option',
      'mode_wait',
      'mode_pause_notify',
      'no_recommended',
      'irreversible_no_safe_option',
      'irreversible_pause',
    ]);
  });
});
