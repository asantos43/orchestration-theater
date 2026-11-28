// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '@otheater/client';
import {
  API_ROUTES,
  type ApiWorkflowVersion,
  type ApiWorkflowVersionDetail,
} from '@otheater/protocol';
import type { ActivateWorkflowResult } from '@otheater/protocol';
import { randomUUID } from 'node:crypto';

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
  return { idempotencyKey: randomUUID() };
}

/** The workflows API over the typed client of the daemon. */
export function apiOf(client: ApiClient): WorkflowsApi {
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
