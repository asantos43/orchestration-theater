// SPDX-License-Identifier: MPL-2.0
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { DaemonConfigSchema } from '../config.js';
import { createUnattended, type UnattendedPort } from './service.js';

let clock: FakeClock;
let store: InMemoryStore;

beforeEach(() => {
  clock = new FakeClock();
  store = new InMemoryStore({ clock });
});

function port(
  config: object = {},
  rule?: (scenarioId: string) => Promise<{ mode: string; wait_for?: string } | undefined>,
): UnattendedPort {
  const parsed = DaemonConfigSchema.parse(config);
  return createUnattended({
    store,
    clock,
    settings: () => ({
      chat: parsed.chat.unanswered,
      schedule: parsed.schedule.unattended_decision,
    }),
    ...(rule === undefined ? {} : { rule }),
  });
}

async function scenario(
  id: string,
  kind: 'chat' | 'task' | 'project',
  configOverride: object = {},
): Promise<void> {
  await store.scenarios.create({
    id,
    kind,
    flowId: kind,
    name: id,
    folder: '/x',
    configOverride: configOverride as never,
  });
}

describe('the policy of a scenario', () => {
  it('a chat and a project follow chat.unanswered; a task follows schedule.unattended_decision', async () => {
    await scenario('c', 'chat');
    await scenario('p', 'project');
    await scenario('t', 'task');
    const unattended = port();
    expect(await unattended.policyFor('c')).toMatchObject({
      source: 'chat',
      mode: 'wait_then_recommended',
      waitMs: 1_800_000,
    });
    expect(await unattended.policyFor('p')).toMatchObject({ source: 'chat' });
    expect(await unattended.policyFor('t')).toEqual({
      source: 'schedule',
      mode: 'wait_then_recommended',
      waitMs: 3_600_000,
      irreversible: 'safe_option',
    });
  });

  it('follows the file when it changes (a reload), without a new port', async () => {
    await scenario('t', 'task');
    let wait = '1h';
    const unattended = createUnattended({
      store,
      clock,
      settings: () => {
        const parsed = DaemonConfigSchema.parse({
          schedule: { unattended_decision: { wait_for: wait } },
        });
        return { chat: parsed.chat.unanswered, schedule: parsed.schedule.unattended_decision };
      },
    });
    expect((await unattended.policyFor('t')).waitMs).toBe(3_600_000);
    wait = '10m';
    expect((await unattended.policyFor('t')).waitMs).toBe(600_000);
  });

  it('the override of the scenario wins over the file, and a bad value is left out', async () => {
    await scenario('t', 'task', {
      'schedule.unattended_decision.mode': 'pause_notify',
      'schedule.unattended_decision.wait_for': 'soon',
    });
    expect(await port().policyFor('t')).toMatchObject({ mode: 'pause_notify', waitMs: 0 });
    await scenario('c', 'chat', { 'chat.unanswered.mode': 'recommended_now' });
    expect(await port().policyFor('c')).toMatchObject({ mode: 'recommended_now', waitMs: 0 });
  });

  it('an order of the Producer (the rule chat.unanswered) wins over the file and the override in a chat', async () => {
    await scenario('c', 'chat', { 'chat.unanswered.mode': 'recommended_now' });
    const unattended = port({}, () =>
      Promise.resolve({ mode: 'wait_then_recommended', wait_for: '5m' }),
    );
    expect(await unattended.policyFor('c')).toMatchObject({
      mode: 'wait_then_recommended',
      waitMs: 300_000,
    });
  });

  it('ignores a rule with a mode it does not know, and one that fails', async () => {
    await scenario('c', 'chat');
    expect(
      await port({}, () => Promise.resolve({ mode: 'sometime' })).policyFor('c'),
    ).toMatchObject({ mode: 'wait_then_recommended', waitMs: 1_800_000 });
    expect(await port({}, () => Promise.reject(new Error('boom'))).policyFor('c')).toMatchObject({
      mode: 'wait_then_recommended',
    });
  });

  it('a task does not read the rule of the chat', async () => {
    await scenario('t', 'task');
    const unattended = port({}, () => Promise.resolve({ mode: 'wait' }));
    expect(await unattended.policyFor('t')).toMatchObject({ source: 'schedule' });
  });

  it('a scenario that is gone follows the chat keys', async () => {
    expect(await port().policyFor('ghost')).toMatchObject({ source: 'chat' });
  });
});

describe('record', () => {
  it('writes decision.unattended in the log of the scenario and of the run', async () => {
    await scenario('t', 'task');
    await port().record(
      't',
      {
        decisionId: 'd1',
        origin: 'approval',
        outcome: 'paused',
        reason: 'mode_pause_notify',
        mode: 'pause_notify',
        waitedMs: 0,
        node: 'ask',
        choices: [],
      },
      'run-9',
    );
    const [event] = (await store.events.readFrom(0, 100)).filter(
      (each) => each.type === 'decision.unattended',
    );
    expect(event).toMatchObject({
      scenarioId: 't',
      playId: 'run-9',
      payload: { decisionId: 'd1', outcome: 'paused' },
    });
  });
});
