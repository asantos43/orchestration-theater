// SPDX-License-Identifier: MPL-2.0
import type { DiffView } from '@otheater/client';
import { diffLines, diffStat, statLabel, viewChooserLine, type DiffLine } from './diff.js';
import { frameLines, lineWidth, seg, type Line, type Say } from './lines.js';

/**
 * The card of a permission asked by an Actor (variants `drawPerm(false)` and `drawPerm(true)` of
 * the mockup, N403): what it wants, the diff in the view of `ui.tuiLayout.diffView`, the time
 * left and the three answers (once, for the session, deny). [proposta] The card is a component and
 * a pure model; no event of the protocol carries a permission asked yet (P15), so nothing in the
 * screens feeds it, and the keys `a`, `A`, `r` and `v` are not in the registry of shortcuts.
 */

export interface PermissionCard {
  /** What is asked, short: `escrita fora da worktree`. */
  readonly kind: string;
  /** `D3 (2 de 2)`: who asks, and the place in the queue. */
  readonly who: string;
  /** One sentence: `O Ator da D3 quer alterar .env.test…`. */
  readonly summary: string;
  /** What the sandbox allows: `escrita permitida só em .worktrees/peca-14-D3`. */
  readonly sandbox: string;
  readonly path: string;
  readonly diff: readonly DiffLine[];
  readonly view: DiffView;
  readonly remainingMs: number;
  readonly totalMs: number;
}

/** `04:12`. */
export function formatDeadline(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** The bar of the time left, in `cells` cells (`██████░░`). */
export function deadlineBar(remainingMs: number, totalMs: number, cells = 8): string {
  const share = totalMs <= 0 ? 0 : Math.max(0, Math.min(1, remainingMs / totalMs));
  const filled = Math.floor(share * cells);
  return '█'.repeat(filled) + '░'.repeat(cells - filled);
}

/**
 * The card in `width` cells and, when `height` is given, that many rows (the footer stays at the
 * bottom, as in the mockup).
 */
export function permissionLines(
  card: PermissionCard,
  options: { readonly width: number; readonly say: Say; readonly height?: number | undefined },
): Line[] {
  const { say, width } = options;
  const inner = Math.max(1, width - 4);
  const title: Line = [
    seg('! ', 'warn'),
    seg(say('variants.permission.title'), 'warn', { bold: true }),
    seg(` · ${card.kind} · ${card.who}`),
  ];
  const stat = statLabel(diffStat(card.diff));
  const body: Line[] = [
    [seg(card.summary)],
    [seg(`sandbox · ${card.sandbox}`, undefined, { dim: true })],
    [
      seg(card.path, undefined, { bold: true }),
      seg(`  ${stat}    `, undefined, { dim: true }),
      ...viewChooserLine(card.view, say),
    ],
    ...diffLines(card.diff, card.view, inner, say, '', ' '),
  ];
  const footer: Line[] = [
    [
      seg(
        say('variants.permission.paused') + ` · ${say('variants.permission.deadline')} `,
        undefined,
        { dim: true },
      ),
      seg(deadlineBar(card.remainingMs, card.totalMs), 'warn'),
      seg(` ${formatDeadline(card.remainingMs)}`, 'warn'),
      seg(` · ${say('variants.permission.onTimeout')}`, undefined, { dim: true }),
    ],
    [
      seg(' a ', 'key'),
      seg(` ${say('variants.permission.once')}   `),
      seg('A ', 'key'),
      seg(` ${say('variants.permission.session')}   `),
      seg('r ', 'key'),
      seg(` ${say('variants.permission.deny')}`),
    ],
  ];
  const rows = options.height === undefined ? undefined : Math.max(0, options.height - 2);
  const gap = rows === undefined ? 0 : Math.max(0, rows - body.length - footer.length);
  const lines = [...body, ...Array.from({ length: gap }, (): Line => []), ...footer];
  return frameLines(title, lines, width, 'warn');
}

/** The widest line of the card (for a test that wants to know nothing overflows). */
export function widest(lines: readonly Line[]): number {
  return Math.max(0, ...lines.map(lineWidth));
}
