// SPDX-License-Identifier: MPL-2.0
import { beforeAll, describe, expect, it } from 'vitest';
import { parseUnifiedDiff } from './diff.js';
import { lineWidth, type Say } from './lines.js';
import {
  deadlineBar,
  formatDeadline,
  permissionLines,
  permissionRequestLines,
  permissionRequestOf,
  widest,
  type PermissionCard,
  type PermissionRequestCard,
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

describe('the card of a permission asked by an Actor (P15, parte 2)', () => {
  const base: PermissionRequestCard = {
    kind: 'edit',
    who: 'D3 (1 de 2)',
    title: 'Editar .env.test',
    paths: ['.env.test', 'a.txt'],
    morePaths: 2,
    host: 'example.test',
    remainingMs: 252_000,
    totalMs: 300_000,
  };

  it('draws the frame, the title, the paths, the host, the deadline and the keys', () => {
    const lines = permissionRequestLines(base, { width: 80, say, aside: 'Esc' });
    const rows = texts(lines);
    expect(rows[0]).toContain('! Permissão pedida · edit · D3 (1 de 2)');
    expect(rows.some((row) => row.includes('Editar .env.test'))).toBe(true);
    expect(rows.some((row) => row.includes('  .env.test'))).toBe(true);
    expect(rows.some((row) => row.includes('mais 2 caminhos'))).toBe(true);
    expect(rows.some((row) => row.includes('rede: example.test'))).toBe(true);
    expect(rows.some((row) => row.includes('04:12'))).toBe(true);
    const keys = rows.at(-2) ?? '';
    expect(keys).toContain('Aprovar uma vez');
    expect(keys).toContain('Negar');
    expect(keys).toContain('Esc');
    for (const line of lines) expect(lineWidth(line)).toBe(80);
  });

  it('says it reads the request while the title is empty, and that there is no deadline', () => {
    const rows = texts(
      permissionRequestLines(
        { ...base, title: '', remainingMs: null, totalMs: null, morePaths: 0, host: undefined },
        { width: 80, say, aside: 'Esc' },
      ),
    );
    expect(rows.some((row) => row.includes('lendo o pedido'))).toBe(true);
    expect(rows.some((row) => row.includes('sem prazo'))).toBe(true);
  });

  it('gives way on the paths first when the height is short', () => {
    const rows = texts(permissionRequestLines(base, { width: 80, say, aside: 'Esc', height: 7 }));
    expect(rows).toHaveLength(7);
    expect(rows.at(-2)).toContain('Aprovar uma vez');
    expect(rows.some((row) => row.includes('04:12'))).toBe(true);
  });

  it('names who asks: a direct session, or the demand of an Actor', () => {
    const view = {
      id: 'R1',
      scenarioId: 'S1',
      source: 'direct' as const,
      kind: 'edit',
      demandId: undefined,
      title: 't',
      tool: 'edit',
      paths: [],
      morePaths: 0,
      host: undefined,
      position: 1,
      total: 2,
      remainingMs: null,
      totalMs: null,
    };
    expect(permissionRequestOf(view, say).who).toBe('sessão direta (1 de 2)');
    expect(permissionRequestOf({ ...view, source: 'attempt', demandId: 'D3' }, say).who).toBe(
      'D3 (1 de 2)',
    );
  });
});
