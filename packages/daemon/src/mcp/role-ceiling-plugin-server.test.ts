// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  clearActiveRoleRegistry,
  parsePluginManifest,
  RoleRegistry,
  setActiveRoleRegistry,
  type NewEvent,
  type RoleEscalationMode,
  type RolePluginCeilingMode,
} from '@otheater/core';
import { FakeClock } from '@otheater/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVE_LABEL, DENY_LABEL, type AskApproval } from '../browser/approval.js';
import { PluginAggregator, type ActivePlugin } from '../plugins/aggregate.js';
import { PluginProcessPool } from '../plugins/process-pool.js';
import { DEFAULT_PLUGIN_RUNTIME, type PluginNotice } from '../plugins/runtime-config.js';
import { FIXTURE_SERVER_PATH, StaticPluginSource } from '../plugins/test-plugin-fixture.js';
import { buildDaemonRegistries } from '../registries.js';
import { captureLogger } from '../test-helpers.js';
import { FrameworkMcpServer, ToolHandlers, type McpGrant } from './index.js';

/**
 * The ceiling of the role on the tools of a plugin (Phase 11c, P17c; D7): a role derived from the
 * Actor and lowered to `read` is refused a plugin tool whose manifest says `external_write`, by the
 * same path as the framework tools (`role.effect_denied`, `roles.bundle.escalation`), before the
 * approval of the tool itself, and the plugin never receives the call.
 */

const registries = buildDaemonRegistries();
const BUNDLE = { origin: 'bundle', owner: 'acme' } as const;
const running: FrameworkMcpServer[] = [];
const homes: string[] = [];

beforeEach(() => {
  const registry = new RoleRegistry();
  // Derived from the Actor, which sees its plugin tools, but lowered to read.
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
  setActiveRoleRegistry(registry);
});

afterEach(async () => {
  clearActiveRoleRegistry();
  await Promise.all(running.splice(0).map((server) => server.stop()));
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

/** `echo` writes outside and asks by manifest, `env_report` writes outside, `pid` only reads. */
function demoPlugin(): ActivePlugin {
  const result = parsePluginManifest({
    manifest_version: 1,
    id: 'demo',
    version: '1.0.0',
    server: { type: 'stdio', command: [process.execPath, FIXTURE_SERVER_PATH] },
    tools: [
      {
        name: 'echo',
        roles: ['actor'],
        effects: 'external_write',
        requires_producer_approval: true,
      },
      { name: 'env_report', roles: ['actor', 'author'], effects: 'external_write' },
      { name: 'pid', roles: ['actor', 'author'], effects: 'read' },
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

async function setup(
  options: {
    escalation?: RoleEscalationMode;
    answer?: string;
    pluginCeiling?: RolePluginCeilingMode;
  } = {},
) {
  const home = mkdtempSync(join(tmpdir(), 'ot-mcp-plugin-ceiling-'));
  homes.push(home);
  const { logger } = captureLogger();
  const pool = new PluginProcessPool({
    clock: new FakeClock(),
    logger,
    runtime: () => ({ ...DEFAULT_PLUGIN_RUNTIME, startTimeoutMs: 20_000 }),
    homeRoot: home,
  });
  const plugins = new PluginAggregator({
    source: new StaticPluginSource({ p1: [demoPlugin()] }),
    pool,
    logger,
    reservedNames: () => registries.tools.list().map((tool) => tool.name),
  });
  const asked: string[] = [];
  const notices: PluginNotice[] = [];
  const answer = options.answer ?? APPROVE_LABEL;
  const { escalation, pluginCeiling } = options;
  const askApproval: AskApproval = (_scenarioId, input) => {
    asked.push(input.questions[0]?.question ?? '');
    return Promise.resolve({
      decisionId: `decision-${String(asked.length)}`,
      answer: Promise.resolve(answer),
    });
  };
  const server = await FrameworkMcpServer.start({
    registries,
    port: 'auto',
    submitRetries: 2,
    handlers: new ToolHandlers(),
    logger,
    version: '0.0.0-test',
    plugins,
    projectOf: () => Promise.resolve('p1'),
    ...(escalation === undefined ? {} : { roleEscalation: () => escalation }),
    ...(pluginCeiling === undefined ? {} : { rolePluginCeiling: () => pluginCeiling }),
    askApproval,
    onPluginNotice: (notice) => notices.push(notice),
  });
  running.push(server);
  const events: NewEvent[] = [];
  const grantFor = (role: string): McpGrant =>
    server.grant({
      attemptId: 'play-p1/d1/1',
      role,
      correlation: { playId: 'play-p1', demandId: 'd1', attemptId: 'play-p1/d1/1' },
      record: (event) => {
        events.push(event);
        return Promise.resolve();
      },
      pluginTools: ['demo__echo', 'demo__env_report', 'demo__pid'],
    });
  const call = vi.spyOn(pool, 'call');
  return { server, grantFor, asked, notices, events, call };
}

interface Reply {
  result?: {
    isError?: boolean;
    content?: { type: string; text: string }[];
    structuredContent?: Record<string, unknown>;
  };
}

async function callTool(
  server: FrameworkMcpServer,
  grant: McpGrant,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Reply> {
  const response = await fetch(server.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...grant.server.headers,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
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

const typesOf = (events: readonly NewEvent[]): string[] => events.map((event) => event.type);
/** The events of the ceiling of the roles only (a call that goes on also records its own). */
const roleEventsOf = (events: readonly NewEvent[]): string[] =>
  typesOf(events).filter((type) => type.startsWith('role.'));

describe('the ceiling of the role on a plugin tool (P17c)', () => {
  it('refuses an external_write tool for a role lowered to read, with role.effect_denied, before any approval and without reaching the plugin', async () => {
    const { server, grantFor, asked, call, events, notices } = await setup({ escalation: 'deny' });
    // `echo` asks by manifest: the refusal comes first, so the Producer is never asked.
    const reply = await callTool(server, grantFor('acme/low'), 'demo__echo', { text: 'hi' });
    expect(reply.result?.isError).toBe(true);
    expect(reply.result?.structuredContent?.error).toBe('effect_denied');
    expect(asked).toEqual([]);
    expect(call).not.toHaveBeenCalled();
    expect(notices).toEqual([]);
    expect(typesOf(events)).toEqual(['role.effect_denied']);
    expect(events[0]?.payload).toMatchObject({
      role: 'acme/low',
      tool: 'demo__echo',
      effect: 'external_write',
      ceiling: 'read',
      reason: 'above_ceiling',
      playId: 'play-p1',
      demandId: 'd1',
    });
  });

  it('with ask_producer and a yes, the call goes on and still passes the approval of the tool', async () => {
    const { server, grantFor, asked, call, events } = await setup({
      escalation: 'ask_producer',
      answer: APPROVE_LABEL,
    });
    const reply = await callTool(server, grantFor('acme/low'), 'demo__echo', { text: 'hi' });
    expect(reply.result?.isError ?? false).toBe(false);
    expect(reply.result?.content?.[0]?.text).toBe('echo:hi');
    // First the question of the ceiling, then the approval of the tool itself.
    expect(asked).toHaveLength(2);
    expect(asked[0]).toContain('demo__echo');
    expect(asked[0]).toContain('ceiling is read');
    expect(asked[1]).toContain('Allow the tool demo__echo');
    expect(call).toHaveBeenCalledTimes(1);
    expect(typesOf(events)).toEqual([
      'role.escalation_requested',
      'role.escalation_answered',
      'permission.asked',
      'permission.answered',
    ]);
    expect(events[0]?.payload).toMatchObject({ tool: 'demo__echo', effect: 'external_write' });
    expect(events[1]?.payload).toMatchObject({ answer: 'approved' });
  });

  it('with ask_producer and a no, refuses the call and the plugin never receives it', async () => {
    const { server, grantFor, asked, call, events } = await setup({
      escalation: 'ask_producer',
      answer: DENY_LABEL,
    });
    const reply = await callTool(server, grantFor('acme/low'), 'demo__env_report');
    expect(reply.result?.structuredContent?.error).toBe('effect_denied');
    expect(asked).toHaveLength(1);
    expect(call).not.toHaveBeenCalled();
    expect(typesOf(events)).toEqual([
      'role.escalation_requested',
      'role.escalation_answered',
      'role.effect_denied',
    ]);
    expect(events[2]?.payload).toMatchObject({
      tool: 'demo__env_report',
      reason: 'escalation_denied',
    });
  });

  it('a plugin tool that only reads still passes, with no event and no question', async () => {
    const { server, grantFor, asked, call, events } = await setup({ escalation: 'deny' });
    const reply = await callTool(server, grantFor('acme/low'), 'demo__pid');
    expect(reply.result?.isError ?? false).toBe(false);
    expect(call).toHaveBeenCalledTimes(1);
    expect(asked).toEqual([]);
    expect(events).toEqual([]);
  });

  it('an official role keeps what it had: the ceiling of its framework tools does not cut the tools its manifest gives it', async () => {
    const { server, grantFor, call, events } = await setup({ escalation: 'deny' });
    const reply = await callTool(server, grantFor('actor'), 'demo__env_report');
    expect(reply.result?.isError ?? false).toBe(false);
    expect(call).toHaveBeenCalledTimes(1);
    expect(typesOf(events)).not.toContain('role.effect_denied');
  });

  describe('roles.plugin_ceiling', () => {
    it('bundle (the default, also when the option is not given) holds back a bundle role and not an official one', async () => {
      for (const pluginCeiling of [undefined, 'bundle'] as const) {
        const { server, grantFor, call, events } = await setup({
          escalation: 'deny',
          ...(pluginCeiling === undefined ? {} : { pluginCeiling }),
        });
        const denied = await callTool(server, grantFor('acme/low'), 'demo__env_report');
        expect(denied.result?.structuredContent?.error).toBe('effect_denied');
        const official = await callTool(server, grantFor('author'), 'demo__env_report');
        expect(official.result?.isError ?? false).toBe(false);
        expect(call).toHaveBeenCalledTimes(1);
        expect(roleEventsOf(events)).toEqual(['role.effect_denied']);
      }
    });

    it('all holds back an official role too, by the ceiling of its behavior (author reads)', async () => {
      const { server, grantFor, call, events } = await setup({
        escalation: 'deny',
        pluginCeiling: 'all',
      });
      const reply = await callTool(server, grantFor('author'), 'demo__env_report');
      expect(reply.result?.isError).toBe(true);
      expect(reply.result?.structuredContent?.error).toBe('effect_denied');
      expect(call).not.toHaveBeenCalled();
      expect(roleEventsOf(events)).toEqual(['role.effect_denied']);
      expect(events[0]?.payload).toMatchObject({
        role: 'author',
        tool: 'demo__env_report',
        effect: 'external_write',
        ceiling: 'read',
        reason: 'above_ceiling',
      });
      // A tool that only reads still passes, and so does a role whose ceiling is above the tool.
      const read = await callTool(server, grantFor('author'), 'demo__pid');
      expect(read.result?.isError ?? false).toBe(false);
      const actor = await callTool(server, grantFor('actor'), 'demo__env_report');
      expect(actor.result?.isError ?? false).toBe(false);
      expect(roleEventsOf(events)).toEqual(['role.effect_denied']);
    });

    it('off holds nobody back: a bundle role above its ceiling passes, with no role event and no question about the ceiling', async () => {
      const { server, grantFor, asked, call, events } = await setup({
        escalation: 'deny',
        pluginCeiling: 'off',
      });
      const reply = await callTool(server, grantFor('acme/low'), 'demo__env_report');
      expect(reply.result?.isError ?? false).toBe(false);
      expect(call).toHaveBeenCalledTimes(1);
      // Only the approval of the tool itself (the policy of the effects) is asked, not the ceiling.
      expect(asked).toHaveLength(1);
      expect(asked[0]).toContain('Allow the tool demo__env_report');
      expect(asked[0]).not.toContain('ceiling');
      expect(roleEventsOf(events)).toEqual([]);
    });
  });
});
