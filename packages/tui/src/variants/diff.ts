// SPDX-License-Identifier: MPL-2.0
import { fit } from '@otheater/client';
import { seg, spread, type Line, type Say } from './lines.js';
import type { DiffView } from '@otheater/client';

/**
 * A diff in the chat and in the permission card (variants `drawPerm` of the mockup, N403), in
 * the two views `ui.tuiLayout.diffView` names: `unified` (`-` and `+` lines) and `side_by_side`
 * (before at the left, after at the right, with the numbers of the lines).
 */

export type DiffKind = 'hunk' | 'add' | 'del' | 'ctx';

export interface DiffLine {
  readonly kind: DiffKind;
  readonly text: string;
  /** The number of the line before and after the change; `undefined` where there is none. */
  readonly oldNo?: number | undefined;
  readonly newNo?: number | undefined;
}

/** Reads a unified diff (`@@ -a,b +c,d @@` and the `-`, `+` and ` ` lines under it). */
export function parseUnifiedDiff(text: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let oldNo = 0;
  let newNo = 0;
  for (const raw of text.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk !== null) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      lines.push({ kind: 'hunk', text: raw });
    } else if (raw.startsWith('--- ') || raw.startsWith('+++ ') || raw.startsWith('diff ')) {
      continue;
    } else if (raw.startsWith('+')) {
      lines.push({ kind: 'add', text: raw.slice(1), newNo: newNo++ });
    } else if (raw.startsWith('-')) {
      lines.push({ kind: 'del', text: raw.slice(1), oldNo: oldNo++ });
    } else if (raw.startsWith(' ')) {
      lines.push({ kind: 'ctx', text: raw.slice(1), oldNo: oldNo++, newNo: newNo++ });
    }
  }
  return lines;
}

/** How many lines the diff adds and removes (what `+2 −2` says). */
export function diffStat(lines: readonly DiffLine[]): {
  readonly added: number;
  readonly removed: number;
} {
  return {
    added: lines.filter((line) => line.kind === 'add').length,
    removed: lines.filter((line) => line.kind === 'del').length,
  };
}

/** `+5 −1`, with the real minus of the mockup. */
export function statLabel(stat: { readonly added: number; readonly removed: number }): string {
  return `+${String(stat.added)} −${String(stat.removed)}`;
}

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

interface Pair {
  readonly before: DiffLine | undefined;
  readonly after: DiffLine | undefined;
}

/** Pairs the removed lines with the added ones that follow them, row by row. */
function pairUp(lines: readonly DiffLine[]): Pair[] {
  const pairs: Pair[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at];
    if (line === undefined) break;
    if (line.kind === 'hunk') {
      at += 1;
    } else if (line.kind === 'ctx') {
      pairs.push({ before: line, after: line });
      at += 1;
    } else {
      const removed: DiffLine[] = [];
      const added: DiffLine[] = [];
      for (let next = lines[at]; next?.kind === 'del'; next = lines[at]) {
        removed.push(next);
        at += 1;
      }
      for (let next = lines[at]; next?.kind === 'add'; next = lines[at]) {
        added.push(next);
        at += 1;
      }
      if (removed.length + added.length === 0) at += 1;
      for (let row = 0; row < Math.max(removed.length, added.length); row += 1) {
        pairs.push({ before: removed[row], after: added[row] });
      }
    }
  }
  return pairs;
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
  const rows = pairUp(lines).map((pair): Line => [
    ...side(pair.before, pair.before?.oldNo, 'error', half),
    seg('│ ', 'border'),
    ...side(pair.after, pair.after?.newNo, 'ok', rest),
  ]);
  return [head, ...rows];
}

export interface ChangedFile {
  readonly path: string;
  readonly added: number;
  readonly removed: number;
}

/** The files a `git diff` text touches, with the lines each one adds and removes. */
export function changedFiles(diff: string): ChangedFile[] {
  const files: { path: string; added: number; removed: number }[] = [];
  for (const raw of diff.split('\n')) {
    const header = /^diff --git a\/(.+) b\/(.+)$/.exec(raw);
    if (header !== null) {
      files.push({ path: header[2] ?? header[1] ?? '', added: 0, removed: 0 });
      continue;
    }
    const current = files[files.length - 1];
    if (current === undefined) continue;
    if (raw.startsWith('+') && !raw.startsWith('+++')) current.added += 1;
    else if (raw.startsWith('-') && !raw.startsWith('---')) current.removed += 1;
  }
  return files;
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
