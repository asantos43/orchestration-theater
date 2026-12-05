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

  it('paints the code of a diff line by its tokens, the mark and the rest in the tone (N424)', () => {
    const lines = turnLines(
      [
        {
          mark: '',
          tone: 'add',
          depth: 1,
          text: '+const a',
          verbatim: true,
          code: [
            { text: 'const', classes: 'tok-keyword' },
            { text: ' a', classes: '' },
          ],
        },
      ],
      7,
    );
    expect(lines.map((line) => line.text)).toEqual(['  +cons', '  t a']);
    expect(lines[0]?.spans).toEqual([
      { text: '  ' },
      { text: '+', color: TOKEN.ok },
      { text: 'cons', color: TOKEN.accent },
    ]);
    expect(lines[1]?.spans).toEqual([
      { text: '  ' },
      { text: 't', color: TOKEN.accent },
      { text: ' a', color: TOKEN.ok },
    ]);
  });

  it('paints the lines of a diff and breaks them keeping every space (N423)', () => {
    const lines = turnLines(
      [
        { mark: '±', tone: 'dim', depth: 1, text: 'a.ts' },
        { mark: '', tone: 'hunk', depth: 2, text: '@@ -1 +1 @@', verbatim: true },
        { mark: '', tone: 'del', depth: 2, text: '-  old', verbatim: true },
        { mark: '', tone: 'add', depth: 2, text: '+  new  line', verbatim: true },
      ],
      12,
    );
    expect(lines).toEqual([
      { text: '  ± a.ts', color: TOKEN.dim },
      { text: '    @@ -1 +1', color: TOKEN.accent },
      { text: '     @@', color: TOKEN.accent },
      { text: '    -  old', color: TOKEN.error },
      { text: '    +  new  ', color: TOKEN.ok },
      { text: '    line', color: TOKEN.ok },
    ]);
  });
});
