// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  breakSpans,
  highlightLines,
  languageOfPath,
  languageOfTag,
  MAX_HIGHLIGHT,
  type CodeSpan,
} from './highlight.js';

/** The syntax colours of the chat (issue #570, N424). */

const classOf = (line: readonly CodeSpan[], text: string): string | undefined =>
  line.find((span) => span.text === text)?.classes;

describe('the language', () => {
  it('comes from the tag of a code block, by its first word and in any case', () => {
    expect(languageOfTag('ts')).toBe('typescript');
    expect(languageOfTag('Python title="x"')).toBe('python');
    expect(languageOfTag('c++')).toBe('cpp');
    expect(languageOfTag('sh')).toBeUndefined();
    expect(languageOfTag('')).toBeUndefined();
    expect(languageOfTag(undefined)).toBeUndefined();
  });

  it('comes from the extension of a path', () => {
    expect(languageOfPath('src/a.tsx')).toBe('tsx');
    expect(languageOfPath('C:\\w\\conf.YML')).toBe('yaml');
    expect(languageOfPath('Makefile')).toBeUndefined();
    expect(languageOfPath('.bashrc')).toBeUndefined();
  });
});

describe('highlightLines', () => {
  it('gives one list of spans per line, with the classes of the tokens', () => {
    const lines = highlightLines('const a = "x";\n// note', 'typescript');
    expect(lines).toHaveLength(2);
    expect(classOf(lines[0] ?? [], 'const')).toContain('tok-keyword');
    expect(classOf(lines[0] ?? [], '"x"')).toContain('tok-string');
    expect(classOf(lines[1] ?? [], '// note')).toContain('tok-comment');
    expect((lines[0] ?? []).map((span) => span.text).join('')).toBe('const a = "x";');
  });

  it('keeps a comment that spans lines coloured on each line', () => {
    const lines = highlightLines('/* one\ntwo */ x', 'javascript');
    expect(classOf(lines[1] ?? [], 'two */')).toContain('tok-comment');
  });

  it('leaves the lines with no class without a language or past the limit', () => {
    expect(highlightLines('a\n\nb', undefined)).toEqual([
      [{ text: 'a', classes: '' }],
      [],
      [{ text: 'b', classes: '' }],
    ]);
    const long = 'x'.repeat(MAX_HIGHLIGHT + 1);
    expect(highlightLines(long, 'typescript')).toEqual([[{ text: long, classes: '' }]]);
  });
});

describe('breakSpans', () => {
  it('breaks where the width ends, keeping the classes and every space', () => {
    const spans = [
      { text: 'const', classes: 'tok-keyword' },
      { text: '  a', classes: '' },
    ];
    expect(breakSpans(spans, 4)).toEqual([
      [{ text: 'cons', classes: 'tok-keyword' }],
      [
        { text: 't', classes: 'tok-keyword' },
        { text: '  a', classes: '' },
      ],
    ]);
    expect(breakSpans([], 4)).toEqual([[]]);
    expect(breakSpans(spans, 8)).toEqual([spans]);
  });
});
