// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { aboutLayout, WIDE_MIN_COLUMNS } from './layout.js';
import { splashArt, splashBar } from './splash.js';

/** The window of the "Sobre" (the mockup's 140x42) and which art the window and the splash draw. */

describe('aboutLayout', () => {
  it('at 140x42 the window is the mockup one: wide art, 92 columns, 37 rows', () => {
    const layout = aboutLayout('auto', { columns: 140, rows: 42 });
    expect(layout).toMatchObject({ art: 'wide', width: 92, height: 37, longBody: true });
  });

  it('auto takes the wide art from the columns the window fits in, and the compact one below', () => {
    expect(aboutLayout('auto', { columns: WIDE_MIN_COLUMNS, rows: 42 }).art).toBe('wide');
    const compact = aboutLayout('auto', { columns: WIDE_MIN_COLUMNS - 1, rows: 42 });
    expect(compact.art).toBe('compact');
    expect(compact.longBody).toBe(false);
  });

  it('full and compact force the art whatever the width', () => {
    expect(aboutLayout('full', { columns: 60, rows: 42 })).toMatchObject({
      art: 'wide',
      width: 58,
    });
    expect(aboutLayout('compact', { columns: 140, rows: 42 })).toMatchObject({
      art: 'compact',
      width: 60,
      height: 36,
    });
  });

  it('the art is dropped when the rows do not allow it, and the window shrinks to the body', () => {
    const layout = aboutLayout('auto', { columns: 140, rows: 30 });
    expect(layout.art).toBe('none');
    expect(layout.height).toBe(24);
  });

  it('the window never asks for more than the screen has in width', () => {
    expect(aboutLayout('auto', { columns: 40, rows: 42 }).width).toBe(38);
  });
});

describe('splashArt', () => {
  it('auto: the wide art from 80 columns, the compact one below', () => {
    expect(splashArt('auto', { columns: 80, rows: 24 })).toBe('wide');
    expect(splashArt('auto', { columns: 79, rows: 24 })).toBe('compact');
  });

  it('full and compact force the art', () => {
    expect(splashArt('full', { columns: 60, rows: 24 })).toBe('wide');
    expect(splashArt('compact', { columns: 140, rows: 24 })).toBe('compact');
  });

  it('no art when the rows are short for it and the lines under it', () => {
    expect(splashArt('auto', { columns: 140, rows: 17 })).toBe('wide');
    expect(splashArt('auto', { columns: 140, rows: 16 })).toBe('none');
    expect(splashArt('compact', { columns: 140, rows: 13 })).toBe('compact');
    expect(splashArt('compact', { columns: 140, rows: 12 })).toBe('none');
  });
});

describe('splashBar', () => {
  it('fills the cells that have elapsed and keeps the width', () => {
    expect(splashBar(0, 4)).toBe('░░░░');
    expect(splashBar(2, 4)).toBe('██░░');
    expect(splashBar(4, 4)).toBe('████');
  });

  it('never goes under zero or over the width', () => {
    expect(splashBar(-3, 4)).toBe('░░░░');
    expect(splashBar(9, 4)).toBe('████');
    expect(splashBar(1.6, 4)).toBe('██░░');
  });
});
