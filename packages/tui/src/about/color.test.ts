// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { TOKEN } from '../layout/theme.js';
import { CURTAIN_COLOR, FLOOR_COLOR, GRADIENT, resolveAboutPaint, styleOf } from './color.js';

/** `ui.about.color` (N404): what `auto` reads of the environment, and how a class is painted. */

const auto = (env: Record<string, string | undefined>) => resolveAboutPaint('auto', { env });

describe('resolveAboutPaint', () => {
  it('a mode that is not auto is the paint, whatever the environment says', () => {
    for (const mode of ['truecolor', 'ansi16', 'mono'] as const) {
      expect(resolveAboutPaint(mode, { env: { NO_COLOR: '1' } })).toBe(mode);
    }
  });

  it('auto: NO_COLOR set and not empty gives mono, even with true colour', () => {
    expect(auto({ NO_COLOR: '1', COLORTERM: 'truecolor' })).toBe('mono');
    expect(auto({ NO_COLOR: '', COLORTERM: 'truecolor' })).toBe('truecolor');
  });

  it('auto: a dumb terminal is mono', () => {
    expect(auto({ TERM: 'dumb' })).toBe('mono');
  });

  it('auto: a terminal that says it has true colour gets the gradient', () => {
    expect(auto({ COLORTERM: 'truecolor' })).toBe('truecolor');
    expect(auto({ COLORTERM: '24BIT' })).toBe('truecolor');
    expect(auto({ WT_SESSION: 'x' })).toBe('truecolor');
    expect(auto({ TERM_PROGRAM: 'iTerm.app' })).toBe('truecolor');
    expect(auto({ TERM_PROGRAM: 'vscode' })).toBe('truecolor');
    expect(auto({ TERM: 'xterm-direct' })).toBe('truecolor');
  });

  it('auto: anything else is the 16 colours', () => {
    expect(auto({})).toBe('ansi16');
    expect(auto({ TERM: 'xterm-256color', COLORTERM: 'yes' })).toBe('ansi16');
  });
});

describe('styleOf', () => {
  it('the gradient has the 8 colours of the mockup', () => {
    expect(GRADIENT).toHaveLength(8);
    expect(GRADIENT[0]).toBe('#e8a948');
    expect(GRADIENT[7]).toBe('#a3a8ff');
  });

  it('an empty class has no style', () => {
    for (const paint of ['truecolor', 'ansi16', 'mono'] as const) {
      expect(styleOf('', paint)).toEqual({});
    }
  });

  it('true colour: the curtain, the floor and the gradient are the colours of the mockup', () => {
    expect(styleOf('cortina', 'truecolor')).toEqual({ color: CURTAIN_COLOR });
    expect(styleOf('piso', 'truecolor')).toEqual({ color: FLOOR_COLOR });
    expect(styleOf('g0', 'truecolor')).toEqual({ color: GRADIENT[0] });
    expect(styleOf('g7', 'truecolor')).toEqual({ color: GRADIENT[7] });
  });

  it('16 colours: the curtain is red, the floor yellow and the sign one colour of the theme', () => {
    expect(styleOf('cortina', 'ansi16')).toEqual({ color: 'red' });
    expect(styleOf('piso', 'ansi16')).toEqual({ color: 'yellow' });
    expect(styleOf('g0', 'ansi16')).toEqual({ color: TOKEN.accent });
    expect(styleOf('g5', 'ansi16')).toEqual({ color: TOKEN.accent });
  });

  it('mono: no colour at all, only the weight of the words', () => {
    expect(styleOf('cortina', 'mono')).toEqual({});
    expect(styleOf('g3', 'mono')).toEqual({});
    expect(styleOf('bold', 'mono')).toEqual({ bold: true });
    expect(styleOf('dim', 'mono')).toEqual({ dim: true });
  });

  it('the words keep their weight under the colours', () => {
    expect(styleOf('bold', 'truecolor')).toEqual({ bold: true, color: TOKEN.strong });
    expect(styleOf('dim', 'ansi16')).toEqual({ dim: true });
  });
});
