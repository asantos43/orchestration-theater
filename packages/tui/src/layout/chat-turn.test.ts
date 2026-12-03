// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { turnLines } from './chat.js';
import { TOKEN } from './theme.js';

/* The rows of a live turn of the Director (issue #570) as the chat of the TUI draws them. */

describe('turnLines', () => {
  it('puts the mark in front, indents by the depth and colors by the tone (running in yellow)', () => {
    const lines = turnLines(
      [
        { mark: '✓', tone: 'ok', depth: 0, text: 'Read a.ts' },
        { mark: '→', tone: 'dim', depth: 1, text: 'a.ts' },
        { mark: '', tone: 'plain', depth: 0, text: 'the answer' },
        { mark: '✗', tone: 'fail', depth: 0, text: 'refused' },
        { mark: '⠹', tone: 'run', depth: 0, text: 'Run tests' },
      ],
      40,
    );
    expect(lines).toEqual([
      { text: '✓ Read a.ts', color: TOKEN.ok },
      { text: '  → a.ts', color: TOKEN.dim },
      { text: 'the answer', color: undefined },
      { text: '✗ refused', color: TOKEN.error },
      { text: '⠹ Run tests', color: TOKEN.warn },
    ]);
  });

  it('aligns the wrapped lines and the lines of a text under the first', () => {
    const lines = turnLines([{ mark: '∴', tone: 'dim', depth: 0, text: 'one two three\nfour' }], 9);
    expect(lines.map((line) => line.text)).toEqual(['∴ one two', '  three', '  four']);
  });
});
