// SPDX-License-Identifier: MPL-2.0
import {
  WEB_WORKFLOWS_EDITOR_MODES,
  WEB_WORKFLOWS_GRAPH_FIT_MODES,
  WEB_WORKFLOWS_GRAPH_MAX_HEIGHT,
  WORKFLOW_LIBRARY_CHANGES,
  type ApiWorkflowIssue,
  type ApiWorkflowVersion,
  type WebWorkflowsEditorMode,
  type WebWorkflowsGraphFitMode,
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
import { ApiRequestError } from '../../../errors.js';
import type { Translate } from '../plugins/model.js';

/**
 * The pure part of the tab Workflows that the terminal and the web share (P11 of Phase 11b, moved
 * here by P15b of Phase 12): the library as rows, the text of a new definition, the check of the
 * text with the validator of `@otheater/workflows` (the same one the daemon and the CLI run, D9),
 * the issues as the editors show them, and the changes of the library. No Ink, no React and no
 * network here, so the tests need none of them. [proposta] (the move, so the web does not copy the
 * logic of the TUI).
 */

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

// ---- The editor mode of the web (P15b of Phase 12) -----------------------------------------------

/** What `web.workflows.editor` is when the configuration does not say (N393). */
export const DEFAULT_WORKFLOWS_EDITOR_MODE: WebWorkflowsEditorMode = 'sync';

/**
 * `web.workflows.editor` of the configuration (`GET /v1/config`): `sync` edits in both ways, `graph`
 * only in the graph, `yaml` only in the YAML. A value that is missing or not understood is the
 * default.
 */
export function workflowsEditorModeOf(config: unknown): WebWorkflowsEditorMode {
  if (typeof config !== 'object' || config === null) return DEFAULT_WORKFLOWS_EDITOR_MODE;
  const web = (config as { web?: unknown }).web;
  if (typeof web !== 'object' || web === null) return DEFAULT_WORKFLOWS_EDITOR_MODE;
  const workflows = (web as { workflows?: unknown }).workflows;
  if (typeof workflows !== 'object' || workflows === null) return DEFAULT_WORKFLOWS_EDITOR_MODE;
  const editor = (workflows as { editor?: unknown }).editor;
  return (
    WEB_WORKFLOWS_EDITOR_MODES.find((mode) => mode === editor) ?? DEFAULT_WORKFLOWS_EDITOR_MODE
  );
}

/** What `web.workflows.graph_fit` is when the configuration does not say (N441). */
export const DEFAULT_WORKFLOWS_GRAPH_FIT: WebWorkflowsGraphFitMode = 'mockup';

/** What `web.workflows.graph_max_height` is when the configuration does not say (N441). */
export const DEFAULT_WORKFLOWS_GRAPH_MAX_HEIGHT: number = WEB_WORKFLOWS_GRAPH_MAX_HEIGHT.default;

function webWorkflowsOf(config: unknown): Record<string, unknown> | undefined {
  if (typeof config !== 'object' || config === null) return undefined;
  const web = (config as { web?: unknown }).web;
  if (typeof web !== 'object' || web === null) return undefined;
  const workflows = (web as { workflows?: unknown }).workflows;
  return typeof workflows === 'object' && workflows !== null
    ? (workflows as Record<string, unknown>)
    : undefined;
}

/**
 * `web.workflows.graph_fit` of the configuration (`GET /v1/config`): `mockup` draws the graph at its
 * natural size from the corner of the box, `fit` shrinks it to fit. The daemon only serves a value
 * its schema accepted, so one that is missing or not understood (an older daemon) is the default.
 */
export function workflowsGraphFitOf(config: unknown): WebWorkflowsGraphFitMode {
  const value = webWorkflowsOf(config)?.graph_fit;
  return (
    WEB_WORKFLOWS_GRAPH_FIT_MODES.find((mode) => mode === value) ?? DEFAULT_WORKFLOWS_GRAPH_FIT
  );
}

/**
 * `web.workflows.graph_max_height` of the configuration: the tallest the box of the graph grows, in
 * pixels. A value that is missing or outside the range the schema accepts is the default.
 */
export function workflowsGraphMaxHeightOf(config: unknown): number {
  const value = webWorkflowsOf(config)?.graph_max_height;
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= WEB_WORKFLOWS_GRAPH_MAX_HEIGHT.min &&
    value <= WEB_WORKFLOWS_GRAPH_MAX_HEIGHT.max
    ? value
    : DEFAULT_WORKFLOWS_GRAPH_MAX_HEIGHT;
}

/** `workflows.running_on_change` of the configuration: `pin` (default) or `migrate_at_safe_point`. */
export function runningOnChangeOf(config: unknown): 'pin' | 'migrate_at_safe_point' {
  if (typeof config !== 'object' || config === null) return 'pin';
  const workflows = (config as { workflows?: unknown }).workflows;
  if (typeof workflows !== 'object' || workflows === null) return 'pin';
  const value = (workflows as { running_on_change?: unknown }).running_on_change;
  return value === 'migrate_at_safe_point' ? value : 'pin';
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
