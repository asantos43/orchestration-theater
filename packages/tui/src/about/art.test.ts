// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { MOCKUP_COMPACT, MOCKUP_WIDE } from './art.fixture.js';
import {
  COMPACT_ART,
  LETREIRO_FINO,
  LETREIRO_GROSSO,
  WIDE_ART,
  compactArt,
  gradientClass,
  gridText,
  halfBlocks,
  wideArt,
  type ArtClass,
  type ArtGrid,
} from './art.js';

/**
 * The art is the one the owner drew in the mockup (`tui.html`, option D): the grid is compared cell
 * by cell with what the functions of the mockup produce (`art.fixture.ts`), text and class.
 */

const CODE: Readonly<Record<ArtClass, string>> = {
  '': '.',
  cortina: 'c',
  piso: 'p',
  bold: 'b',
  dim: 'd',
  g0: '0',
  g1: '1',
  g2: '2',
  g3: '3',
  g4: '4',
  g5: '5',
  g6: '6',
  g7: '7',
};

function classes(grid: ArtGrid): string[] {
  return grid.map((row) => row.map((cell) => CODE[cell.k]).join(''));
}

describe('the art of the curtain, against the mockup', () => {
  it('the wide art is 80x12, cell by cell the mockup one', () => {
    const grid = wideArt([
      { text: 'Orchestration Theater', k: 'bold' },
      { text: 'orquestração multi-agente e multi-conta', k: 'dim' },
    ]);
    expect(grid).toHaveLength(WIDE_ART.height);
    for (const row of grid) expect(row).toHaveLength(WIDE_ART.width);
    expect(gridText(grid)).toEqual(MOCKUP_WIDE.map((row) => row.t));
    expect(classes(grid)).toEqual(MOCKUP_WIDE.map((row) => row.k));
  });

  it('the compact art is 56x8, cell by cell the mockup one', () => {
    const grid = compactArt([{ text: 'Orchestration Theater', k: 'bold' }]);
    expect(grid).toHaveLength(COMPACT_ART.height);
    for (const row of grid) expect(row).toHaveLength(COMPACT_ART.width);
    expect(gridText(grid)).toEqual(MOCKUP_COMPACT.map((row) => row.t));
    expect(classes(grid)).toEqual(MOCKUP_COMPACT.map((row) => row.k));
  });

  it('the signs are the sizes of the mockup: 62x4 the thick one and 47x3 the thin one', () => {
    expect(LETREIRO_GROSSO).toHaveLength(4);
    expect(LETREIRO_GROSSO.every((row) => row.length === 62)).toBe(true);
    expect(LETREIRO_FINO).toHaveLength(3);
    expect(LETREIRO_FINO.every((row) => row.length === 47)).toBe(true);
  });

  it('the half blocks join two rows of dots into one row of characters', () => {
    expect(halfBlocks(['#.#.', '.###'])).toEqual(['▀▄█▄']);
    expect(halfBlocks(['##', '..', '..', '##'])).toEqual(['▀▀', '▄▄']);
  });

  it('the gradient has 8 classes, the first at the start of the sign and the last at its end', () => {
    expect(gradientClass(0, 62)).toBe('g0');
    expect(gradientClass(31, 62)).toBe('g4');
    expect(gradientClass(61, 62)).toBe('g7');
    expect(gradientClass(62, 62)).toBe('g7');
  });
});
