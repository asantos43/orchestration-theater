// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  changedFiles,
  commentIndication,
  commentLabel,
  diffStat,
  hunkStops,
  pairDiffLines,
  parseDiffFiles,
  parseUnifiedDiff,
  statLabel,
  stepHunk,
} from './diff.js';

const TWO_FILES = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 111..222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,3 +1,3 @@ function head()',
  ' keep',
  '-old',
  '+new',
  ' tail',
  '@@ -10,2 +10,3 @@',
  ' x',
  '+inserted',
  ' y',
  'diff --git a/src/b.ts b/src/b.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/b.ts',
  '@@ -0,0 +1,2 @@',
  '+one',
  '+two',
  '',
].join('\n');

describe('the reading of a unified diff (moved from the TUI, P22d)', () => {
  it('numbers the lines of each hunk and skips the file headers', () => {
    const lines = parseUnifiedDiff(TWO_FILES);
    expect(lines.filter((line) => line.kind === 'hunk')).toHaveLength(3);
    expect(lines.find((line) => line.text === 'old')).toMatchObject({ kind: 'del', oldNo: 2 });
    expect(lines.find((line) => line.text === 'new')).toMatchObject({ kind: 'add', newNo: 2 });
    expect(lines.find((line) => line.text === 'inserted')).toMatchObject({
      kind: 'add',
      newNo: 11,
    });
    expect(diffStat(lines)).toEqual({ added: 4, removed: 1 });
    expect(statLabel(diffStat(lines))).toBe('+4 −1');
  });

  it('counts the lines of each file', () => {
    expect(changedFiles(TWO_FILES)).toEqual([
      { path: 'src/a.ts', added: 2, removed: 1 },
      { path: 'src/b.ts', added: 2, removed: 0 },
    ]);
  });

  it('pairs removed with added lines row by row', () => {
    const pairs = pairDiffLines(parseUnifiedDiff(TWO_FILES));
    const changed = pairs.find((pair) => pair.before?.text === 'old');
    expect(changed?.after?.text).toBe('new');
    const onlyAdded = pairs.find((pair) => pair.after?.text === 'inserted');
    expect(onlyAdded?.before).toBeUndefined();
  });
});

describe('the files and hunks of a diff', () => {
  it('reads files, status, hunks and the numbers of the lines', () => {
    const files = parseDiffFiles(TWO_FILES);
    expect(files.map((file) => [file.path, file.status, file.added, file.removed])).toEqual([
      ['src/a.ts', 'modified', 2, 1],
      ['src/b.ts', 'added', 2, 0],
    ]);
    const first = files[0];
    expect(first?.hunks).toHaveLength(2);
    expect(first?.hunks[0]).toMatchObject({
      header: '@@ -1,3 +1,3 @@ function head()',
      oldStart: 1,
      oldCount: 3,
      newStart: 1,
      newCount: 3,
    });
    expect(first?.hunks[0]?.lines.map((line) => line.kind)).toEqual(['ctx', 'del', 'add', 'ctx']);
    expect(first?.hunks[1]?.lines[1]).toMatchObject({ kind: 'add', text: 'inserted', newNo: 11 });
  });

  it('keeps a line that looks like a header inside the hunk, by the counts of the header', () => {
    const text = [
      'diff --git a/x.md b/x.md',
      '--- a/x.md',
      '+++ b/x.md',
      '@@ -1 +1 @@',
      '--- not a header',
      '+++ not a header either',
      '',
    ].join('\n');
    const [file] = parseDiffFiles(text);
    expect(file?.hunks[0]?.lines.map((line) => [line.kind, line.text])).toEqual([
      ['del', '-- not a header'],
      ['add', '++ not a header either'],
    ]);
  });

  it('marks deleted, renamed and binary files', () => {
    const text = [
      'diff --git a/gone.ts b/gone.ts',
      'deleted file mode 100644',
      '--- a/gone.ts',
      '+++ /dev/null',
      '@@ -1,1 +0,0 @@',
      '-bye',
      'diff --git a/old.ts b/new.ts',
      'similarity index 100%',
      'rename from old.ts',
      'rename to new.ts',
      'diff --git a/logo.png b/logo.png',
      'Binary files a/logo.png and b/logo.png differ',
      '',
    ].join('\n');
    const files = parseDiffFiles(text);
    expect(files.map((file) => [file.path, file.status, file.binary])).toEqual([
      ['gone.ts', 'deleted', false],
      ['new.ts', 'renamed', false],
      ['logo.png', 'modified', true],
    ]);
    expect(files[1]?.oldPath).toBe('old.ts');
    expect(files[0]?.hunks[0]?.lines).toEqual([{ kind: 'del', text: 'bye', oldNo: 1 }]);
  });

  it('ignores the "no newline" marker and ends with what came of a cut diff', () => {
    const text = [
      'diff --git a/x.ts b/x.ts',
      '@@ -1,2 +1,2 @@',
      '-a',
      '\\ No newline at end of file',
      '+b',
      ' c',
      '',
    ].join('\n');
    const [file] = parseDiffFiles(text);
    expect(file?.hunks[0]?.lines.map((line) => line.kind)).toEqual(['del', 'add', 'ctx']);
    const cut = parseDiffFiles('diff --git a/x.ts b/x.ts\n@@ -1,5 +1,5 @@\n-a\n+b');
    expect(cut[0]?.hunks[0]?.lines).toHaveLength(2);
  });

  it('reads a plain ---/+++ diff with no `diff --git` header', () => {
    const files = parseDiffFiles('--- a/p.ts\n+++ b/p.ts\n@@ -1 +1 @@\n-a\n+b\n');
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ path: 'p.ts', added: 1, removed: 1 });
  });

  it('is empty for an empty diff', () => {
    expect(parseDiffFiles('')).toEqual([]);
  });
});

describe('the navigation between hunks', () => {
  const files = parseDiffFiles(TWO_FILES);

  it('lists every hunk in order', () => {
    expect(hunkStops(files)).toEqual([
      { file: 0, hunk: 0 },
      { file: 0, hunk: 1 },
      { file: 1, hunk: 0 },
    ]);
  });

  it('steps across files and stops at the ends', () => {
    expect(stepHunk(files, { file: 0, hunk: 0 }, 1)).toEqual({ file: 0, hunk: 1 });
    expect(stepHunk(files, { file: 0, hunk: 1 }, 1)).toEqual({ file: 1, hunk: 0 });
    expect(stepHunk(files, { file: 1, hunk: 0 }, 1)).toEqual({ file: 1, hunk: 0 });
    expect(stepHunk(files, { file: 1, hunk: 0 }, -1)).toEqual({ file: 0, hunk: 1 });
    expect(stepHunk(files, { file: 0, hunk: 0 }, -1)).toEqual({ file: 0, hunk: 0 });
  });

  it('passes over a file with no hunk and is undefined with none at all', () => {
    const withBinary = parseDiffFiles(
      `diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n${TWO_FILES}`,
    );
    expect(stepHunk(withBinary, { file: 0, hunk: 0 }, 1)).toEqual({ file: 1, hunk: 0 });
    expect(stepHunk([], { file: 0, hunk: 0 }, 1)).toBeUndefined();
  });
});

describe('a comment on lines', () => {
  const lines = parseUnifiedDiff(TWO_FILES);
  const added = lines.filter((line) => line.kind === 'add' && line.newNo !== undefined);

  it('is named by the path and the range of lines', () => {
    expect(commentLabel('src/a.ts', added.slice(0, 1))).toBe('src/a.ts:L2');
    expect(commentLabel('src/a.ts', added.slice(0, 2))).toBe('src/a.ts:L2-L11');
    expect(commentLabel('src/a.ts', [])).toBe('src/a.ts');
  });

  it('becomes a code_snippet with the lines and the comment', () => {
    const picked = lines.filter((line) => line.text === 'old' || line.text === 'new');
    const input = commentIndication({
      path: 'src/a.ts',
      lines: picked,
      comment: '  why   rename?\nsecond line ',
      tab: 'changes',
    });
    expect(input).toMatchObject({
      kind: 'code_snippet',
      label: 'src/a.ts:L2',
      detail: '“why rename? second line”',
      tab: 'changes',
    });
    expect(input.content).toContain('-old\n+new');
    expect(input.content).toContain('Comment: why   rename?\nsecond line');
  });

  it('cuts a long comment on the chip, not in the content', () => {
    const long = 'x'.repeat(200);
    const input = commentIndication({
      path: 'a',
      lines: added.slice(0, 1),
      comment: long,
      tab: 't',
    });
    expect(input.detail?.length).toBeLessThan(90);
    expect(input.detail).toContain('…');
    expect(input.content).toContain(long);
  });
});
