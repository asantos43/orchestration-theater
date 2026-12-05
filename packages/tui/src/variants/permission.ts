// SPDX-License-Identifier: MPL-2.0
import { deadlineText, type DiffView, type PermissionCardView } from '@otheater/client';
import { diffLines, diffStat, statLabel, viewChooserLine, type DiffLine } from './diff.js';
import { frameLines, lineWidth, seg, type Line, type Say } from './lines.js';

/**
 * The card of a permission asked by an Actor (variants `drawPerm(false)` and `drawPerm(true)` of
 * the mockup, N403): what it wants, the diff in the view of `ui.tuiLayout.diffView`, the time
 * left and the three answers (once, for the session, deny). [proposta] The card with the diff is a
 * pure model the mockup draws; the real permission asked (P15, parte 2) has no diff to show, so
 * the chat draws {@link permissionRequestLines}, which keeps the look of the card and has the two
 * answers the API of P15 has (approve once, deny). The keys `a`, `r` and the digits `1` and `2`
 * belong to the card while it has the keyboard, and are not in the registry of shortcuts.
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

/** What the card of a real permission asked shows (a {@link PermissionCardView}, ready for the screen). */
export interface PermissionRequestCard {
  /** What is asked, short: `edit`. */
  readonly kind: string;
  /** `D3 (1 de 2)`: who asks, and the place in the queue. */
  readonly who: string;
  /** The line of the tool call; `''` until the daemon says it. */
  readonly title: string;
  readonly paths: readonly string[];
  readonly morePaths: number;
  readonly host: string | undefined;
  /** Time left; `null` with no deadline. */
  readonly remainingMs: number | null;
  readonly totalMs: number | null;
}

/** The card of the screen for a question of the model: who asks goes through the catalog. */
export function permissionRequestOf(view: PermissionCardView, say: Say): PermissionRequestCard {
  const place = { position: view.position, total: view.total };
  const who =
    view.source === 'direct' || view.demandId === undefined
      ? say('variants.permission.who.direct', place)
      : say('variants.permission.who.attempt', { demand: view.demandId, ...place });
  return {
    kind: view.kind,
    who,
    title: view.title,
    paths: view.paths,
    morePaths: view.morePaths,
    host: view.host,
    remainingMs: view.remainingMs,
    totalMs: view.totalMs,
  };
}

/**
 * The card of a real permission asked, in `width` cells and at most `height` rows (the frame, the
 * deadline and the keys always stay; the paths give way first). `aside` is the label of the key
 * that sets the card aside. [proposta]
 */
export function permissionRequestLines(
  card: PermissionRequestCard,
  options: {
    readonly width: number;
    readonly say: Say;
    readonly aside: string;
    readonly height?: number | undefined;
  },
): Line[] {
  const { say, width } = options;
  const title: Line = [
    seg('! ', 'warn'),
    seg(say('variants.permission.title'), 'warn', { bold: true }),
    seg(` · ${card.kind} · ${card.who}`),
  ];
  const detail: Line[] = [
    [
      card.title === ''
        ? seg(say('variants.permission.reading'), undefined, { dim: true })
        : seg(card.title),
    ],
    ...card.paths.map((path): Line => [seg(`  ${path}`, undefined, { bold: true })]),
    ...(card.morePaths > 0
      ? [
          [
            seg(`  ${say('variants.permission.more', { count: card.morePaths })}`, undefined, {
              dim: true,
            }),
          ] as Line,
        ]
      : []),
    ...(card.host === undefined
      ? []
      : [
          [
            seg(say('variants.permission.host', { host: card.host }), undefined, { dim: true }),
          ] as Line,
        ]),
  ];
  const room = options.height === undefined ? detail.length : Math.max(1, options.height - 4);
  const shown = detail.slice(0, room);
  // The time left is what matters: in a narrow panel the explaining words give way first, so the
  // clock is never the part that is cut.
  const inner = Math.max(0, width - 4);
  const timeLines: Line[] =
    card.remainingMs === null
      ? [
          [
            seg(say('variants.permission.paused'), undefined, { dim: true }),
            seg(` · ${say('variants.permission.noDeadline')}`, 'warn'),
          ],
          [seg(say('variants.permission.noDeadline'), 'warn')],
        ]
      : [
          [
            seg(
              say('variants.permission.paused') + ` · ${say('variants.permission.deadline')} `,
              undefined,
              { dim: true },
            ),
            seg(deadlineBar(card.remainingMs, card.totalMs ?? 0), 'warn'),
            seg(` ${deadlineText(card.remainingMs)}`, 'warn'),
            seg(` · ${say('variants.permission.onTimeout')}`, undefined, { dim: true }),
          ],
          [
            seg(`${say('variants.permission.deadline')} `, undefined, { dim: true }),
            seg(deadlineBar(card.remainingMs, card.totalMs ?? 0), 'warn'),
            seg(` ${deadlineText(card.remainingMs)}`, 'warn'),
          ],
          [seg(deadlineText(card.remainingMs), 'warn')],
        ];
  const time: Line =
    timeLines.find((line) => lineWidth(line) <= inner) ?? timeLines[timeLines.length - 1] ?? [];
  const keys: Line = [
    seg(' a ', 'key'),
    seg(` ${say('variants.permission.once')}   `),
    seg('r ', 'key'),
    seg(` ${say('variants.permission.deny')}   `),
    seg(`${options.aside} `, 'key'),
    seg(` ${say('variants.permission.aside')}`),
  ];
  return frameLines(title, [...shown, time, keys], width, 'warn');
}
