// SPDX-License-Identifier: MPL-2.0
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import pino from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { PAUSE_LABEL, SAVE_LABEL, ScheduleTools } from './tools.js';
import { FrameworkMcpServer, ToolHandlers, type McpGrant } from '../mcp/index.js';
import { buildDaemonRegistries } from '../registries.js';
import { captureLogger } from '../test-helpers.js';
import { ScheduleManager } from './manage.js';
import { ScheduleRepository } from './schedule-repository.js';

/**
 * The tools of the agenda at the MCP gate (Phase 9b, P11): the roles. They belong to the Director;
 * any other role neither lists nor calls them. `schedule` goes through the real server, the real
 * manager and the real input schema of the registry.
 */

const registries = buildDaemonRegistries();
const running: FrameworkMcpServer[] = [];
const TOOLS = ['schedule', 'list_schedules', 'pause_schedule'];

async function setup(answer: string = SAVE_LABEL) {
  const clock = new FakeClock(Date.parse('2026-05-10T12:00:00Z'));
  const store = new InMemoryStore({ clock });
  await store.scenarios.create({
    id: 'talk-1',
    kind: 'chat',
    flowId: 'chat',
    name: 'Talk',
    folder: '/tmp/ot-schedule-tools/talk-1',
    profile: null,
    baseBranch: null,
  });
  await store.plays.create({
    id: 'p1',
    scenarioId: 'talk-1',
    need: 'chat',
    flowId: 'chat',
    flowVersion: 1,
    state: 'open',
    snapshot: {},
    counters: {},
    parentPlayId: null,
  });
  const manager = new ScheduleManager({
    clock,
    repository: new ScheduleRepository({ store, clock }),
    scheduler: { wake: () => undefined, fire: () => Promise.resolve(1) },
    library: {
      resolve: (id: string) => Promise.resolve(id === 'nightly' ? ({ id } as never) : undefined),
    },
    events: store.events,
    logger: pino({ level: 'silent' }),
  });
  const questions: string[] = [];
  const tools = new ScheduleTools(store, () => (_scenarioId, input) => {
    questions.push(input.questions[0]?.question ?? '');
    return Promise.resolve({ decisionId: 'd1', answer: Promise.resolve(answer) });
  });
  tools.bind(manager);
  const handlers = new ToolHandlers();
  tools.register(handlers);
  const { logger } = captureLogger();
  const server = await FrameworkMcpServer.start({
    registries,
    port: 'auto',
    submitRetries: 2,
    handlers,
    logger,
    version: '0.0.0-test',
    projectOf: () => Promise.resolve('p1'),
  });
  running.push(server);
  const grant = (role: string): McpGrant =>
    server.grant({
      attemptId: 'p1/d1/1',
      role,
      correlation: { playId: 'p1', demandId: 'd1', attemptId: 'p1/d1/1' },
      record: () => Promise.resolve(),
    });
  return { server, grant, manager, questions };
}

let nextId = 1;

interface Reply {
  readonly result?: {
    readonly isError?: boolean;
    readonly tools?: { name: string; inputSchema?: { properties?: Record<string, unknown> } }[];
    readonly structuredContent?: Record<string, unknown>;
  };
  readonly error?: unknown;
}

async function rpc(
  server: FrameworkMcpServer,
  grant: McpGrant,
  method: string,
  params: unknown,
): Promise<Reply> {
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
  return JSON.parse(data) as Reply;
}

const call = (server: FrameworkMcpServer, grant: McpGrant, name: string, args: unknown) =>
  rpc(server, grant, 'tools/call', { name, arguments: args });

afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.stop()));
});

describe('the tools of the agenda at the MCP gate', () => {
  it('belong to the Director, with the schema of the registry', async () => {
    const { server, grant } = await setup();
    const { result } = await rpc(server, grant('director'), 'tools/list', {});
    const listed = result?.tools ?? [];
    const names = listed.map((tool) => tool.name);
    for (const name of TOOLS) expect(names, name).toContain(name);
    const schedule = listed.find((tool) => tool.name === 'schedule');
    expect(Object.keys(schedule?.inputSchema?.properties ?? {})).toEqual(
      expect.arrayContaining(['target', 'scenario', 'kind', 'timezone']),
    );
    // There is no way to say "save" in the input: only the Producer saves.
    expect(Object.keys(schedule?.inputSchema?.properties ?? {})).not.toContain('confirm');
  });

  it('are neither listed nor callable by another role, and nothing is asked or saved', async () => {
    const { server, grant, manager, questions } = await setup();
    const input = {
      target: 'nightly',
      scenario: 'S1',
      kind: 'cron',
      cron: '0 9 * * *',
      timezone: 'America/Sao_Paulo',
    };
    for (const role of ['actor', 'author', 'reviewer', 'critic', 'consultant']) {
      const { result } = await rpc(server, grant(role), 'tools/list', {});
      const names = (result?.tools ?? []).map((tool) => tool.name);
      for (const name of TOOLS) expect(names, `${role} ${name}`).not.toContain(name);
      const reply = await call(server, grant(role), 'schedule', input);
      expect(reply.result?.isError === true || reply.error !== undefined, role).toBe(true);
      const paused = await call(server, grant(role), 'pause_schedule', { scheduleId: 'SCH1' });
      expect(paused.result?.isError === true || paused.error !== undefined, role).toBe(true);
    }
    expect(questions).toEqual([]);
    expect(await manager.list()).toEqual([]);
  });

  it('the Director saves through the server after the Producer says Save', async () => {
    const { server, grant, manager, questions } = await setup();
    const reply = await call(server, grant('director'), 'schedule', {
      target: 'nightly',
      scenario: 'S1',
      kind: 'cron',
      cron: '0 9 * * *',
      timezone: 'America/Sao_Paulo',
    });
    expect(reply.result?.isError ?? false).toBe(false);
    expect(reply.result?.structuredContent).toMatchObject({ saved: true, scheduleId: 'SCH1' });
    expect(questions).toHaveLength(1);
    expect(await manager.list()).toHaveLength(1);
  });

  it('the Director pauses through the server only after the Producer says Pause', async () => {
    const yes = await setup(PAUSE_LABEL);
    await yes.manager.create(
      {
        target: 'nightly',
        trigger: { kind: 'cron', expression: '0 9 * * *' },
        timezone: 'America/Sao_Paulo',
        rules: { scenario: 'S1' },
      },
      { confirm: true },
    );
    const paused = await call(yes.server, yes.grant('director'), 'pause_schedule', {
      scheduleId: 'SCH1',
    });
    expect(paused.result?.structuredContent).toEqual({
      paused: true,
      scheduleId: 'SCH1',
      state: 'paused',
    });
    expect(yes.questions).toHaveLength(1);

    // A Save is not a Pause: the answer of another question pauses nothing.
    const no = await setup(SAVE_LABEL);
    await no.manager.create(
      {
        target: 'nightly',
        trigger: { kind: 'cron', expression: '0 9 * * *' },
        timezone: 'America/Sao_Paulo',
        rules: { scenario: 'S1' },
      },
      { confirm: true },
    );
    const kept = await call(no.server, no.grant('director'), 'pause_schedule', {
      scheduleId: 'SCH1',
    });
    expect(kept.result?.structuredContent).toMatchObject({ paused: false, state: 'active' });
    expect((await no.manager.list())[0]?.state).toBe('active');
  });

  it('refuses an input that tries to confirm by itself, and a bad one, before asking', async () => {
    const { server, grant, manager, questions } = await setup();
    const reply = await call(server, grant('director'), 'schedule', {
      target: 'nightly',
      scenario: 'S1',
      kind: 'cron',
      cron: '0 9 * * *',
      timezone: 'America/Sao_Paulo',
      confirm: true,
    });
    expect(reply.result?.isError).toBe(true);
    expect(reply.result?.structuredContent?.error).toBe('invalid_input');
    const bad = await call(server, grant('director'), 'schedule', { target: 'nightly' });
    expect(bad.result?.structuredContent?.error).toBe('invalid_input');
    expect(questions).toEqual([]);
    expect(await manager.list()).toEqual([]);
  });
});
