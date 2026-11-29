// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parsePluginManifest, type NewEvent } from '@otheater/core';
import { FakeClock } from '@otheater/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APPROVE_LABEL, type AskApproval } from '../browser/approval.js';
import { PluginAggregator, type ActivePlugin } from '../plugins/aggregate.js';
import type { ElicitationWatcher } from '../plugins/elicitation.js';
import { DEFAULT_PLUGIN_PERMISSIONS } from '../plugins/permissions.js';
import { PluginProcessPool } from '../plugins/process-pool.js';
import { DEFAULT_PLUGIN_RUNTIME } from '../plugins/runtime-config.js';
import { FIXTURE_SERVER_PATH, StaticPluginSource } from '../plugins/test-plugin-fixture.js';
import { buildDaemonRegistries } from '../registries.js';
import { captureLogger } from '../test-helpers.js';
import { FrameworkMcpServer, ToolHandlers, type McpGrant, type McpLongCallsMode } from './index.js';

/**
 * `mcp.long_calls` (Phase 11c, P13, N336): `block` changes nothing, `task` makes `ask_director` and
 * the plugin tools MCP tasks, `auto` only for a client that declares the extension. The client of
 * these tests speaks what the fake agent's `McpClient` speaks (`packages/fake-agent`): the
 * extension in the `_meta` of `tools/call`, then `tasks/get`, `tasks/update` and `tasks/cancel`.
 */

const registries = buildDaemonRegistries();
const running: FrameworkMcpServer[] = [];
const homes: string[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.stop()));
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const TASKS_META = {
  'io.modelcontextprotocol/clientCapabilities': {
    extensions: { 'io.modelcontextprotocol/tasks': {} },
  },
};

interface Rpc {
  result?: Record<string, unknown> & {
    content?: { type: string; text: string }[];
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

let nextId = 1;

async function rpc(
  server: FrameworkMcpServer,
  grant: McpGrant,
  method: string,
  params: unknown,
): Promise<Rpc> {
  const response = await fetch(server.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...grant.server.headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
  });
  const text = await response.text();
  const data = text.startsWith('{')
    ? text
    : (text
        .split('\n')
        .find((line) => line.startsWith('data:'))
        ?.slice(5)
        .trim() ?? '{}');
  return JSON.parse(data) as Rpc;
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((ok) => {
    resolve = ok;
  });
  return { promise, resolve };
}

/** Polls `tasks/get` until the status is one of `statuses`. */
async function until(
  server: FrameworkMcpServer,
  grant: McpGrant,
  taskId: string,
  statuses: readonly string[],
): Promise<Rpc> {
  for (let i = 0; i < 200; i += 1) {
    const got = await rpc(server, grant, 'tasks/get', { taskId });
    if (statuses.includes(String(got.result?.status))) return got;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`the task ${taskId} never reached ${statuses.join('|')}`);
}

function approvalPlugin(): ActivePlugin {
  const result = parsePluginManifest({
    manifest_version: 1,
    id: 'demo',
    version: '1.0.0',
    server: { type: 'stdio', command: [process.execPath, FIXTURE_SERVER_PATH] },
    tools: [
      { name: 'echo', roles: ['actor'], effects: 'read', requires_producer_approval: true },
      { name: 'pid', roles: ['actor'], effects: 'read' },
    ],
  });
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  const { manifest } = result;
  return {
    id: manifest.id,
    version: manifest.version,
    manifest,
    dir: dirname(FIXTURE_SERVER_PATH),
    manifestHash: createHash('sha256').update(JSON.stringify(manifest)).digest('hex'),
  };
}

interface Options {
  /** `undefined`: the option is not given at all (the default of the daemon). */
  mode?: McpLongCallsMode;
  /** What `ask_director` waits on; the handler also stops when the call is aborted. */
  gate?: { promise: Promise<void> };
  /** The answer of the approval card: pending until the test resolves it. */
  approval?: { promise: Promise<string> };
  elicitationWatchers?: ElicitationWatcher[];
  ttl?: number;
}

async function setup(options: Options = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ot-mcp-long-calls-'));
  homes.push(home);
  const { logger } = captureLogger();
  const pool = new PluginProcessPool({
    clock: new FakeClock(),
    logger,
    runtime: () => ({ ...DEFAULT_PLUGIN_RUNTIME, startTimeoutMs: 20_000 }),
    homeRoot: home,
  });
  const plugins = new PluginAggregator({
    source: new StaticPluginSource({ p1: [approvalPlugin()] }),
    pool,
    logger,
    reservedNames: () => registries.tools.list().map((tool) => tool.name),
  });
  const aborted: string[] = [];
  const handlers = new ToolHandlers().register('ask_director', async (call) => {
    const question = (call.input as { question: string }).question;
    if (options.gate !== undefined) {
      await Promise.race([
        options.gate.promise,
        new Promise<void>((resolve) => {
          call.caller.signal?.addEventListener(
            'abort',
            () => {
              aborted.push(question);
              resolve();
            },
            { once: true },
          );
        }),
      ]);
    }
    return {
      answered: true,
      questionId: 'q1',
      source: 'director',
      answer: `re:${question}`,
      notice: 'n',
      remaining: 1,
    };
  });
  const askApproval: AskApproval = () =>
    Promise.resolve({
      decisionId: 'dec-1',
      answer: options.approval?.promise ?? Promise.resolve(APPROVE_LABEL),
    });
  const mode = options.mode;
  const server = await FrameworkMcpServer.start({
    registries,
    port: 'auto',
    submitRetries: 2,
    handlers,
    logger,
    version: '0.0.0-test',
    plugins,
    projectOf: (input) =>
      Promise.resolve(input.correlation.playId === 'play-p1' ? 'p1' : undefined),
    pluginPermissions: () => DEFAULT_PLUGIN_PERMISSIONS,
    askApproval,
    ...(mode === undefined ? {} : { longCalls: (): McpLongCallsMode => mode }),
    taskSettings: { ttl: () => options.ttl ?? 60_000, pollInterval: () => 5 },
    ...(options.elicitationWatchers === undefined
      ? {}
      : {
          elicitations: {
            watch: (_plugin: string, _project: string, listener: ElicitationWatcher) => {
              options.elicitationWatchers?.push(listener);
              return () => undefined;
            },
          },
        }),
  });
  running.push(server);
  const events: NewEvent[] = [];
  const grantFor = (attemptId = 'play-p1/d1/1', pluginTools?: readonly string[]): McpGrant =>
    server.grant({
      attemptId,
      role: 'actor',
      correlation: { playId: 'play-p1', demandId: 'd1', attemptId },
      record: (event) => {
        events.push(event);
        return Promise.resolve();
      },
      ...(pluginTools === undefined ? {} : { pluginTools }),
    });
  return { server, grantFor, events, aborted, pool };
}

const ask = (
  server: FrameworkMcpServer,
  grant: McpGrant,
  question: string,
  meta?: Record<string, unknown>,
) =>
  rpc(server, grant, 'tools/call', {
    name: 'ask_director',
    arguments: { question },
    ...(meta === undefined ? {} : { _meta: meta }),
  });

const typesOf = (events: readonly NewEvent[]): string[] =>
  events.map((event) => event.type).filter((type) => type.startsWith('mcp.task.'));

describe('mcp.long_calls: block (the default) changes nothing', () => {
  it('ask_director answers the result itself, even when the client declares the extension', async () => {
    const { server, grantFor, events } = await setup();
    const grant = grantFor();
    const plain = await ask(server, grant, 'one');
    expect(plain.result?.resultType).toBeUndefined();
    expect(plain.result?.structuredContent).toMatchObject({ answered: true, answer: 're:one' });
    const declared = await ask(server, grant, 'two', TASKS_META);
    expect(declared.result?.resultType).toBeUndefined();
    expect(declared.result?.structuredContent).toMatchObject({ answer: 're:two' });
    expect(typesOf(events)).toEqual([]);
  });

  it('writing block out loud is the same as leaving it out', async () => {
    const { server, grantFor, events } = await setup({ mode: 'block' });
    const result = await ask(server, grantFor(), 'one', TASKS_META);
    expect(result.result?.structuredContent).toMatchObject({ answer: 're:one' });
    expect(typesOf(events)).toEqual([]);
  });
});

describe('mcp.long_calls: task', () => {
  it('ask_director becomes a task: working while the Director thinks, completed with the result', async () => {
    const gate = deferred();
    const { server, grantFor, events } = await setup({ mode: 'task', gate });
    const grant = grantFor();
    const started = await ask(server, grant, 'what now?');
    expect(started.result).toMatchObject({ resultType: 'task', status: 'working' });
    const taskId = String(started.result?.taskId);
    expect(taskId.length).toBeGreaterThan(0);
    expect(started.result?.pollIntervalMs).toBe(5);
    expect(started.result?.ttlMs).toBe(60_000);

    const working = await rpc(server, grant, 'tasks/get', { taskId });
    expect(working.result).toMatchObject({ resultType: 'complete', taskId, status: 'working' });
    expect(working.result?.result).toBeUndefined();

    gate.resolve();
    const done = await until(server, grant, taskId, ['completed']);
    expect(done.result?.result).toMatchObject({
      structuredContent: { answered: true, answer: 're:what now?' },
    });
    expect(typesOf(events)).toEqual(['mcp.task.started', 'mcp.task.finished']);
    expect(events.find((e) => e.type === 'mcp.task.started')?.payload).toMatchObject({
      taskId,
      tool: 'ask_director',
      source: 'framework',
      mode: 'task',
      playId: 'play-p1',
      demandId: 'd1',
    });
  });

  it('a tool that is not long stays a plain call', async () => {
    const { server, grantFor } = await setup({ mode: 'task' });
    const result = await rpc(server, grantFor(), 'tools/list', {});
    expect(result.result?.resultType).toBeUndefined();
    const call = await rpc(server, grantFor(), 'tools/call', {
      name: 'read_blackboard',
      arguments: { key: 'k' },
    });
    expect(call.result?.resultType).toBeUndefined();
  });

  it('a call with bad arguments is still answered as a task, and ends with the error result', async () => {
    const { server, grantFor } = await setup({ mode: 'task' });
    const grant = grantFor();
    const started = await rpc(server, grant, 'tools/call', {
      name: 'ask_director',
      arguments: {},
    });
    const done = await until(server, grant, String(started.result?.taskId), [
      'completed',
      'failed',
    ]);
    expect((done.result?.result as { isError?: boolean } | undefined)?.isError).toBe(true);
  });

  it('tasks/cancel ends the task as cancelled and aborts the wait of the handler', async () => {
    const gate = deferred();
    const { server, grantFor, aborted, events } = await setup({ mode: 'task', gate });
    const grant = grantFor();
    const started = await ask(server, grant, 'wait');
    const taskId = String(started.result?.taskId);
    const cancelled = await rpc(server, grant, 'tasks/cancel', { taskId });
    expect(cancelled.result).toMatchObject({ resultType: 'complete' });
    const got = await rpc(server, grant, 'tasks/get', { taskId });
    expect(got.result).toMatchObject({ status: 'cancelled' });
    await vi.waitFor(() => {
      expect(aborted).toEqual(['wait']);
    });
    expect(events.find((e) => e.type === 'mcp.task.finished')?.payload).toMatchObject({
      status: 'cancelled',
    });
  });

  it('an unknown task is -32602, and so is a task of another grant', async () => {
    const gate = deferred();
    const { server, grantFor } = await setup({ mode: 'task', gate });
    const mine = grantFor('play-p1/d1/1');
    const other = grantFor('play-p1/d2/1');
    const started = await ask(server, mine, 'mine');
    const taskId = String(started.result?.taskId);
    for (const method of ['tasks/get', 'tasks/cancel', 'tasks/update']) {
      const unknown = await rpc(server, mine, method, { taskId: 'no-such-task' });
      expect(unknown.error?.code).toBe(-32602);
      const foreign = await rpc(server, other, method, { taskId });
      expect(foreign.error?.code).toBe(-32602);
    }
    // The foreign cancel did nothing.
    expect((await rpc(server, mine, 'tasks/get', { taskId })).result?.status).toBe('working');
    gate.resolve();
  });

  it('tasks/update has nothing to supply on a working task', async () => {
    const gate = deferred();
    const { server, grantFor } = await setup({ mode: 'task', gate });
    const grant = grantFor();
    const started = await ask(server, grant, 'x');
    const updated = await rpc(server, grant, 'tasks/update', {
      taskId: String(started.result?.taskId),
      inputResponses: {},
    });
    expect(updated.result).toMatchObject({ resultType: 'complete' });
    gate.resolve();
  });

  it('revoking the grant (the attempt ended) cancels the task and aborts the wait', async () => {
    const gate = deferred();
    const { server, grantFor, aborted, events } = await setup({ mode: 'task', gate });
    const grant = grantFor();
    await ask(server, grant, 'orphan');
    grant.revoke();
    await vi.waitFor(() => {
      expect(aborted).toEqual(['orphan']);
    });
    expect(events.find((e) => e.type === 'mcp.task.finished')?.payload).toMatchObject({
      status: 'cancelled',
    });
  });

  it('a task that outlives mcp.task.ttl ends failed on the wire and expired in the event', async () => {
    const gate = deferred();
    const { server, grantFor, events } = await setup({ mode: 'task', gate, ttl: 50 });
    const grant = grantFor();
    const started = await ask(server, grant, 'slow');
    await vi.waitFor(() => {
      expect(events.find((e) => e.type === 'mcp.task.finished')?.payload).toMatchObject({
        status: 'expired',
      });
    });
    const gone = await rpc(server, grant, 'tasks/get', { taskId: String(started.result?.taskId) });
    expect(gone.error?.code).toBe(-32602);
  });
});

describe('mcp.long_calls: auto', () => {
  it('is a task only for the client that declares the extension in the _meta of the call', async () => {
    const { server, grantFor } = await setup({ mode: 'auto' });
    const grant = grantFor();
    const plain = await ask(server, grant, 'plain');
    expect(plain.result?.resultType).toBeUndefined();
    expect(plain.result?.structuredContent).toMatchObject({ answer: 're:plain' });
    const other = await ask(server, grant, 'other', {
      'io.modelcontextprotocol/clientCapabilities': { extensions: { 'com.example/else': {} } },
    });
    expect(other.result?.resultType).toBeUndefined();
    const declared = await ask(server, grant, 'declared', TASKS_META);
    expect(declared.result).toMatchObject({ resultType: 'task' });
    const done = await until(server, grant, String(declared.result?.taskId), ['completed']);
    expect(done.result?.result).toMatchObject({
      structuredContent: { answer: 're:declared' },
    });
  });

  it('records mode auto in the event', async () => {
    const { server, grantFor, events } = await setup({ mode: 'auto' });
    const grant = grantFor();
    const declared = await ask(server, grant, 'declared', TASKS_META);
    await until(server, grant, String(declared.result?.taskId), ['completed']);
    expect(events.find((e) => e.type === 'mcp.task.started')?.payload).toMatchObject({
      mode: 'auto',
    });
  });
});

describe('plugin tools as tasks: input_required goes to the Producer', () => {
  it('the card of an approval puts the task in input_required until the Producer answers', async () => {
    const approval = deferred<string>();
    const { server, grantFor, events } = await setup({ mode: 'task', approval });
    const grant = grantFor('play-p1/d1/1', ['demo__echo']);
    const started = await rpc(server, grant, 'tools/call', {
      name: 'demo__echo',
      arguments: { text: 'hi' },
    });
    expect(started.result).toMatchObject({ resultType: 'task' });
    const taskId = String(started.result?.taskId);
    const waiting = await until(server, grant, taskId, ['input_required']);
    expect(waiting.result?.inputRequests).toEqual({});
    // The client has nothing to answer: the card is the Producer's.
    const update = await rpc(server, grant, 'tasks/update', { taskId, inputResponses: {} });
    expect(update.error?.code).toBe(-32602);
    expect(typesOf(events)).toEqual(['mcp.task.started', 'mcp.task.input_required']);
    expect(events.find((e) => e.type === 'mcp.task.input_required')?.payload).toMatchObject({
      taskId,
      tool: 'demo__echo',
      reason: 'approval',
    });

    approval.resolve(APPROVE_LABEL);
    const done = await until(server, grant, taskId, ['completed']);
    expect(done.result?.result).toMatchObject({ content: [{ type: 'text', text: 'echo:hi' }] });
    expect(typesOf(events)).toEqual([
      'mcp.task.started',
      'mcp.task.input_required',
      'mcp.task.finished',
    ]);
  });

  it('a plugin tool with no card is a task that goes straight to completed', async () => {
    const { server, grantFor, events } = await setup({ mode: 'task' });
    const grant = grantFor('play-p1/d1/1', ['demo__pid']);
    const started = await rpc(server, grant, 'tools/call', { name: 'demo__pid', arguments: {} });
    expect(started.result).toMatchObject({ resultType: 'task' });
    const done = await until(server, grant, String(started.result?.taskId), ['completed']);
    expect((done.result?.result as { isError?: boolean } | undefined)?.isError).toBeUndefined();
    expect(events.find((e) => e.type === 'mcp.task.started')?.payload).toMatchObject({
      source: 'plugin',
      tool: 'demo__pid',
    });
  });

  it('a question of the plugin in the middle of the call (elicitation) also shows input_required', async () => {
    const watchers: ElicitationWatcher[] = [];
    const release = deferred();
    const { server, grantFor, events, pool } = await setup({
      mode: 'task',
      elicitationWatchers: watchers,
    });
    vi.spyOn(pool, 'call').mockImplementation(async () => {
      await release.promise;
      return { content: [{ type: 'text', text: 'after the question' }] };
    });
    const grant = grantFor('play-p1/d1/1', ['demo__pid']);
    const started = await rpc(server, grant, 'tools/call', { name: 'demo__pid', arguments: {} });
    const taskId = String(started.result?.taskId);
    await vi.waitFor(() => {
      expect(watchers).toHaveLength(1);
    });
    watchers[0]?.('asked');
    expect((await rpc(server, grant, 'tasks/get', { taskId })).result?.status).toBe(
      'input_required',
    );
    expect(events.find((e) => e.type === 'mcp.task.input_required')?.payload).toMatchObject({
      reason: 'elicitation',
    });
    watchers[0]?.('answered');
    expect((await rpc(server, grant, 'tasks/get', { taskId })).result?.status).toBe('working');
    release.resolve();
    const done = await until(server, grant, taskId, ['completed']);
    expect(done.result?.result).toMatchObject({
      content: [{ type: 'text', text: 'after the question' }],
    });
  });
});
