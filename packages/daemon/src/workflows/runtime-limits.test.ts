// SPDX-License-Identifier: MPL-2.0
import {
  NOTIFIER_PORT_VERSION,
  type EventEnvelope,
  type NotificationMessage,
  type Notifier,
} from '@otheater/core';
import { LimitsExceededPayloadSchema } from '@otheater/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunLimits } from './limits.js';
import { makeRuntime, makeWorld, publish, SCENARIO, type World } from './runtime.test-support.js';
import type { WorkflowRuntime } from './runtime.js';
import { GENERIC_STEP_RUNNERS } from './steps/index.js';
import type { StepContext, StepResult, StepRunner } from './steps/types.js';

/**
 * Phase 9b, P5: the limits of a definition (`limits.budget_usd`, `limits.max_duration`,
 * `limits.max_steps`) held by the runtime, with the injected clock and fake steps.
 */

const stoppers: WorkflowRuntime[] = [];
afterEach(async () => {
  await Promise.all(stoppers.splice(0).map((runtime) => runtime.stop()));
});

/** A `call_tool` that ends at once, reporting a cost; `ran` has the nodes it ran. */
function fakeCostStep(costUsd: number | undefined, ran: string[]): StepRunner {
  return {
    type: 'call_tool',
    run(ctx: StepContext): Promise<StepResult> {
      ran.push(ctx.node);
      return Promise.resolve({
        kind: 'done',
        output: { ok: true },
        ...(costUsd === undefined ? {} : { costUsd }),
      });
    },
  };
}

/** A `wait_event` that waits until the run stops it; `cleaned` counts the clean-ups. */
function fakeHangStep(state: { cleaned: number }): StepRunner {
  return {
    type: 'wait_event',
    run(ctx: StepContext): Promise<StepResult> {
      return new Promise<StepResult>((resolve) => {
        ctx.signal.addEventListener(
          'abort',
          () => {
            resolve({ kind: 'cancelled' });
          },
          { once: true },
        );
      });
    },
    onCancel(): Promise<void> {
      state.cleaned += 1;
      return Promise.resolve();
    },
  };
}

function withSteps(...fakes: StepRunner[]): StepRunner[] {
  const types = new Set(fakes.map((fake) => fake.type));
  return [...GENERIC_STEP_RUNNERS.filter((runner) => !types.has(runner.type)), ...fakes];
}

function runtimeOf(world: World, steps: StepRunner[], notifier?: Notifier): WorkflowRuntime {
  const runtime = makeRuntime(world, { steps, ...(notifier === undefined ? {} : { notifier }) });
  stoppers.push(runtime);
  return runtime;
}

/** `count` nodes one after the other, each a `call_tool`. */
function chain(count: number, limits: Record<string, unknown>) {
  const ids = Array.from({ length: count }, (_, index) => `n${String(index + 1)}`);
  return {
    id: 'limited',
    version: '1.0.0',
    engine: '>=1 <2',
    limits,
    nodes: Object.fromEntries(
      ids.map((id) => [id, { step: 'call_tool', params: { tool: 'demo__status' } }]),
    ),
    edges: ids.map((id, index) => `${id} -> ${ids[index + 1] ?? 'done'}`),
  };
}

/** One `wait_event` node. */
function waiting(limits: Record<string, unknown>) {
  return {
    id: 'limited',
    version: '1.0.0',
    engine: '>=1 <2',
    limits,
    nodes: { wait: { step: 'wait_event', params: { event: 'demo.ready', timeout: '1m' } } },
    edges: ['wait -> done when not output.timed_out', 'wait -> failed'],
  };
}

async function eventsOf(world: World, type: string): Promise<EventEnvelope[]> {
  const all = await world.store.events.readFrom(0, 10_000);
  return all.filter((event) => event.type === type && event.playId === 'run-1');
}

async function stateOf(world: World): Promise<string | undefined> {
  return (await world.store.plays.get('run-1'))?.state;
}

function fakeNotifier(fail = false): { notifier: Notifier; sent: NotificationMessage[] } {
  const sent: NotificationMessage[] = [];
  const notifier: Notifier = {
    id: 'fake-notifier',
    implements: { port: 'Notifier', range: `^${NOTIFIER_PORT_VERSION}` },
    notify(message) {
      sent.push(message);
      return fail
        ? Promise.reject(new Error('delivery down'))
        : Promise.resolve({ deliveries: [] });
    },
  };
  return { notifier, sent };
}

async function run(
  world: World,
  runtime: WorkflowRuntime,
  definition: ReturnType<typeof chain> | ReturnType<typeof waiting>,
  limits?: RunLimits,
): Promise<void> {
  publish(world, definition);
  const started = await runtime.start({
    runId: 'run-1',
    scenarioId: SCENARIO,
    definition,
    ...(limits === undefined ? {} : { limits }),
  });
  expect(started.ok).toBe(true);
}

describe('the limits of a run: budget_usd', () => {
  it('stops the run before the node that would start once the cost reached the budget', async () => {
    const world = makeWorld();
    const ran: string[] = [];
    const runtime = runtimeOf(world, withSteps(fakeCostStep(3, ran)));
    await run(world, runtime, chain(4, { budget_usd: 5 }));
    await runtime.idle();

    expect(ran).toEqual(['n1', 'n2']); // 3 + 3 = 6 >= 5: n3 never starts
    expect(await stateOf(world)).toBe('failed');
    const [exceeded] = await eventsOf(world, 'limits.exceeded');
    expect(LimitsExceededPayloadSchema.parse(exceeded?.payload)).toEqual({
      runId: 'run-1',
      workflow: { id: 'limited', version: '1.0.0' },
      limit: 'budget_usd',
      value: 6,
      ceiling: 5,
      node: 'n3',
      source: 'definition',
    });
    const [finished] = await eventsOf(world, 'workflow.run.finished');
    expect(finished?.payload).toMatchObject({
      outcome: 'failed',
      reason: 'limit_exceeded:budget_usd',
      steps: 2,
    });
  });

  it('counts a step that reports no cost as zero: the run reaches its end', async () => {
    const world = makeWorld();
    const ran: string[] = [];
    const runtime = runtimeOf(world, withSteps(fakeCostStep(undefined, ran)));
    await run(world, runtime, chain(3, { budget_usd: 0.01 }));
    await runtime.idle();

    expect(await stateOf(world)).toBe('done');
    expect(await eventsOf(world, 'limits.exceeded')).toHaveLength(0);
  });
});

describe('the limits of a run: max_steps', () => {
  it('runs as many nodes as the limit and does not start the next one', async () => {
    const world = makeWorld();
    const ran: string[] = [];
    const runtime = runtimeOf(world, withSteps(fakeCostStep(undefined, ran)));
    await run(world, runtime, chain(5, { max_steps: 2 }));
    await runtime.idle();

    expect(ran).toEqual(['n1', 'n2']);
    expect(await stateOf(world)).toBe('failed');
    const [exceeded] = await eventsOf(world, 'limits.exceeded');
    expect(exceeded?.payload).toMatchObject({
      limit: 'max_steps',
      value: 2,
      ceiling: 2,
      node: 'n3',
      source: 'definition',
    });
    const finished = await eventsOf(world, 'workflow.step.finished');
    expect(finished).toHaveLength(2); // the node that never started has no `step.finished`
  });

  it('a run that ends exactly on the limit is done, not stopped', async () => {
    const world = makeWorld();
    const ran: string[] = [];
    const runtime = runtimeOf(world, withSteps(fakeCostStep(undefined, ran)));
    await run(world, runtime, chain(3, { max_steps: 3 }));
    await runtime.idle();

    expect(ran).toEqual(['n1', 'n2', 'n3']);
    expect(await stateOf(world)).toBe('done');
    expect(await eventsOf(world, 'limits.exceeded')).toHaveLength(0);
  });
});

describe('the limits of a run: max_duration', () => {
  it('aborts a step that waits past the limit, by the injected clock, and cleans it up', async () => {
    const world = makeWorld();
    const hang = { cleaned: 0 };
    const runtime = runtimeOf(world, withSteps(fakeHangStep(hang)));
    await run(world, runtime, waiting({ max_duration: '30s' }));
    await vi.waitFor(() => {
      expect(world.clock.pendingSleeps).toBeGreaterThan(0);
    });
    await world.clock.advance(29_000);
    expect(await stateOf(world)).toBe('wait'); // not yet
    await world.clock.advance(1_000);
    await runtime.idle();

    expect(await stateOf(world)).toBe('failed');
    expect(hang.cleaned).toBe(1);
    const [exceeded] = await eventsOf(world, 'limits.exceeded');
    expect(exceeded?.payload).toMatchObject({
      limit: 'max_duration',
      value: 30_000,
      ceiling: 30_000,
      node: 'wait',
      source: 'definition',
    });
    const [step] = await eventsOf(world, 'workflow.step.finished');
    expect(step?.payload).toMatchObject({
      node: 'wait',
      outcome: 'failed',
      reason: 'limit_exceeded:max_duration',
    });
    expect(world.clock.pendingSleeps).toBe(0);
  });

  it('stops before the next node when the time ran out while a step still ended done', async () => {
    const world = makeWorld();
    const ran: string[] = [];
    const slow: StepRunner = {
      type: 'call_tool',
      async run(ctx: StepContext): Promise<StepResult> {
        ran.push(ctx.node);
        await ctx.deps.clock.sleep(60_000);
        return { kind: 'done', output: { ok: true } };
      },
    };
    const runtime = runtimeOf(world, withSteps(slow));
    await run(world, runtime, chain(3, { max_duration: '1m' }));
    await vi.waitFor(() => {
      expect(world.clock.pendingSleeps).toBeGreaterThan(0);
    });
    await world.clock.advance(60_000);
    await runtime.idle();

    expect(ran).toEqual(['n1']);
    expect(await stateOf(world)).toBe('failed');
    const [exceeded] = await eventsOf(world, 'limits.exceeded');
    expect(exceeded?.payload).toMatchObject({ limit: 'max_duration', ceiling: 60_000, node: 'n2' });
  });
});

describe('the limits of a run: where they come from', () => {
  it('the limits the start gives replace the ones of the definition, and the event says the source', async () => {
    const world = makeWorld();
    const ran: string[] = [];
    const runtime = runtimeOf(world, withSteps(fakeCostStep(undefined, ran)));
    await run(world, runtime, chain(4, { max_steps: 10 }), {
      max_steps: { ceiling: 1, source: 'schedule' },
    });
    await runtime.idle();

    expect(ran).toEqual(['n1']);
    const [exceeded] = await eventsOf(world, 'limits.exceeded');
    expect(exceeded?.payload).toMatchObject({ limit: 'max_steps', ceiling: 1, source: 'schedule' });
  });

  it('a run with no limits is never stopped', async () => {
    const world = makeWorld();
    const ran: string[] = [];
    const runtime = runtimeOf(world, withSteps(fakeCostStep(1_000, ran)));
    await run(world, runtime, chain(4, {}));
    await runtime.idle();

    expect(await stateOf(world)).toBe('done');
    expect(await eventsOf(world, 'limits.exceeded')).toHaveLength(0);
  });
});

describe('the limits of a run: the notification', () => {
  it('tells the Producer through the Notifier port', async () => {
    const world = makeWorld();
    const { notifier, sent } = fakeNotifier();
    const runtime = runtimeOf(world, withSteps(fakeCostStep(undefined, [])), notifier);
    await run(world, runtime, chain(3, { max_steps: 1 }));
    await runtime.idle();

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      kind: 'failed',
      severity: 'error',
      scenarioId: SCENARIO,
      playId: 'run-1',
    });
    expect(sent[0]?.title).toContain('max_steps');
  });

  it('a notification that fails does not change how the run ends', async () => {
    const world = makeWorld();
    const { notifier, sent } = fakeNotifier(true);
    const runtime = runtimeOf(world, withSteps(fakeCostStep(undefined, [])), notifier);
    await run(world, runtime, chain(3, { max_steps: 1 }));
    await runtime.idle();

    expect(sent).toHaveLength(1);
    expect(await stateOf(world)).toBe('failed');
    expect(await eventsOf(world, 'limits.exceeded')).toHaveLength(1);
  });

  it('a run that ends within its limits notifies nobody', async () => {
    const world = makeWorld();
    const { notifier, sent } = fakeNotifier();
    const runtime = runtimeOf(world, withSteps(fakeCostStep(1, [])), notifier);
    await run(world, runtime, chain(2, { max_steps: 5, budget_usd: 10 }));
    await runtime.idle();

    expect(await stateOf(world)).toBe('done');
    expect(sent).toHaveLength(0);
  });
});
