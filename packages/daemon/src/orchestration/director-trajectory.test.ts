// SPDX-License-Identifier: MPL-2.0
import type { NormalizedUpdate } from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { describe, expect, it, vi } from 'vitest';
import type { ChatTrajectoryMode } from '../config.js';
import type { Logger } from '../logger.js';
import { ChatTrajectoryTurn, chatTrajectoryKeeps } from './director-trajectory.js';

/** The writer of the trajectory of the chat (#568, N419), against a store in memory. */

const text: NormalizedUpdate = {
  kind: 'agent_message_chunk',
  content: { type: 'text', text: 'hello' },
};
const tool: NormalizedUpdate = {
  kind: 'tool_call',
  toolCallId: 't1',
  title: 'otheater_consult',
  toolKind: 'other',
  status: 'pending',
};
const usage = { kind: 'usage', usedTokens: 1 } as unknown as NormalizedUpdate;

function quietLogger(): Logger & { readonly warn: ReturnType<typeof vi.fn> } {
  const logger = {
    warn: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => logger,
  };
  return logger as unknown as Logger & { readonly warn: ReturnType<typeof vi.fn> };
}

async function turn(mode: ChatTrajectoryMode) {
  const store = new InMemoryStore({ clock: new FakeClock() });
  const writer = new ChatTrajectoryTurn({
    store,
    logger: quietLogger(),
    mode,
    scenarioId: 's1',
    attemptId: 'director/s1',
    sessionId: 'acp-1',
  });
  writer.update(text);
  writer.update(tool);
  writer.update(usage);
  await writer.finished('end_turn', 1234.4);
  const events = await store.events.readFrom(0, 100);
  return events.map((event) => ({
    type: event.type,
    kind: (event.payload as { update?: { kind?: string } }).update?.kind,
    playId: event.playId,
    attemptId: event.attemptId,
    scenarioId: event.scenarioId,
  }));
}

describe('chatTrajectoryKeeps', () => {
  it('full keeps what the trajectory shows, tools only the tool calls, off nothing', () => {
    expect([text, tool, usage].map((update) => chatTrajectoryKeeps('full', update))).toEqual([
      true,
      true,
      false,
    ]);
    expect([text, tool, usage].map((update) => chatTrajectoryKeeps('tools', update))).toEqual([
      false,
      true,
      false,
    ]);
    expect([text, tool, usage].map((update) => chatTrajectoryKeeps('off', update))).toEqual([
      false,
      false,
      false,
    ]);
  });
});

describe('ChatTrajectoryTurn', () => {
  it('full: writes the updates and the end of the turn, in order, with the scenario as the play', async () => {
    const subject = { playId: 's1', attemptId: 'director/s1', scenarioId: 's1' };
    expect(await turn('full')).toEqual([
      { type: 'session.update', kind: 'agent_message_chunk', ...subject },
      { type: 'session.update', kind: 'tool_call', ...subject },
      { type: 'session.prompt_finished', kind: undefined, ...subject },
    ]);
  });

  it('tools: only the tool calls and the end of the turn', async () => {
    expect((await turn('tools')).map((event) => event.kind ?? event.type)).toEqual([
      'tool_call',
      'session.prompt_finished',
    ]);
  });

  it('off: writes nothing', async () => {
    expect(await turn('off')).toEqual([]);
  });

  it('an update the event schema refuses is a warning, not a throw into the client', async () => {
    const store = new InMemoryStore({ clock: new FakeClock() });
    const logger = quietLogger();
    const writer = new ChatTrajectoryTurn({
      store,
      logger,
      mode: 'full',
      scenarioId: 's1',
      attemptId: 'director/s1',
      sessionId: 'acp-1',
    });
    expect(() => {
      writer.update({ ...tool, toolKind: 'nonsense' } as unknown as NormalizedUpdate);
    }).not.toThrow();
    await writer.finished('end_turn', 5);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect((await store.events.readFrom(0, 10)).map((event) => event.type)).toEqual([
      'session.prompt_finished',
    ]);
  });

  it('a write that fails is a warning, and the turn still finishes', async () => {
    const logger = quietLogger();
    const writer = new ChatTrajectoryTurn({
      store: {
        events: {
          append: () => Promise.reject(new Error('disk full')),
        } as unknown as InMemoryStore['events'],
      },
      logger,
      mode: 'full',
      scenarioId: 's1',
      attemptId: 'director/s1',
      sessionId: 'acp-1',
    });
    writer.update(text);
    await expect(writer.finished('end_turn', undefined)).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});

describe('the diffs of the tools in the trajectory of the chat (#570 part 4, N423)', () => {
  it('cuts them as events.tool_diff says', async () => {
    const store = new InMemoryStore({ clock: new FakeClock() });
    const writer = new ChatTrajectoryTurn({
      store,
      logger: quietLogger(),
      mode: 'tools',
      scenarioId: 's1',
      attemptId: 'director/s1',
      sessionId: 'acp-1',
      toolDiff: { mode: 'truncated', maxLines: 2 },
    });
    writer.update({
      kind: 'tool_call_update',
      toolCallId: 't1',
      diffs: [{ path: '/w/a.ts', lines: ['@@ -1 +1 @@', '-a', '+b'] }],
    });
    await writer.finished('end_turn', undefined);
    const [event] = await store.events.readFrom(0, 100);
    expect((event?.payload as { update: unknown }).update).toEqual({
      kind: 'tool_call_update',
      toolCallId: 't1',
      diffs: [{ path: '/w/a.ts', lines: ['@@ -1 +1 @@', '-a'], omitted: 1 }],
    });
  });
});
