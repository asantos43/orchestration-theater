// SPDX-License-Identifier: MPL-2.0
import type { EventEnvelope } from '@otheater/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DaemonConfigSchema } from '../../config.js';
import { createUnattended } from '../../unattended/service.js';
import { DEFAULT_WORKFLOW_RUNTIME } from '../runtime-config.js';
import { makeRuntime, makeWorld, publish, SCENARIO, type World } from '../runtime.test-support.js';
import type { WorkflowRuntime } from '../runtime.js';

/**
 * The `approval` step under the rule of the decision nobody answers (Phase 9b, P7, N362). The
 * fake clock is the only clock, and the prompt queue is the fake one: no client is started.
 */

const stoppers: WorkflowRuntime[] = [];
afterEach(async () => {
  await Promise.all(stoppers.splice(0).map((runtime) => runtime.stop()));
});

function definition(params: Record<string, unknown>): {
  id: string;
  version: string;
  engine: string;
  inputs: Record<string, unknown>;
  nodes: Record<string, unknown>;
  edges: string[];
} {
  return {
    id: 'gate',
    version: '1.0.0',
    engine: '>=1 <2',
    inputs: {},
    nodes: { ask: { step: 'approval', params: { prompt: 'Publish?', ...params } } },
    edges: ['ask -> done when output.approved', 'ask -> cancelled'],
  };
}

interface Rig {
  readonly world: World;
  readonly runtime: WorkflowRuntime;
}

async function start(
  params: Record<string, unknown>,
  config: object | undefined,
  options: { scenarioKind?: 'chat' | 'task'; override?: object } = {},
): Promise<Rig> {
  const world = makeWorld();
  const kind = options.scenarioKind ?? 'task';
  await world.store.scenarios.create({
    id: SCENARIO,
    kind,
    flowId: kind,
    name: SCENARIO,
    folder: '/x',
    configOverride: (options.override ?? {}) as never,
  });
  const parsed = DaemonConfigSchema.parse(config ?? {});
  const unattended =
    config === undefined
      ? undefined
      : createUnattended({
          store: world.store,
          clock: world.clock,
          settings: () => ({
            chat: parsed.chat.unanswered,
            schedule: parsed.schedule.unattended_decision,
          }),
        });
  const runtime = makeRuntime(world, { settings: DEFAULT_WORKFLOW_RUNTIME, unattended });
  stoppers.push(runtime);
  const def = definition(params);
  publish(world, def);
  const started = await runtime.start({ runId: 'run-1', scenarioId: SCENARIO, definition: def });
  expect(started.ok).toBe(true);
  await vi.waitFor(() => {
    expect(world.asks.opened.length).toBeGreaterThan(0);
  });
  return { world, runtime };
}

async function eventsOf(world: World, type: string): Promise<EventEnvelope[]> {
  const all = await world.store.events.readFrom(0, 10_000);
  return all.filter((event) => event.type === type && event.playId === 'run-1');
}

async function stateOf(world: World): Promise<string | undefined> {
  return (await world.store.plays.get('run-1'))?.state;
}

/** Waits for the sleep of the deadline of the step. */
async function sleeping(world: World): Promise<void> {
  await vi.waitFor(() => {
    expect(world.clock.pendingSleeps).toBeGreaterThan(0);
  });
}

describe('approval with on_timeout: recommended', () => {
  it('goes on with the recommended option at the deadline of the node', async () => {
    const { world, runtime } = await start(
      { on_timeout: 'recommended', timeout: '30s', recommended: 'allow' },
      {},
    );
    await sleeping(world);
    await world.clock.advance(29_999);
    expect(await stateOf(world)).toBe('ask');
    await world.clock.advance(1);
    await runtime.idle();
    expect(await stateOf(world)).toBe('done');
    const [resolved] = await eventsOf(world, 'workflow.approval.resolved');
    expect(resolved?.payload).toMatchObject({ approved: true, by: 'timeout' });
    const [unattended] = await eventsOf(world, 'decision.unattended');
    expect(unattended?.payload).toMatchObject({
      origin: 'approval',
      node: 'ask',
      outcome: 'chosen',
      reason: 'recommended',
      waitedMs: 30_000,
      choices: [{ chosen: 'Allow', recommended: 'Allow' }],
    });
  });

  it('with no recommended option on the node, the recommended one is Deny (the cautious answer)', async () => {
    const { world, runtime } = await start({ on_timeout: 'recommended', timeout: '30s' }, {});
    await sleeping(world);
    await world.clock.advance(30_000);
    await runtime.idle();
    expect(await stateOf(world)).toBe('cancelled');
    expect((await eventsOf(world, 'decision.unattended'))[0]?.payload).toMatchObject({
      outcome: 'chosen',
      choices: [{ chosen: 'Deny' }],
    });
  });

  it('without a timeout on the node, it waits the wait_for of the rule (a task: 1 h)', async () => {
    const { world, runtime } = await start({ on_timeout: 'recommended', recommended: 'allow' }, {});
    await sleeping(world);
    await world.clock.advance(3_599_999);
    expect(await stateOf(world)).toBe('ask');
    await world.clock.advance(1);
    await runtime.idle();
    expect(await stateOf(world)).toBe('done');
  });

  it('in a chat, the rule is chat.unanswered: wait_for of 30 min', async () => {
    const { world, runtime } = await start(
      { on_timeout: 'recommended', recommended: 'allow' },
      {},
      { scenarioKind: 'chat' },
    );
    await sleeping(world);
    await world.clock.advance(1_800_000);
    await runtime.idle();
    expect(await stateOf(world)).toBe('done');
    expect((await eventsOf(world, 'decision.unattended'))[0]?.payload).toMatchObject({
      mode: 'wait_then_recommended',
      waitedMs: 1_800_000,
    });
  });

  it('the Producer answering before the deadline wins and writes no unattended event', async () => {
    const { world, runtime } = await start(
      { on_timeout: 'recommended', timeout: '30s', recommended: 'allow' },
      {},
    );
    await sleeping(world);
    world.asks.opened[0]?.answer('Deny');
    await runtime.idle();
    expect(await stateOf(world)).toBe('cancelled');
    expect(await eventsOf(world, 'decision.unattended')).toEqual([]);
    expect((await eventsOf(world, 'workflow.approval.resolved'))[0]?.payload).toMatchObject({
      approved: false,
      by: 'answered',
    });
  });

  it('without the port, it decides at the timeout of the node (and still records the event)', async () => {
    const { world, runtime } = await start(
      { on_timeout: 'recommended', timeout: '30s', recommended: 'allow' },
      undefined,
    );
    await sleeping(world);
    await world.clock.advance(30_000);
    await runtime.idle();
    expect(await stateOf(world)).toBe('done');
    expect(await eventsOf(world, 'decision.unattended')).toHaveLength(1);
  });

  it('without the port and without a timeout, it waits for ever, as before', async () => {
    const { world } = await start({ on_timeout: 'recommended', recommended: 'allow' }, undefined);
    await world.clock.advance(100 * 3_600_000);
    expect(await stateOf(world)).toBe('ask');
    expect(world.clock.pendingSleeps).toBe(0);
    expect(await eventsOf(world, 'decision.unattended')).toEqual([]);
  });

  it('the other modes of on_timeout do not meet the rule: reject still gives a no at the deadline', async () => {
    const { world, runtime } = await start(
      { on_timeout: 'reject', timeout: '30s', recommended: 'allow' },
      {},
    );
    await sleeping(world);
    await world.clock.advance(30_000);
    await runtime.idle();
    expect(await stateOf(world)).toBe('cancelled');
    expect(await eventsOf(world, 'decision.unattended')).toEqual([]);
  });
});

describe('approval marked irreversible', () => {
  it('goes on with its safe option, not with the recommended one', async () => {
    const { world, runtime } = await start(
      {
        on_timeout: 'recommended',
        timeout: '30s',
        irreversible: true,
        recommended: 'allow',
        safe_option: 'deny',
      },
      {},
    );
    await sleeping(world);
    await world.clock.advance(30_000);
    await runtime.idle();
    expect(await stateOf(world)).toBe('cancelled');
    expect((await eventsOf(world, 'decision.unattended'))[0]?.payload).toMatchObject({
      outcome: 'chosen',
      reason: 'safe_option',
      choices: [{ chosen: 'Deny', recommended: 'Allow', safeOption: 'Deny', irreversible: true }],
    });
  });

  it('with no safe option, it pauses at the deadline and the question stays open for the Producer', async () => {
    const { world, runtime } = await start(
      { on_timeout: 'recommended', timeout: '30s', irreversible: true, recommended: 'allow' },
      {},
    );
    await sleeping(world);
    await world.clock.advance(30_000);
    await vi.waitFor(async () => {
      expect(await eventsOf(world, 'decision.unattended')).toHaveLength(1);
    });
    expect((await eventsOf(world, 'decision.unattended'))[0]?.payload).toMatchObject({
      outcome: 'paused',
      reason: 'irreversible_no_safe_option',
      waitedMs: 30_000,
    });
    // No deadline any more: a day later it still waits, and nothing was resolved.
    await world.clock.advance(24 * 3_600_000);
    expect(await stateOf(world)).toBe('ask');
    expect(await eventsOf(world, 'workflow.approval.resolved')).toEqual([]);
    world.asks.opened[0]?.answer('Allow');
    await runtime.idle();
    expect(await stateOf(world)).toBe('done');
    expect((await eventsOf(world, 'workflow.approval.resolved'))[0]?.payload).toMatchObject({
      approved: true,
      by: 'answered',
    });
  });

  it('schedule.unattended_decision.irreversible: pause_notify pauses even with a safe option', async () => {
    const { world, runtime } = await start(
      {
        on_timeout: 'recommended',
        timeout: '30s',
        irreversible: true,
        safe_option: 'deny',
      },
      { schedule: { unattended_decision: { irreversible: 'pause_notify' } } },
    );
    await sleeping(world);
    await world.clock.advance(30_000);
    await vi.waitFor(async () => {
      expect(await eventsOf(world, 'decision.unattended')).toHaveLength(1);
    });
    expect((await eventsOf(world, 'decision.unattended'))[0]?.payload).toMatchObject({
      outcome: 'paused',
      reason: 'irreversible_pause',
    });
    world.asks.opened[0]?.answer('Deny');
    await runtime.idle();
    expect(await stateOf(world)).toBe('cancelled');
  });
});

describe('approval where the rule never decides', () => {
  it('schedule.unattended_decision.mode: pause_notify records the pause when the question opens, with no timer', async () => {
    const { world, runtime } = await start(
      { on_timeout: 'recommended', timeout: '30s', recommended: 'allow' },
      { schedule: { unattended_decision: { mode: 'pause_notify' } } },
    );
    await vi.waitFor(async () => {
      expect(await eventsOf(world, 'decision.unattended')).toHaveLength(1);
    });
    expect((await eventsOf(world, 'decision.unattended'))[0]?.payload).toMatchObject({
      origin: 'approval',
      outcome: 'paused',
      reason: 'mode_pause_notify',
      mode: 'pause_notify',
      waitedMs: 0,
    });
    // The rule wins over the timeout of the node: nothing is decided alone, ever.
    expect(world.clock.pendingSleeps).toBe(0);
    await world.clock.advance(24 * 3_600_000);
    expect(await stateOf(world)).toBe('ask');
    expect(await eventsOf(world, 'decision.unattended')).toHaveLength(1);
    world.asks.opened[0]?.answer('Allow');
    await runtime.idle();
    expect(await stateOf(world)).toBe('done');
  });

  it('chat.unanswered: wait keeps the question for the Producer, with no event', async () => {
    const { world } = await start(
      { on_timeout: 'recommended', timeout: '30s', recommended: 'allow' },
      { chat: { unanswered: { mode: 'wait' } } },
      { scenarioKind: 'chat' },
    );
    await world.clock.advance(24 * 3_600_000);
    expect(await stateOf(world)).toBe('ask');
    expect(world.clock.pendingSleeps).toBe(0);
    expect(await eventsOf(world, 'decision.unattended')).toEqual([]);
  });

  it('the override of the scenario changes the rule of its task', async () => {
    const { world, runtime } = await start(
      { on_timeout: 'recommended', recommended: 'allow' },
      {},
      { override: { 'schedule.unattended_decision.wait_for': '5m' } },
    );
    await sleeping(world);
    await world.clock.advance(300_000);
    await runtime.idle();
    expect(await stateOf(world)).toBe('done');
  });
});
