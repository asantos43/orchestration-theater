// SPDX-License-Identifier: MPL-2.0
import type { IndicationInput } from './input/indications.js';

/**
 * The pure logic of a `git diff` text, shared by the TUI (the chat, the permission card and the
 * context column, P22d of docs/30) and by the web (the Changes panel, P11 of docs/32): reading it
 * into lines with their numbers, into files and hunks, the figures of a diff, the pairing of the
 * side-by-side view, the stops of the navigation between hunks, and the indication a comment on
 * some lines becomes. Nothing here draws.
 */

export type UnifiedDiffKind = 'hunk' | 'add' | 'del' | 'ctx';

export interface UnifiedDiffLine {
  readonly kind: UnifiedDiffKind;
  readonly text: string;
  /** The number of the line before and after the change; `undefined` where there is none. */
  readonly oldNo?: number | undefined;
  readonly newNo?: number | undefined;
}

/** Reads a unified diff (`@@ -a,b +c,d @@` and the `-`, `+` and ` ` lines under it). */
export function parseUnifiedDiff(text: string): UnifiedDiffLine[] {
  const lines: UnifiedDiffLine[] = [];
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
export function diffStat(lines: readonly UnifiedDiffLine[]): {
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

/** One row of the side-by-side view: what a line was and what it became. */
export interface DiffPair {
  readonly before: UnifiedDiffLine | undefined;
  readonly after: UnifiedDiffLine | undefined;
}

/** Pairs the removed lines with the added ones that follow them, row by row (`@@` lines are dropped). */
export function pairDiffLines(lines: readonly UnifiedDiffLine[]): DiffPair[] {
  const pairs: DiffPair[] = [];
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
      const removed: UnifiedDiffLine[] = [];
      const added: UnifiedDiffLine[] = [];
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

// ---------------------------------------------------------------------------------------------
// files and hunks
// ---------------------------------------------------------------------------------------------

export type DiffFileStatus = 'added' | 'deleted' | 'renamed' | 'modified';

/** One `@@` block of a file. `lines` has no `hunk` line: the header is `header`. */
export interface DiffHunk {
  /** The `@@ -a,b +c,d @@ context` line, as git wrote it. */
  readonly header: string;
  readonly oldStart: number;
  readonly oldCount: number;
  readonly newStart: number;
  readonly newCount: number;
  readonly lines: readonly UnifiedDiffLine[];
}

export interface DiffFile {
  /** The path after the change (before it, for a deleted file). */
  readonly path: string;
  /** The path before the change, for a rename; `undefined` otherwise. */
  readonly oldPath: string | undefined;
  readonly status: DiffFileStatus;
  /** git printed `Binary files ... differ` (or a binary patch): there are no lines to show. */
  readonly binary: boolean;
  readonly added: number;
  readonly removed: number;
  readonly hunks: readonly DiffHunk[];
}

interface FileBuilder {
  path: string;
  oldPath: string | undefined;
  status: DiffFileStatus;
  binary: boolean;
  hunks: HunkBuilder[];
}

interface HunkBuilder {
  header: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: UnifiedDiffLine[];
  /** Lines of the hunk the header promised and that did not come yet (a cut diff leaves some). */
  oldLeft: number;
  newLeft: number;
  oldNo: number;
  newNo: number;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** `a/dir/file` or `b/dir/file` as `dir/file`; `/dev/null` as `undefined`. */
function headerPath(raw: string): string | undefined {
  const text = raw.replace(/\t.*$/, '');
  if (text === '/dev/null') return undefined;
  return /^[ab]\//.test(text) ? text.slice(2) : text;
}

/**
 * Reads a `git diff` text into files and hunks, with the numbers of the lines. A hunk is read by
 * the counts its header promises, so a line of the file that looks like a header (`--- x`) stays a
 * line of the hunk; a text that was cut in the middle of a hunk (`truncated`) ends with what came.
 * A text with no `diff --git` header (a plain `---`/`+++` one) is read too.
 */
export function parseDiffFiles(text: string): DiffFile[] {
  const files: FileBuilder[] = [];
  let file: FileBuilder | undefined;
  let hunk: HunkBuilder | undefined;
  for (const raw of text.split('\n')) {
    if (hunk !== undefined && (hunk.oldLeft > 0 || hunk.newLeft > 0)) {
      const sign = raw.slice(0, 1);
      if (sign === '+' && hunk.newLeft > 0) {
        hunk.lines.push({ kind: 'add', text: raw.slice(1), newNo: hunk.newNo++ });
        hunk.newLeft -= 1;
        continue;
      }
      if (sign === '-' && hunk.oldLeft > 0) {
        hunk.lines.push({ kind: 'del', text: raw.slice(1), oldNo: hunk.oldNo++ });
        hunk.oldLeft -= 1;
        continue;
      }
      if (sign === ' ' && hunk.oldLeft > 0 && hunk.newLeft > 0) {
        hunk.lines.push({
          kind: 'ctx',
          text: raw.slice(1),
          oldNo: hunk.oldNo++,
          newNo: hunk.newNo++,
        });
        hunk.oldLeft -= 1;
        hunk.newLeft -= 1;
        continue;
      }
      if (sign === '\\') continue;
    }
    const git = /^diff --git a\/(.+) b\/(.+)$/.exec(raw);
    if (git !== null) {
      file = {
        path: git[2] ?? git[1] ?? '',
        oldPath: git[1] !== git[2] ? git[1] : undefined,
        status: 'modified',
        binary: false,
        hunks: [],
      };
      files.push(file);
      hunk = undefined;
      continue;
    }
    const header = HUNK_HEADER.exec(raw);
    if (header !== null) {
      if (file === undefined) {
        file = { path: '', oldPath: undefined, status: 'modified', binary: false, hunks: [] };
        files.push(file);
      }
      const oldStart = Number(header[1]);
      const newStart = Number(header[3]);
      const oldCount = header[2] === undefined ? 1 : Number(header[2]);
      const newCount = header[4] === undefined ? 1 : Number(header[4]);
      hunk = {
        header: raw,
        oldStart,
        oldCount,
        newStart,
        newCount,
        lines: [],
        oldLeft: oldCount,
        newLeft: newCount,
        oldNo: oldStart,
        newNo: newStart,
      };
      file.hunks.push(hunk);
      continue;
    }
    hunk = undefined;
    if (raw.startsWith('--- ')) {
      // With no `diff --git` header a `---` line opens a file (and after a hunk it opens the next).
      if (file === undefined || file.hunks.length > 0) {
        file = { path: '', oldPath: undefined, status: 'modified', binary: false, hunks: [] };
        files.push(file);
      }
      const before = headerPath(raw.slice(4));
      if (before === undefined) file.status = 'added';
      else if (file.path === '') file.path = before;
    } else if (raw.startsWith('+++ ') && file !== undefined) {
      const after = headerPath(raw.slice(4));
      if (after === undefined) file.status = 'deleted';
      else file.path = after;
    } else if (file === undefined) {
      continue;
    } else if (raw.startsWith('new file mode')) {
      file.status = 'added';
    } else if (raw.startsWith('deleted file mode')) {
      file.status = 'deleted';
    } else if (raw.startsWith('rename from ')) {
      file.status = 'renamed';
      file.oldPath = raw.slice('rename from '.length);
    } else if (raw.startsWith('rename to ')) {
      file.status = 'renamed';
      file.path = raw.slice('rename to '.length);
    } else if (raw.startsWith('Binary files ') || raw.startsWith('GIT binary patch')) {
      file.binary = true;
    }
  }
  return files.map((built): DiffFile => {
    const hunks = built.hunks.map((item): DiffHunk => ({
      header: item.header,
      oldStart: item.oldStart,
      oldCount: item.oldCount,
      newStart: item.newStart,
      newCount: item.newCount,
      lines: item.lines,
    }));
    const lines = hunks.flatMap((item) => item.lines);
    const stat = diffStat(lines);
    return {
      path: built.path,
      oldPath: built.oldPath,
      status: built.status,
      binary: built.binary,
      added: stat.added,
      removed: stat.removed,
      hunks,
    };
  });
}

/** A place in a list of files: the file and the hunk of it (both numbered from 0). */
export interface HunkStop {
  readonly file: number;
  readonly hunk: number;
}

/** Every hunk of the files, in order: what `next` and `previous` walk over. */
export function hunkStops(files: readonly DiffFile[]): HunkStop[] {
  return files.flatMap((file, fileIndex) =>
    file.hunks.map((_, hunk): HunkStop => ({ file: fileIndex, hunk })),
  );
}

/**
 * The hunk `delta` steps (-1 or 1) from `from`, going across files; it stops at the first and the
 * last hunk. A file with no hunk (binary, or an empty rename) is passed over. With no hunk at all,
 * `undefined`.
 */
export function stepHunk(
  files: readonly DiffFile[],
  from: HunkStop,
  delta: -1 | 1,
): HunkStop | undefined {
  const stops = hunkStops(files);
  if (stops.length === 0) return undefined;
  const index = stops.findIndex((stop) => stop.file === from.file && stop.hunk === from.hunk);
  if (index < 0) {
    // `from` is on a file with no hunk: go to the nearest hunk in the direction asked.
    const found =
      delta > 0
        ? stops.find((stop) => stop.file > from.file)
        : [...stops].reverse().find((stop) => stop.file < from.file);
    return found ?? stops[delta > 0 ? stops.length - 1 : 0];
  }
  return stops[Math.min(stops.length - 1, Math.max(0, index + delta))];
}

// ---------------------------------------------------------------------------------------------
// a comment on lines
// ---------------------------------------------------------------------------------------------

/** The number a line goes by in a comment: the one after the change, else the one before (`e.n || e.o` of the mockup). */
export function lineNumberOf(line: UnifiedDiffLine): number | undefined {
  return line.newNo ?? line.oldNo;
}

/** `src/a.ts:L42` or `src/a.ts:L42-L48`: the name of the lines a comment is about. */
export function commentLabel(path: string, lines: readonly UnifiedDiffLine[]): string {
  const numbers = lines
    .map(lineNumberOf)
    .filter((no): no is number => no !== undefined)
    .sort((a, b) => a - b);
  const first = numbers[0];
  const last = numbers[numbers.length - 1];
  if (first === undefined || last === undefined) return path;
  return first === last
    ? `${path}:L${String(first)}`
    : `${path}:L${String(first)}-L${String(last)}`;
}

/** The lines as the diff shows them: `+`, `-` or a space, then the text. */
function diffText(lines: readonly UnifiedDiffLine[]): string {
  return lines
    .filter((line) => line.kind !== 'hunk')
    .map((line) => `${line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}${line.text}`)
    .join('\n');
}

/** How long the comment may be on the line of the chip before it is cut with `…`. */
export const COMMENT_DETAIL_MAX = 80;

/**
 * The indication (`code_snippet`) a comment on the lines of a diff becomes (architecture 5.20, P11
 * of docs/32). The label is `path:L42-L48`; the line under it is the comment between quotes, as in
 * the mockup; the content, which the agent reads, is the lines as the diff shows them and the
 * comment. `tab` is the id of the panel, so a click on the chip goes back to it. The header of the
 * content is part of what the agent reads, so it is not translated.
 */
export function commentIndication(options: {
  readonly path: string;
  readonly lines: readonly UnifiedDiffLine[];
  readonly comment: string;
  readonly tab: string;
}): IndicationInput {
  const comment = options.comment.trim();
  const label = commentLabel(options.path, options.lines);
  const flat = comment.replace(/\s+/g, ' ');
  const shown =
    flat.length > COMMENT_DETAIL_MAX ? `${flat.slice(0, COMMENT_DETAIL_MAX - 1)}…` : flat;
  return {
    kind: 'code_snippet',
    label,
    detail: `“${shown}”`,
    tab: options.tab,
    content: `${label} (diff)\n\n${diffText(options.lines)}\n\nComment: ${comment}`,
  };
}
