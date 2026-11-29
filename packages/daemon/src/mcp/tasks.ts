// SPDX-License-Identifier: MPL-2.0
import { randomUUID } from 'node:crypto';
import type { CallToolResult } from '@modelcontextprotocol/server';
import {
  buildDaemonEvent,
  type McpTaskFinishedPayload,
  type McpTaskStartedPayload,
} from '@otheater/protocol';
import type { Logger } from '../logger.js';
import type { GrantRecord } from './tokens.js';

/**
 * The MCP tasks of the framework server (Phase 11c, P13, N336, the owner's decision of 2026-11-29:
 * `mcp.long_calls: task | auto`). The SDK (`@modelcontextprotocol/server` 2.4.0) has no tasks on the
 * server side, so the server answers `tools/call` of a long tool, and `tasks/get`, `tasks/update`
 * and `tasks/cancel`, itself, in the form the P1 spike verified (`spikes/mcp-skills-tasks`). The
 * normative text of the extension `io.modelcontextprotocol/tasks` was not read [N]: the form is the
 * spike's.
 *
 * - A task belongs to the grant that created it: only the same token reads or cancels it. A task
 *   ends with its grant (the attempt ended), and with the server.
 * - [proposta] The tasks live in memory, for `mcp.task.ttl` from their creation. A working task
 *   that outlives it is aborted and ends as `expired` in the event (`failed` for the client).
 * - [proposta] A tool that returns a result, even an error result (`isError`), is `completed`: the
 *   result is the tool's answer. `failed` is a tool that threw.
 * - The Producer answers what a task waits for (the approval card of a plugin tool, the
 *   elicitation of a plugin), never the client: the task shows `input_required` meanwhile.
 */

/** The wire name of the extension, in the `_meta` of a request of a client that supports it. */
export const MCP_TASKS_EXTENSION = 'io.modelcontextprotocol/tasks';

/** Where a client of the stateless protocol declares what it supports, per request. */
export const MCP_CLIENT_CAPABILITIES_META = 'io.modelcontextprotocol/clientCapabilities';

/** `mcp.long_calls` (config.ts `MCP_LONG_CALLS_MODES`): what a long call becomes. */
export type McpLongCallsMode = 'block' | 'task' | 'auto';

export type McpTaskStatus = 'working' | 'input_required' | 'completed' | 'failed' | 'cancelled';

/** What `tasks/get` and the creation of a task tell, without the result. */
export interface McpTaskView {
  readonly taskId: string;
  readonly status: McpTaskStatus;
  readonly statusMessage?: string;
  readonly createdAt: string;
  readonly lastUpdatedAt: string;
  readonly ttlMs: number;
  readonly pollIntervalMs: number;
}

/** `tasks/get`: the view, with the result of a finished task or the pending inputs. */
export interface McpTaskSnapshot extends McpTaskView {
  readonly result?: CallToolResult;
  readonly inputRequests?: Record<string, never>;
  readonly error?: { readonly code: number; readonly message: string };
}

/** What the work of a task calls to tell it waits for the Producer; it returns what ends the wait. */
export interface McpTaskHooks {
  inputRequired(reason: 'approval' | 'elicitation'): () => void;
}

export interface McpTaskSpec {
  readonly tool: string;
  readonly source: McpTaskStartedPayload['source'];
  /** The value of `mcp.long_calls` that made it a task. */
  readonly mode: McpTaskStartedPayload['mode'];
  /** The work. `signal` aborts on `tasks/cancel`, on the end of the grant and on the time to live. */
  readonly run: (signal: AbortSignal, hooks: McpTaskHooks) => Promise<CallToolResult>;
}

export interface McpTaskBookOptions {
  /** `mcp.task.ttl` in ms: read at each task, so a change holds for the next one. */
  readonly ttl: () => number;
  /** `mcp.task.poll_interval` in ms. */
  readonly pollInterval: () => number;
  readonly logger: Logger;
  /** The clock; default `Date.now`. */
  readonly now?: () => number;
}

interface Entry {
  readonly taskId: string;
  readonly ownerId: string;
  readonly record: GrantRecord;
  readonly tool: string;
  readonly abort: AbortController;
  readonly startedAt: number;
  readonly ttlMs: number;
  readonly pollIntervalMs: number;
  readonly createdAt: string;
  lastUpdatedAt: string;
  status: McpTaskStatus;
  statusMessage: string | undefined;
  result: CallToolResult | undefined;
  error: string | undefined;
  /** How many things the task waits on the Producer for (an approval card, a plugin question). */
  waiting: number;
  timer: NodeJS.Timeout | undefined;
  revoke: (() => void) | undefined;
}

const FINAL: ReadonlySet<McpTaskStatus> = new Set(['completed', 'failed', 'cancelled']);

/** The tasks of the server, in memory. */
export class McpTaskBook {
  readonly #options: McpTaskBookOptions;
  readonly #entries = new Map<string, Entry>();

  constructor(options: McpTaskBookOptions) {
    this.#options = options;
  }

  /** The tasks alive now (finished ones count until their time to live ends). */
  get size(): number {
    return this.#entries.size;
  }

  /** Starts the work of `spec` as a task of the grant `record`; returns what the client is told. */
  start(record: GrantRecord, spec: McpTaskSpec): McpTaskView {
    const now = this.#now();
    const ttlMs = Math.max(1, Math.round(this.#options.ttl()));
    const entry: Entry = {
      taskId: randomUUID(),
      ownerId: record.id,
      record,
      tool: spec.tool,
      abort: new AbortController(),
      startedAt: now,
      ttlMs,
      pollIntervalMs: Math.max(1, Math.round(this.#options.pollInterval())),
      createdAt: new Date(now).toISOString(),
      lastUpdatedAt: new Date(now).toISOString(),
      status: 'working',
      statusMessage: undefined,
      result: undefined,
      error: undefined,
      waiting: 0,
      timer: undefined,
      revoke: undefined,
    };
    this.#entries.set(entry.taskId, entry);
    entry.timer = setTimeout(() => {
      this.#expire(entry);
    }, ttlMs);
    entry.timer.unref();
    entry.revoke = () => {
      this.#cancel(entry);
    };
    record.onRevoke.add(entry.revoke);
    this.#emit(entry, 'mcp.task.started', {
      taskId: entry.taskId,
      tool: spec.tool,
      source: spec.source,
      mode: spec.mode,
    });
    const hooks: McpTaskHooks = {
      inputRequired: (reason) => this.#inputRequired(entry, reason),
    };
    // The work starts after the task is in the book, so a call that ends at once is already found.
    void (async () => {
      try {
        const result = await spec.run(entry.abort.signal, hooks);
        this.#finish(entry, 'completed', { result });
      } catch (error) {
        if (entry.abort.signal.aborted) return;
        this.#options.logger.warn(
          { err: error, tool: spec.tool },
          'the work of an MCP task failed',
        );
        this.#finish(entry, 'failed', { error: `The tool ${spec.tool} failed.` });
      }
    })();
    return this.#view(entry);
  }

  /** The state of a task of this grant; `undefined` for an unknown one or one of another grant. */
  get(record: GrantRecord, taskId: string): McpTaskSnapshot | undefined {
    const entry = this.#entryOf(record, taskId);
    if (entry === undefined) return undefined;
    return {
      ...this.#view(entry),
      ...(entry.status === 'completed' && entry.result !== undefined
        ? { result: entry.result }
        : {}),
      ...(entry.status === 'input_required' ? { inputRequests: {} } : {}),
      ...(entry.status === 'failed' && entry.error !== undefined
        ? { error: { code: -32603, message: entry.error } }
        : {}),
    };
  }

  /**
   * Cancels a task of this grant: it is `cancelled` at once and its work is aborted. `false` for
   * an unknown task; a task that already ended stays as it ended.
   */
  cancel(record: GrantRecord, taskId: string): boolean {
    const entry = this.#entryOf(record, taskId);
    if (entry === undefined) return false;
    this.#cancel(entry);
    return true;
  }

  /** Aborts and forgets every task (the server is stopping). */
  stop(): void {
    for (const entry of [...this.#entries.values()]) {
      this.#cancel(entry);
      this.#forget(entry);
    }
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }

  #entryOf(record: GrantRecord, taskId: string): Entry | undefined {
    const entry = this.#entries.get(taskId);
    return entry?.ownerId === record.id ? entry : undefined;
  }

  #view(entry: Entry): McpTaskView {
    return {
      taskId: entry.taskId,
      status: entry.status,
      ...(entry.statusMessage === undefined ? {} : { statusMessage: entry.statusMessage }),
      createdAt: entry.createdAt,
      lastUpdatedAt: entry.lastUpdatedAt,
      ttlMs: entry.ttlMs,
      pollIntervalMs: entry.pollIntervalMs,
    };
  }

  #touch(entry: Entry, status: McpTaskStatus, message?: string): void {
    entry.status = status;
    entry.statusMessage = message;
    entry.lastUpdatedAt = new Date(this.#now()).toISOString();
  }

  #inputRequired(entry: Entry, reason: 'approval' | 'elicitation'): () => void {
    if (FINAL.has(entry.status)) return () => undefined;
    entry.waiting += 1;
    if (entry.status === 'working') {
      this.#touch(entry, 'input_required', 'Waiting for the Producer.');
      this.#emit(entry, 'mcp.task.input_required', {
        taskId: entry.taskId,
        tool: entry.tool,
        reason,
      });
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry.waiting = Math.max(0, entry.waiting - 1);
      if (entry.waiting === 0 && entry.status === 'input_required') {
        this.#touch(entry, 'working');
      }
    };
  }

  #cancel(entry: Entry): void {
    if (FINAL.has(entry.status)) return;
    entry.abort.abort();
    this.#finish(entry, 'cancelled', {});
  }

  #expire(entry: Entry): void {
    if (!FINAL.has(entry.status)) {
      entry.abort.abort();
      this.#finish(entry, 'failed', { error: 'The task ran past its time to live.' }, 'expired');
    }
    this.#forget(entry);
  }

  #finish(
    entry: Entry,
    status: 'completed' | 'failed' | 'cancelled',
    outcome: { result?: CallToolResult; error?: string },
    eventStatus: McpTaskFinishedPayload['status'] = status,
  ): void {
    // The first end wins: the work, a cancel and the time to live can come together.
    if (FINAL.has(entry.status)) return;
    entry.result = outcome.result;
    entry.error = outcome.error;
    entry.waiting = 0;
    this.#touch(entry, status);
    if (entry.revoke !== undefined) entry.record.onRevoke.delete(entry.revoke);
    this.#emit(entry, 'mcp.task.finished', {
      taskId: entry.taskId,
      tool: entry.tool,
      status: eventStatus,
      durationMs: Math.max(0, Math.round(this.#now() - entry.startedAt)),
    });
  }

  #forget(entry: Entry): void {
    if (entry.timer !== undefined) clearTimeout(entry.timer);
    entry.timer = undefined;
    if (entry.revoke !== undefined) entry.record.onRevoke.delete(entry.revoke);
    this.#entries.delete(entry.taskId);
  }

  /** The event of a task, recorded at the attempt of the grant; a failure only costs the event. */
  #emit(
    entry: Entry,
    type: 'mcp.task.started' | 'mcp.task.input_required' | 'mcp.task.finished',
    payload: Record<string, unknown>,
  ): void {
    const { correlation, attemptId } = entry.record.input;
    const full = {
      ...payload,
      ...(correlation.playId === undefined ? {} : { playId: correlation.playId }),
      ...(correlation.demandId === undefined ? {} : { demandId: correlation.demandId }),
      attemptId,
    };
    void (async () => {
      try {
        await entry.record.input.record(buildDaemonEvent(type, full as never));
      } catch (error) {
        this.#options.logger.warn({ err: error, type }, 'MCP task event not recorded');
      }
    })();
  }
}
