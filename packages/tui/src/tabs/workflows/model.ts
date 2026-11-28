// SPDX-License-Identifier: MPL-2.0
import { ApiRequestError } from '@otheater/client';
import {
  WORKFLOW_LIBRARY_CHANGES,
  type ApiWorkflowIssue,
  type ApiWorkflowVersion,
  type WorkflowLibraryChange,
} from '@otheater/protocol';
import {
  compareVersions,
  PUBLIC_WRITES,
  stringifyWorkflowYaml,
  validateWorkflowYaml,
  type PublicWrite,
  type ValidateOptions,
} from '@otheater/workflows';
import {
  deleteBackward,
  deleteForward,
  insert,
  killToLineEnd,
  killToLineStart,
  killWordBackward,
  lineEndOf,
  lineStartOf,
  moveDown,
  moveLeft,
  moveRight,
  moveToLineEnd,
  moveToLineStart,
  moveUp,
  moveWordLeft,
  moveWordRight,
  yank,
  type EditorState,
} from '../../input/editor.js';

/**
 * The pure part of the tab Workflows (P11 of Phase 11b): the library as rows, the text of a new
 * definition, the check of the text with the validator of `@otheater/workflows` (the same one the
 * daemon and the CLI run, D9), the issues as the editor shows them and the editing keys. No Ink and
 * no network here, so the tests need neither.
 */

export const SECTION_IDS: readonly string[] = ['workflows.library', 'workflows.detail'];

export type Translate = (key: string, options?: Record<string, unknown>) => string;

// ---- The library -----------------------------------------------------------------------------

/**
 * The versions in the order of the screen: by workflow, and in each one the newest version first.
 * [proposta] The order of the API (by workflow, then by the order of saving) puts the last version
 * saved at the end; here the highest number is on top, which is what a person looks for.
 */
export function sortVersions(versions: readonly ApiWorkflowVersion[]): ApiWorkflowVersion[] {
  return [...versions].sort((a, b) =>
    a.workflowId === b.workflowId
      ? compareVersions(b.version, a.version) || b.seq - a.seq
      : a.workflowId < b.workflowId
        ? -1
        : 1,
  );
}

/** The version of the library that is active for a workflow, if any. */
export function activeOf(
  versions: readonly ApiWorkflowVersion[],
  workflowId: string,
): ApiWorkflowVersion | undefined {
  return versions.find((entry) => entry.workflowId === workflowId && entry.state === 'active');
}

/** The ids of the workflows of the library. */
export function workflowIds(versions: readonly ApiWorkflowVersion[]): readonly string[] {
  return [...new Set(versions.map((entry) => entry.workflowId))];
}

/** The line of a version in the list. */
export function versionRow(entry: ApiWorkflowVersion, t: Translate): string {
  const state = entry.state === 'active' ? `  ${t('workflows.state.active')}` : '';
  return `${entry.workflowId}  ${entry.version}${state}`;
}

// ---- A new definition ------------------------------------------------------------------------

/**
 * The text of a new definition: the smallest one the validator accepts (one step and the end), with
 * a comment on top. [proposta] The id is `my-workflow` (or `my-workflow-2`, ...) so a save with no
 * edit does not collide with a workflow of the library.
 */
export function newWorkflowYaml(existing: readonly string[], t: Translate): string {
  let id = 'my-workflow';
  for (let n = 2; existing.includes(id); n += 1) id = `my-workflow-${String(n)}`;
  return [
    `# ${t('workflows.template.comment')}`,
    `id: ${id}`,
    'version: 0.1.0',
    'engine: ">=1 <2"',
    'nodes:',
    '  read:',
    '    step: fetch_issue',
    'edges:',
    '  - read -> done',
    '',
  ].join('\n');
}

/** The text of a saved version, from its definition (the comments of the file saved are not kept). */
export function definitionYaml(definition: unknown): string {
  return stringifyWorkflowYaml(definition);
}

// ---- The check -------------------------------------------------------------------------------

/** A problem of the text as the editor shows it. */
export interface EditorIssue {
  readonly severity: 'error' | 'warning';
  /** `nodes.read.step`; empty for a problem of the YAML itself. */
  readonly path: string;
  readonly code: string;
  readonly message: string;
  /** Where in the text, 1-based, when it is known. */
  readonly line?: number | undefined;
  readonly column?: number | undefined;
}

export interface Check {
  readonly ok: boolean;
  readonly stage: 'yaml' | 'definition';
  /** Errors first, then warnings. */
  readonly issues: readonly EditorIssue[];
  readonly errors: number;
  readonly warnings: number;
  /** What the text is, when it is valid. */
  readonly workflow?: { readonly id: string; readonly version: string } | undefined;
}

/**
 * `workflows.security.require_approval` of the configuration as the validator takes it: `none` is no
 * step that needs an approval, a list is that list. `undefined` (the key is not there, or it is not
 * understood) leaves the default of the validator, which is all of them.
 */
export function requireApprovalOf(config: unknown): readonly PublicWrite[] | undefined {
  if (typeof config !== 'object' || config === null) return undefined;
  const workflows = (config as { workflows?: unknown }).workflows;
  if (typeof workflows !== 'object' || workflows === null) return undefined;
  const security = (workflows as { security?: unknown }).security;
  if (typeof security !== 'object' || security === null) return undefined;
  const value = (security as { require_approval?: unknown }).require_approval;
  if (value === 'none') return [];
  if (!Array.isArray(value)) return undefined;
  return value.filter((entry): entry is PublicWrite =>
    (PUBLIC_WRITES as readonly unknown[]).includes(entry),
  );
}

/**
 * Checks the text with the validator. [proposta] The client has no view of what is installed (the
 * plugins and tools a definition requires) or of the trigger types, so those are not checked here:
 * the daemon checks them at save and its verdict is the final one.
 */
export function checkYaml(text: string, options: ValidateOptions = {}): Check {
  const checked = validateWorkflowYaml(text, options);
  if (checked.stage === 'yaml') {
    const issues: EditorIssue[] = checked.errors.map((error) => ({
      severity: 'error',
      path: '',
      code: 'yaml',
      message: error.message,
      line: error.position?.line,
      column: error.position?.column,
    }));
    return { ok: false, stage: 'yaml', issues, errors: issues.length, warnings: 0 };
  }
  const issueOf = (
    severity: 'error' | 'warning',
    entry: { path: string; code: string; message: string },
  ): EditorIssue => {
    const at = checked.positions.get(entry as never);
    return {
      severity,
      path: entry.path,
      code: entry.code,
      message: entry.message,
      line: at?.line,
      column: at?.column,
    };
  };
  const errors = checked.errors.map((entry) => issueOf('error', entry));
  const warnings = checked.warnings.map((entry) => issueOf('warning', entry));
  return {
    ok: checked.ok,
    stage: 'definition',
    issues: [...errors, ...warnings],
    errors: errors.length,
    warnings: warnings.length,
    workflow: checked.ok
      ? { id: checked.workflow.id, version: checked.workflow.version }
      : undefined,
  };
}

/** The issues the daemon sent with a refusal of a save (`invalid_input`), or `undefined` when there are none. */
export function issuesOfError(error: unknown): readonly EditorIssue[] | undefined {
  if (!(error instanceof ApiRequestError) || error.code !== 'invalid_input') return undefined;
  const issues = (error.details as { issues?: unknown } | undefined)?.issues;
  if (!Array.isArray(issues) || issues.length === 0) return undefined;
  const found: EditorIssue[] = [];
  for (const raw of issues as ApiWorkflowIssue[]) {
    if (typeof raw !== 'object' || typeof raw.message !== 'string') continue;
    found.push({
      severity: 'error',
      path: typeof raw.path === 'string' ? raw.path : '',
      code: typeof raw.code === 'string' ? raw.code : 'invalid',
      message: raw.message,
      line: typeof raw.line === 'number' ? raw.line : undefined,
      column: typeof raw.column === 'number' ? raw.column : undefined,
    });
  }
  return found.length === 0 ? undefined : found;
}

/** `12:5  nodes.read.step: message`: where the problem is, then what it is. */
export function issueText(issue: EditorIssue): string {
  const at = issue.line === undefined ? '' : `${String(issue.line)}:${String(issue.column ?? 1)}  `;
  const path = issue.path === '' ? '' : `${issue.path}: `;
  return `${at}${path}${issue.message}`;
}

/** The lines of the text that carry a problem, with the worst severity of each. */
export function markedLines(
  issues: readonly EditorIssue[],
): ReadonlyMap<number, 'error' | 'warning'> {
  const marks = new Map<number, 'error' | 'warning'>();
  for (const issue of issues) {
    if (issue.line === undefined) continue;
    if (issue.severity === 'error' || !marks.has(issue.line)) marks.set(issue.line, issue.severity);
  }
  return marks;
}

/**
 * The index in the text of the next issue with a place, after the cursor (it wraps around); the
 * issues are taken in the order of the text. `undefined` when none has a place.
 */
export function nextIssue(
  text: string,
  cursor: number,
  issues: readonly EditorIssue[],
): number | undefined {
  const here = cursorPosition(text, cursor);
  const placed = issues
    .filter((issue) => issue.line !== undefined)
    .map((issue) => ({ line: issue.line ?? 1, column: issue.column ?? 1 }))
    .sort((a, b) => a.line - b.line || a.column - b.column);
  const next =
    placed.find(
      (at) => at.line > here.line || (at.line === here.line && at.column > here.column),
    ) ?? placed[0];
  if (next === undefined) return undefined;
  const rows = text.split('\n');
  const line = Math.min(next.line, rows.length);
  let start = 0;
  for (let i = 0; i < line - 1; i += 1) start += (rows[i]?.length ?? 0) + 1;
  return start + Math.min(Math.max(0, next.column - 1), rows[line - 1]?.length ?? 0);
}

// ---- The editing keys ------------------------------------------------------------------------

/** The line and the column of the cursor, both 1-based. */
export function cursorPosition(
  text: string,
  cursor: number,
): { readonly line: number; readonly column: number } {
  let line = 1;
  for (let at = text.indexOf('\n'); at !== -1 && at < cursor; at = text.indexOf('\n', at + 1)) {
    line += 1;
  }
  return { line, column: cursor - lineStartOf(text, cursor) + 1 };
}

// eslint-disable-next-line no-control-regex -- the marks of a bracketed paste start with ESC
const PASTE_MARKS = /\u001b\[20[01]~/g;

/**
 * What a chunk of input types, or `undefined` when it is a key and not text. A paste keeps its
 * lines (`\r\n` and `\r` become `\n`) and a tab becomes spaces.
 */
export function typedChunk(data: string, indent: number): string | undefined {
  const text = data
    .replace(PASTE_MARKS, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' '.repeat(indent));
  // eslint-disable-next-line no-control-regex -- anything still a control character is a key
  if (text === '' || /[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(text)) return undefined;
  return text;
}

/** The leading spaces of the line the cursor is on. */
function indentationOf(state: EditorState): string {
  const line = state.text.slice(lineStartOf(state.text, state.cursor), state.cursor);
  return /^ */.exec(line)?.[0] ?? '';
}

/**
 * Enter: a new line that keeps the indentation of the one above, one level deeper after a line that
 * ends in `:` (the start of a block of YAML). [proposta]
 */
export function newline(state: EditorState, indent: number): EditorState {
  const before = state.text.slice(lineStartOf(state.text, state.cursor), state.cursor);
  const deeper = before.trimEnd().endsWith(':') ? ' '.repeat(indent) : '';
  return insert(state, `\n${indentationOf(state)}${deeper}`);
}

/** Tab: spaces up to the next multiple of the indentation. */
function tab(state: EditorState, indent: number): EditorState {
  const column = state.cursor - lineStartOf(state.text, state.cursor);
  return insert(state, ' '.repeat(indent - (column % indent)));
}

/** Shift+Tab: takes one level of indentation off the line. */
function outdent(state: EditorState, indent: number): EditorState {
  const start = lineStartOf(state.text, state.cursor);
  const lead = /^ */.exec(state.text.slice(start, lineEndOf(state.text, start)))?.[0].length ?? 0;
  const remove = Math.min(lead, lead % indent === 0 ? indent : lead % indent);
  if (remove === 0) return state;
  return {
    ...state,
    text: state.text.slice(0, start) + state.text.slice(start + remove),
    cursor: Math.max(start, state.cursor - remove),
  };
}

/** A page up or down: `rows` lines. */
function rowsMove(state: EditorState, rows: number, direction: 'up' | 'down'): EditorState {
  let now = state;
  for (let i = 0; i < rows; i += 1) {
    const next = direction === 'up' ? moveUp(now) : moveDown(now);
    if (next === now) break;
    now = next;
  }
  return now;
}

export interface EditKeyOptions {
  /** `ui.workflowsTab.indent`. */
  readonly indent: number;
  /** The rows of the text area (a page). */
  readonly page: number;
}

/**
 * What a key does to the text. `undefined` when the key is not one of the editor (the tab then
 * looks at it as a command: save, leave...). Plain characters and pastes are text.
 */
export function editKey(
  state: EditorState,
  combo: string | undefined,
  data: string,
  options: EditKeyOptions,
): EditorState | undefined {
  switch (combo) {
    case 'Enter':
      return newline(state, options.indent);
    case 'Tab':
      return tab(state, options.indent);
    case 'Shift+Tab':
      return outdent(state, options.indent);
    case 'Backspace':
      return deleteBackward(state);
    case 'Delete':
    case 'Ctrl+D':
      return deleteForward(state);
    case 'Left':
    case 'Ctrl+B':
      return moveLeft(state);
    case 'Right':
    case 'Ctrl+F':
      return moveRight(state);
    case 'Up':
      return moveUp(state);
    case 'Down':
      return moveDown(state);
    case 'Home':
    case 'Ctrl+A':
      return moveToLineStart(state);
    case 'End':
    case 'Ctrl+E':
      return moveToLineEnd(state);
    case 'Ctrl+Left':
    case 'Alt+B':
      return moveWordLeft(state);
    case 'Ctrl+Right':
    case 'Alt+F':
      return moveWordRight(state);
    case 'Ctrl+Home':
      return { ...state, cursor: 0 };
    case 'Ctrl+End':
      return { ...state, cursor: state.text.length };
    case 'PageUp':
      return rowsMove(state, options.page, 'up');
    case 'PageDown':
      return rowsMove(state, options.page, 'down');
    case 'Ctrl+K':
      return killToLineEnd(state);
    case 'Ctrl+U':
      return killToLineStart(state);
    case 'Ctrl+W':
    case 'Alt+Backspace':
      return killWordBackward(state);
    case 'Ctrl+Y':
      return yank(state);
    default:
      break;
  }
  const text = typedChunk(data, options.indent);
  return text === undefined ? undefined : insert(state, text);
}

/**
 * The first row of the text area, so the cursor line stays in sight: the same top while the cursor
 * is inside the window, the minimum move when it leaves it. `cursorRow` is 0-based.
 */
export function scrollTop(
  previous: number,
  cursorRow: number,
  rows: number,
  total: number,
): number {
  const size = Math.max(1, rows);
  let top = previous;
  if (cursorRow < top) top = cursorRow;
  if (cursorRow >= top + size) top = cursorRow - size + 1;
  return Math.max(0, Math.min(top, Math.max(0, total - size)));
}

/**
 * The first cell of the text shown, so the cursor column stays in sight on lines longer than the
 * area (every line scrolls together).
 */
export function scrollLeft(cursorCell: number, columns: number): number {
  return Math.max(0, cursorCell - Math.max(1, columns) + 1);
}

// ---- The library changed (P10e) ------------------------------------------------------------------

/** What `workflow.library.changed` says: which version of which workflow, and what happened to it. */
export interface LibraryChange {
  readonly workflowId: string;
  readonly version: string;
  readonly change: WorkflowLibraryChange;
}

/** The payload of `workflow.library.changed` as the tab needs it; `undefined` for anything else. */
export function libraryChangeOf(payload: unknown): LibraryChange | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const { workflowId, version, change } = payload as Record<string, unknown>;
  if (typeof workflowId !== 'string' || workflowId === '') return undefined;
  if (typeof version !== 'string' || version === '') return undefined;
  const known = WORKFLOW_LIBRARY_CHANGES.find((item) => item === change);
  return known === undefined ? undefined : { workflowId, version, change: known };
}

/** How long (ms) the changes the tab itself made are told apart from the ones that came from elsewhere. */
export const OWN_CHANGE_MS = 5_000;

/**
 * The versions the tab itself is changing (an activation, a save), so its own events do not look
 * like a change from elsewhere. [proposta] A window of time per `id@version`, not a count: a save
 * with activation emits two events and the order in which they reach the tab is not fixed.
 */
export class OwnChanges {
  readonly #until = new Map<string, number>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** The tab is about to change (or has just changed) this version. */
  mark(workflowId: string, version: string): void {
    this.#until.set(`${workflowId}@${version}`, this.#now() + OWN_CHANGE_MS);
  }

  /** `true` while the change of this version is the tab's own. */
  has(workflowId: string, version: string): boolean {
    const key = `${workflowId}@${version}`;
    const until = this.#until.get(key);
    if (until === undefined) return false;
    if (until < this.#now()) {
      this.#until.delete(key);
      return false;
    }
    return true;
  }
}

/** What the open editor shows when the library changed under it (kept until it is saved or closed). */
export interface Elsewhere {
  readonly workflowId: string;
  readonly version: string;
  readonly change: WorkflowLibraryChange;
  /** `true` when the version the text was opened from is the one that was removed. */
  readonly originRemoved: boolean;
}

/**
 * Whether a change of the library concerns the text under edit: the same workflow id (the id the
 * editor was opened from, or the one the text names now). `undefined` when it does not.
 */
export function elsewhereOf(
  change: LibraryChange,
  origin: { readonly id: string; readonly version: string } | undefined,
  textId: string | undefined,
): Elsewhere | undefined {
  const id = origin?.id ?? textId;
  if (id === undefined || id !== change.workflowId) return undefined;
  return {
    workflowId: change.workflowId,
    version: change.version,
    change: change.change,
    originRemoved: change.change === 'removed' && origin?.version === change.version,
  };
}
