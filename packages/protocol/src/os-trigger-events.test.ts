// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { buildDaemonEvent, validateEventPayload } from './events.js';

describe('the events of the wake-up trigger (P9)', () => {
  const set = { system: 'systemd', trigger: 'next', at: 1_800_000_000_000 } as const;
  const failed = {
    system: 'task',
    action: 'set',
    error: 'schtasks /Create failed: denied',
  } as const;

  it('accepts schedule.os_trigger_set, with or without the schedule', () => {
    expect(validateEventPayload('schedule.os_trigger_set', 1, set)).toEqual(set);
    const perTask = { ...set, trigger: 'sch3', schedule: 'SCH3' };
    expect(validateEventPayload('schedule.os_trigger_set', 1, perTask)).toEqual(perTask);
  });

  it('refuses a set with an unknown system, a negative moment or an extra field', () => {
    expect(() =>
      validateEventPayload('schedule.os_trigger_set', 1, { ...set, system: 'cron' }),
    ).toThrow();
    expect(() => validateEventPayload('schedule.os_trigger_set', 1, { ...set, at: -1 })).toThrow();
    expect(() =>
      validateEventPayload('schedule.os_trigger_set', 1, { ...set, path: '/x' }),
    ).toThrow();
  });

  it('accepts schedule.os_trigger_failed for each action and for a platform with no adapter', () => {
    expect(validateEventPayload('schedule.os_trigger_failed', 1, failed)).toEqual(failed);
    for (const action of ['set', 'remove', 'list'] as const) {
      const payload = { system: 'none', action, error: 'no adapter', trigger: 'next' };
      expect(validateEventPayload('schedule.os_trigger_failed', 1, payload)).toEqual(payload);
    }
  });

  it('refuses a failure with no error text, a long one or an unknown action', () => {
    expect(() =>
      validateEventPayload('schedule.os_trigger_failed', 1, { ...failed, error: '' }),
    ).toThrow();
    expect(() =>
      validateEventPayload('schedule.os_trigger_failed', 1, { ...failed, error: 'x'.repeat(513) }),
    ).toThrow();
    expect(() =>
      validateEventPayload('schedule.os_trigger_failed', 1, { ...failed, action: 'arm' }),
    ).toThrow();
  });

  it('builds the envelope of both events', () => {
    expect(buildDaemonEvent('schedule.os_trigger_set', set)).toMatchObject({
      type: 'schedule.os_trigger_set',
      schemaVersion: 1,
      payload: set,
    });
    expect(buildDaemonEvent('schedule.os_trigger_failed', failed)).toMatchObject({
      type: 'schedule.os_trigger_failed',
      schemaVersion: 1,
      payload: failed,
    });
  });
});
