// SPDX-License-Identifier: MPL-2.0
import { InvalidInput, type ScheduleSpec } from '@otheater/core';
import { FakeClock } from '@otheater/core/testing';
import { describe, expect, it } from 'vitest';
import { assertCronExpression, computeNextFire } from './next-fire.js';

const SP = 'America/Sao_Paulo';
const NY = 'America/New_York';

const cron = (expression: string): ScheduleSpec => ({ kind: 'cron', expression });
const iso = (ms: number | undefined): string | undefined =>
  ms === undefined ? undefined : new Date(ms).toISOString();

/** Next moment of a cron expression strictly after `from` (ISO), as ISO. */
function nextCron(expression: string, timezone: string, from: string): string | undefined {
  const clock = new FakeClock(Date.parse(from));
  return iso(computeNextFire({ spec: cron(expression), timezone, after: clock.now() }));
}

describe('computeNextFire: cron', () => {
  it('is always strictly after the starting point', () => {
    expect(nextCron('0 9 * * *', SP, '2026-05-10T12:00:00Z')).toBe('2026-05-11T12:00:00.000Z');
    expect(nextCron('0 9 * * *', SP, '2026-05-10T11:59:59Z')).toBe('2026-05-10T12:00:00.000Z');
  });

  it('follows the zone of the schedule, not the one of the machine', () => {
    expect(nextCron('0 9 * * *', 'UTC', '2026-05-10T00:00:00Z')).toBe('2026-05-10T09:00:00.000Z');
    expect(nextCron('0 9 * * *', SP, '2026-05-10T00:00:00Z')).toBe('2026-05-10T12:00:00.000Z');
  });

  it('skips the months that do not have the day (end of month)', () => {
    // 09:00 on day 31, from 31 Jan 10:00 in Sao Paulo: February is skipped, the next is March.
    expect(nextCron('0 9 31 * *', SP, '2026-01-31T13:00:00Z')).toBe('2026-03-31T12:00:00.000Z');
  });

  it('knows the last day of the month', () => {
    expect(nextCron('0 9 L * *', SP, '2026-02-01T00:00:00Z')).toBe('2026-02-28T12:00:00.000Z');
    expect(nextCron('0 9 L * *', SP, '2028-02-01T00:00:00Z')).toBe('2028-02-29T12:00:00.000Z');
  });

  it('runs a time that the spring-forward change skipped at the next valid moment', () => {
    // 2026-03-08 02:30 does not exist in New York (clocks go from 02:00 to 03:00).
    expect(nextCron('30 2 * * *', NY, '2026-03-07T12:00:00Z')).toBe('2026-03-08T07:00:00.000Z');
    // And the day after it is the normal 02:30 (EDT, UTC-4).
    expect(nextCron('30 2 * * *', NY, '2026-03-08T08:00:00Z')).toBe('2026-03-09T06:30:00.000Z');
  });

  it('keeps the wall hour across the change (09:00 is 13:00 UTC after it)', () => {
    expect(nextCron('0 9 * * *', NY, '2026-03-07T15:00:00Z')).toBe('2026-03-08T13:00:00.000Z');
    expect(nextCron('0 9 * * *', NY, '2026-03-06T15:00:00Z')).toBe('2026-03-07T14:00:00.000Z');
  });

  it('runs a time that the fall-back change repeats only once', () => {
    // 2026-11-01 01:30 happens twice in New York; the schedule runs it once.
    const first = nextCron('30 1 * * *', NY, '2026-10-31T12:00:00Z');
    expect(first).toBe('2026-11-01T05:30:00.000Z');
    const second = nextCron('30 1 * * *', NY, '2026-11-01T05:30:00.000Z');
    expect(second).toBe('2026-11-02T06:30:00.000Z');
  });

  it('accepts a nickname', () => {
    expect(nextCron('@hourly', 'UTC', '2026-05-10T10:20:00Z')).toBe('2026-05-10T11:00:00.000Z');
  });

  it('can be driven moment by moment with a FakeClock', async () => {
    const clock = new FakeClock(Date.parse('2026-05-10T00:00:00Z'));
    const seen: (string | undefined)[] = [];
    for (let i = 0; i < 3; i += 1) {
      const next = computeNextFire({
        spec: cron('0 */6 * * *'),
        timezone: 'UTC',
        after: clock.now(),
      });
      seen.push(iso(next));
      await clock.advance((next ?? 0) - clock.now());
    }
    expect(seen).toEqual([
      '2026-05-10T06:00:00.000Z',
      '2026-05-10T12:00:00.000Z',
      '2026-05-10T18:00:00.000Z',
    ]);
  });
});

describe('computeNextFire: interval', () => {
  const spec: ScheduleSpec = { kind: 'interval', everyMs: 60 * 60_000 };

  it('counts from the END of the previous execution, not from its start', () => {
    const clock = new FakeClock(Date.parse('2026-05-10T10:00:00Z'));
    // The execution started at 09:00, ran for 50 minutes and ended at 09:50.
    const endedAt = Date.parse('2026-05-10T09:50:00Z');
    const next = computeNextFire({
      spec,
      timezone: 'UTC',
      after: clock.now(),
      lastEndedAt: endedAt,
    });
    expect(iso(next)).toBe('2026-05-10T10:50:00.000Z');
  });

  it('counts from the starting point when there was no execution yet', () => {
    const clock = new FakeClock(Date.parse('2026-05-10T10:00:00Z'));
    expect(iso(computeNextFire({ spec, timezone: 'UTC', after: clock.now() }))).toBe(
      '2026-05-10T11:00:00.000Z',
    );
    expect(
      iso(computeNextFire({ spec, timezone: 'UTC', after: clock.now(), lastEndedAt: null })),
    ).toBe('2026-05-10T11:00:00.000Z');
  });

  it('does not depend on the zone', () => {
    const at = Date.parse('2026-03-08T05:00:00Z');
    const a = computeNextFire({ spec, timezone: NY, after: at });
    const b = computeNextFire({ spec, timezone: 'UTC', after: at });
    expect(a).toBe(b);
    expect(iso(a)).toBe('2026-03-08T06:00:00.000Z');
  });

  it('may give a moment already overdue when the daemon was down for longer than the interval', () => {
    const after = Date.parse('2026-05-10T12:00:00Z');
    const next = computeNextFire({
      spec,
      timezone: 'UTC',
      after,
      lastEndedAt: Date.parse('2026-05-10T08:00:00Z'),
    });
    expect(iso(next)).toBe('2026-05-10T09:00:00.000Z');
    expect((next ?? Number.NaN) <= after).toBe(true);
  });
});

describe('computeNextFire: once', () => {
  const at = Date.parse('2026-06-01T15:00:00Z');
  const spec: ScheduleSpec = { kind: 'once', at };

  it('is its instant while it is in the future', () => {
    expect(computeNextFire({ spec, timezone: SP, after: at - 1 })).toBe(at);
  });

  it('is gone when the instant is the starting point or passed', () => {
    expect(computeNextFire({ spec, timezone: SP, after: at })).toBeUndefined();
    expect(computeNextFire({ spec, timezone: SP, after: at + 60_000 })).toBeUndefined();
  });
});

describe('computeNextFire: after_reset', () => {
  const resetsAt = Date.parse('2026-05-10T18:00:00Z');
  const base: ScheduleSpec = { kind: 'after_reset', profileId: 'acme', delayMs: 0 };

  it('fires at the reset the quota snapshot announced', () => {
    const after = Date.parse('2026-05-10T12:00:00Z');
    expect(computeNextFire({ spec: base, timezone: 'UTC', after, resetsAt })).toBe(resetsAt);
  });

  it('adds the delay after the reset', () => {
    const spec: ScheduleSpec = { ...base, delayMs: 5 * 60_000 };
    const after = Date.parse('2026-05-10T12:00:00Z');
    expect(iso(computeNextFire({ spec, timezone: 'UTC', after, resetsAt }))).toBe(
      '2026-05-10T18:05:00.000Z',
    );
  });

  it('has none while the reset is unknown', () => {
    const after = Date.parse('2026-05-10T12:00:00Z');
    expect(computeNextFire({ spec: base, timezone: 'UTC', after })).toBeUndefined();
    expect(computeNextFire({ spec: base, timezone: 'UTC', after, resetsAt: null })).toBeUndefined();
  });

  it('has none once that reset was already handled (starting point at or past it)', () => {
    expect(
      computeNextFire({ spec: base, timezone: 'UTC', after: resetsAt, resetsAt }),
    ).toBeUndefined();
    expect(
      computeNextFire({ spec: base, timezone: 'UTC', after: resetsAt + 1, resetsAt }),
    ).toBeUndefined();
  });
});

describe('invalid input', () => {
  it('rejects a cron expression that croner cannot read', () => {
    expect(() => {
      assertCronExpression('61 * * * *', 'UTC');
    }).toThrow(InvalidInput);
    expect(() =>
      computeNextFire({ spec: cron('not a cron at all'), timezone: 'UTC', after: 0 }),
    ).toThrow(InvalidInput);
  });

  it('rejects an unknown time zone', () => {
    expect(() => {
      assertCronExpression('0 9 * * *', 'Mars/Olympus');
    }).toThrow(InvalidInput);
    expect(() =>
      computeNextFire({ spec: cron('0 9 * * *'), timezone: 'Nowhere', after: 0 }),
    ).toThrow(InvalidInput);
  });

  it('accepts a good expression and zone', () => {
    expect(() => {
      assertCronExpression('*/5 9-17 * * 1-5', SP);
    }).not.toThrow();
  });

  it('rejects a starting point that is not a finite instant', () => {
    const spec: ScheduleSpec = { kind: 'interval', everyMs: 1000 };
    expect(() => computeNextFire({ spec, timezone: 'UTC', after: Number.NaN })).toThrow(
      InvalidInput,
    );
  });
});
