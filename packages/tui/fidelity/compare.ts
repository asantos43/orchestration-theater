// SPDX-License-Identifier: MPL-2.0
import { cellAt, type AnsiCell } from './ansi-grid.js';
import { styleOf, type MockCell, type Mockup } from './mockup-grid.js';

/** The characters of the border of a frame, and of the handle of the width that replaces a piece of it. */
const BORDER = new Set(['╭', '╮', '╰', '╯', '│', '─', '┃']);
const RULE = new Set(['─', '━']);
/** A row of rule characters is a rule across a frame only when the frame is wider than a rail. */
const MIN_RULE = 12;

/**
 * The skeleton of a screen, read from the mockup: the border of each frame (a `╭` whose row ends in a
 * `╮` and whose column ends in a `╰`) and the rules that cross the inside of a frame from side to
 * side. The titles that sit in the top border and the text inside are not skeleton. The result is the
 * set of `row,column` positions.
 */
export function skeletonOf(mock: readonly (readonly MockCell[])[]): Set<string> {
  const at = (row: number, column: number): string => mock[row]?.[column]?.c ?? ' ';
  const boxes: { top: number; bottom: number; left: number; right: number }[] = [];
  for (let top = 0; top < mock.length; top += 1) {
    const cells = mock[top] ?? [];
    for (let left = 0; left < cells.length; left += 1) {
      if (at(top, left) !== '╭') continue;
      let right = left + 1;
      while (right < cells.length && at(top, right) !== '╮' && at(top, right) !== '╭') right += 1;
      if (at(top, right) !== '╮') continue;
      let bottom = top + 1;
      while (bottom < mock.length && (at(bottom, left) === '│' || at(bottom, left) === '┃'))
        bottom += 1;
      if (at(bottom, left) !== '╰' || at(bottom, right) !== '╯') continue;
      boxes.push({ top, bottom, left, right });
    }
  }
  // A frame drawn inside another one (a card in the chat) is content, not skeleton.
  const outer = boxes.filter(
    (box) =>
      !boxes.some(
        (other) =>
          other !== box &&
          other.top <= box.top &&
          other.bottom >= box.bottom &&
          other.left <= box.left &&
          other.right >= box.right,
      ),
  );
  const found = new Set<string>();
  for (const { top, bottom, left, right } of outer) {
    for (let column = left; column <= right; column += 1) {
      for (const edge of [top, bottom]) {
        if (BORDER.has(at(edge, column))) found.add(`${String(edge)},${String(column)}`);
      }
    }
    for (let inner = top + 1; inner < bottom; inner += 1) {
      for (const edge of [left, right]) found.add(`${String(inner)},${String(edge)}`);
      let rule = right - left - 1 >= MIN_RULE;
      for (let column = left + 1; rule && column < right; column += 1) {
        if (!RULE.has(at(inner, column))) rule = false;
      }
      if (rule)
        for (let column = left + 1; column < right; column += 1)
          found.add(`${String(inner)},${String(column)}`);
    }
  }
  return found;
}

/** The rows that are the top or the bottom line of a frame: a title or a label may sit in them. */
export function edgeRowsOf(mock: readonly (readonly MockCell[])[]): Set<number> {
  const rows = new Set<number>();
  mock.forEach((cells, row) => {
    const first = cells.find((cell) => cell.c !== ' ')?.c;
    if (first === '╭' || first === '╰') rows.add(row);
  });
  return rows;
}

/** A character of a title or a label of a frame (not a border, not a rule, not blank). */
function isLabel(char: string): boolean {
  return visible(char) && !BORDER.has(char) && !RULE.has(char);
}

/**
 * Whether a cell of the skeleton is the same in the TUI. The handle `┃` is a piece of the border that
 * can be dragged (N277), so it counts as the border; a `─` and a `━` are both a rule (where the thick
 * piece of the active tab is depends on the labels); and in the top and the bottom line of a frame a
 * title or a label (with the space around it) may sit where the mockup has a `─` (the text metric judges the text itself).
 */
export function sameFrameCell(expected: string, got: string, nearLabel: boolean): boolean {
  if (expected === got) return true;
  const border = (char: string): string => (char === '┃' ? '│' : char);
  if (border(expected) === border(got)) return true;
  if (RULE.has(expected) && RULE.has(got)) return true;
  return nearLabel && RULE.has(expected);
}

/** `fg|bg|bold` of a look, the key of the palette. */
export function lookKey(fg: string, bg: string, bold: boolean): string {
  return `${fg}|${bg}|${bold ? 'b' : ''}`;
}

/** Every look (text color, background, bold) that any cell of the mockup has: the palette the TUI may use. */
export function paletteOf(mockup: Mockup): Set<string> {
  const palette = new Set<string>();
  for (const screen of mockup.screens) {
    for (const row of screen.grid) {
      for (const cell of row) {
        const style = styleOf(mockup, cell.k);
        palette.add(lookKey(style.fg, style.bg, style.bold));
      }
    }
  }
  return palette;
}

/** A count and the fraction it is of a total. */
export interface Ratio {
  readonly diff: number;
  readonly total: number;
  /** `diff / total`; 0 when there is nothing to count. */
  readonly ratio: number;
}

/** The metrics of one screen. The first five are judged by `tui.fidelity.threshold`. */
export interface ScreenMetrics {
  /** The skeleton of the mockup (the border of each frame and the rules across it): the cells where the TUI has another character. */
  readonly structure: Ratio;
  /** The cells with a visible character in the TUI whose look (color, background, bold) no cell of the mockup has. */
  readonly palette: Ratio;
  /** The cells painted in the mockup or in the TUI (a highlight, the header, a tab; not the chip of a key) whose background is not the same. */
  readonly background: Ratio;
  /** The cells with the same character whose color of the text is not the one of the mockup. */
  readonly color: Ratio;
  /** The cells with the same character whose weight (bold) is not the one of the mockup. */
  readonly weight: Ratio;
  /** Informational, judged by `tui.fidelity.textMinimum`: the cells whose character is not the same. */
  readonly text: Ratio;
  /** Informational: cells with a visible character, in the mockup and in the TUI. */
  readonly occupancy: { readonly mockup: number; readonly tui: number };
}

/** One kind of difference of color or background, with how many cells. */
export interface StyleMismatch {
  readonly what: 'color' | 'background' | 'weight' | 'palette';
  readonly classes: string;
  readonly expected: string;
  readonly got: string;
  readonly count: number;
  /** Where the first one is (row, column), to find it in the diff. */
  readonly row: number;
  readonly column: number;
}

export interface TextRow {
  readonly row: number;
  readonly mockup: string;
  readonly tui: string;
  /** One character per column: `^` where the cell differs, a space where it does not. */
  readonly marks: string;
  /** The row has a difference in a frame character. */
  readonly structure: boolean;
}

export interface ScreenResult {
  readonly id: string;
  readonly title: string;
  readonly metrics: ScreenMetrics;
  readonly mismatches: readonly StyleMismatch[];
  /** The rows whose text is not the same, top to bottom. */
  readonly rows: readonly TextRow[];
}

function ratio(diff: number, total: number): Ratio {
  return { diff, total, ratio: total === 0 ? 0 : diff / total };
}

function visible(char: string): boolean {
  return char !== ' ' && char !== '';
}

/** Compares one screen of the mockup with what the TUI drew, cell by cell. */
export function compareScreen(
  mockup: Mockup,
  id: string,
  title: string,
  mock: readonly (readonly MockCell[])[],
  tui: readonly (readonly AnsiCell[])[],
  size: { readonly columns: number; readonly rows: number },
  palette: ReadonlySet<string> = paletteOf(mockup),
): ScreenResult {
  const skeleton = skeletonOf(mock);
  // The chip of a key (`^B`, `F5`) is where the label of the key is, and the labels are not the ones of the mockup
  // (N35): the text and the palette judge them, so the background of a chip is left out of the background metric.
  const chipBackground = styleOf(mockup, 'key').bg;
  const edges = edgeRowsOf(mock);
  let structureTotal = 0;
  let structureDiff = 0;
  let paletteTotal = 0;
  let paletteDiff = 0;
  let backgroundTotal = 0;
  let backgroundDiff = 0;
  let colorTotal = 0;
  let colorDiff = 0;
  let weightDiff = 0;
  let textDiff = 0;
  let mockVisible = 0;
  let tuiVisible = 0;
  const mismatches = new Map<string, StyleMismatch>();
  const rows: TextRow[] = [];
  const note = (
    what: StyleMismatch['what'],
    classes: string,
    expected: string,
    got: string,
    row: number,
    column: number,
  ): void => {
    const key = `${what}|${classes}|${expected}|${got}`;
    const found = mismatches.get(key);
    if (found === undefined)
      mismatches.set(key, { what, classes, expected, got, count: 1, row, column });
    else mismatches.set(key, { ...found, count: found.count + 1 });
  };
  for (let row = 0; row < size.rows; row += 1) {
    let expectedText = '';
    let gotText = '';
    let marks = '';
    let rowStructure = false;
    for (let column = 0; column < size.columns; column += 1) {
      const ref = mock[row]?.[column] ?? { c: ' ', k: '' };
      const got = cellAt(tui, row, column);
      const style = styleOf(mockup, ref.k);
      expectedText += ref.c;
      gotText += got.c === '' ? ' ' : got.c;
      if (visible(ref.c)) mockVisible += 1;
      if (visible(got.c)) tuiVisible += 1;
      const sameChar = ref.c === got.c;
      if (!sameChar) textDiff += 1;
      marks += sameChar ? ' ' : '^';
      if (skeleton.has(`${String(row)},${String(column)}`)) {
        structureTotal += 1;
        if (
          !sameFrameCell(
            ref.c,
            got.c,
            edges.has(row) &&
              (isLabel(got.c) ||
                isLabel(cellAt(tui, row, column - 1).c) ||
                isLabel(cellAt(tui, row, column + 1).c)),
          )
        ) {
          structureDiff += 1;
          rowStructure = true;
        }
      }
      if (visible(got.c)) {
        paletteTotal += 1;
        const gotColor = got.fg === '' ? mockup.baseColor : got.fg;
        if (!palette.has(lookKey(gotColor, got.bg, got.bold))) {
          paletteDiff += 1;
          note(
            'palette',
            ref.k,
            `${style.fg} on ${style.bg === '' ? '(none)' : style.bg}`,
            `${gotColor} on ${got.bg === '' ? '(none)' : got.bg}${got.bold ? ' bold' : ''}`,
            row,
            column,
          );
        }
      }
      if (
        (style.bg !== '' || got.bg !== '') &&
        style.bg !== chipBackground &&
        got.bg !== chipBackground
      ) {
        backgroundTotal += 1;
        if (style.bg !== got.bg) {
          backgroundDiff += 1;
          note(
            'background',
            ref.k,
            style.bg === '' ? '(none)' : style.bg,
            got.bg === '' ? '(none)' : got.bg,
            row,
            column,
          );
        }
      }
      if (sameChar && visible(ref.c)) {
        colorTotal += 1;
        const gotColor = got.fg === '' ? mockup.baseColor : got.fg;
        if (gotColor !== style.fg) {
          colorDiff += 1;
          note('color', ref.k, style.fg, gotColor, row, column);
        }
        if (got.bold !== style.bold) {
          weightDiff += 1;
          note(
            'weight',
            ref.k,
            style.bold ? 'bold' : 'regular',
            got.bold ? 'bold' : 'regular',
            row,
            column,
          );
        }
      }
    }
    if (marks.includes('^')) {
      rows.push({ row, mockup: expectedText, tui: gotText, marks, structure: rowStructure });
    }
  }
  return {
    id,
    title,
    metrics: {
      structure: ratio(structureDiff, structureTotal),
      palette: ratio(paletteDiff, paletteTotal),
      background: ratio(backgroundDiff, backgroundTotal),
      color: ratio(colorDiff, colorTotal),
      weight: ratio(weightDiff, colorTotal),
      text: ratio(textDiff, size.columns * size.rows),
      occupancy: { mockup: mockVisible, tui: tuiVisible },
    },
    mismatches: [...mismatches.values()].sort((a, b) => b.count - a.count),
    rows,
  };
}
