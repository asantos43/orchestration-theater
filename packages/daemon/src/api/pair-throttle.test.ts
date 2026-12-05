// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { createSilentLogger } from '../logger.js';
import { RecordingSituations } from '../test-helpers.js';
import { ApiFailure } from './handlers.js';
import { requirePairName } from './pair-name.js';
import { makePairThrottle, PairThrottle } from './pair-throttle.js';

function make(overrides: Partial<ConstructorParameters<typeof PairThrottle>[0]> = {}) {
  const clock = { at: 1_000_000 };
  const situations = new RecordingSituations();
  const throttle = new PairThrottle({
    mode: 'window',
    max: 3,
    windowMs: 60_000,
    eventWindowMs: 30_000,
    now: () => clock.at,
    logger: createSilentLogger(),
    situations,
    ...overrides,
  });
  return { clock, situations, throttle };
}

function refusal(run: () => void): ApiFailure {
  try {
    run();
  } catch (error) {
    if (error instanceof ApiFailure) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('PairThrottle', () => {
  it('lets redeems through until `max` failures fall in the window', () => {
    const { throttle } = make();
    expect(() => {
      throttle.guard('device');
    }).not.toThrow();
    throttle.failed();
    throttle.failed();
    expect(() => {
      throttle.guard('device');
    }).not.toThrow();
    throttle.failed();
    const failure = refusal(() => {
      throttle.guard('device');
    });
    expect(failure.code).toBe('rate_limited');
    expect(failure.details).toMatchObject({ reason: 'throttled', retryAfterMs: 60_000 });
    expect(failure.headers).toEqual({ 'retry-after': '60' });
  });

  it('counts the three surfaces together', () => {
    const { throttle } = make();
    throttle.failed();
    throttle.failed();
    throttle.failed();
    for (const surface of ['device', 'web', 'extension'] as const) {
      expect(
        refusal(() => {
          throttle.guard(surface);
        }).code,
      ).toBe('rate_limited');
    }
  });

  it('lets a redeem through again once the oldest failure leaves the window', () => {
    const { clock, throttle } = make();
    throttle.failed();
    clock.at += 10_000;
    throttle.failed();
    clock.at += 10_000;
    throttle.failed();
    clock.at += 1_000;
    // The oldest failure leaves after 60 s from its own time: 39 s are left.
    expect(
      refusal(() => {
        throttle.guard('device');
      }).details,
    ).toMatchObject({ retryAfterMs: 39_000 });
    clock.at += 38_999;
    expect(() => {
      throttle.guard('device');
    }).toThrow();
    clock.at += 1;
    expect(() => {
      throttle.guard('device');
    }).not.toThrow();
  });

  it('does not count a refusal: knocking does not keep the block up', () => {
    const { clock, throttle } = make();
    throttle.failed();
    throttle.failed();
    throttle.failed();
    for (let i = 0; i < 20; i += 1) {
      clock.at += 2_000;
      if (clock.at - 1_000_000 >= 60_000) break;
      expect(() => {
        throttle.guard('device');
      }).toThrow();
    }
    clock.at = 1_000_000 + 60_000;
    expect(() => {
      throttle.guard('device');
    }).not.toThrow();
  });

  it('rounds Retry-After up to whole seconds, with one second at least', () => {
    const { clock, throttle } = make();
    throttle.failed();
    throttle.failed();
    throttle.failed();
    clock.at += 59_999;
    expect(
      refusal(() => {
        throttle.guard('device');
      }).headers,
    ).toEqual({ 'retry-after': '1' });
    clock.at -= 59_499;
    expect(
      refusal(() => {
        throttle.guard('device');
      }).headers,
    ).toEqual({ 'retry-after': '60' });
  });

  it('tells the refusal once per event window, with the count of the ones held back', () => {
    const { clock, situations, throttle } = make();
    throttle.failed();
    throttle.failed();
    throttle.failed();
    for (let i = 0; i < 3; i += 1)
      expect(() => {
        throttle.guard('web');
      }).toThrow();
    expect(situations.of('api.pair.throttled')).toEqual([
      { surface: 'web', retryAfterMs: 60_000, suppressed: 0 },
    ]);
    clock.at += 30_000;
    expect(() => {
      throttle.guard('extension');
    }).toThrow();
    expect(situations.of('api.pair.throttled')).toEqual([
      { surface: 'web', retryAfterMs: 60_000, suppressed: 0 },
      { surface: 'extension', retryAfterMs: 30_000, suppressed: 2 },
    ]);
  });

  it('is off: nothing is counted or refused, and no event', () => {
    const { situations, throttle } = make({ mode: 'off' });
    for (let i = 0; i < 50; i += 1) throttle.failed();
    expect(() => {
      throttle.guard('device');
    }).not.toThrow();
    expect(situations.recorded).toEqual([]);
  });

  it('is built from the configuration (`api.pair.throttle*`)', () => {
    const config = parseConfig('api:\n  pair:\n    throttle_max: 2\n    throttle_window: 30s\n');
    const situations = new RecordingSituations();
    const clock = { at: 5 };
    const throttle = makePairThrottle(config, {
      now: () => clock.at,
      logger: createSilentLogger(),
      situations,
    });
    throttle.failed();
    throttle.failed();
    expect(
      refusal(() => {
        throttle.guard('device');
      }).details,
    ).toMatchObject({ retryAfterMs: 30_000 });
    expect(situations.of('api.pair.throttled')).toHaveLength(1);
  });
});

describe('requirePairName', () => {
  it('cleans the name before it reaches the list, the events and the log', () => {
    expect(requirePairName('  Phone\u001b[31m of‮ Ana\u0007 ')).toBe('Phone of Ana');
    expect(requirePairName('\u001b]0;pwned\u0007Tablet')).toBe('Tablet');
    expect(requirePairName('a'.repeat(300))).toHaveLength(64);
  });

  it('refuses, as invalid_input, a name with nothing printable left', () => {
    for (const hostile of ['\u001b[2J', '‮​', '\u0000\u0001', '   ']) {
      const failure = refusal(() => requirePairName(hostile));
      expect(failure.code).toBe('invalid_input');
    }
  });
});
