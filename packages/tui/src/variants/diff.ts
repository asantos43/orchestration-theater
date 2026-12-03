// SPDX-License-Identifier: MPL-2.0
import {
  changedFiles,
  diffStat,
  fit,
  pairDiffLines,
  parseUnifiedDiff,
  statLabel,
  type ChangedFile,
  type DiffView,
  type UnifiedDiffKind,
  type UnifiedDiffLine,
} from '@otheater/client';
import { seg, spread, type Line, type Say } from './lines.js';

/**
 * A diff in the chat and in the permission card (variants `drawPerm` of the mockup, N403), in
 * the two views `ui.tuiLayout.diffView` names: `unified` (`-` and `+` lines) and `side_by_side`
 * (before at the left, after at the right, with the numbers of the lines).
 */

// The reading of a diff (lines, figures, files) is shared with the web (P11 of docs/32): it lives
// in `@otheater/client`, and the TUI keeps its old names here.
export { changedFiles, diffStat, parseUnifiedDiff, statLabel };
export type { ChangedFile };
export type DiffKind = UnifiedDiffKind;
export type DiffLine = UnifiedDiffLine;

/**
 * The unified view: a `@@` line, then the `-` and `+` lines. `gap` goes between the sign and the
 * text (the chat of the mockup writes none, the card of permission writes a space).
 */
export function unifiedLines(lines: readonly DiffLine[], indent = '', gap = ''): Line[] {
  return lines.map((line): Line => {
    switch (line.kind) {
      case 'hunk':
        return [seg(`${indent}${line.text}`, 'info')];
      case 'add':
        return [seg(`${indent}+${gap}${line.text}`, 'ok')];
      case 'del':
        return [seg(`${indent}-${gap}${line.text}`, 'error')];
      case 'ctx':
        return [seg(`${indent} ${gap}${line.text}`, undefined, { dim: true })];
    }
  });
}

/**
 * The side-by-side view in `width` cells: the header (`antes`, `depois`), then one row per pair,
 * each side with its line number. Each half is `(width - 1) / 2` cells and the bar is `│`.
 */
export function sideBySideLines(lines: readonly DiffLine[], width: number, say: Say): Line[] {
  const half = Math.max(8, Math.floor((width - 1) / 2));
  const rest = Math.max(8, width - half - 2);
  const numbers = Math.max(
    2,
    ...lines.flatMap((line) => [line.oldNo, line.newNo]).map((n) => String(n ?? 0).length),
  );
  const side = (
    line: DiffLine | undefined,
    no: number | undefined,
    tone: 'ok' | 'error',
    cells: number,
  ): Line => {
    if (line === undefined) return [seg(' '.repeat(cells))];
    const mark = line.kind === 'ctx' ? undefined : tone;
    const prefix = `${String(no ?? '').padStart(numbers)} `;
    return [
      seg(prefix, undefined, { dim: true }),
      seg(fit(line.text, cells - prefix.length), mark),
    ];
  };
  const head: Line = [
    seg(fit(say('variants.diff.before'), half + 2), undefined, { dim: true }),
    seg(say('variants.diff.after'), undefined, { dim: true }),
  ];
  const rows = pairDiffLines(lines).map((pair): Line => [
    ...side(pair.before, pair.before?.oldNo, 'error', half),
    seg('│ ', 'border'),
    ...side(pair.after, pair.after?.newNo, 'ok', rest),
  ]);
  return [head, ...rows];
}

/** The diff in the view the setting names. */
export function diffLines(
  lines: readonly DiffLine[],
  view: DiffView,
  width: number,
  say: Say,
  indent = '',
  gap = '',
): Line[] {
  if (view === 'unified') return unifiedLines(lines, indent, gap);
  return sideBySideLines(lines, width - indent.length, say).map((line) =>
    indent === '' ? line : [seg(indent), ...line],
  );
}

/** The other view (`v` toggles). */
export function otherView(view: DiffView): DiffView {
  return view === 'unified' ? 'side_by_side' : 'unified';
}

/** The chooser of the card: `[● unificado]  [ lado a lado ]   v alterna`. */
export function viewChooserLine(view: DiffView, say: Say): Line {
  const chip = (id: DiffView): Line => {
    const label = say(`variants.diff.${id}`);
    return view === id ? [seg(`[● ${label}]`, 'accent')] : [seg(`[ ${label} ]`)];
  };
  return [
    ...chip('unified'),
    seg('  '),
    ...chip('side_by_side'),
    seg(`   ${say('variants.diff.toggle')}`, undefined, { dim: true }),
  ];
}

/** The line of a folded edit in the chat: `▸ Editou src/auth/oauth.ts (+118 −0)`. */
export function editLine(
  path: string,
  stat: { readonly added: number; readonly removed: number },
  expanded: boolean,
  say: Say,
  width: number,
): Line {
  return spread(
    [
      seg(expanded ? '▾ ' : '▸ ', 'info'),
      seg(say('variants.diff.edited', { path, stat: statLabel(stat) })),
    ],
    [],
    width,
  );
}

/** The edit as the chat shows it: the line and, when expanded, the diff under it (indented by 4). */
export function foldableEditLines(options: {
  readonly path: string;
  readonly diff: readonly DiffLine[];
  readonly expanded: boolean;
  readonly view: DiffView;
  readonly width: number;
  readonly say: Say;
}): Line[] {
  const stat = diffStat(options.diff);
  const head = editLine(options.path, stat, options.expanded, options.say, options.width);
  if (!options.expanded) return [head];
  return [head, ...diffLines(options.diff, options.view, options.width, options.say, '    ')];
}
