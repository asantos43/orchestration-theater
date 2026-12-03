// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it } from 'vitest';
import { buildDaemonRegistries } from '../registries.js';
import { captureLogger } from '../test-helpers.js';
import type { McpProgressSettings } from './heartbeat.js';
import { FrameworkMcpServer, ToolHandlers, type McpGrant } from './index.js';

// #563: a long framework tool call tells the HTTP client it is alive (`mcp.progress`).

const MODERN = '2026-07-28';
const registries = buildDaemonRegistries();
const running: FrameworkMcpServer[] = [];

/**
 * How long the handler takes (#582): far longer than a beat of 40 ms, so a loaded CI still sends
 * the first beat well before the result, and the bounds below keep a wide margin on both sides.
 */
const HANDLER_MS = 1_000;
const BEAT_BOUND_MS = 700;
const END_BOUND_MS = 900;

afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.stop()));
});

async function start(
  progress: McpProgressSettings | undefined,
): Promise<{ server: FrameworkMcpServer; grant: McpGrant }> {
  const { logger } = captureLogger();
  // A handler that answers after HANDLER_MS: long enough for a heartbeat of 40 ms.
  const handlers = new ToolHandlers().register(
    'read_blackboard',
    () =>
      new Promise((resolve) =>
        setTimeout(() => {
          resolve({ value: 7 });
        }, HANDLER_MS),
      ),
  );
  const server = await FrameworkMcpServer.start({
    registries,
    port: 'auto',
    submitRetries: 2,
    handlers,
    ...(progress === undefined ? {} : { progress: () => progress }),
    logger,
    version: '0.0.0-test',
  });
  running.push(server);
  const attemptId = 'p1/d1/1';
  const grant = server.grant({
    attemptId,
    role: 'actor',
    correlation: { playId: 'p1', demandId: 'd1', attemptId },
    record: () => Promise.resolve(),
  });
  return { server, grant };
}

/**
 * Calls `read_blackboard` the way Claude Code does (protocol 2026-07-28, stateless: the envelope in
 * `_meta` and the standard headers; spike P1, docs/28) and returns the content type, the time to the
 * headers and the JSON-RPC messages of the answer.
 */
async function call(
  server: FrameworkMcpServer,
  grant: McpGrant,
  progressToken?: string,
): Promise<{ type: string; headersMs: number; messages: Record<string, unknown>[] }> {
  const started = Date.now();
  const response = await fetch(server.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': MODERN,
      'Mcp-Method': 'tools/call',
      'Mcp-Name': 'read_blackboard',
      ...grant.server.headers,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'read_blackboard',
        arguments: { key: 'k' },
        _meta: {
          'io.modelcontextprotocol/protocolVersion': MODERN,
          'io.modelcontextprotocol/clientCapabilities': { roots: { listChanged: true } },
          'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
          ...(progressToken === undefined ? {} : { progressToken }),
        },
      },
    }),
  });
  const headersMs = Date.now() - started;
  const type = response.headers.get('content-type') ?? '';
  const text = await response.text();
  const messages = text.startsWith('{')
    ? [JSON.parse(text) as Record<string, unknown>]
    : text
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .filter((data) => data.length > 0)
        .map((data) => JSON.parse(data) as Record<string, unknown>);
  return { type, headersMs, messages };
}

function resultOf(messages: Record<string, unknown>[]): unknown {
  const last = messages.find((message) => 'result' in message);
  return (last?.result as { structuredContent?: unknown } | undefined)?.structuredContent;
}

describe('mcp.progress on the framework server (#563)', () => {
  it('with a progressToken the headers leave at the first beat and progress comes before the result', async () => {
    const { server, grant } = await start({ mode: 'auto', intervalMs: 40 });
    const { type, headersMs, messages } = await call(server, grant, 'tok');
    expect(type).toContain('text/event-stream');
    expect(headersMs).toBeLessThan(BEAT_BOUND_MS);
    const progress = messages.filter((m) => m.method === 'notifications/progress');
    expect(progress.length).toBeGreaterThanOrEqual(1);
    expect(progress[0]?.params).toMatchObject({ progressToken: 'tok', progress: 1 });
    expect(messages.findIndex((m) => m.method === 'notifications/progress')).toBeLessThan(
      messages.findIndex((m) => 'result' in m),
    );
    expect(resultOf(messages)).toEqual({ value: 7 });
  });

  it('auto without a token streams notifications/message (the server declares logging)', async () => {
    const { server, grant } = await start({ mode: 'auto', intervalMs: 40 });
    const { type, messages } = await call(server, grant);
    expect(type).toContain('text/event-stream');
    const beat = messages.find((m) => m.method === 'notifications/message');
    expect(beat?.params).toMatchObject({ level: 'info', logger: 'otheater' });
    expect(resultOf(messages)).toEqual({ value: 7 });
  });

  it('off, and the server without the option, answer plain JSON only at the end', async () => {
    for (const progress of [{ mode: 'off', intervalMs: 40 } as const, undefined]) {
      const { server, grant } = await start(progress);
      const { type, headersMs, messages } = await call(server, grant, 'tok');
      expect(type).toContain('application/json');
      expect(headersMs).toBeGreaterThanOrEqual(END_BOUND_MS);
      expect(messages).toHaveLength(1);
      expect(resultOf(messages)).toEqual({ value: 7 });
    }
  });
});
