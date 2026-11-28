// SPDX-License-Identifier: MPL-2.0
import {
  Conflict,
  InvalidInput,
  NotFound,
  type JsonObject,
  type Store,
  type WorkflowDefinitionListFilter,
  type WorkflowDefinitionRecord,
  type WorkflowSource,
} from '@otheater/core';
import { WorkflowRefSchema, type WorkflowLibraryChange } from '@otheater/protocol';
import {
  validateWorkflow,
  workflowHash,
  type ValidateOptions,
  type ValidationIssue,
} from '@otheater/workflows';
import semver from 'semver';
import { z } from 'zod';
import type { Logger } from '../logger.js';
import { situationSubject, type SituationSink } from '../situations.js';
import { type WorkflowsSettings, WORKFLOWS_ALL_INSTALLED } from './config.js';

/**
 * The workflow library of the daemon (docs/24 section 7, N296; plan of Phase 11b, P5): the global
 * set of definitions, kept in `store.workflowDefinitions`. The library is global (it does not
 * belong to a scenario); a scenario reaches a definition through a binding (`bindings.ts`). The
 * store keeps the definition as opaque JSON; this class is what validates it
 * (`@otheater/workflows`) and what computes its hash. Every rule below that is not in docs/24 is
 * [proposta].
 */

/** What the library needs. The settings are read live (the configuration can be reloaded). */
export interface WorkflowLibraryDeps {
  readonly store: Pick<Store, 'workflowDefinitions' | 'plays' | 'transaction'>;
  readonly settings: () => WorkflowsSettings;
  /** The registries `validateWorkflow` checks against (roles, step types, installed plugins). */
  readonly validateOptions?: (() => ValidateOptions) | undefined;
  /**
   * Whether a run that is still live is in this version. Old versions stay while one exists. The
   * default reads the snapshot of the open runs of the workflow (`snapshot.workflow`, the version
   * the run is in now: a run that migrated (N295) no longer holds the old one). A run whose
   * snapshot is not that of the workflow engine (a play) counts as live in every version, because
   * a play records an integer `flowVersion` and a definition has a semantic version. [proposta]
   */
  readonly liveRuns?: ((workflowId: string, version: string) => Promise<boolean>) | undefined;
  /**
   * Called after a version becomes the active one (`install` that activates, and `activate`): the
   * runtime asks the migration of the open runs there (`workflows.running_on_change`, N295).
   * A failure in it does not undo the activation. [proposta]
   */
  readonly onActivated?:
    ((workflowId: string, version: string) => void | Promise<void>) | undefined;
  /** Called after the active version is turned off (`deactivate`); a failure in it is ignored. [proposta] */
  readonly onDeactivated?:
    ((workflowId: string, version: string) => void | Promise<void>) | undefined;
  /**
   * Where `workflow.library.changed` is recorded (P10e, owner's decision of 2026-11-28): one event
   * for every real change of the library (a version installed, activated, deactivated or removed),
   * whoever made it. A call that changes nothing (the same version again, an activation of the
   * active version) records nothing. Absent: no event (a test that does not look at them).
   */
  readonly situations?: SituationSink | undefined;
  /** Where `installBuiltin` warns about a ready workflow it did not replace; absent: no log line. */
  readonly logger?: Pick<Logger, 'warn'> | undefined;
}

/**
 * What `installBuiltin` did with a ready workflow: `installed` (a version the library did not
 * have), `unchanged` (the same content was already there), `replaced` (the saved version got the new
 * content) or `kept` (the content differs and was left as it is: see `installBuiltin`).
 */
export type BuiltinInstallOutcome = 'installed' | 'unchanged' | 'replaced' | 'kept';

export interface InstallOptions {
  readonly source: WorkflowSource;
  /** The installed package it came from; required when `source` is `package`. */
  readonly packageId?: string | undefined;
  /**
   * `true` makes it the version new runs are born in; `false` only saves it. Omitted: it becomes
   * the active version only when the workflow has none yet. [proposta]
   */
  readonly activate?: boolean | undefined;
}

/** The text of the first errors of a validation, for the message of `InvalidInput`. */
export function describeIssues(issues: readonly ValidationIssue[], max = 5): string {
  const shown = issues
    .slice(0, max)
    .map((issue) => `${issue.path === '' ? '(root)' : issue.path}: ${issue.message}`);
  const more = issues.length > max ? `; and ${String(issues.length - max)} more` : '';
  return shown.join('; ') + more;
}

export class WorkflowLibrary {
  readonly #deps: WorkflowLibraryDeps;

  constructor(deps: WorkflowLibraryDeps) {
    this.#deps = deps;
  }

  /**
   * Validates the document and saves it as a version of the library. The same version with the
   * same content is idempotent; the same version with other content is a `Conflict` (a version
   * never changes: change the `version` field).
   */
  async install(document: unknown, options: InstallOptions): Promise<WorkflowDefinitionRecord> {
    const prepared = await this.#prepare(document);
    const registry = this.#deps.store.workflowDefinitions;
    const known = await registry.get(prepared.workflowId, prepared.version);
    const saved = await registry.put({
      ...prepared,
      source: options.source,
      packageId: options.source === 'package' ? (options.packageId ?? null) : null,
    });
    if (known === undefined) this.#announce(saved, 'installed');
    const hasActive = (await registry.active(saved.workflowId)) !== undefined;
    if (options.activate === true || (options.activate === undefined && !hasActive)) {
      return this.activate(saved.workflowId, saved.version);
    }
    return saved;
  }

  /**
   * Puts a ready workflow in the library at start-up (`installReadyWorkflows`, `installBuiltinPlay`;
   * owner's decision of 2026-11-28). A version the library does not have is installed as `install`
   * does (active when the workflow has none), and the same content again changes nothing, not even
   * the state: a restart never turns on what the Producer turned off. When the library already has the same
   * `id@version` as a `builtin` with another content (the build brought a new text under the old
   * number), `workflows.builtin.on_change` decides:
   * - `replace` (default): the new content takes the place of the saved one, in one transaction, and
   *   the state stays (an active version stays active, an inactive one stays inactive). It records
   *   `workflow.library.changed` with `change: replaced`. The open runs do not migrate: none was
   *   born in that version, which is the next rule;
   * - `keep`, or a live run was born in that version: the saved content stays, the start-up goes on,
   *   and the situation is told (a log line and `daemon.notice`, kind `builtin_workflow_not_replaced`).
   * A version saved as `user` or `package` is never replaced: it is the usual `Conflict`, because a
   * version of the Producer is never rewritten by the daemon.
   */
  async installBuiltin(document: unknown): Promise<BuiltinInstallOutcome> {
    const prepared = await this.#prepare(document);
    const registry = this.#deps.store.workflowDefinitions;
    const known = await registry.get(prepared.workflowId, prepared.version);
    if (known === undefined) {
      await this.install(document, { source: 'builtin' });
      return 'installed';
    }
    // The same content: nothing to do, and what the Producer chose (the state) is not touched.
    if (known.hash === prepared.hash) return 'unchanged';
    if (known.source !== 'builtin') {
      // Another content over a `user` or `package` version: `put` refuses it with a `Conflict`.
      await this.install(document, { source: 'builtin' });
      return 'unchanged';
    }
    const where = `${prepared.workflowId}@${prepared.version}`;
    if (this.#deps.settings().builtin.on_change === 'keep') {
      this.#notReplaced(where, 'workflows.builtin.on_change is keep');
      return 'kept';
    }
    if (await this.#hasLiveRuns(prepared.workflowId, prepared.version)) {
      this.#notReplaced(where, 'a live run was born in this version');
      return 'kept';
    }
    const replaced = await this.#deps.store.transaction(async (tx) => {
      const rows = tx.workflowDefinitions;
      const current = await rows.get(prepared.workflowId, prepared.version);
      if (current === undefined) throw new NotFound(`the workflow ${where} is gone`);
      const wasActive = current.state === 'active';
      if (wasActive) await rows.deactivate(prepared.workflowId, prepared.version);
      await rows.remove(prepared.workflowId, prepared.version);
      const record = await rows.put({ ...prepared, source: 'builtin', packageId: null });
      return wasActive ? rows.activate(prepared.workflowId, prepared.version) : record;
    });
    this.#announce(replaced, 'replaced');
    return 'replaced';
  }

  get(workflowId: string, version: string): Promise<WorkflowDefinitionRecord | undefined> {
    return this.#deps.store.workflowDefinitions.get(workflowId, version);
  }

  active(workflowId: string): Promise<WorkflowDefinitionRecord | undefined> {
    return this.#deps.store.workflowDefinitions.active(workflowId);
  }

  list(filter?: WorkflowDefinitionListFilter): Promise<readonly WorkflowDefinitionRecord[]> {
    return this.#deps.store.workflowDefinitions.list(filter);
  }

  /** Makes a saved version the one new runs are born in. */
  async activate(workflowId: string, version: string): Promise<WorkflowDefinitionRecord> {
    const registry = this.#deps.store.workflowDefinitions;
    const before = await registry.get(workflowId, version);
    const record = await registry.activate(workflowId, version);
    if (before?.state !== 'active') this.#announce(record, 'activated');
    try {
      await this.#deps.onActivated?.(workflowId, version);
    } catch {
      // The version is active; the runs that were to migrate stay where they are (`pin`).
    }
    return record;
  }

  /**
   * Turns the active version off (P10b, [proposta]): the workflow is left with none, so a binding
   * of range `*` finds nothing to start and a package whose version was the active one can leave.
   * The runs that are open keep the version they are in (a run resolves its own version). The
   * version stays saved, and activating it again is the way back. A version that is not the active
   * one changes nothing. `onDeactivated` (when given) is told after, and its failure is ignored.
   */
  async deactivate(workflowId: string, version: string): Promise<WorkflowDefinitionRecord> {
    const registry = this.#deps.store.workflowDefinitions;
    const before = await registry.get(workflowId, version);
    if (before === undefined) {
      throw new NotFound(`the workflow ${workflowId} has no version ${version}`);
    }
    const record = await registry.deactivate(workflowId, version);
    if (before.state === 'active') {
      this.#announce(record, 'deactivated');
      try {
        await this.#deps.onDeactivated?.(workflowId, version);
      } catch {
        // The version is off; nothing to undo.
      }
    }
    return record;
  }

  /**
   * Deletes a saved version. The active version is kept (`Conflict`), and so is any version while
   * a live run is born in it (`Conflict`): old versions stay while a run uses them.
   */
  async remove(workflowId: string, version: string): Promise<void> {
    const registry = this.#deps.store.workflowDefinitions;
    const record = await registry.get(workflowId, version);
    if (record === undefined) {
      throw new NotFound(`the workflow ${workflowId} has no version ${version}`);
    }
    if (record.state === 'active') {
      throw new Conflict(
        `${workflowId}@${version} is the active version; activate another one first or deactivate it`,
      );
    }
    if (await this.#hasLiveRuns(workflowId, version)) {
      throw new Conflict(
        `${workflowId}@${version} cannot be removed while a live run was born in it`,
      );
    }
    await registry.remove(workflowId, version);
    this.#announce(record, 'removed');
  }

  /**
   * The stored version a binding with this `versionRange` gets: `*` is the active version; an
   * exact version is that one; `1.x` and `1.2.x` are the highest saved version that matches.
   * `undefined` when none does.
   */
  async resolve(
    workflowId: string,
    versionRange: string,
  ): Promise<WorkflowDefinitionRecord | undefined> {
    const registry = this.#deps.store.workflowDefinitions;
    if (versionRange === '*') return registry.active(workflowId);
    if (semver.valid(versionRange) !== null) return registry.get(workflowId, versionRange);
    const saved = await registry.list({ workflowId });
    const matching = saved
      .filter((record) => semver.satisfies(record.version, versionRange))
      .sort((a, b) => semver.rcompare(a.version, b.version));
    return matching[0];
  }

  /** `workflows.default`: the workflow a play is born in when nobody chose one. */
  defaultWorkflowId(): string {
    return this.#deps.settings().default;
  }

  /** Whether `workflows.allowed` lets this workflow be chosen (the library may hold more). */
  isAllowed(workflowId: string): boolean {
    const { allowed } = this.#deps.settings();
    return allowed === WORKFLOWS_ALL_INSTALLED || allowed.includes(workflowId);
  }

  /** Throws `InvalidInput` when `workflows.allowed` does not let this workflow be chosen. */
  assertAllowed(workflowId: string): void {
    if (!this.isAllowed(workflowId)) {
      throw new InvalidInput(`the workflow ${workflowId} is not in workflows.allowed`);
    }
  }

  /** The document validated, with the hash and the plain JSON the store keeps. */
  async #prepare(document: unknown): Promise<{
    readonly workflowId: string;
    readonly version: string;
    readonly hash: string;
    readonly definition: JsonObject;
  }> {
    const result = validateWorkflow(document, this.#deps.validateOptions?.() ?? {});
    if (!result.ok) {
      throw new InvalidInput(`the workflow is not valid: ${describeIssues(result.errors)}`);
    }
    const { definition } = result.workflow;
    return {
      workflowId: result.workflow.id,
      version: result.workflow.version,
      hash: await workflowHash(definition),
      definition: JSON.parse(JSON.stringify(definition)) as JsonObject,
    };
  }

  /** A ready workflow that was not replaced: a log line and a `daemon.notice` (never throws). */
  #notReplaced(where: string, why: string): void {
    this.#deps.logger?.warn(
      { workflow: where },
      `the ready workflow ${where} was not replaced: ${why}`,
    );
    this.#deps.situations?.record('daemon.notice', {
      kind: 'builtin_workflow_not_replaced',
      subject: situationSubject(where),
      detail: why,
    });
  }

  /** Records `workflow.library.changed` (never throws and never waits: see `SituationSink`). */
  #announce(record: WorkflowDefinitionRecord, change: WorkflowLibraryChange): void {
    this.#deps.situations?.record('workflow.library.changed', {
      workflowId: record.workflowId,
      version: record.version,
      change,
      source: record.source,
      packageId: record.packageId,
    });
  }

  async #hasLiveRuns(workflowId: string, version: string): Promise<boolean> {
    const probe = this.#deps.liveRuns;
    if (probe !== undefined) return probe(workflowId, version);
    const open = await this.#deps.store.plays.list({ open: true });
    return open.some((play) => {
      if (play.flowId !== workflowId) return false;
      const run = z.object({ workflow: WorkflowRefSchema }).safeParse(play.snapshot);
      return !run.success || run.data.workflow.version === version;
    });
  }
}
