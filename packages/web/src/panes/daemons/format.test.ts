// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { agoOf, colonFingerprint, formatCode, formatRemaining } from './format.js';

describe('formatCode', () => {
  it('splits six digits in two groups of three', () => {
    expect(formatCode('482913')).toBe('482 913');
  });

  it('returns anything else as it came', () => {
    expect(formatCode('4829')).toBe('4829');
    expect(formatCode('48291a')).toBe('48291a');
  });
});

describe('colonFingerprint', () => {
  it('writes the hex in pairs of upper-case digits with colons', () => {
    expect(colonFingerprint('3fa95ce1')).toBe('3F:A9:5C:E1');
  });

  it('is empty for an empty text', () => {
    expect(colonFingerprint('')).toBe('');
  });
});

describe('formatRemaining', () => {
  it('writes minutes and seconds, rounding up to the second', () => {
    expect(formatRemaining(300_000)).toBe('05:00');
    expect(formatRemaining(272_001)).toBe('04:33');
    expect(formatRemaining(1)).toBe('00:01');
  });

  it('never goes below zero', () => {
    expect(formatRemaining(0)).toBe('00:00');
    expect(formatRemaining(-5_000)).toBe('00:00');
  });
});

describe('agoOf', () => {
  const now = 1_700_000_000_000;

  it('says never for a device that made no request', () => {
    expect(agoOf(null, now)).toEqual({ unit: 'never' });
  });

  it('says now under a minute, and for a clock that is behind', () => {
    expect(agoOf(now - 59_000, now)).toEqual({ unit: 'now' });
    expect(agoOf(now + 10_000, now)).toEqual({ unit: 'now' });
  });

  it('counts minutes, hours and days, rounding down', () => {
    expect(agoOf(now - 3 * 60_000 - 5_000, now)).toEqual({ unit: 'minutes', n: 3 });
    expect(agoOf(now - 125 * 60_000, now)).toEqual({ unit: 'hours', n: 2 });
    expect(agoOf(now - 12 * 24 * 3_600_000, now)).toEqual({ unit: 'days', n: 12 });
  });
});
