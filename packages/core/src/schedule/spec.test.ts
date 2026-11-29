// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { InvalidInput } from '../errors.js';
import {
  CronExpressionSchema,
  MIN_INTERVAL_MS,
  onceAtWallTime,
  ScheduleSpecSchema,
  scheduleParamsOf,
  scheduleSpecFrom,
  TimezoneSchema,
} from './spec.js';

describe('TimezoneSchema', () => {
  it('accepts IANA names and refuses the rest', () => {
    expect(TimezoneSchema.safeParse('America/Sao_Paulo').success).toBe(true);
    expect(TimezoneSchema.safeParse('UTC').success).toBe(true);
    expect(TimezoneSchema.safeParse('Mars/Olympus').success).toBe(false);
    expect(TimezoneSchema.safeParse('').success).toBe(false);
  });
});

describe('CronExpressionSchema', () => {
  it('takes five fields or a nickname, and nothing else', () => {
    expect(CronExpressionSchema.safeParse('0 9 * * 1-5').success).toBe(true);
    expect(CronExpressionSchema.safeParse('@daily').success).toBe(true);
    expect(CronExpressionSchema.safeParse('0 0 9 * * *').success).toBe(false);
    expect(CronExpressionSchema.safeParse('* * *').success).toBe(false);
    expect(CronExpressionSchema.safeParse('@sometimes').success).toBe(false);
  });
});

describe('ScheduleSpecSchema', () => {
  it('reads the four kinds', () => {
    expect(ScheduleSpecSchema.parse({ kind: 'once', at: 1_000 })).toEqual({
      kind: 'once',
      at: 1_000,
    });
    expect(ScheduleSpecSchema.parse({ kind: 'cron', expression: '0 9 * * *' })).toEqual({
      kind: 'cron',
      expression: '0 9 * * *',
    });
    expect(ScheduleSpecSchema.parse({ kind: 'interval', everyMs: 60_000 })).toEqual({
      kind: 'interval',
      everyMs: 60_000,
    });
    expect(ScheduleSpecSchema.parse({ kind: 'after_reset', profileId: 'acme' })).toEqual({
      kind: 'after_reset',
      profileId: 'acme',
      delayMs: 0,
    });
  });

  it('refuses an interval below the minimum, unknown fields and an unknown kind', () => {
    expect(
      ScheduleSpecSchema.safeParse({ kind: 'interval', everyMs: MIN_INTERVAL_MS - 1 }).success,
    ).toBe(false);
    expect(ScheduleSpecSchema.safeParse({ kind: 'interval', everyMs: 1500.5 }).success).toBe(false);
    expect(ScheduleSpecSchema.safeParse({ kind: 'once', at: 1, extra: true }).success).toBe(false);
    expect(ScheduleSpecSchema.safeParse({ kind: 'weekly' }).success).toBe(false);
    expect(ScheduleSpecSchema.safeParse({ kind: 'after_reset', profileId: '' }).success).toBe(
      false,
    );
    expect(
      ScheduleSpecSchema.safeParse({ kind: 'after_reset', profileId: 'a', delayMs: -1 }).success,
    ).toBe(false);
  });
});

describe('params and spec', () => {
  it('round-trip: the stored params and the kind give the spec back', () => {
    const specs = [
      ScheduleSpecSchema.parse({ kind: 'once', at: 5_000 }),
      ScheduleSpecSchema.parse({ kind: 'cron', expression: '*/5 * * * *' }),
      ScheduleSpecSchema.parse({ kind: 'interval', everyMs: 3_600_000 }),
      ScheduleSpecSchema.parse({
        kind: 'after_reset',
        profileId: 'acme',
        window: '5h',
        delayMs: 10,
      }),
    ];
    for (const spec of specs) {
      const params = scheduleParamsOf(spec);
      expect(params).not.toHaveProperty('kind');
      expect(scheduleSpecFrom(spec.kind, params)).toEqual(spec);
    }
  });

  it('a stored row that no longer parses is an InvalidInput', () => {
    expect(() => scheduleSpecFrom('interval', { everyMs: 1 })).toThrow(InvalidInput);
    expect(() => scheduleSpecFrom('cron', {})).toThrow(InvalidInput);
  });
});

describe('onceAtWallTime', () => {
  it('reads the wall time in the zone', () => {
    const spec = onceAtWallTime(
      { year: 2026, month: 12, day: 1, hour: 9, minute: 0 },
      'America/Sao_Paulo',
    );
    expect(spec).toEqual({ kind: 'once', at: Date.UTC(2026, 11, 1, 12, 0) });
  });

  it('refuses an unknown zone', () => {
    expect(() =>
      onceAtWallTime({ year: 2026, month: 12, day: 1, hour: 9, minute: 0 }, 'Nowhere'),
    ).toThrow(InvalidInput);
  });
});
