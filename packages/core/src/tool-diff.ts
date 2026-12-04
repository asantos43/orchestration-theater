// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * The change a tool call made to one file (issue #570, part 4, N423) [proposta]: the ACP `diff`
 * content of a `tool_call` (`path`, `oldText`, `newText`) as the lines of a unified diff, so an
 * event never carries whole files. `lines` holds the hunk heads (`@@ -1,3 +1,4 @@`) and the lines
 * behind them, each starting with ` `, `-` or `+`. The daemon masks them and cuts them to
 * `events.tool_diff_max_lines`; `omitted` says how many lines the cut left out.
 */
export const ToolDiffSchema = z.strictObject({
  path: z.string().min(1),
  lines: z.array(z.string()),
  omitted: z.int().min(1).optional(),
});
export type ToolDiff = z.infer<typeof ToolDiffSchema>;

/** Lines of context around each change, as `diff -u` does. */
export const TOOL_DIFF_CONTEXT = 3;

/**
 * Past this many edits the middle of the two texts is shown as all removed and all added: the
 * search for the shortest script would take too long, and such a diff is not read line by line.
 */
const MAX_EDITS = 1000;

type Op = readonly [mark: ' ' | '-' | '+', line: string];

function linesOf(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/**
 * The shortest edit script from `a` to `b` (Myers, "An O(ND) difference algorithm", 1986), as
 * kept, removed and added lines in order; `undefined` past {@link MAX_EDITS}.
 */
function shortestScript(a: readonly string[], b: readonly string[]): Op[] | undefined {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, MAX_EDITS);
  // `v[k + offset]`: the furthest x on diagonal k; one copy per step, to walk back.
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && (v[k - 1 + offset] ?? 0) < (v[k + 1 + offset] ?? 0))
          ? (v[k + 1 + offset] ?? 0)
          : (v[k - 1 + offset] ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[k + offset] = x;
      if (x >= n && y >= m) return walkBack(a, b, trace, offset, d);
    }
  }
  return undefined;
}

function walkBack(
  a: readonly string[],
  b: readonly string[],
  trace: readonly Int32Array[],
  offset: number,
  edits: number,
): Op[] {
  const ops: Op[] = [];
  let x = a.length;
  let y = b.length;
  for (let d = edits; d > 0; d -= 1) {
    const v = trace[d] ?? new Int32Array(0);
    const k = x - y;
    const down = k === -d || (k !== d && (v[k - 1 + offset] ?? 0) < (v[k + 1 + offset] ?? 0));
    const prevK = down ? k + 1 : k - 1;
    const prevX = v[prevK + offset] ?? 0;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x -= 1;
      y -= 1;
      ops.push([' ', a[x] ?? '']);
    }
    if (down) {
      y -= 1;
      ops.push(['+', b[y] ?? '']);
    } else {
      x -= 1;
      ops.push(['-', a[x] ?? '']);
    }
  }
  while (x > 0 && y > 0) {
    x -= 1;
    y -= 1;
    ops.push([' ', a[x] ?? '']);
  }
  return ops.reverse();
}

/** The script for two lists of lines, the common start and end set apart first. */
function scriptOf(a: readonly string[], b: readonly string[]): Op[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  ) {
    end += 1;
  }
  const midA = a.slice(start, a.length - end);
  const midB = b.slice(start, b.length - end);
  const middle = shortestScript(midA, midB) ?? [
    ...midA.map((line): Op => ['-', line]),
    ...midB.map((line): Op => ['+', line]),
  ];
  return [
    ...a.slice(0, start).map((line): Op => [' ', line]),
    ...middle,
    ...a.slice(a.length - end).map((line): Op => [' ', line]),
  ];
}

function range(start: number, count: number): string {
  // `diff -u` writes the line before an empty range, and leaves out a count of one.
  const first = count === 0 ? start - 1 : start;
  return count === 1 ? String(first) : `${String(first)},${String(count)}`;
}

/**
 * The lines of the unified diff from `oldText` to `newText`: hunk heads and the lines behind them,
 * with {@link TOOL_DIFF_CONTEXT} lines of context. A missing `oldText` (`null`, a new file) makes
 * every line added. No line when the texts are equal.
 */
export function unifiedDiffLines(
  oldText: string | null | undefined,
  newText: string,
  context: number = TOOL_DIFF_CONTEXT,
): string[] {
  const ops = scriptOf(linesOf(oldText ?? ''), linesOf(newText));
  const changed = ops.flatMap((op, index) => (op[0] === ' ' ? [] : [index]));
  if (changed.length === 0) return [];
  // The spans of the hunks: each change with its context; spans that touch become one.
  const spans: [number, number][] = [];
  for (const index of changed) {
    const from = Math.max(0, index - context);
    const to = Math.min(ops.length - 1, index + context);
    const last = spans.at(-1);
    if (last !== undefined && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else spans.push([from, to]);
  }
  // The line numbers (from 1) each op starts at, in the old and in the new text.
  const oldAt: number[] = [];
  const newAt: number[] = [];
  let oldLine = 1;
  let newLine = 1;
  for (const [mark] of ops) {
    oldAt.push(oldLine);
    newAt.push(newLine);
    if (mark !== '+') oldLine += 1;
    if (mark !== '-') newLine += 1;
  }
  const out: string[] = [];
  for (const [from, to] of spans) {
    const part = ops.slice(from, to + 1);
    const oldCount = part.filter(([mark]) => mark !== '+').length;
    const newCount = part.filter(([mark]) => mark !== '-').length;
    out.push(
      `@@ -${range(oldAt[from] ?? 1, oldCount)} +${range(newAt[from] ?? 1, newCount)} @@`,
      ...part.map(([mark, line]) => `${mark}${line}`),
    );
  }
  return out;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * The diffs of the `content` of an ACP `tool_call` or `tool_call_update`: one per `diff` item with a
 * path and a `newText` (the other items, text and terminals, are left out). `undefined` when there
 * is none, so a normalizer adds the field only when there is something in it.
 */
export function toolDiffsOf(content: unknown): ToolDiff[] | undefined {
  if (!Array.isArray(content)) return undefined;
  const diffs: ToolDiff[] = [];
  for (const raw of content) {
    const item = record(raw);
    if (item?.type !== 'diff') continue;
    const { path, oldText, newText } = item;
    if (typeof path !== 'string' || path === '' || typeof newText !== 'string') continue;
    const lines = unifiedDiffLines(typeof oldText === 'string' ? oldText : null, newText);
    if (lines.length > 0) diffs.push({ path, lines });
  }
  return diffs.length === 0 ? undefined : diffs;
}

/**
 * The diffs with at most `maxLines` lines in all, in order: the file the cut falls in keeps its
 * first lines and says how many it lost; the files after it keep none and say so. A file with no
 * line left still names its path, so the reader knows it changed.
 */
export function cutToolDiffs(diffs: readonly ToolDiff[], maxLines: number): ToolDiff[] {
  let room = Math.max(0, maxLines);
  return diffs.map((diff) => {
    const total = diff.lines.length + (diff.omitted ?? 0);
    const kept = diff.lines.slice(0, room);
    room -= kept.length;
    const omitted = total - kept.length;
    return omitted > 0 ? { path: diff.path, lines: kept, omitted } : { ...diff, lines: kept };
  });
}
