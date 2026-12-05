// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { cellWidth } from '@otheater/client';
import { markdownLines } from './markdown.js';
import { TOKEN } from '../layout/theme.js';

/** The markdown of the chat (issue #566): the rows a message becomes, with their styles. */

const texts = (source: string, width = 40): string[] =>
  markdownLines(source, width).map((line) => line.text);

describe('inline styles', () => {
  it('keeps the words and drops the marks of bold, italic, strike and code', () => {
    const [line] = markdownLines('a **bold** _it_ ~~gone~~ `x()`', 40);
    expect(line?.text).toBe('a bold it gone x()');
    const style = (text: string) => line?.spans?.find((span) => span.text === text);
    expect(style('bold')?.bold).toBe(true);
    expect(style('it')?.italic).toBe(true);
    expect(style('gone')?.strikethrough).toBe(true);
    expect(style('x()')?.color).toBe(TOKEN.info);
  });

  it('underlines a link and shows its address after the label', () => {
    const [line] = markdownLines('see [docs](https://example.com/d)', 60);
    expect(line?.text).toBe('see docs (https://example.com/d)');
    expect(line?.spans?.find((span) => span.text === 'docs')?.underline).toBe(true);
    expect(texts('<https://example.com>', 60)).toEqual(['https://example.com']);
  });

  it('gives the label and the address of a link the address to open (#570)', () => {
    const [line] = markdownLines('see [docs](https://example.com/d) or https://example.org', 80);
    const url = (text: string) => line?.spans?.find((span) => span.text === text)?.url;
    expect(url('docs')).toBe('https://example.com/d');
    expect(url('https://example.com/d')).toBe('https://example.com/d');
    expect(url('https://example.org')).toBe('https://example.org');
    expect(url('see ')).toBeUndefined();
  });

  it('shows raw HTML and images as text', () => {
    expect(texts('a <b>x</b> ![logo](l.png)')).toEqual(['a <b>x</b> [logo]']);
  });
});

describe('blocks', () => {
  it('wraps a paragraph at the width and breaks at a single newline', () => {
    const lines = texts('one two three four five six seven', 12);
    expect(lines).toEqual(['one two', 'three four', 'five six', 'seven']);
    expect(texts('a\nb')).toEqual(['a', 'b']);
    for (const line of texts('x'.repeat(30), 12)) expect(cellWidth(line)).toBeLessThanOrEqual(12);
  });

  it('keeps one blank row between blocks and none at the ends', () => {
    expect(texts('\n\n# Title\n\nbody\n\n\n')).toEqual(['Title', '', 'body']);
    const [heading] = markdownLines('## Plan', 40);
    expect(heading?.spans?.[0]).toMatchObject({ bold: true, color: TOKEN.accent });
  });

  it('draws lists with markers, numbers, tasks and a hanging indent', () => {
    expect(texts('- one\n- two words here', 12)).toEqual(['• one', '• two words', '  here']);
    expect(texts('3. a\n4. b')).toEqual(['3. a', '4. b']);
    expect(texts('- [ ] todo\n- [x] done')).toEqual(['• ☐ todo', '• ☑ done']);
    expect(texts('- a\n  - b')).toEqual(['• a', '  • b']);
  });

  it('draws a code block with a bar, the language and the spaces kept', () => {
    expect(texts('```ts\nconst  a = 1;\n```')).toEqual(['│ ts', '│ const  a = 1;']);
  });

  it('colours a code block by the language of its tag, unless highlight is off (N424)', () => {
    const [, line] = markdownLines('```ts\nconst a = "x";\n```', 40);
    expect(line?.text).toBe('│ const a = "x";');
    expect(line?.spans?.find((span) => span.text === 'const')?.color).toBe(TOKEN.accent);
    expect(line?.spans?.find((span) => span.text === '"x"')?.color).toBe(TOKEN.ok);
    const [, off] = markdownLines('```ts\nconst a;\n```', 40, { highlight: false });
    expect(off?.spans?.at(-1)).toEqual({ text: 'const a;', color: TOKEN.info });
    const [, unknown] = markdownLines('```sh\nls -l\n```', 40);
    expect(unknown?.spans?.at(-1)).toEqual({ text: 'ls -l', color: TOKEN.info });
  });

  it('draws a quote and a rule', () => {
    expect(texts('> said', 20)).toEqual(['▎ said']);
    expect(texts('a\n\n---\n\nb', 5)).toEqual(['a', '', '─────', '', 'b']);
  });
});

describe('tables', () => {
  const table = '| Name | Size |\n|:-----|-----:|\n| a | 1 |\n| bb | 22 |';

  it('draws the columns aligned, with a rule under the header', () => {
    expect(texts(table)).toEqual(['Name │ Size', '─────┼─────', 'a    │    1', 'bb   │   22']);
  });

  it('narrows the widest column with an ellipsis when it does not fit', () => {
    const lines = texts('| a | b |\n|---|---|\n| long text here | x |', 12);
    for (const line of lines) expect(cellWidth(line)).toBeLessThanOrEqual(12);
    expect(lines[2]).toContain('…');
  });

  it('becomes a list of header and value when the columns cannot fit', () => {
    expect(texts(table, 8)).toEqual(['Name: a', 'Size: 1', '', 'Name: bb', 'Size: 22']);
  });
});

it('gives one empty row for an empty message', () => {
  expect(markdownLines('', 20)).toEqual([{ text: '' }]);
});
