// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  IMAGE_LIMITS,
  PDF_LIMITS,
  anchoredScroll,
  clampZoom,
  formatBytes,
  formatPercent,
  parsePercent,
  resolveScale,
  stepZoom,
  wheelZoom,
} from './zoom.js';

describe('clampZoom and stepZoom', () => {
  it('keeps a scale inside the limits', () => {
    expect(clampZoom(100, PDF_LIMITS)).toBe(PDF_LIMITS.max);
    expect(clampZoom(0.001, PDF_LIMITS)).toBe(PDF_LIMITS.min);
    expect(clampZoom(1, PDF_LIMITS)).toBe(1);
  });

  it('goes to the nearer step in the direction asked', () => {
    expect(stepZoom(1, 1, IMAGE_LIMITS)).toBe(1.1);
    expect(stepZoom(1, -1, IMAGE_LIMITS)).toBe(0.9);
    expect(stepZoom(0.85, 1, IMAGE_LIMITS)).toBe(0.9);
    expect(stepZoom(0.85, -1, IMAGE_LIMITS)).toBe(0.8);
  });

  it('stops at the limits', () => {
    expect(stepZoom(PDF_LIMITS.max, 1, PDF_LIMITS)).toBe(PDF_LIMITS.max);
    expect(stepZoom(PDF_LIMITS.min, -1, PDF_LIMITS)).toBe(PDF_LIMITS.min);
  });
});

describe('wheelZoom', () => {
  it('zooms in and out by the same factor', () => {
    const up = wheelZoom(1, -100, IMAGE_LIMITS);
    const down = wheelZoom(up, 100, IMAGE_LIMITS);
    expect(up).toBeGreaterThan(1);
    expect(down).toBeCloseTo(1, 10);
  });
});

describe('resolveScale', () => {
  const content = { width: 1000, height: 500 };
  const room = { width: 500, height: 500 };

  it('is a number as it is, inside the limits', () => {
    expect(resolveScale(2, content, room, IMAGE_LIMITS)).toBe(2);
    expect(resolveScale(100, content, room, IMAGE_LIMITS)).toBe(IMAGE_LIMITS.max);
  });

  it('fits the width, or the whole page', () => {
    expect(resolveScale('fit-width', content, room, IMAGE_LIMITS)).toBe(0.5);
    expect(resolveScale('fit-page', { width: 500, height: 1000 }, room, IMAGE_LIMITS)).toBe(0.5);
  });

  it('fits but never above 100 % in auto', () => {
    expect(resolveScale('auto', { width: 100, height: 100 }, room, IMAGE_LIMITS)).toBe(1);
    expect(resolveScale('auto', content, room, IMAGE_LIMITS)).toBe(0.5);
  });

  it('takes the padding off the room', () => {
    expect(resolveScale('fit-width', content, room, IMAGE_LIMITS, 125)).toBe(0.25);
  });

  it('is 1 when the content has no size or the room is gone', () => {
    expect(resolveScale('auto', { width: 0, height: 0 }, room, IMAGE_LIMITS)).toBe(1);
    expect(resolveScale('fit-width', content, { width: 0, height: 0 }, IMAGE_LIMITS)).toBe(1);
  });
});

describe('the zoom box', () => {
  it('writes a scale as a percentage', () => {
    expect(formatPercent(1.5)).toBe('150%');
    expect(formatPercent(0.333)).toBe('33%');
  });

  it('reads what a person types', () => {
    expect(parsePercent('150', IMAGE_LIMITS)).toBe(1.5);
    expect(parsePercent(' 150 % ', IMAGE_LIMITS)).toBe(1.5);
    expect(parsePercent('99999', PDF_LIMITS)).toBe(PDF_LIMITS.max);
    expect(parsePercent('abc', IMAGE_LIMITS)).toBeNull();
    expect(parsePercent('0', IMAGE_LIMITS)).toBeNull();
    expect(parsePercent('-5', IMAGE_LIMITS)).toBeNull();
  });

  it('keeps the point under the pointer where it was', () => {
    // scroll 100, pointer at 50 of the box: the content point 150 goes to 300 when doubled, so the scroll is 250.
    expect(anchoredScroll(100, 50, 2)).toBe(250);
    expect(anchoredScroll(0, 0, 3)).toBe(0);
  });
});

describe('formatBytes', () => {
  it('writes a size with its unit', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1536)).toBe('1.5 KiB');
    expect(formatBytes(5 * 2 ** 20)).toBe('5.0 MiB');
    expect(formatBytes(20 * 2 ** 20)).toBe('20 MiB');
    expect(formatBytes(3 * 2 ** 40)).toBe('3.0 TiB');
  });
});
