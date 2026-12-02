// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '../../../client.js';
import {
  API_ROUTES,
  type ApiWorkflowVersion,
  type ApiWorkflowVersionDetail,
} from '@otheater/protocol';
import type { ActivateWorkflowResult, SimulateWorkflowResult } from '@otheater/protocol';

/**
 * What the tab Workflows asks of the daemon (P11 of Phase 11b): the library (list, read a version,
 * save, activate, deactivate) and the one key of the configuration the validator of the editor
 * needs. A thin, typed face over the client, so a test can put a fake in its place. [proposta]
 * Every command carries its own `Idempotency-Key`: a retry of the client does not repeat the
 * effect, and two presses of a key are two commands. The check of the text while typing is not
 * here: it runs in the client with `@otheater/workflows` (D9).
 */
export interface WorkflowsApi {
  /** Every saved version of the library. */
  list(): Promise<readonly ApiWorkflowVersion[]>;
  /** One version with its definition. */
  version(workflowId: string, version: string): Promise<ApiWorkflowVersionDetail>;
  /** Validates and saves the text as a new version (it does not activate one that is not the first). */
  save(yaml: string): Promise<ApiWorkflowVersion>;
  /** Makes a version the active one; the answer says what happens to the runs in progress. */
  activate(workflowId: string, version: string): Promise<ActivateWorkflowResult>;
  /** Turns the active version off. */
  deactivate(workflowId: string, version: string): Promise<ApiWorkflowVersion>;
  /** The configuration of the daemon (the editor reads `workflows.security.require_approval`). */
  config(): Promise<unknown>;
}

function key(): { readonly idempotencyKey: string } {
  return { idempotencyKey: globalThis.crypto.randomUUID() };
}

/** The workflows API over the typed client of the daemon. */
export function workflowsApiOf(client: ApiClient): WorkflowsApi {
  return {
    list: async () => {
      const found: ApiWorkflowVersion[] = [];
      let cursor: string | undefined;
      // The library is small, but a page is a page: follow the cursor until it ends.
      for (let pages = 0; pages < 50; pages += 1) {
        const page = await client.listWorkflows(
          cursor === undefined ? { limit: 200 } : { limit: 200, after: cursor },
        );
        found.push(...page.items);
        if (page.nextCursor === null) break;
        cursor = page.nextCursor;
      }
      return found;
    },
    version: (workflowId, version) => client.getWorkflowVersion(workflowId, version),
    save: async (yaml) => (await client.saveWorkflow({ yaml }, key())).version,
    activate: (workflowId, version) => client.activateWorkflow(workflowId, version, key()),
    deactivate: async (workflowId, version) =>
      (await client.deactivateWorkflow(workflowId, version, key())).version,
    config: async () => (await client.call(API_ROUTES.getConfig)).config,
  };
}

// ---- What the editor of the web adds (P15b of Phase 12) ---------------------------------------
// Kept out of `WorkflowsApi`, so the fake of the TUI does not have to know them. [proposta]

/** What the simulation of the editor asks: the nodes whose step must fail ("falha no meio" of the mockup). */
export interface SimulateOptions {
  readonly fail?: readonly string[];
}

/**
 * Walks the text on the daemon with the fake agent (`POST /v1/workflows/simulate`, `mode:
 * fake_agent`): nothing is spent and nothing real is touched. `fail` names the nodes whose step
 * fails when the walk gets there.
 */
export function simulateYaml(
  client: ApiClient,
  yaml: string,
  options: SimulateOptions = {},
): Promise<SimulateWorkflowResult> {
  return client.simulateWorkflow({
    yaml,
    mode: 'fake_agent',
    ...(options.fail === undefined || options.fail.length === 0 ? {} : { fail: [...options.fail] }),
  });
}

/**
 * How many runs of the workflow engine are open, by workflow id (the column "Execuções vivas" of the
 * library). Follows the pages of `GET /v1/workflow-runs?status=open`; a workflow with no open run is
 * not in the map.
 */
export async function liveRunsByWorkflow(client: ApiClient): Promise<ReadonlyMap<string, number>> {
  const counts = new Map<string, number>();
  let cursor: string | undefined;
  for (let pages = 0; pages < 50; pages += 1) {
    const page = await client.listWorkflowRuns(
      cursor === undefined
        ? { status: 'open', limit: 200 }
        : { status: 'open', limit: 200, after: cursor },
    );
    for (const run of page.items)
      counts.set(run.workflow.id, (counts.get(run.workflow.id) ?? 0) + 1);
    if (page.nextCursor === null) break;
    cursor = page.nextCursor;
  }
  return counts;
}

/** The ids of the roles the daemon knows (`GET /v1/roles`), in the order of its list, with no repeat. */
export async function workflowRolesOf(client: ApiClient): Promise<readonly string[]> {
  const found = new Set<string>();
  for (const entry of (await client.call(API_ROUTES.listRoles, {})).roles) found.add(entry.role);
  return [...found];
}

/**
 * Writes `workflows.running_on_change` (what an activation does to a play in progress). It applies
 * as the daemon says; the key is the daemon's, not the web's.
 */
export async function setRunningOnChange(
  client: ApiClient,
  value: 'pin' | 'migrate_at_safe_point',
): Promise<void> {
  await client.call(API_ROUTES.putConfig, {
    body: { set: [{ path: ['workflows', 'running_on_change'], value }] },
    headers: key(),
  });
}

/**
 * Writes `web.workflows.editor` (the mode the tab opens in). It applies on the restart of the daemon
 * (the `web.*` keys do), so the tab keeps its own choice for the session.
 */
export async function setEditorMode(
  client: ApiClient,
  value: 'sync' | 'graph' | 'yaml',
): Promise<void> {
  await client.call(API_ROUTES.putConfig, {
    body: { set: [{ path: ['web', 'workflows', 'editor'], value }] },
    headers: key(),
  });
}
