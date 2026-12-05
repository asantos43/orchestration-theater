// SPDX-License-Identifier: MPL-2.0
import {
  activeOf,
  ApiRequestError,
  checkYaml,
  definitionYaml,
  issuesOfError,
  libraryChangeOf,
  liveRunsByWorkflow,
  mainPath,
  OwnChanges,
  readWorkflowGraph,
  requireApprovalOf,
  runningOnChangeOf,
  setEditorMode,
  setRunningOnChange,
  simulateYaml,
  simulationOf,
  sortVersions,
  WORKFLOW_ENDS,
  workflowIds,
  workflowRolesOf,
  workflowsApiOf,
  workflowsEditorModeOf,
  workflowsGraphFitOf,
  workflowsGraphMaxHeightOf,
  type ApiClient,
  type DaemonStores,
  type EditorIssue,
  type LibraryChange,
  type NodeState,
  type SimulationView,
} from '@otheater/client';
import type { WebWorkflowsEditorMode, WebWorkflowsGraphFitMode } from '@otheater/protocol';
import {
  SAMPLE_WORKFLOW_ROLES,
  SAMPLE_WORKFLOW_YAMLS,
  SAMPLE_WORKFLOWS,
  sampleWorkflowStub,
} from '../../sample.js';

/*
 * What the tab Workflows (P15b of Phase 12) asks of its data. The pane never touches the client: it
 * talks to a backend, and there are two: the one over the daemon (`api` data mode) and the one over
 * the example data of `sample.ts` (`sample` mode, the fidelity comparison with the mockup). The
 * logic that is not about the screen (the check, the graph, the conversion) lives in
 * `@otheater/client`, with its tests; this file only binds it to the daemon.
 */

export type WorkflowSource = 'builtin' | 'user' | 'package';

/** A row of the library: one workflow, with what the table shows. */
export interface LibraryRow {
  readonly id: string;
  /** The active version; `undefined` when the workflow has none active. */
  readonly active: string | undefined;
  readonly versions: number;
  readonly source: WorkflowSource;
  /** The runs of the workflow engine that are open. */
  readonly live: number;
  /** The package (bundle) the workflow came with, when it has one. */
  readonly bundle?: string | undefined;
}

export type RunningOnChange = 'pin' | 'migrate_at_safe_point';

export interface BackendSettings {
  /** `web.workflows.editor`: the mode the tab opens in. */
  readonly editor: WebWorkflowsEditorMode;
  /** `web.workflows.graph_fit` (P21e): how the graph sits in its box. */
  readonly graphFit: WebWorkflowsGraphFitMode;
  /** `web.workflows.graph_max_height` (P21e): the tallest the box of the graph grows, in pixels. */
  readonly graphMaxHeight: number;
  /** `workflows.running_on_change`. */
  readonly running: RunningOnChange;
  /** The ids of the roles a node may name. */
  readonly roles: readonly string[];
  /** What the validator gets (`workflows.security.require_approval`). */
  readonly validate: NonNullable<Parameters<typeof checkYaml>[1]>;
}

export interface BackendLibrary {
  readonly rows: readonly LibraryRow[];
  readonly settings: BackendSettings;
}

export type SaveOutcome =
  | {
      readonly kind: 'saved';
      readonly id: string;
      readonly version: string;
      /** What the save did: `saved` only, `savedActive` (first version, so it is the active one), `activated`, `alreadyActive`. */
      readonly step: 'saved' | 'savedActive' | 'activated' | 'alreadyActive';
      /** What activating does to the runs in progress, when it activated. */
      readonly running?: RunningOnChange | undefined;
    }
  | { readonly kind: 'refused'; readonly issues: readonly EditorIssue[] }
  | { readonly kind: 'conflict'; readonly id: string; readonly version: string }
  | { readonly kind: 'failed'; readonly message: string }
  /** The `sample` mode: nothing was sent anywhere. */
  | { readonly kind: 'example' };

export type SimulationOutcome =
  | { readonly ok: true; readonly view: SimulationView }
  | { readonly ok: false; readonly message: string };

export interface WorkflowsBackend {
  readonly mode: 'api' | 'sample';
  /** The library and the settings the editor needs. */
  load(): Promise<BackendLibrary>;
  /** The text of the active version of a workflow (the newest when none is active). */
  open(
    id: string,
  ): Promise<{ readonly id: string; readonly version: string; readonly text: string }>;
  /** Saves the text as a new version and, when asked, activates it. The text is already checked. */
  save(
    text: string,
    activate: boolean,
    what: { readonly id: string; readonly version: string },
  ): Promise<SaveOutcome>;
  /** Walks the text with the fake agent; `fail` names the nodes whose step fails. */
  simulate(text: string, fail: readonly string[]): Promise<SimulationOutcome>;
  /** The check of the daemon (what is installed counts there), beyond the one the client runs. */
  validate(text: string): Promise<readonly EditorIssue[]>;
  setEditor(mode: WebWorkflowsEditorMode): Promise<void>;
  setRunning(value: RunningOnChange): Promise<void>;
  /** Calls back when the library changed somewhere else (not by this tab). Returns the way to stop. */
  onChange(listener: (change: LibraryChange) => void): () => void;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---- Over the daemon ---------------------------------------------------------------------------

/** The backend of the `api` data mode. */
export function createApiBackend(client: ApiClient, stores: DaemonStores): WorkflowsBackend {
  const api = workflowsApiOf(client);
  const own = new OwnChanges();
  let versions: Awaited<ReturnType<typeof api.list>> = [];
  return {
    mode: 'api',
    async load() {
      const [list, config, live, roles] = await Promise.all([
        api.list(),
        api.config().catch((): unknown => undefined),
        liveRunsByWorkflow(client).catch(() => new Map<string, number>()),
        workflowRolesOf(client).catch((): readonly string[] => []),
      ]);
      versions = list;
      const ordered = sortVersions(list);
      const approval = requireApprovalOf(config);
      const rows: LibraryRow[] = workflowIds(ordered).map((id) => {
        const mine = ordered.filter((entry) => entry.workflowId === id);
        const shown = activeOf(ordered, id) ?? mine[0];
        return {
          id,
          active: activeOf(ordered, id)?.version,
          versions: mine.length,
          source: shown?.source ?? 'user',
          live: live.get(id) ?? 0,
          bundle: shown?.packageId ?? undefined,
        };
      });
      return {
        rows,
        settings: {
          editor: workflowsEditorModeOf(config),
          graphFit: workflowsGraphFitOf(config),
          graphMaxHeight: workflowsGraphMaxHeightOf(config),
          running: runningOnChangeOf(config),
          roles,
          validate: approval === undefined ? {} : { requireApproval: approval },
        },
      };
    },
    async open(id) {
      const ordered = sortVersions(versions);
      const wanted = activeOf(ordered, id) ?? ordered.find((entry) => entry.workflowId === id);
      if (wanted === undefined) throw new Error(`${id}: no such workflow`);
      const detail = await api.version(id, wanted.version);
      return { id, version: wanted.version, text: definitionYaml(detail.definition) };
    },
    async save(text, activate, what) {
      const hadActive = activeOf(versions, what.id) !== undefined;
      own.mark(what.id, what.version);
      let saved;
      try {
        saved = await api.save(text);
      } catch (error) {
        const issues = issuesOfError(error);
        if (issues !== undefined) return { kind: 'refused', issues };
        if (error instanceof ApiRequestError && error.code === 'conflict') {
          return { kind: 'conflict', id: what.id, version: what.version };
        }
        return { kind: 'failed', message: messageOf(error) };
      }
      own.mark(saved.workflowId, saved.version);
      const done = { kind: 'saved', id: saved.workflowId, version: saved.version } as const;
      if (activate && saved.state !== 'active') {
        try {
          const result = await api.activate(saved.workflowId, saved.version);
          own.mark(saved.workflowId, saved.version);
          return { ...done, step: 'activated', running: result.runningOnChange };
        } catch (error) {
          return { kind: 'failed', message: messageOf(error) };
        }
      }
      if (saved.state === 'active' && !hadActive) return { ...done, step: 'savedActive' };
      return { ...done, step: activate ? 'alreadyActive' : 'saved' };
    },
    async simulate(text, fail) {
      try {
        const result = await simulateYaml(client, text, { fail });
        if (result.ok) return { ok: true, view: simulationOf(result) };
        return { ok: false, message: result.detail };
      } catch (error) {
        return { ok: false, message: messageOf(error) };
      }
    },
    async validate(text) {
      const result = await client.validateWorkflow({ yaml: text });
      const issueOf =
        (severity: 'error' | 'warning') =>
        (raw: (typeof result.errors)[number]): EditorIssue => ({
          severity,
          path: raw.path,
          code: raw.code,
          message: raw.message,
          line: raw.line,
          column: raw.column,
        });
      return [...result.errors.map(issueOf('error')), ...result.warnings.map(issueOf('warning'))];
    },
    setEditor: (mode) => setEditorMode(client, mode),
    setRunning: (value) => setRunningOnChange(client, value),
    onChange(listener) {
      let last = stores.events.getState().events.reduce((top, event) => Math.max(top, event.id), 0);
      return stores.events.subscribe((state) => {
        for (const event of state.events) {
          if (event.id <= last) continue;
          last = event.id;
          if (event.type !== 'workflow.library.changed') continue;
          const change = libraryChangeOf(event.payload);
          if (change === undefined || own.has(change.workflowId, change.version)) continue;
          listener(change);
        }
      });
    },
  };
}

// ---- Over the example data ---------------------------------------------------------------------

/**
 * The walk of the `sample` mode: the main path of the graph, with no daemon. The node named in `fail`
 * fails when the walk gets to it. [proposta]
 */
export function sampleSimulation(text: string, fail: readonly string[]): SimulationOutcome {
  const read = readWorkflowGraph(text);
  if (!read.ok) return { ok: false, message: read.errors[0]?.message ?? '' };
  const path = mainPath(read.graph);
  const states: Record<string, NodeState> = {};
  const edges: string[] = [];
  let status: SimulationView['status'] = 'done';
  let ended = path.at(-1) ?? '';
  for (const [index, id] of path.entries()) {
    if (WORKFLOW_ENDS.includes(id)) {
      ended = id;
      status = id === 'done' ? 'done' : id === 'cancelled' ? 'cancelled' : 'failed';
      break;
    }
    if (fail.includes(id)) {
      states[id] = 'fail';
      status = 'failed';
      ended = id;
      break;
    }
    states[id] = 'ok';
    const next = path[index + 1];
    if (next !== undefined) edges.push(`${id}>${next}`);
  }
  return { ok: true, view: { states, edges, status, ended } };
}

/** The backend of the `sample` data mode: the library of the mockup, a local walk, nothing saved. */
export function createSampleBackend(): WorkflowsBackend {
  return {
    mode: 'sample',
    load: () =>
      Promise.resolve({
        rows: SAMPLE_WORKFLOWS.map((row) => ({
          id: row.id,
          active: row.active,
          versions: row.versions,
          source: row.source,
          live: row.live,
          bundle: row.bundle,
        })),
        settings: {
          // The sample mode is the mockup: the defaults, so the fidelity comparison does not move.
          editor: 'sync',
          graphFit: 'mockup',
          graphMaxHeight: 430,
          running: 'pin',
          roles: SAMPLE_WORKFLOW_ROLES,
          validate: {},
        },
      }),
    open(id) {
      const row = SAMPLE_WORKFLOWS.find((entry) => entry.id === id);
      const version = row?.active ?? '0.1.0';
      return Promise.resolve({
        id,
        version,
        text: SAMPLE_WORKFLOW_YAMLS[id] ?? sampleWorkflowStub(id, version),
      });
    },
    save: () => Promise.resolve({ kind: 'example' }),
    simulate: (text, fail) => Promise.resolve(sampleSimulation(text, fail)),
    validate: () => Promise.resolve([]),
    setEditor: () => Promise.resolve(),
    setRunning: () => Promise.resolve(),
    onChange: () => () => undefined,
  };
}
