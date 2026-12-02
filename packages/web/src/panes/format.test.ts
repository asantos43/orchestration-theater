// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { formatClock, formatReset } from './format.js';

const at = (day: number, hour: number, minute: number, second = 0): number =>
  new Date(2026, 11, day, hour, minute, second).getTime();

describe('formatClock', () => {
  it('writes hours, minutes and seconds with two digits', () => {
    expect(formatClock(at(2, 9, 5, 7))).toBe('09:05:07');
    expect(formatClock(at(2, 23, 59, 59))).toBe('23:59:59');
  });
});

describe('formatReset', () => {
  it('writes only the time when the reset falls on the same day', () => {
    expect(formatReset(at(2, 11, 30), at(2, 8, 0), 'en')).toBe('11:30');
  });

  it('adds the short weekday when it falls on another day', () => {
    // 2026-12-08 is a Tuesday.
    expect(formatReset(at(8, 9, 0), at(2, 8, 0), 'en')).toBe('Tue 09:00');
  });

  it('takes the weekday from the language and drops the final dot', () => {
    const text = formatReset(at(8, 9, 0), at(2, 8, 0), 'pt-BR');
    expect(text).toMatch(/^ter 09:00$/);
  });

  it('falls back to English for a language tag the browser does not know', () => {
    expect(formatReset(at(8, 9, 0), at(2, 8, 0), 'not a tag!')).toBe('Tue 09:00');
  });
});
