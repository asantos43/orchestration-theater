// SPDX-License-Identifier: MPL-2.0
import { beforeAll, describe, expect, it } from 'vitest';
import { parseUnifiedDiff } from './diff.js';
import { lineWidth, type Say } from './lines.js';
import {
  deadlineBar,
  formatDeadline,
  permissionLines,
  widest,
  type PermissionCard,
} from './permission.js';
import { ptSay, texts } from './variants.test-support.js';

let say: Say;
beforeAll(async () => {
  say = await ptSay();
});

const DIFF = [
  '@@ -1,2 +1,2 @@',
  '-GOOGLE_CLIENT_ID=',
  '+GOOGLE_CLIENT_ID=mock-id-de-teste',
  '-OAUTH_REDIRECT=http://localhost:3000/cb',
  '+OAUTH_REDIRECT=http://localhost:3000/auth/google',
].join('\n');

const card: PermissionCard = {
  kind: 'escrita fora da worktree',
  who: 'D3 (2 de 2)',
  summary: 'O Ator da D3 quer alterar .env.test, na raiz do projeto, fora da worktree.',
  sandbox: 'escrita permitida só em .worktrees/peca-14-D3',
  path: '.env.test',
  diff: parseUnifiedDiff(DIFF),
  view: 'unified',
  remainingMs: 252_000,
  totalMs: 300_000,
};

const FOOTER = [
  '│ sessão do Ator pausada · prazo ██████░░ 04:12 · sem resposta: nega                               │',
  '│  a  Aprovar uma vez   A  Aprovar nesta sessão   r  Negar                                         │',
  '╰──────────────────────────────────────────────────────────────────────────────────────────────────╯',
];

describe('the card of permission, unified (drawPerm(false) of the mockup, N403)', () => {
  it('draws the title, what is asked, the diff and the three answers, row by row', () => {
    const rows = texts(permissionLines(card, { width: 100, say, height: 16 }));
    expect(rows).toHaveLength(16);
    expect(rows.slice(0, 9)).toEqual([
      '╭─ ! Permissão pedida · escrita fora da worktree · D3 (2 de 2) ────────────────────────────────────╮',
      '│ O Ator da D3 quer alterar .env.test, na raiz do projeto, fora da worktree.                       │',
      '│ sandbox · escrita permitida só em .worktrees/peca-14-D3                                          │',
      '│ .env.test  +2 −2    [● unificado]  [ lado a lado ]   v alterna                                   │',
      '│ @@ -1,2 +1,2 @@                                                                                  │',
      '│ - GOOGLE_CLIENT_ID=                                                                              │',
      '│ + GOOGLE_CLIENT_ID=mock-id-de-teste                                                              │',
      '│ - OAUTH_REDIRECT=http://localhost:3000/cb                                                        │',
      '│ + OAUTH_REDIRECT=http://localhost:3000/auth/google                                               │',
    ]);
    expect(rows.slice(13)).toEqual(FOOTER);
  });

  it('keeps every row in the width it was given', () => {
    const lines = permissionLines(card, { width: 100, say, height: 16 });
    for (const line of lines) expect(lineWidth(line)).toBe(100);
    expect(widest(lines)).toBe(100);
  });
});

describe('the card of permission, side by side (drawPerm(true))', () => {
  it('has the header antes/depois and the numbered rows of each side', () => {
    const rows = texts(
      permissionLines({ ...card, view: 'side_by_side' }, { width: 100, say, height: 16 }),
    );
    expect(rows).toHaveLength(16);
    expect(rows[3]).toBe(
      '│ .env.test  +2 −2    [ unificado ]  [● lado a lado]   v alterna                                   │',
    );
    expect(rows[4]).toBe(
      '│ antes                                            depois                                          │',
    );
    expect(rows[5]).toBe(
      '│  1 GOOGLE_CLIENT_ID=                           │  1 GOOGLE_CLIENT_ID=mock-id-de-teste            │',
    );
    expect(rows[6]).toBe(
      '│  2 OAUTH_REDIRECT=http://localhost:3000/cb     │  2 OAUTH_REDIRECT=http://localhost:3000/auth/g… │',
    );
    expect(rows.slice(13)).toEqual(FOOTER);
  });
});

describe('the deadline of the card', () => {
  it('writes the time left as mm:ss, never below zero', () => {
    expect(formatDeadline(252_000)).toBe('04:12');
    expect(formatDeadline(59_001)).toBe('01:00');
    expect(formatDeadline(-10)).toBe('00:00');
  });

  it('fills the bar by the share of the time left', () => {
    expect(deadlineBar(252_000, 300_000)).toBe('██████░░');
    expect(deadlineBar(300_000, 300_000)).toBe('████████');
    expect(deadlineBar(0, 300_000)).toBe('░░░░░░░░');
    expect(deadlineBar(10, 0)).toBe('░░░░░░░░');
  });
});
