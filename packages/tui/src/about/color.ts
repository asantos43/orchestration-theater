// SPDX-License-Identifier: MPL-2.0
import type { AboutColorMode } from '@otheater/client';
import { TOKEN } from '../layout/theme.js';
import type { ArtClass } from './art.js';

/**
 * How the art is painted (`ui.about.color`, N404, [proposta]). `truecolor` is the gradient of the
 * mockup, from the gold of the comedy to the lilac of the tragedy; `ansi16` is one colour of the
 * theme for the sign, with no gradient; `mono` is no colour at all (`NO_COLOR`).
 */
export type AboutPaint = 'truecolor' | 'ansi16' | 'mono';

/** What `auto` reads of the terminal. */
export interface ColorEnvironment {
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** The colours of the mockup (`.cortina`, `.piso` and `.g0` to `.g7` of `tui.html`). */
export const CURTAIN_COLOR = '#c23b47';
export const FLOOR_COLOR = '#7a5634';
export const GRADIENT: readonly string[] = [
  '#e8a948',
  '#e3a36a',
  '#d99d8a',
  '#cd9aa8',
  '#c19bc4',
  '#b79fdc',
  '#aca3f0',
  '#a3a8ff',
];

/**
 * The paint a mode asks for. `auto`: `NO_COLOR` (set and not empty, no-color.org) or a `dumb`
 * terminal is `mono`; a terminal that says it has true colour (`COLORTERM`, Windows Terminal, iTerm,
 * the terminal of VS Code) is `truecolor`; anything else is `ansi16`.
 */
export function resolveAboutPaint(mode: AboutColorMode, environment: ColorEnvironment): AboutPaint {
  if (mode !== 'auto') return mode;
  const env = environment.env;
  const noColor = env.NO_COLOR;
  if (noColor !== undefined && noColor !== '') return 'mono';
  if (env.TERM === 'dumb') return 'mono';
  const colorterm = (env.COLORTERM ?? '').toLowerCase();
  if (colorterm.includes('truecolor') || colorterm.includes('24bit')) return 'truecolor';
  if (env.WT_SESSION !== undefined) return 'truecolor';
  const program = env.TERM_PROGRAM;
  if (program === 'iTerm.app' || program === 'vscode' || program === 'WezTerm') return 'truecolor';
  if ((env.TERM ?? '').endsWith('-direct')) return 'truecolor';
  return 'ansi16';
}

/** How a cell of a class is drawn: the colour (a hex, a name or a role of the theme) and the weight. */
export interface CellStyle {
  readonly color?: string;
  readonly bold?: boolean;
  readonly dim?: boolean;
}

/** The style of a class of the art under a paint. */
export function styleOf(k: ArtClass, paint: AboutPaint): CellStyle {
  if (k === '') return {};
  if (k === 'bold') return { bold: true, ...(paint === 'mono' ? {} : { color: TOKEN.strong }) };
  if (k === 'dim') return { dim: true };
  if (paint === 'mono') return {};
  if (paint === 'ansi16') {
    if (k === 'cortina') return { color: 'red' };
    if (k === 'piso') return { color: 'yellow' };
    return { color: TOKEN.accent };
  }
  if (k === 'cortina') return { color: CURTAIN_COLOR };
  if (k === 'piso') return { color: FLOOR_COLOR };
  const index = Number(k.slice(1));
  return { color: GRADIENT[index] ?? GRADIENT[0] ?? CURTAIN_COLOR };
}
