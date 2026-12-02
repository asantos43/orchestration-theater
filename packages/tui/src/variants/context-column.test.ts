// SPDX-License-Identifier: MPL-2.0
import { cellWidth } from '@otheater/client';
import { beforeAll, describe, expect, it } from 'vitest';
import { changesLines, resolveContext } from './context-column.js';
import type { Say } from './lines.js';
import { ptSay, texts } from './variants.test-support.js';

let say: Say;
beforeAll(async () => {
  say = await ptSay();
});

describe('what the context column shows', () => {
  it('follows the setting when it names a content', () => {
    expect(resolveContext('changes', 3)).toBe('changes');
    expect(resolveContext('attention', 0)).toBe('attention');
  });

  it('on `auto`, shows the queue while something needs the person and the changes otherwise', () => {
    expect(resolveContext('auto', 1)).toBe('attention');
    expect(resolveContext('auto', 0)).toBe('changes');
  });
});

describe('the files of the changes tab (drawTres of the mockup, N403)', () => {
  it('has one line per file, with +n −m at the right edge', () => {
    const lines = texts(
      changesLines(
        [
          { path: 'src/auth/session.ts', added: 22, removed: 4 },
          { path: 'a.ts', added: 0, removed: 31 },
        ],
        36,
        say,
      ),
    );
    expect(lines).toEqual([
      'src/auth/session.ts           +22 −4',
      'a.ts                          +0 −31',
    ]);
    for (const line of lines) expect(cellWidth(line)).toBe(36);
  });

  it('says that no file changed when the list is empty', () => {
    expect(texts(changesLines([], 36, say))).toEqual(['Nenhum arquivo alterado.']);
  });
});
