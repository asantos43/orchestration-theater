// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { NormalizedUpdateSchema } from './normalized-update.js';
import { cutToolDiffs, toolDiffsOf, unifiedDiffLines } from './tool-diff.js';

const lines = (count: number, from = 1): string =>
  Array.from({ length: count }, (_, at) => `line ${String(from + at)}`).join('\n') + '\n';

describe('unifiedDiffLines (#570, N423)', () => {
  it('writes one hunk with three lines of context around a change', () => {
    const before = lines(10);
    const after = before.replace('line 5\n', 'line five\n');
    expect(unifiedDiffLines(before, after)).toEqual([
      '@@ -2,7 +2,7 @@',
      ' line 2',
      ' line 3',
      ' line 4',
      '-line 5',
      '+line five',
      ' line 6',
      ' line 7',
      ' line 8',
    ]);
  });

  it('keeps changes far apart in hunks of their own, and joins the close ones', () => {
    const before = lines(30);
    const far = before.replace('line 2\n', 'two\n').replace('line 25\n', 'twenty-five\n');
    const heads = unifiedDiffLines(before, far).filter((line) => line.startsWith('@@'));
    expect(heads).toEqual(['@@ -1,5 +1,5 @@', '@@ -22,7 +22,7 @@']);
    const close = before.replace('line 2\n', 'two\n').replace('line 7\n', 'seven\n');
    expect(unifiedDiffLines(before, close).filter((line) => line.startsWith('@@'))).toEqual([
      '@@ -1,10 +1,10 @@',
    ]);
  });

  it('makes every line added for a new file, and nothing for equal texts', () => {
    expect(unifiedDiffLines(null, 'a\nb\n')).toEqual(['@@ -0,0 +1,2 @@', '+a', '+b']);
    expect(unifiedDiffLines('same\n', 'same\n')).toEqual([]);
  });

  it('writes the line before an empty range, as diff -u does', () => {
    expect(unifiedDiffLines('a\nb\n', 'a\nb\nc\n', 0)).toEqual(['@@ -2,0 +3 @@', '+c']);
    expect(unifiedDiffLines('a\nb\nc\n', 'a\nc\n', 0)).toEqual(['@@ -2 +1,0 @@', '-b']);
  });

  it('finds the shortest script inside the changed middle', () => {
    expect(unifiedDiffLines('a\nb\nc\nd\n', 'a\nc\nb\nd\n')).toEqual([
      '@@ -1,4 +1,4 @@',
      ' a',
      '-b',
      ' c',
      '+b',
      ' d',
    ]);
  });

  it('shows a middle with too many edits as all removed and all added, at once', () => {
    const before = Array.from({ length: 3000 }, (_, at) => `a${String(at)}`).join('\n');
    const after = Array.from({ length: 3000 }, (_, at) => `b${String(at)}`).join('\n');
    const out = unifiedDiffLines(before, after);
    expect(out[0]).toBe('@@ -1,3000 +1,3000 @@');
    expect(out.filter((line) => line.startsWith('-'))).toHaveLength(3000);
    expect(out.filter((line) => line.startsWith('+'))).toHaveLength(3000);
  });
});

describe('toolDiffsOf', () => {
  it('takes the diff items of an ACP content and leaves the rest', () => {
    expect(
      toolDiffsOf([
        { type: 'content', content: { type: 'text', text: 'x' } },
        { type: 'diff', path: '/w/a.ts', oldText: 'a\n', newText: 'b\n' },
        { type: 'diff', path: '/w/same.ts', oldText: 'a\n', newText: 'a\n' },
        { type: 'diff', path: '', newText: 'b\n' },
        { type: 'terminal', terminalId: 't1' },
      ]),
    ).toEqual([{ path: '/w/a.ts', lines: ['@@ -1 +1 @@', '-a', '+b'] }]);
    expect(toolDiffsOf(undefined)).toBeUndefined();
    expect(toolDiffsOf([{ type: 'content' }])).toBeUndefined();
  });

  it('gives a field the normalized update accepts', () => {
    const diffs = toolDiffsOf([{ type: 'diff', path: '/w/a.ts', newText: 'new\n' }]);
    expect(
      NormalizedUpdateSchema.safeParse({ kind: 'tool_call_update', toolCallId: 't', diffs })
        .success,
    ).toBe(true);
  });
});

describe('cutToolDiffs', () => {
  const diffs = [
    { path: 'a', lines: ['@@ -1 +1 @@', '-a', '+b'] },
    { path: 'b', lines: ['@@ -0,0 +1 @@', '+c'] },
  ];

  it('keeps the first lines in order and says how many each file lost', () => {
    expect(cutToolDiffs(diffs, 4)).toEqual([
      diffs[0],
      { path: 'b', lines: ['@@ -0,0 +1 @@'], omitted: 1 },
    ]);
    expect(cutToolDiffs(diffs, 2)).toEqual([
      { path: 'a', lines: ['@@ -1 +1 @@', '-a'], omitted: 1 },
      { path: 'b', lines: [], omitted: 2 },
    ]);
  });

  it('adds to what an earlier cut left out, and leaves short diffs alone', () => {
    expect(cutToolDiffs([{ path: 'a', lines: ['x', 'y'], omitted: 3 }], 1)).toEqual([
      { path: 'a', lines: ['x'], omitted: 4 },
    ]);
    expect(cutToolDiffs(diffs, 100)).toEqual(diffs);
  });
});
