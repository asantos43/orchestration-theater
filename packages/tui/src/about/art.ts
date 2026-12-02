// SPDX-License-Identifier: MPL-2.0
/**
 * The art of the "Sobre o OTheater" window and of the splash (N404): a stage curtain in half blocks
 * (`▀ ▄ █`) and shadows (`▓ ▌ ▐`), with an OTHEATER sign in a gradient and the floor of the stage.
 * Drawn by the owner in the mockup (option D, 2026-12-01); this is the port of its functions
 * (`halfBlocks`, `FONT_GROSSA`, `FONT_FINA`, `letreiroDe`, `cortina`, `arteLarga`, `arteCompacta`), cell
 * by cell, so the grid is the same one. Plain Unicode, no Nerd Font.
 */

/** The class of a cell: it says which colour the cell takes (see `color.ts`). */
export type ArtClass =
  '' | 'cortina' | 'piso' | 'bold' | 'dim' | 'g0' | 'g1' | 'g2' | 'g3' | 'g4' | 'g5' | 'g6' | 'g7';

export interface ArtCell {
  readonly c: string;
  readonly k: ArtClass;
}

/** A rectangular grid of cells, row by row. */
export type ArtGrid = readonly (readonly ArtCell[])[];

/** The width and height of the wide art (80 columns or more of terminal). */
export const WIDE_ART = { width: 80, height: 12 } as const;
/** The width and height of the compact art (below 80 columns). */
export const COMPACT_ART = { width: 56, height: 8 } as const;

/** Each cell joins two "pixels" of the pattern in the vertical: `#` is on, anything else is off. */
export function halfBlocks(rows: readonly string[]): string[] {
  const out: string[] = [];
  for (let y = 0; y < rows.length; y += 2) {
    const a = rows[y] ?? '';
    const b = rows[y + 1] ?? '';
    let line = '';
    for (let x = 0; x < a.length; x++) {
      const top = a[x] === '#';
      const bottom = b[x] === '#';
      line += top && bottom ? '█' : top ? '▀' : bottom ? '▄' : ' ';
    }
    out.push(line);
  }
  return out;
}

type Font = Readonly<Record<string, readonly string[]>>;

/** The thick sign: 8 pixels of height, which is 4 lines. */
export const FONT_GROSSA: Font = {
  O: ['.####.', '##..##', '##..##', '##..##', '##..##', '##..##', '##..##', '.####.'],
  T: ['######', '######', '..##..', '..##..', '..##..', '..##..', '..##..', '..##..'],
  H: ['##..##', '##..##', '##..##', '######', '######', '##..##', '##..##', '##..##'],
  E: ['######', '##....', '##....', '#####.', '##....', '##....', '##....', '######'],
  A: ['.####.', '##..##', '##..##', '######', '##..##', '##..##', '##..##', '##..##'],
  R: ['#####.', '##..##', '##..##', '#####.', '####..', '##.##.', '##..##', '##..##'],
};

/** The thin sign: 6 pixels of height, which is 3 lines. */
export const FONT_FINA: Font = {
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '.###.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..'],
  H: ['#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  E: ['#####', '#....', '####.', '#....', '#....', '#####'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#'],
  R: ['####.', '#...#', '####.', '#.#..', '#..#.', '#...#'],
};

/** The word OTHEATER in the given font, `gap` pixels between the letters. */
export function letreiroDe(font: Font, gap: number): string[] {
  const height = font.O?.length ?? 0;
  const rows: string[] = [];
  for (let y = 0; y < height; y++) {
    rows.push(
      'OTHEATER'
        .split('')
        .map((letter) => font[letter]?.[y] ?? '')
        .join('.'.repeat(gap)),
    );
  }
  return halfBlocks(rows);
}

/** 62 columns by 4 lines. */
export const LETREIRO_GROSSO: readonly string[] = letreiroDe(FONT_GROSSA, 2);
/** 47 columns by 3 lines. */
export const LETREIRO_FINO: readonly string[] = letreiroDe(FONT_FINA, 1);

const PANOS_LARGOS: readonly string[] = [
  '██▓█▓██',
  '██▓█▓█▌',
  '█▓█▓██ ',
  '██▓█▌  ',
  '█▓█▌   ',
  '▓█▌    ',
  '█▓▌    ',
  '██▓▌   ',
  '███▓▌  ',
];
const PANOS_COMPACTOS: readonly string[] = ['█▓█▌', '█▓▌ ', '▓▌  ', '█▌  ', '█▓▌ '];

/** The wide art tells what it is for in two lines. The words come from the catalogue. */
export interface ArtLine {
  readonly text: string;
  readonly k: 'bold' | 'dim';
}

const mirror = (text: string): string =>
  text
    .split('')
    .reverse()
    .map((c) => (c === '▌' ? '▐' : c))
    .join('');

/** The gradient class of a column of the sign: 8 classes, from the gold (comedy) to the lilac (tragedy). */
export function gradientClass(index: number, length: number): ArtClass {
  return `g${String(Math.min(7, Math.floor((index / length) * 8)))}` as ArtClass;
}

class Canvas {
  readonly cells: ArtCell[][];

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.cells = Array.from({ length: height }, () =>
      Array.from({ length: width }, (): ArtCell => ({ c: ' ', k: '' })),
    );
  }

  put(x: number, y: number, text: string, k: ArtClass): void {
    const row = this.cells[y];
    if (row === undefined) return;
    for (let i = 0; i < text.length; i++) {
      const column = x + i;
      if (column < 0 || column >= this.width) continue;
      row[column] = { c: text[i] ?? ' ', k };
    }
  }
}

/** The curtain: the valance above, the drapes at the sides, the sign in the middle and the floor below. */
function cortina(
  width: number,
  panos: readonly string[],
  letreiro: readonly string[],
  linhas: readonly ArtLine[],
  height: number,
): ArtGrid {
  const canvas = new Canvas(width, height);
  canvas.put(0, 0, '█'.repeat(width), 'cortina');
  canvas.put(0, 1, '▀█▀▀▀'.repeat(Math.ceil(width / 5)).slice(0, width), 'cortina');
  panos.forEach((pano, j) => {
    canvas.put(0, 2 + j, pano, 'cortina');
    canvas.put(width - pano.length, 2 + j, mirror(pano), 'cortina');
  });
  letreiro.forEach((line, j) => {
    const x = Math.floor((width - line.length) / 2);
    for (let i = 0; i < line.length; i++) {
      const c = line[i] ?? ' ';
      if (c !== ' ') canvas.put(x + i, 3 + j, c, gradientClass(i, line.length));
    }
  });
  let ly = 3 + letreiro.length + 1;
  for (const { text, k } of linhas) {
    canvas.put(Math.floor((width - text.length) / 2), ly++, text, k);
  }
  canvas.put(0, 2 + panos.length, '▀'.repeat(width), 'piso');
  return canvas.cells;
}

/** The wide art: 80 columns by 12 lines (the terminal has 80 columns or more). */
export function wideArt(lines: readonly ArtLine[]): ArtGrid {
  return cortina(WIDE_ART.width, PANOS_LARGOS, LETREIRO_GROSSO, lines, WIDE_ART.height);
}

/** The compact art: 56 columns by 8 lines (below 80 columns), with the thin sign. */
export function compactArt(lines: readonly ArtLine[]): ArtGrid {
  return cortina(COMPACT_ART.width, PANOS_COMPACTOS, LETREIRO_FINO, lines, COMPACT_ART.height);
}

/** The text of the grid, one string per row (the tests and the plain output use it). */
export function gridText(grid: ArtGrid): string[] {
  return grid.map((row) => row.map((cell) => cell.c).join(''));
}
