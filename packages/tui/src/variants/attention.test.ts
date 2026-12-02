// SPDX-License-Identifier: MPL-2.0
import { beforeAll, describe, expect, it } from 'vitest';
import { attentionLines, nextItem, visibleItems, type AttentionItem } from './attention.js';
import type { Say } from './lines.js';
import { ptSay, texts } from './variants.test-support.js';

let say: Say;
beforeAll(async () => {
  say = await ptSay();
});

const blocked: AttentionItem = {
  id: 'x',
  level: 'blocked',
  title: 'D2 espera um Executor',
  detail: 'sem vaga',
};
const warning: AttentionItem = {
  id: 'y',
  level: 'warning',
  title: 'cc/pessoal acaba às 10:01',
  detail: 'antes do reinício 10:05',
};

describe('the attention queue (drawFila of the mockup, N403)', () => {
  it('draws the skip hint, the items with the cursor, the legends and the keys', () => {
    const lines = texts(attentionLines([blocked, warning], { width: 36, selected: 'x', say })).map(
      (line) => line.trimEnd(),
    );
    expect(lines).toEqual([
      '^O pula para o próximo item',
      '',
      '› ! D2 espera um Executor',
      '    sem vaga               BLOQUEADO',
      '',
      '  ▲ cc/pessoal acaba às 10:01',
      '    antes do reinício 10:05    AVISO',
      '',
      'Bloqueado: a demanda espera você.',
      'Aviso: segue; dá para dispensar.',
      '',
      'enter abre  ·  x dispensa o aviso',
    ]);
  });

  it('moves the cursor to the selected item', () => {
    const lines = texts(attentionLines([blocked, warning], { width: 36, selected: 'y', say }));
    expect(lines.some((line) => line.startsWith('  ! D2'))).toBe(true);
    expect(lines.some((line) => line.startsWith('› ▲ cc/pessoal'))).toBe(true);
  });

  it('says that nothing needs the person when the queue is empty', () => {
    const lines = texts(attentionLines([], { width: 36, selected: undefined, say }));
    expect(lines.map((line) => line.trimEnd())).toEqual([
      '^O pula para o próximo item',
      '',
      'Nada precisa de você agora.',
    ]);
  });
});

describe('what the queue shows and where `^O` goes', () => {
  it('hides a dismissed warning but never a blocked item, blocked first', () => {
    expect(visibleItems([warning, blocked], new Set()).map((item) => item.id)).toEqual(['x', 'y']);
    expect(visibleItems([warning, blocked], new Set(['y', 'x'])).map((item) => item.id)).toEqual([
      'x',
    ]);
  });

  it('goes to the next item, wraps at the end and starts at the first when none is selected', () => {
    const items = [blocked, warning];
    expect(nextItem(items, undefined)).toBe('x');
    expect(nextItem(items, 'x')).toBe('y');
    expect(nextItem(items, 'y')).toBe('x');
    expect(nextItem(items, 'gone')).toBe('x');
    expect(nextItem([], 'x')).toBeUndefined();
  });
});
