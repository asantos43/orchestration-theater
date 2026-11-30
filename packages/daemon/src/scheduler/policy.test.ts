// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { parseScheduleRules, resolveSchedulePolicy, SCHEDULE_PRESETS } from './policy.js';

const HOUR = 3_600_000;
const MINUTE = 60_000;

function settings(yaml = '') {
  return parseConfig(yaml).schedule;
}

describe('the presets of the scheduler', () => {
  it('balanced keeps 12 h of missed window and 6 h of quota delay', () => {
    expect(SCHEDULE_PRESETS.balanced).toMatchObject({
      missedWindowMs: 12 * HOUR,
      quotaMaxDelayMs: 6 * HOUR,
    });
  });

  it('conservative is tighter and relaxed has no quota limit', () => {
    expect(SCHEDULE_PRESETS.conservative.missedWindowMs).toBeLessThan(12 * HOUR);
    expect(SCHEDULE_PRESETS.conservative.quotaMaxDelayMs).toBeLessThan(6 * HOUR);
    expect(SCHEDULE_PRESETS.relaxed.missedWindowMs).toBeGreaterThan(12 * HOUR);
    expect(SCHEDULE_PRESETS.relaxed.quotaMaxDelayMs).toBeNull();
  });
});

describe('parseScheduleRules', () => {
  it('reads the keys a schedule may carry', () => {
    expect(
      parseScheduleRules({
        scenario: 'scn-1',
        inputs: { a: 1 },
        version_range: '^1.0.0',
        overlap: 'queue',
        missed_mode: 'run_all',
        missed_window: '30m',
        quota_max_delay: 'unlimited',
      }),
    ).toEqual({
      scenario: 'scn-1',
      inputs: { a: 1 },
      versionRange: '^1.0.0',
      overlap: 'queue',
      missedMode: 'run_all',
      missedWindowMs: 30 * MINUTE,
      quotaMaxDelayMs: null,
    });
  });

  it('defaults the version range to the active version and ignores bad values', () => {
    expect(
      parseScheduleRules({
        scenario: '',
        inputs: [1],
        overlap: 'always',
        missed_mode: 7,
        missed_window: 'soon',
        quota_max_delay: -5,
      }),
    ).toEqual({ versionRange: '*' });
  });

  it('takes a number of milliseconds for a duration', () => {
    expect(parseScheduleRules({ missed_window: 5000, quota_max_delay: 1000 })).toMatchObject({
      missedWindowMs: 5000,
      quotaMaxDelayMs: 1000,
    });
  });
});

describe('resolveSchedulePolicy', () => {
  it('uses the balanced preset and the defaults of the config', () => {
    const policy = resolveSchedulePolicy(settings(), { rules: {} });
    expect(policy).toMatchObject({
      preset: 'balanced',
      overlap: 'skip',
      missedMode: 'run_once',
      missedWindowMs: 12 * HOUR,
      quotaMaxDelayMs: 6 * HOUR,
      graceMs: MINUTE,
      maxMoments: 100,
    });
  });

  it('the preset names the window and the delay when the keys are absent', () => {
    const policy = resolveSchedulePolicy(settings('schedule:\n  preset: relaxed\n'), {
      rules: {},
    });
    expect(policy).toMatchObject({
      preset: 'relaxed',
      missedWindowMs: 24 * HOUR,
      quotaMaxDelayMs: null,
    });
  });

  it('a global key wins over the preset and a rule of the schedule wins over both', () => {
    const config = settings(
      [
        'schedule:',
        '  preset: conservative',
        '  overlap: queue',
        '  missed:',
        '    window: 3h',
        '    mode: skip',
        '  quota:',
        '    max_delay: 4h',
        '',
      ].join('\n'),
    );
    expect(resolveSchedulePolicy(config, { rules: {} })).toMatchObject({
      overlap: 'queue',
      missedMode: 'skip',
      missedWindowMs: 3 * HOUR,
      quotaMaxDelayMs: 4 * HOUR,
    });
    expect(
      resolveSchedulePolicy(config, {
        rules: {
          overlap: 'replace',
          missed_mode: 'run_all',
          missed_window: '1h',
          quota_max_delay: '10m',
        },
      }),
    ).toMatchObject({
      overlap: 'replace',
      missedMode: 'run_all',
      missedWindowMs: HOUR,
      quotaMaxDelayMs: 10 * MINUTE,
    });
  });

  it('`unlimited` in the config means no delay limit', () => {
    const config = settings('schedule:\n  quota:\n    max_delay: unlimited\n');
    expect(resolveSchedulePolicy(config, { rules: {} }).quotaMaxDelayMs).toBeNull();
  });
});
