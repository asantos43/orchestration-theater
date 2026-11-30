// SPDX-License-Identifier: MPL-2.0
import { askProducerInput } from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { DaemonConfigSchema } from '../config.js';
import { createSilentLogger } from '../logger.js';
import { ToolHandlers } from '../mcp/handlers.js';
import { createUnattended } from '../unattended/service.js';
import { OrchestrationHandlers, type OrchestrationRuntime } from './handlers.js';

/**
 * `ask_producer` under the rule of the decision nobody answers (Phase 9b, P7, N362): the fake
 * clock is the only clock, and no client is started.
 */

let clock: FakeClock;
let store: InMemoryStore;
let handlers: OrchestrationHandlers;
let tools: ToolHandlers;

const MERGE_OR_WAIT = [
  { label: 'Merge', description: 'Merge into the base branch' },
  { label: 'Wait', description: 'Leave it for later' },
];

function question(extra: Record<string, unknown> = {}): unknown {
  return askProducerInput.parse({
    questions: [{ question: 'Merge it?', options: MERGE_OR_WAIT, recommended: 'Wait', ...extra }],
  });
}

async function settle(until: () => boolean | Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await until()) return;
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
  throw new Error('the condition never held');
}

async function unattendedEvents(): Promise<{ payload: Record<string, unknown> }[]> {
  const all = await store.events.readFrom(0, 10_000);
  return all.filter((event) => event.type === 'decision.unattended');
}

async function pendingDecisionId(): Promise<string> {
  const [found] = await store.decisions.list({ kinds: ['producer_question'], states: ['pending'] });
  if (found === undefined) throw new Error('no pending question');
  return found.id;
}

async function scenario(id: string, kind: 'chat' | 'task', override: object = {}): Promise<void> {
  await store.scenarios.create({
    id,
    kind,
    flowId: kind,
    name: id,
    folder: '/x',
    configOverride: override as never,
  });
}

function bind(config: object = {}): void {
  const parsed = DaemonConfigSchema.parse(config);
  const unattended = createUnattended({
    store,
    clock,
    settings: () => ({
      chat: parsed.chat.unanswered,
      schedule: parsed.schedule.unattended_decision,
    }),
  });
  handlers.bind({
    store,
    config: parsed,
    logger: createSilentLogger(),
    directors: { scenarioOf: (attemptId: string) => attemptId },
    unattended,
  } as unknown as OrchestrationRuntime);
}

function ask(scenarioId: string, input: unknown): Promise<unknown> {
  const handler = tools.get('ask_producer');
  if (handler === undefined) throw new Error('no ask_producer');
  return Promise.resolve(
    handler({
      tool: { name: 'ask_producer' } as never,
      input,
      caller: { attemptId: scenarioId } as never,
    }),
  );
}

beforeEach(async () => {
  clock = new FakeClock();
  store = new InMemoryStore({ clock });
  handlers = new OrchestrationHandlers();
  tools = handlers.register(new ToolHandlers());
  await scenario('chat-1', 'chat');
  await scenario('task-1', 'task');
});

describe('ask_producer in a chat (chat.unanswered)', () => {
  it('waits 30 min and then answers with the recommended option, recording the choice', async () => {
    bind();
    const reply = ask('chat-1', question());
    await settle(() => clock.pendingSleeps === 1);
    await clock.advance(29 * 60_000);
    expect(handlers.board.has(await pendingDecisionId())).toBe(true);
    expect(await unattendedEvents()).toEqual([]);
    await clock.advance(60_000);
    expect(await reply).toEqual({ answers: ['Wait'] });
    const [event] = await unattendedEvents();
    expect(event?.payload).toMatchObject({
      origin: 'ask_producer',
      outcome: 'chosen',
      reason: 'recommended',
      mode: 'wait_then_recommended',
      waitedMs: 30 * 60_000,
      choices: [{ chosen: 'Wait', recommended: 'Wait', irreversible: false }],
    });
    const decided = await store.decisions.get(String(event?.payload.decisionId));
    expect(decided).toMatchObject({ state: 'decided', decidedBy: 'daemon' });
  });

  it('recommended_now answers as soon as the question is open', async () => {
    bind({ chat: { unanswered: { mode: 'recommended_now' } } });
    const reply = ask('chat-1', question());
    await settle(() => clock.pendingSleeps === 1);
    await clock.advance(0);
    expect(await reply).toEqual({ answers: ['Wait'] });
    expect((await unattendedEvents())[0]?.payload).toMatchObject({
      mode: 'recommended_now',
      waitedMs: 0,
    });
  });

  it('mode wait never decides and writes no event: the Producer is the only one to answer', async () => {
    bind({ chat: { unanswered: { mode: 'wait' } } });
    const reply = ask('chat-1', question());
    await settle(async () => {
      try {
        await pendingDecisionId();
        return true;
      } catch {
        return false;
      }
    });
    await clock.advance(10 * 3_600_000);
    expect(clock.pendingSleeps).toBe(0);
    expect(await unattendedEvents()).toEqual([]);
    handlers.board.resolve(await pendingDecisionId(), { answers: ['Merge'] });
    expect(await reply).toEqual({ answers: ['Merge'] });
  });

  it('a question with no recommended option pauses at the deadline and stays open for the Producer', async () => {
    bind({ chat: { unanswered: { wait_for: '1m' } } });
    const reply = ask('chat-1', question({ recommended: undefined }));
    await settle(() => clock.pendingSleeps === 1);
    await clock.advance(60_000);
    await settle(async () => (await unattendedEvents()).length === 1);
    expect((await unattendedEvents())[0]?.payload).toMatchObject({
      outcome: 'paused',
      reason: 'no_recommended',
      choices: [{ chosen: null }],
    });
    const id = await pendingDecisionId();
    expect(handlers.board.has(id)).toBe(true);
    handlers.board.resolve(id, { answers: ['Merge'] });
    expect(await reply).toEqual({ answers: ['Merge'] });
  });

  it('the Producer answering first stops the watch and writes no event', async () => {
    bind();
    const reply = ask('chat-1', question());
    await settle(() => clock.pendingSleeps === 1);
    handlers.board.resolve(await pendingDecisionId(), { answers: ['Merge'] });
    expect(await reply).toEqual({ answers: ['Merge'] });
    await settle(() => clock.pendingSleeps === 0);
    await clock.advance(3_600_000);
    expect(await unattendedEvents()).toEqual([]);
  });

  it('without the port nothing is decided alone', async () => {
    handlers.bind({
      store,
      config: DaemonConfigSchema.parse({}),
      logger: createSilentLogger(),
      directors: { scenarioOf: (attemptId: string) => attemptId },
    } as unknown as OrchestrationRuntime);
    const reply = ask('chat-1', question());
    await settle(async () => {
      try {
        await pendingDecisionId();
        return true;
      } catch {
        return false;
      }
    });
    await clock.advance(10 * 3_600_000);
    expect(handlers.board.has(await pendingDecisionId())).toBe(true);
    handlers.board.abortAll('test over');
    await reply;
  });
});

describe('ask_producer in a scheduled task (schedule.unattended_decision)', () => {
  it('waits 1 h and goes on with the recommended option', async () => {
    bind();
    const reply = ask('task-1', question());
    await settle(() => clock.pendingSleeps === 1);
    await clock.advance(3_599_999);
    expect(await unattendedEvents()).toEqual([]);
    await clock.advance(1);
    expect(await reply).toEqual({ answers: ['Wait'] });
    expect((await unattendedEvents())[0]?.payload).toMatchObject({
      outcome: 'chosen',
      mode: 'wait_then_recommended',
      waitedMs: 3_600_000,
    });
  });

  it('pause_notify records the pause at once, sets no timer and leaves the question open', async () => {
    bind({ schedule: { unattended_decision: { mode: 'pause_notify' } } });
    const reply = ask('task-1', question());
    await settle(async () => (await unattendedEvents()).length === 1);
    expect(clock.pendingSleeps).toBe(0);
    expect((await unattendedEvents())[0]?.payload).toMatchObject({
      outcome: 'paused',
      reason: 'mode_pause_notify',
      mode: 'pause_notify',
      waitedMs: 0,
    });
    await clock.advance(24 * 3_600_000);
    expect(await unattendedEvents()).toHaveLength(1);
    handlers.board.resolve(await pendingDecisionId(), { answers: ['Merge'] });
    expect(await reply).toEqual({ answers: ['Merge'] });
  });

  it('an irreversible question goes on with its safe option, not the recommended one', async () => {
    bind();
    const reply = ask(
      'task-1',
      question({ irreversible: true, recommended: 'Merge', safe_option: 'Wait' }),
    );
    await settle(() => clock.pendingSleeps === 1);
    await clock.advance(3_600_000);
    expect(await reply).toEqual({ answers: ['Wait'] });
    expect((await unattendedEvents())[0]?.payload).toMatchObject({
      outcome: 'chosen',
      reason: 'safe_option',
      choices: [{ chosen: 'Wait', recommended: 'Merge', safeOption: 'Wait', irreversible: true }],
    });
  });

  it('an irreversible question with no safe option pauses even when it recommends one', async () => {
    bind();
    const reply = ask('task-1', question({ irreversible: true, recommended: 'Merge' }));
    await settle(() => clock.pendingSleeps === 1);
    await clock.advance(3_600_000);
    await settle(async () => (await unattendedEvents()).length === 1);
    expect((await unattendedEvents())[0]?.payload).toMatchObject({
      outcome: 'paused',
      reason: 'irreversible_no_safe_option',
      waitedMs: 3_600_000,
    });
    const id = await pendingDecisionId();
    expect(handlers.board.has(id)).toBe(true);
    handlers.board.resolve(id, { answers: ['Wait'] });
    expect(await reply).toEqual({ answers: ['Wait'] });
  });

  it('schedule.unattended_decision.irreversible: pause_notify pauses even with a safe option', async () => {
    bind({ schedule: { unattended_decision: { irreversible: 'pause_notify', wait_for: '10m' } } });
    const reply = ask('task-1', question({ irreversible: true, safe_option: 'Wait' }));
    await settle(() => clock.pendingSleeps === 1);
    await clock.advance(600_000);
    await settle(async () => (await unattendedEvents()).length === 1);
    expect((await unattendedEvents())[0]?.payload).toMatchObject({
      outcome: 'paused',
      reason: 'irreversible_pause',
    });
    handlers.board.abortAll('test over');
    await reply;
  });

  it('the override of the task wins over the file', async () => {
    await scenario('task-2', 'task', {
      'schedule.unattended_decision.wait_for': '5m',
    });
    bind();
    const reply = ask('task-2', question());
    await settle(() => clock.pendingSleeps === 1);
    await clock.advance(300_000);
    expect(await reply).toEqual({ answers: ['Wait'] });
  });
});
