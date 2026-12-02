// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TERMINAL_WEB_CONFIG,
  freshOutput,
  inputChunks,
  inputModeFor,
  LineEditor,
  sessionNames,
  snippetOf,
  terminalConfigFrom,
} from './model.js';

describe('terminalConfigFrom', () => {
  it('reads the keys of the tab', () => {
    expect(
      terminalConfigFrom({
        'app.terminal': 'host',
        'web.terminal.input': 'line',
        'terminal.snippet.max_lines': 5,
        'terminal.snippet.keep': 'head',
      }),
    ).toEqual({ mode: 'host', input: 'line', snippetMaxLines: 5, snippetKeep: 'head' });
  });

  it('falls back to the defaults on missing or unknown values', () => {
    expect(terminalConfigFrom({})).toEqual(DEFAULT_TERMINAL_WEB_CONFIG);
    expect(
      terminalConfigFrom({
        'app.terminal': 'cloud',
        'web.terminal.input': 1,
        'terminal.snippet.max_lines': 0,
        'terminal.snippet.keep': 'middle',
      }),
    ).toEqual(DEFAULT_TERMINAL_WEB_CONFIG);
    expect(terminalConfigFrom({ 'terminal.snippet.max_lines': 2.5 }).snippetMaxLines).toBe(200);
  });
});

describe('inputModeFor', () => {
  it('follows the pseudo-terminal in auto and keeps an explicit mode', () => {
    expect(inputModeFor('auto', { pty: true })).toBe('raw');
    expect(inputModeFor('auto', { pty: false })).toBe('line');
    expect(inputModeFor('line', { pty: true })).toBe('line');
    expect(inputModeFor('raw', { pty: false })).toBe('raw');
  });
});

describe('inputChunks', () => {
  it('keeps a short input whole and drops an empty one', () => {
    expect(inputChunks('ls\n')).toEqual(['ls\n']);
    expect(inputChunks('')).toEqual([]);
  });

  it('cuts a long input without splitting a surrogate pair', () => {
    expect(inputChunks('abcdefg', 3)).toEqual(['abc', 'def', 'g']);
    const chunks = inputChunks('ab😀cd', 3);
    expect(chunks).toEqual(['ab', '😀c', 'd']);
    expect(chunks.join('')).toBe('ab😀cd');
  });
});

describe('freshOutput', () => {
  it('writes a frame that starts where the screen is', () => {
    expect(freshOutput(0, 0, 'abc')).toEqual({ data: 'abc', have: 3 });
    expect(freshOutput(3, 3, 'de')).toEqual({ data: 'de', have: 5 });
  });

  it('drops what the screen already has after a reconnection', () => {
    expect(freshOutput(5, 0, 'abc')).toEqual({ data: '', have: 5 });
    expect(freshOutput(5, 3, 'defg')).toEqual({ data: 'fg', have: 7 });
  });

  it('counts bytes, not characters', () => {
    // 'é' is two bytes in UTF-8.
    expect(freshOutput(0, 0, 'é!')).toEqual({ data: 'é!', have: 3 });
    expect(freshOutput(2, 0, 'é!')).toEqual({ data: '!', have: 3 });
  });

  it('writes whole a frame past the screen (the start left the buffer)', () => {
    expect(freshOutput(0, 100, 'xyz')).toEqual({ data: 'xyz', have: 103 });
  });
});

describe('LineEditor', () => {
  it('echoes the keys and sends the line on Enter', () => {
    const editor = new LineEditor();
    expect(editor.feed('ls')).toEqual({ echo: 'ls', send: [] });
    expect(editor.line).toBe('ls');
    expect(editor.feed('\r')).toEqual({ echo: '\r\n', send: ['ls\n'] });
    expect(editor.line).toBe('');
  });

  it('erases with Backspace and Ctrl+U, drops with Ctrl+C', () => {
    const editor = new LineEditor();
    editor.feed('pwdx');
    expect(editor.feed('\x7f')).toEqual({ echo: '\b \b', send: [] });
    expect(editor.line).toBe('pwd');
    expect(editor.feed('\x15').echo).toBe('\b \b'.repeat(3));
    expect(editor.line).toBe('');
    expect(editor.feed('\x7f')).toEqual({ echo: '', send: [] });
    editor.feed('rm');
    expect(editor.feed('\x03')).toEqual({ echo: '^C\r\n', send: [] });
    expect(editor.line).toBe('');
  });

  it('drops escape sequences and erases a whole code point', () => {
    const editor = new LineEditor();
    expect(editor.feed('\x1b[A')).toEqual({ echo: '', send: [] });
    editor.feed('a😀');
    editor.feed('\b');
    expect(editor.line).toBe('a');
  });

  it('sends each line of a paste', () => {
    const editor = new LineEditor();
    expect(editor.feed('one\ntwo\nthr').send).toEqual(['one\n', 'two\n']);
    expect(editor.line).toBe('thr');
    editor.reset();
    expect(editor.line).toBe('');
  });
});

describe('snippetOf', () => {
  it('trims the lines and drops the empty ones', () => {
    expect(snippetOf('  FAIL a  \n\n  at b\r\n')).toEqual({
      lines: ['FAIL a', 'at b'],
      first: 'FAIL a',
      content: 'FAIL a\nat b',
      cut: false,
    });
    expect(snippetOf(' \n ')).toBeUndefined();
  });

  it('cuts the first line at 60 characters', () => {
    expect(snippetOf('x'.repeat(80))?.first).toBe('x'.repeat(60));
  });

  it('keeps the tail or the head past the limit', () => {
    expect(snippetOf('1\n2\n3\n4', 2, 'tail')).toMatchObject({ lines: ['3', '4'], cut: true });
    expect(snippetOf('1\n2\n3\n4', 2, 'head')).toMatchObject({ lines: ['1', '2'], cut: true });
  });
});

describe('sessionNames', () => {
  it('numbers the Producer shells and names an Actor session by its label', () => {
    const names = sessionNames(
      [
        { id: 'a', origin: 'producer', label: 'shell' },
        { id: 'b', origin: 'actor', label: 'D2 · pnpm dev' },
        { id: 'c', origin: 'producer', label: 'shell' },
      ],
      (n) => `shell ${String(n)}`,
    );
    expect([...names.entries()]).toEqual([
      ['a', 'shell 1'],
      ['b', 'D2 · pnpm dev'],
      ['c', 'shell 2'],
    ]);
  });
});
