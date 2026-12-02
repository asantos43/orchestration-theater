// SPDX-License-Identifier: MPL-2.0
import { cellWidth } from '@otheater/client';

/** One cell of what Ink wrote: the character and the colors in force (truecolor as `#rrggbb`). */
export interface AnsiCell {
  readonly c: string;
  /** `''`: the default color of the terminal. */
  readonly fg: string;
  readonly bg: string;
  readonly bold: boolean;
}

const BLANK: AnsiCell = { c: ' ', fg: '', bg: '', bold: false };

function hex(red: number, green: number, blue: number): string {
  return `#${[red, green, blue].map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The frame as Ink wrote it (with its escape sequences) as a grid of cells, one per column of the
 * terminal. Understands what the TUI writes: SGR with truecolor (`38;2`, `48;2`), the 16 colors
 * (kept as `ansi:N`, so a screen in the `terminal` theme is not mistaken for a hex one), bold, dim,
 * inverse, resets, and the hyperlinks (OSC 8), which take no cell. A character of two columns is
 * followed by an empty cell, so the columns line up with the mockup.
 */
export function parseAnsi(raw: string): AnsiCell[][] {
  const grid: AnsiCell[][] = [];
  let fg = '';
  let bg = '';
  let bold = false;
  let inverse = false;
  for (const line of raw.split('\n')) {
    const row: AnsiCell[] = [];
    let index = 0;
    while (index < line.length) {
      if (line[index] === '\x1b' && line[index + 1] === '[') {
        const end = line.slice(index).search(/[A-Za-z]/);
        if (end < 0) break;
        const final = line[index + end];
        if (final === 'm') {
          const codes = line
            .slice(index + 2, index + end)
            .split(';')
            .map((part) => (part === '' ? 0 : Number(part)));
          for (let at = 0; at < codes.length; at += 1) {
            const code = codes[at] ?? 0;
            if (code === 0) {
              fg = '';
              bg = '';
              bold = false;
              inverse = false;
            } else if (code === 1) bold = true;
            else if (code === 22) bold = false;
            else if (code === 7) inverse = true;
            else if (code === 27) inverse = false;
            else if (code === 39) fg = '';
            else if (code === 49) bg = '';
            else if ((code === 38 || code === 48) && codes[at + 1] === 2) {
              const color = hex(codes[at + 2] ?? 0, codes[at + 3] ?? 0, codes[at + 4] ?? 0);
              if (code === 38) fg = color;
              else bg = color;
              at += 4;
            } else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97))
              fg = `ansi:${String(code)}`;
            else if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107))
              bg = `ansi:${String(code)}`;
          }
        }
        index += end + 1;
        continue;
      }
      if (line[index] === '\x1b' && line[index + 1] === ']') {
        // OSC: up to BEL or ST (ESC \).
        const bell = line.indexOf('\x07', index);
        const st = line.indexOf('\x1b\\', index);
        const stops = [bell < 0 ? undefined : bell + 1, st < 0 ? undefined : st + 2].filter(
          (value): value is number => value !== undefined,
        );
        index = stops.length === 0 ? line.length : Math.min(...stops);
        continue;
      }
      const char = String.fromCodePoint(line.codePointAt(index) ?? 0x20);
      index += char.length;
      const cell: AnsiCell = inverse
        ? { c: char, fg: bg, bg: fg, bold }
        : { c: char, fg, bg, bold };
      row.push(cell);
      if (cellWidth(char) === 2) row.push({ ...cell, c: '' });
    }
    grid.push(row);
  }
  return grid;
}

/** The cell at a position; outside the frame, an empty cell with the default colors. */
export function cellAt(
  grid: readonly (readonly AnsiCell[])[],
  row: number,
  column: number,
): AnsiCell {
  return grid[row]?.[column] ?? BLANK;
}
