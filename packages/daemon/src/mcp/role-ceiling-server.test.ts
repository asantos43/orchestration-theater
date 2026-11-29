// SPDX-License-Identifier: MPL-2.0
import {
  clearActiveRoleRegistry,
  RoleRegistry,
  setActiveRoleRegistry,
  type NewEvent,
  type RoleEscalationMode,
} from '@otheater/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { APPROVE_LABEL, DENY_LABEL, type AskApproval } from '../browser/approval.js';
import { buildDaemonRegistries } from '../registries.js';
import { captureLogger } from '../test-helpers.js';
import { FrameworkMcpServer, ToolHandlers, type McpGrant } from './index.js';

/**
 * The ceiling of the role at the MCP gate (Phase 11c, P3): a tool above the `max_effect` of the
 * role is listed (the role may be allowed it by the Producer) and refused at the call, with
 * `role.effect_denied`; `roles.bundle.escalation` says whether the Producer is asked first.
 */

const registries = buildDaemonRegistries();
const BUNDLE = { origin: 'bundle', owner: 'acme' } as const;
const running: FrameworkMcpServer[] = [];

interface Asked {
  readonly question: string;
}

async function setup(
  options: {
    escalation?: RoleEscalationMode;
    /** The label to answer with; `unavailable` stands for no card. */
    answer?: string;
    askApproval?: false;
  } = {},
) {
  const { logger } = captureLogger();
  const asked: Asked[] = [];
  const answer = options.answer ?? APPROVE_LABEL;
  const { escalation } = options;
  const askApproval: AskApproval = (_scenarioId, input) => {
    asked.push({ question: input.questions[0]?.question ?? '' });
    if (answer === 'unavailable') return Promise.resolve(undefined);
    return Promise.resolve({
      decisionId: `d${String(asked.length)}`,
      answer: Promise.resolve(answer),
    });
  };
  const ran: string[] = [];
  const handlers = new ToolHandlers()
    .register('run_tests', () => {
      ran.push('run_tests');
      return { exitCode: 0 };
    })
    .register('read_contract', () => ({ contract: 'text' }));
  const server = await FrameworkMcpServer.start({
    registries,
    port: 'auto',
    submitRetries: 2,
    handlers,
    logger,
    version: '0.0.0-test',
    projectOf: () => Promise.resolve('p1'),
    ...(escalation === undefined ? {} : { roleEscalation: () => escalation }),
    ...(options.askApproval === false ? {} : { askApproval }),
  });
  running.push(server);
  const events: NewEvent[] = [];
  const grant = (role: string): McpGrant =>
    server.grant({
      attemptId: 'p1/d1/1',
      role,
      correlation: { playId: 'p1', demandId: 'd1', attemptId: 'p1/d1/1' },
      record: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    });
  return { server, grant, events, asked, ran };
}

let nextId = 1;

async function rpc(server: FrameworkMcpServer, grant: McpGrant, method: string, params: unknown) {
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
  return JSON.parse(data) as {
    result?: {
      isError?: boolean;
      tools?: { name: string }[];
      structuredContent?: Record<string, unknown>;
    };
  };
}

const call = (server: FrameworkMcpServer, grant: McpGrant, name: string) =>
  rpc(server, grant, 'tools/call', { name, arguments: {} });

const typesOf = (events: readonly NewEvent[]): string[] => events.map((event) => event.type);

beforeEach(() => {
  const registry = new RoleRegistry();
  // Reads only (the default ceiling), and the tool above it declared.
  registry.register(
    { id: 'scribe', name: 'Scribe', summary: 'Takes notes.', tools: ['run_tests'] },
    BUNDLE,
  );
  // Derived from the Actor, which writes, but lowered to read.
  registry.register(
    {
      id: 'low',
      name: 'Low',
      summary: 'An Actor that only reads.',
      extends: 'actor',
      max_effect: 'read',
    },
    BUNDLE,
  );
  // A new role that may write to the worktree.
  registry.register(
    {
      id: 'writer',
      name: 'Writer',
      summary: 'Runs tests.',
      tools: ['run_tests'],
      max_effect: 'local_write',
    },
    BUNDLE,
  );
  setActiveRoleRegistry(registry);
});

afterEach(async () => {
  clearActiveRoleRegistry();
  await Promise.all(running.splice(0).map((server) => server.stop()));
});

describe('the tools a role sees (Phase 11c, P3)', () => {
  it('a new role has the common read tools and the ones it declares', async () => {
    const { server, grant } = await setup();
    const { result } = await rpc(server, grant('acme/scribe'), 'tools/list', {});
    const names = (result?.tools ?? []).map((tool) => tool.name);
    expect(names).toContain('read_contract');
    expect(names).toContain('run_tests');
    expect(names).not.toContain('submit_plan');
    expect(names).not.toContain('git_commit');
  });

  it('a derived role has the tools of its parent', async () => {
    const { server, grant } = await setup();
    const { result } = await rpc(server, grant('acme/low'), 'tools/list', {});
    const names = (result?.tools ?? []).map((tool) => tool.name);
    expect(names).toContain('run_tests');
    expect(names).toContain('git_commit');
    expect(names).not.toContain('submit_plan');
  });
});

describe('a tool above the ceiling of the role', () => {
  it('runs when it fits the ceiling and records nothing', async () => {
    const { server, grant, events, ran, asked } = await setup();
    const reply = await call(server, grant('acme/writer'), 'run_tests');
    expect(reply.result?.isError ?? false).toBe(false);
    expect(ran).toEqual(['run_tests']);
    expect(events).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('is refused with role.effect_denied when escalation is deny, and never reaches the tool', async () => {
    const { server, grant, events, ran, asked } = await setup({ escalation: 'deny' });
    const reply = await call(server, grant('acme/scribe'), 'run_tests');
    expect(reply.result?.isError).toBe(true);
    expect(reply.result?.structuredContent?.error).toBe('effect_denied');
    expect(ran).toEqual([]);
    expect(asked).toEqual([]);
    expect(typesOf(events)).toEqual(['role.effect_denied']);
    expect(events[0]?.payload).toMatchObject({
      role: 'acme/scribe',
      tool: 'run_tests',
      effect: 'local_write',
      ceiling: 'read',
      reason: 'above_ceiling',
      playId: 'p1',
      demandId: 'd1',
    });
  });

  it('a derived role is held to the ceiling it was lowered to, an official one is not', async () => {
    const { server, grant, ran } = await setup({ escalation: 'deny' });
    const low = await call(server, grant('acme/low'), 'run_tests');
    expect(low.result?.structuredContent?.error).toBe('effect_denied');
    const actor = await call(server, grant('actor'), 'run_tests');
    expect(actor.result?.isError ?? false).toBe(false);
    expect(ran).toEqual(['run_tests']);
  });

  it('with ask_producer (the default) asks the Producer, and a yes lets this one call run', async () => {
    const { server, grant, events, ran, asked } = await setup({ answer: APPROVE_LABEL });
    const g = grant('acme/scribe');
    const first = await call(server, g, 'run_tests');
    expect(first.result?.isError ?? false).toBe(false);
    expect(ran).toEqual(['run_tests']);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.question).toContain('run_tests');
    expect(asked[0]?.question).toContain('acme/scribe');
    expect(typesOf(events)).toEqual(['role.escalation_requested', 'role.escalation_answered']);
    expect(events[0]?.payload).toMatchObject({
      role: 'acme/scribe',
      tool: 'run_tests',
      effect: 'local_write',
      ceiling: 'read',
      mode: 'ask_producer',
    });
    expect(events[1]?.payload).toMatchObject({ answer: 'approved' });
    // The next call asks again.
    await call(server, g, 'run_tests');
    expect(asked).toHaveLength(2);
  });

  it('with ask_producer and a no, refuses the call with role.effect_denied (escalation_denied)', async () => {
    const { server, grant, events, ran } = await setup({ answer: DENY_LABEL });
    const reply = await call(server, grant('acme/scribe'), 'run_tests');
    expect(reply.result?.structuredContent?.error).toBe('effect_denied');
    expect(ran).toEqual([]);
    expect(typesOf(events)).toEqual([
      'role.escalation_requested',
      'role.escalation_answered',
      'role.effect_denied',
    ]);
    expect(events[1]?.payload).toMatchObject({ answer: 'denied' });
    expect(events[2]?.payload).toMatchObject({ reason: 'escalation_denied' });
  });

  it('with ask_producer and nobody to ask, refuses the call (escalation_unavailable)', async () => {
    for (const setupOptions of [{ askApproval: false as const }, { answer: 'unavailable' }]) {
      const { server, grant, events, ran } = await setup(setupOptions);
      const reply = await call(server, grant('acme/scribe'), 'run_tests');
      expect(reply.result?.structuredContent?.error).toBe('effect_denied');
      expect(ran).toEqual([]);
      expect(events.at(-1)?.payload).toMatchObject({ reason: 'escalation_unavailable' });
      expect(
        events.find((event) => event.type === 'role.escalation_answered')?.payload,
      ).toMatchObject({
        answer: 'unavailable',
      });
    }
  });

  it('records escalates_to in the request, for the Producer to see who the role goes to', async () => {
    const registry = new RoleRegistry();
    registry.register({ id: 'boss', name: 'Boss', summary: 'Decides.' }, BUNDLE);
    registry.register(
      {
        id: 'worker',
        name: 'Worker',
        summary: 'Works.',
        tools: ['run_tests'],
        escalates_to: 'acme/boss',
      },
      BUNDLE,
    );
    setActiveRoleRegistry(registry);
    const { server, grant, events } = await setup({ answer: DENY_LABEL });
    await call(server, grant('acme/worker'), 'run_tests');
    expect(events[0]?.type).toBe('role.escalation_requested');
    expect(events[0]?.payload).toMatchObject({ escalatesTo: 'acme/boss' });
  });
});
