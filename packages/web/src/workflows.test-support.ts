// SPDX-License-Identifier: MPL-2.0
import { checkYaml, mainPath, readWorkflowGraph, WORKFLOW_ENDS } from '@otheater/client';
import {
  apiError,
  type ApiEventEnvelope,
  type ApiWorkflowIssue,
  type ApiWorkflowVersion,
} from '@otheater/protocol';
import type { FakeDaemon, FakeRouteCall } from './test-support.js';

/*
 * The workflows of the fake daemon, for the tests of the tab Workflows (P15b of Phase 12): the library
 * (list, one version, save, activate), the validator and the simulation (both over the check of the
 * client, which is the real validator), the runs, the roles and the configuration. Nothing real runs.
 */

const T0 = 1_700_000_000_000;
const HASH = `sha256:${'a'.repeat(64)}`;

type ErrorDetails = NonNullable<Parameters<typeof apiError>[2]>;

/** The `details.issues` of a refusal, as plain JSON. */
function issuesOf(issues: readonly ApiWorkflowIssue[]): ErrorDetails {
  return { issues: JSON.parse(JSON.stringify(issues)) as ErrorDetails[string] };
}

/** A saved version of the library, as the test seeds it. */
export interface FakeWorkflowSeed {
  readonly id: string;
  readonly version: string;
  readonly active?: boolean;
  readonly source?: 'builtin' | 'user' | 'package';
  /** The document the detail route returns. */
  readonly definition: Record<string, unknown>;
}

/** One command the tab sent. */
export interface FakeWorkflowCommand {
  readonly kind: 'save' | 'activate' | 'validate' | 'simulate' | 'config';
  readonly body: unknown;
}

export class FakeWorkflows {
  readonly versions: ApiWorkflowVersion[] = [];
  readonly definitions = new Map<string, Record<string, unknown>>();
  /** The text of the versions the tab saved (to tell a repeat from a conflict). */
  readonly texts = new Map<string, string>();
  /** The workflow ids of the open runs (one entry per run). */
  readonly openRuns: string[] = [];
  /** The role ids `GET /v1/roles` lists. */
  roles: readonly string[] = ['author', 'reviewer', 'critic'];
  /** The configuration `GET /v1/config` returns. */
  config: Record<string, unknown> = {};
  /** What the daemon refuses a save with (`invalid_input`), once set. */
  refuseSave: ApiWorkflowIssue[] | undefined;
  /** What the daemon adds to a `validate` answer, as errors, once set. */
  validateErrors: ApiWorkflowIssue[] = [];
  readonly commands: FakeWorkflowCommand[] = [];
  #seq = 0;

  constructor(seeds: readonly FakeWorkflowSeed[] = []) {
    for (const seed of seeds) this.seed(seed);
  }

  seed(seed: FakeWorkflowSeed): void {
    this.#seq += 1;
    this.versions.push({
      workflowId: seed.id,
      version: seed.version,
      seq: this.#seq,
      hash: HASH,
      source: seed.source ?? 'user',
      packageId: null,
      state: seed.active === true ? 'active' : 'inactive',
      createdAt: T0 + this.#seq,
      updatedAt: T0 + this.#seq,
      activatedAt: seed.active === true ? T0 + this.#seq : null,
    });
    this.definitions.set(`${seed.id}@${seed.version}`, seed.definition);
  }

  /** The `workflow.library.changed` event, as the daemon writes it (the id is the log position). */
  changedEvent(
    id: number,
    workflowId: string,
    version: string,
    change: 'installed' | 'activated' | 'deactivated' | 'removed' | 'replaced',
  ): ApiEventEnvelope {
    return {
      id,
      timestamp: T0 + id,
      type: 'workflow.library.changed',
      schemaVersion: 1,
      payload: { workflowId, version, change, source: 'user', packageId: null },
      daemonId: '3f0c9b52-6d5e-4b8e-9d57-0a1b2c3d4e5f',
    };
  }

  /** Plugs the routes into a fake daemon. */
  attach(daemon: FakeDaemon): this {
    daemon.routes.push((call) => this.#answer(call));
    return this;
  }

  #page(items: readonly unknown[]): Response {
    return Response.json({ items, nextCursor: null });
  }

  #answer({ method, url, body }: FakeRouteCall): Response | undefined {
    const path = url.pathname;
    if (method === 'GET' && path === '/v1/workflows') return this.#page(this.versions);
    if (method === 'POST' && path === '/v1/workflows/validate') return this.#validate(body);
    if (method === 'POST' && path === '/v1/workflows/simulate') return this.#simulate(body);
    if (method === 'POST' && path === '/v1/workflows') return this.#save(body);
    const detail = /^\/v1\/workflows\/([^/]+)\/versions\/([^/]+)$/.exec(path);
    if (method === 'GET' && detail !== null) {
      const found = this.versions.find(
        (entry) => entry.workflowId === detail[1] && entry.version === detail[2],
      );
      const definition = this.definitions.get(`${detail[1] ?? ''}@${detail[2] ?? ''}`);
      if (found === undefined || definition === undefined) {
        return Response.json(apiError('not_found', 'no such version'), { status: 404 });
      }
      return Response.json({ version: found, definition });
    }
    const activate = /^\/v1\/workflows\/([^/]+)\/versions\/([^/]+)\/activate$/.exec(path);
    if (method === 'POST' && activate !== null) return this.#activate(activate[1], activate[2]);
    if (method === 'GET' && path === '/v1/workflow-runs') {
      return this.#page(
        this.openRuns.map((workflowId, index) => ({
          runId: `run-${String(index)}`,
          scenarioId: 's1',
          workflow: { id: workflowId, version: '1.0.0', hash: HASH },
          born: null,
          state: 'start',
          steps: 0,
          migrationPending: false,
          need: 'n',
          createdAt: T0,
          updatedAt: T0,
          finishedAt: null,
        })),
      );
    }
    if (method === 'GET' && path === '/v1/roles') {
      return Response.json({
        preset: 'balanced',
        capabilityCheck: 'warn',
        allowedProfiles: null,
        roles: this.roles.map((role) => ({
          role,
          origin: 'framework',
          extends: null,
          source: 'preset',
          whenExhausted: 'wait',
          executors: [],
          next: null,
        })),
        notes: [],
      });
    }
    if (method === 'GET' && path === '/v1/config') {
      return Response.json({ config: this.config, redactedPaths: [] });
    }
    if (method === 'PUT' && path === '/v1/config') {
      this.commands.push({ kind: 'config', body });
      const edit = body as { set?: { path: string[]; value: unknown }[] };
      for (const item of edit.set ?? []) this.#setConfig(item.path, item.value);
      return Response.json({
        appliesOn: 'restart',
        set: (edit.set ?? []).map((item) => item.path.join('.')),
        removed: [],
        hot: [],
        restart: (edit.set ?? []).map((item) => item.path.join('.')),
      });
    }
    return undefined;
  }

  #setConfig(path: readonly string[], value: unknown): void {
    let at = this.config;
    for (const key of path.slice(0, -1)) {
      const next = at[key];
      if (typeof next === 'object' && next !== null) at = next as Record<string, unknown>;
      else {
        const made: Record<string, unknown> = {};
        at[key] = made;
        at = made;
      }
    }
    const last = path.at(-1);
    if (last !== undefined) at[last] = value;
  }

  #textOf(body: unknown): string {
    return typeof body === 'object' && body !== null && 'yaml' in body ? String(body.yaml) : '';
  }

  #validate(body: unknown): Response {
    this.commands.push({ kind: 'validate', body });
    const check = checkYaml(this.#textOf(body));
    const raw = (severity: 'error' | 'warning') =>
      check.issues
        .filter((issue) => issue.severity === severity)
        .map((issue): ApiWorkflowIssue => ({
          path: issue.path,
          code: issue.code,
          message: issue.message,
          ...(issue.line === undefined ? {} : { line: issue.line }),
          ...(issue.column === undefined ? {} : { column: issue.column }),
        }));
    const errors = [...raw('error'), ...this.validateErrors];
    return Response.json({
      ok: check.ok && errors.length === check.errors,
      stage: check.stage,
      workflow:
        check.workflow === undefined || errors.length > check.errors
          ? null
          : { ...check.workflow, hash: HASH },
      errors,
      warnings: raw('warning'),
    });
  }

  #save(body: unknown): Response {
    this.commands.push({ kind: 'save', body });
    if (this.refuseSave !== undefined) {
      return Response.json(
        apiError('invalid_input', 'The definition is not valid', issuesOf(this.refuseSave)),
        { status: 400 },
      );
    }
    const text = this.#textOf(body);
    const check = checkYaml(text);
    if (!check.ok || check.workflow === undefined) {
      return Response.json(
        apiError(
          'invalid_input',
          'The definition is not valid',
          issuesOf(
            check.issues.map((issue) => ({
              path: issue.path,
              code: issue.code,
              message: issue.message,
            })),
          ),
        ),
        { status: 400 },
      );
    }
    const { id, version } = check.workflow;
    const same = this.versions.find(
      (entry) => entry.workflowId === id && entry.version === version,
    );
    if (same !== undefined && this.texts.get(`${id}@${version}`) !== text) {
      return Response.json(apiError('conflict', 'The version exists with other content'), {
        status: 409,
      });
    }
    if (same !== undefined) return Response.json({ version: same });
    const first = !this.versions.some((entry) => entry.workflowId === id);
    this.seed({ id, version, active: first, definition: { id, version } });
    this.texts.set(`${id}@${version}`, text);
    const saved = this.versions.find(
      (entry) => entry.workflowId === id && entry.version === version,
    );
    return Response.json({ version: saved });
  }

  #activate(id: string | undefined, version: string | undefined): Response {
    this.commands.push({ kind: 'activate', body: { id, version } });
    const target = this.versions.findIndex(
      (entry) => entry.workflowId === id && entry.version === version,
    );
    if (target < 0) return Response.json(apiError('not_found', 'no such version'), { status: 404 });
    for (const [index, entry] of this.versions.entries()) {
      if (entry.workflowId !== id) continue;
      this.versions[index] =
        index === target
          ? { ...entry, state: 'active', activatedAt: T0 + 9_999 }
          : entry.state === 'active'
            ? { ...entry, state: 'inactive' }
            : entry;
    }
    const running = (this.config.workflows as { running_on_change?: string } | undefined)
      ?.running_on_change;
    return Response.json({
      version: this.versions[target],
      runningOnChange: running === 'migrate_at_safe_point' ? running : 'pin',
    });
  }

  #simulate(body: unknown): Response {
    this.commands.push({ kind: 'simulate', body });
    const text = this.#textOf(body);
    const fail = (body as { fail?: string[] }).fail ?? [];
    const read = readWorkflowGraph(text);
    if (!read.ok) {
      return Response.json({
        ok: false,
        reason: 'invalid_definition',
        detail: read.errors[0]?.message ?? 'invalid',
        errors: [],
      });
    }
    const check = checkYaml(text);
    const path: unknown[] = [];
    let status: 'done' | 'cancelled' | 'failed' = 'done';
    let ended = 'done';
    const walk = mainPath(read.graph);
    for (const [index, node] of walk.entries()) {
      if (WORKFLOW_ENDS.includes(node)) {
        ended = node;
        status = node === 'done' ? 'done' : node === 'cancelled' ? 'cancelled' : 'failed';
        break;
      }
      const failed = fail.includes(node);
      path.push({
        node,
        step: read.graph.nodes.find((item) => item.id === node)?.step ?? '',
        role: null,
        output: {},
        effects: [],
        via: failed ? 'step_failed' : 'edge',
        to: failed ? node : (walk[index + 1] ?? 'done'),
      });
      if (failed) {
        status = 'failed';
        ended = node;
        break;
      }
    }
    return Response.json({
      ok: true,
      mode: 'fake_agent',
      workflow: check.workflow ?? { id: 'unknown', version: '0.0.0' },
      status,
      ended,
      inputs: {},
      path,
      counts: {},
      warnings: [],
    });
  }
}
