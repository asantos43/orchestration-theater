// SPDX-License-Identifier: MPL-2.0
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { DaemonConfigSchema } from '../config.js';
import { createSilentLogger } from '../logger.js';
import { ToolFailure, ToolHandlers } from '../mcp/handlers.js';
import { OrchestrationHandlers, type OrchestrationRuntime } from './handlers.js';

const DECISION = 's1:wf-agent:abc:1';

let store: InMemoryStore;
let tools: ToolHandlers;

beforeEach(async () => {
  store = new InMemoryStore({ clock: new FakeClock() });
  await store.scenarios.create({
    id: 's1',
    kind: 'project',
    flowId: 'play',
    name: 's1',
    folder: '/x',
  });
  await store.decisions.create({
    id: DECISION,
    scenarioId: 's1',
    kind: 'workflow.agent',
    input: {
      runId: 'run-1',
      node: 'triage',
      prompt: 'Decide.',
      fields: { summary: 'string', decision: { enum: ['fix', 'ask_info'] } },
    },
  });
  const handlers = new OrchestrationHandlers();
  handlers.bind({
    store,
    config: DaemonConfigSchema.parse({}),
    logger: createSilentLogger(),
    directors: { scenarioOf: () => 's1' },
    runner: { send: () => Promise.resolve() },
  } as unknown as OrchestrationRuntime);
  tools = handlers.register(new ToolHandlers());
});

function call(name: string, input: unknown): Promise<unknown> {
  const handler = tools.get(name);
  if (handler === undefined) throw new Error(`no handler for ${name}`);
  return Promise.resolve(
    handler({ tool: { name } as never, input, caller: { attemptId: 'a1' } as never }),
  );
}

describe('the Director answers an agent node of a workflow (P10f-a)', () => {
  it('next_action lists the decision with the task and the shape of the answer', async () => {
    const reply = (await call('next_action', {})) as {
      decisions: {
        id: string;
        kind: string;
        playId: string | null;
        input: { prompt: string };
        answer?: { schema: Record<string, unknown>; example: Record<string, unknown> };
      }[];
    };
    const found = reply.decisions.find((decision) => decision.id === DECISION);
    expect(found).toMatchObject({ kind: 'workflow.agent', playId: null });
    expect(found?.input.prompt).toBe('Decide.');
    expect(Object.keys(found?.answer?.schema ?? {})).toEqual(['summary', 'decision']);
    expect(found?.answer?.example).toMatchObject({ decision: 'fix' });
  });

  it('decide keeps the payload as it came and settles the decision (the step checks it)', async () => {
    const payload = { summary: 'Clear bug', decision: 'not-in-the-enum' };
    expect(await call('decide', { decisionId: DECISION, payload })).toEqual({ ok: true });
    const decision = await store.decisions.get(DECISION);
    expect(decision?.state).toBe('decided');
    expect(decision?.answer).toEqual(payload);
    expect(decision?.decidedBy).toBe('director');
  });

  it('decide refuses a payload that is not a JSON object and leaves the decision pending', async () => {
    const reply = await call('decide', { decisionId: DECISION, payload: 'fix' });
    expect(reply).toBeInstanceOf(ToolFailure);
    expect((reply as ToolFailure).code).toBe('invalid_answer');
    expect((await store.decisions.get(DECISION))?.state).toBe('pending');
  });

  it('a decision that is already settled says so', async () => {
    await call('decide', { decisionId: DECISION, payload: { summary: 's' } });
    const reply = await call('decide', { decisionId: DECISION, payload: { summary: 's' } });
    expect((reply as ToolFailure).code).toBe('already_decided');
  });
});
