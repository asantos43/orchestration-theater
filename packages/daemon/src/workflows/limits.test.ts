// SPDX-License-Identifier: MPL-2.0
import { InvalidInput } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import {
  combineLimits,
  definitionLimits,
  limitReached,
  resolveScheduleCeiling,
  SCHEDULE_BUDGET_PRESETS,
  SCHEDULE_LIMIT_COMBINE_MODES,
  type RunLimits,
} from './limits.js';

describe('definitionLimits', () => {
  it('reads the three limits of a definition and leaves the loop counters out', () => {
    expect(definitionLimits({ budget_usd: 5, max_duration: '2h', max_steps: 30, redo: 2 })).toEqual(
      {
        budget_usd: { ceiling: 5, source: 'definition' },
        max_duration: { ceiling: 7_200_000, source: 'definition' },
        max_steps: { ceiling: 30, source: 'definition' },
      },
    );
  });

  it('has no limit when the definition has none, and drops a value the validator would refuse', () => {
    expect(definitionLimits(undefined)).toEqual({});
    expect(definitionLimits({ redo: 3 })).toEqual({});
    expect(definitionLimits({ budget_usd: -1, max_duration: 'soon', max_steps: 1.5 })).toEqual({});
  });
});

describe('the ceiling of a scheduled run (schedule.budget.*)', () => {
  it('is 1 h and US$ 5 in the balanced preset', () => {
    expect(SCHEDULE_BUDGET_PRESETS.balanced).toEqual({ maxDurationMs: 3_600_000, usd: 5 });
    expect(SCHEDULE_BUDGET_PRESETS.conservative.usd).toBeLessThan(
      SCHEDULE_BUDGET_PRESETS.balanced.usd,
    );
    expect(SCHEDULE_BUDGET_PRESETS.relaxed.usd).toBeGreaterThan(
      SCHEDULE_BUDGET_PRESETS.balanced.usd,
    );
    expect(resolveScheduleCeiling({})).toEqual({ maxDurationMs: 3_600_000, usd: 5 });
  });

  it('takes the keys that are set and the preset for the others', () => {
    expect(resolveScheduleCeiling({ usd: 2 })).toEqual({ maxDurationMs: 3_600_000, usd: 2 });
    expect(resolveScheduleCeiling({ maxDurationMs: 60_000 })).toEqual({
      maxDurationMs: 60_000,
      usd: 5,
    });
  });

  it('reads the keys of the configuration, with the modes of the combination', () => {
    expect(parseConfig('').schedule.budget).toEqual({ combine: 'min' });
    const set = parseConfig(
      'schedule:\n  budget:\n    max_duration: 30m\n    usd: 1.5\n    combine: config\n',
    ).schedule.budget;
    expect(set).toEqual({ max_duration: 1_800_000, usd: 1.5, combine: 'config' });
    expect(resolveScheduleCeiling({ maxDurationMs: set.max_duration, usd: set.usd })).toEqual({
      maxDurationMs: 1_800_000,
      usd: 1.5,
    });
    for (const mode of SCHEDULE_LIMIT_COMBINE_MODES) {
      expect(
        parseConfig(`schedule:\n  budget:\n    combine: ${mode}\n`).schedule.budget.combine,
      ).toBe(mode);
    }
  });

  it('rejects a mode that does not exist, a ceiling that is not positive and unknown keys', () => {
    expect(() => parseConfig('schedule:\n  budget:\n    combine: max\n')).toThrow(
      /schedule\.budget\.combine/,
    );
    expect(() => parseConfig('schedule:\n  budget:\n    usd: 0\n')).toThrow(InvalidInput);
    expect(() => parseConfig('schedule:\n  budget:\n    max_duration: soon\n')).toThrow(
      InvalidInput,
    );
    expect(() => parseConfig('schedule:\n  budget:\n    tokens: 10\n')).toThrow(InvalidInput);
  });
});

describe('combineLimits', () => {
  const definition: RunLimits = {
    budget_usd: { ceiling: 10, source: 'definition' },
    max_duration: { ceiling: 600_000, source: 'definition' },
    max_steps: { ceiling: 20, source: 'definition' },
  };
  const ceiling = { maxDurationMs: 3_600_000, usd: 5 };

  it('min (default): the smaller of the two counts, and the source says which', () => {
    expect(combineLimits(definition, ceiling)).toEqual({
      budget_usd: { ceiling: 5, source: 'schedule' },
      max_duration: { ceiling: 600_000, source: 'definition' },
      max_steps: { ceiling: 20, source: 'definition' },
    });
    expect(combineLimits(definition, ceiling, 'min')).toEqual(combineLimits(definition, ceiling));
  });

  it('definition: the definition counts, the configuration only fills what it leaves out', () => {
    expect(combineLimits(definition, ceiling, 'definition')).toEqual(definition);
    expect(combineLimits({}, ceiling, 'definition')).toEqual({
      budget_usd: { ceiling: 5, source: 'schedule' },
      max_duration: { ceiling: 3_600_000, source: 'schedule' },
    });
  });

  it('config: the configuration counts, the definition only fills what it leaves out', () => {
    expect(combineLimits(definition, ceiling, 'config')).toEqual({
      budget_usd: { ceiling: 5, source: 'schedule' },
      max_duration: { ceiling: 3_600_000, source: 'schedule' },
      max_steps: { ceiling: 20, source: 'definition' },
    });
    expect(combineLimits(definition, { usd: 5 }, 'config').max_duration).toEqual(
      definition.max_duration,
    );
  });

  it('a definition with no limits gets the ceiling, and no ceiling leaves the definition as it is', () => {
    expect(combineLimits({}, ceiling)).toEqual({
      budget_usd: { ceiling: 5, source: 'schedule' },
      max_duration: { ceiling: 3_600_000, source: 'schedule' },
    });
    expect(combineLimits(definition, {})).toEqual(definition);
  });

  it('the configuration has no ceiling of steps: max_steps is the definition', () => {
    expect(combineLimits({}, ceiling).max_steps).toBeUndefined();
  });
});

describe('limitReached', () => {
  const limits: RunLimits = {
    budget_usd: { ceiling: 5, source: 'definition' },
    max_duration: { ceiling: 1_000, source: 'schedule' },
    max_steps: { ceiling: 3, source: 'definition' },
  };

  it('is undefined below every ceiling and when there are no limits', () => {
    expect(limitReached(limits, { costUsd: 4.99, elapsedMs: 999, steps: 2 })).toBeUndefined();
    expect(limitReached({}, { costUsd: 1_000, elapsedMs: 1e9, steps: 1e6 })).toBeUndefined();
  });

  it('is reached AT the ceiling, as the budget of a binding is', () => {
    expect(limitReached(limits, { costUsd: 5, elapsedMs: 0, steps: 0 })).toEqual({
      limit: 'budget_usd',
      value: 5,
      ceiling: 5,
      source: 'definition',
    });
    expect(limitReached(limits, { costUsd: 0, elapsedMs: 1_000, steps: 0 })).toEqual({
      limit: 'max_duration',
      value: 1_000,
      ceiling: 1_000,
      source: 'schedule',
    });
    expect(limitReached(limits, { costUsd: 0, elapsedMs: 0, steps: 3 })?.limit).toBe('max_steps');
  });

  it('gives the first in the order budget_usd, max_duration, max_steps', () => {
    expect(limitReached(limits, { costUsd: 9, elapsedMs: 9_000, steps: 9 })?.limit).toBe(
      'budget_usd',
    );
    expect(limitReached(limits, { costUsd: 0, elapsedMs: 9_000, steps: 9 })?.limit).toBe(
      'max_duration',
    );
  });
});
