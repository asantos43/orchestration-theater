// SPDX-License-Identifier: MPL-2.0
import { beforeAll, describe, expect, it } from 'vitest';
import {
  changedFiles,
  diffStat,
  foldableEditLines,
  otherView,
  parseUnifiedDiff,
  statLabel,
} from './diff.js';
import type { Say } from './lines.js';
import { ptSay, texts } from './variants.test-support.js';

let say: Say;
beforeAll(async () => {
  say = await ptSay();
});

const SESSION = [
  'diff --git a/src/auth/session.ts b/src/auth/session.ts',
  '--- a/src/auth/session.ts',
  '+++ b/src/auth/session.ts',
  '@@ -10,3 +10,7 @@',
  '-    const ttl = 3600;',
  '+    const ttl = config.sessionTtl ?? 3600;',
  '+    const s = new Session(user.id, ttl);',
  '+    s.state = state;',
  '+    return s;',
  '     return ok;',
].join('\n');

describe('reading a unified diff', () => {
  it('numbers each side from the hunk header and skips the file headers', () => {
    const lines = parseUnifiedDiff(SESSION);
    expect(lines[0]).toEqual({ kind: 'hunk', text: '@@ -10,3 +10,7 @@' });
    expect(lines[1]).toEqual({ kind: 'del', text: '    const ttl = 3600;', oldNo: 10 });
    expect(lines[2]).toEqual({
      kind: 'add',
      text: '    const ttl = config.sessionTtl ?? 3600;',
      newNo: 10,
    });
    expect(lines[5]).toEqual({ kind: 'add', text: '    return s;', newNo: 13 });
    expect(lines[6]).toEqual({ kind: 'ctx', text: '    return ok;', oldNo: 11, newNo: 14 });
    expect(lines).toHaveLength(7);
  });

  it('counts what was added and removed, and writes it as +n −m', () => {
    const stat = diffStat(parseUnifiedDiff(SESSION));
    expect(stat).toEqual({ added: 4, removed: 1 });
    expect(statLabel(stat)).toBe('+4 −1');
  });

  it('lists the files a diff of several files changed, with the new name of a rename', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1..2 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1 +1,2 @@',
      '-x',
      '+y',
      '+z',
      'diff --git a/b.ts b/c.ts',
      '@@ -1 +0,0 @@',
      '-gone',
    ].join('\n');
    expect(changedFiles(diff)).toEqual([
      { path: 'src/a.ts', added: 2, removed: 1 },
      { path: 'c.ts', added: 0, removed: 1 },
    ]);
    expect(changedFiles('')).toEqual([]);
  });

  it('alternates the two views', () => {
    expect(otherView('unified')).toBe('side_by_side');
    expect(otherView('side_by_side')).toBe('unified');
  });
});

describe('the edit that folds in the chat (^O, N403)', () => {
  const diff = parseUnifiedDiff(SESSION);
  const path = 'src/auth/session.ts';

  it('is one line while it is folded, with the file and the counts', () => {
    const lines = texts(
      foldableEditLines({ path, diff, expanded: false, view: 'unified', width: 60, say }),
    ).map((line) => line.trimEnd());
    expect(lines).toEqual(['▸ Editou src/auth/session.ts (+4 −1)']);
  });

  it('opens into the unified diff, under the line of the file', () => {
    const lines = texts(
      foldableEditLines({ path, diff, expanded: true, view: 'unified', width: 60, say }),
    ).map((line) => line.trimEnd());
    expect(lines).toEqual([
      '▾ Editou src/auth/session.ts (+4 −1)',
      '    @@ -10,3 +10,7 @@',
      '    -    const ttl = 3600;',
      '    +    const ttl = config.sessionTtl ?? 3600;',
      '    +    const s = new Session(user.id, ttl);',
      '    +    s.state = state;',
      '    +    return s;',
      '         return ok;',
    ]);
  });

  it('opens into the side by side view, antes on the left and depois on the right', () => {
    const lines = texts(
      foldableEditLines({ path, diff, expanded: true, view: 'side_by_side', width: 60, say }),
    ).map((line) => line.trimEnd());
    expect(lines).toEqual([
      '▾ Editou src/auth/session.ts (+4 −1)',
      '    antes                        depois',
      '    10     const ttl = 3600;   │ 10     const ttl = config.…',
      '                               │ 11     const s = new Sessi…',
      '                               │ 12     s.state = state;',
      '                               │ 13     return s;',
      '    11     return ok;          │ 14     return ok;',
    ]);
  });
});
