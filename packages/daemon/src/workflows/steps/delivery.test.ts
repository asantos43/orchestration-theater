// SPDX-License-Identifier: MPL-2.0
import type { EventEnvelope, JsonValue } from '@otheater/core';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORKFLOW_RUNTIME } from '../runtime-config.js';
import { makeRuntime, makeWorld, publish, SCENARIO, type World } from '../runtime.test-support.js';
import type { WorkflowRuntime } from '../runtime.js';
import type { ToolCallResult, ToolRef } from './call-tool.js';

const stoppers: WorkflowRuntime[] = [];
afterEach(async () => {
  await Promise.all(stoppers.splice(0).map((runtime) => runtime.stop()));
});

/** What the fake tool received: the arguments of each call. */
interface Capture {
  readonly args: Record<string, unknown>[];
}

/**
 * `demo__write` is the fake delivery tool (it changes the world: its `id` argument is the
 * recipient, `body` the artifact). It answers an error when `fail` is set.
 */
function rigOf(options: { fail?: boolean } = {}): { world: World; capture: Capture } {
  const world = makeWorld();
  const capture: Capture = { args: [] };
  const original = world.tools.call.bind(world.tools);
  world.tools.call = (project: string, ref: ToolRef, args: Record<string, unknown>) => {
    capture.args.push(args);
    if (options.fail === true) {
      return Promise.resolve<ToolCallResult>({
        ok: false,
        result: { error: 'mailbox full' },
        code: 'plugin_failed',
      });
    }
    return original(project, ref, args);
  };
  return { world, capture };
}

function runtimeOf(world: World): WorkflowRuntime {
  const runtime = makeRuntime(world, { settings: DEFAULT_WORKFLOW_RUNTIME });
  stoppers.push(runtime);
  return runtime;
}

async function events(world: World, type: string): Promise<EventEnvelope[]> {
  return (await world.store.events.readFrom(0, 10_000)).filter((event) => event.type === type);
}

async function finished(world: World, node: string): Promise<EventEnvelope['payload'] | undefined> {
  return (await events(world, 'workflow.step.finished')).find(
    (event) => event.payload.node === node,
  )?.payload;
}

interface Definition {
  readonly id: string;
  readonly version: string;
}

function flow(params: Record<string, unknown> = {}): Definition {
  return {
    id: 'delivery-flow',
    version: '1.0.0',
    engine: '>=1 <2',
    inputs: { text: { type: 'string', required: false } },
    nodes: {
      send: {
        step: 'delivery',
        params: {
          via: 'plugin_tool',
          tool: 'demo__write',
          recipient: 'alice',
          recipient_arg: 'id',
          artifact: '${inputs.text}',
          artifact_arg: 'body',
          args: { channel: 'mail' },
          ...params,
        },
      },
    },
    edges: ['send -> done'],
  } as Definition;
}

async function startRun(
  world: World,
  runtime: WorkflowRuntime,
  definition: Definition,
  inputs: Record<string, unknown> = { text: 'the final report' },
): Promise<boolean> {
  publish(world, definition);
  const started = await runtime.start({ runId: 'run-1', scenarioId: SCENARIO, definition, inputs });
  return started.ok;
}

describe('the delivery step', () => {
  it('calls the tool with the recipient of the definition and the artifact, and writes the event', async () => {
    const { world, capture } = rigOf();
    const runtime = runtimeOf(world);
    expect(await startRun(world, runtime, flow())).toBe(true);
    await runtime.idle();
    expect(await finished(world, 'send')).toMatchObject({ outcome: 'done' });
    expect(capture.args).toEqual([{ channel: 'mail', id: 'alice', body: 'the final report' }]);
    expect(world.tools.world).toEqual(['alice']);
    const delivered = await events(world, 'workflow.delivery.finished');
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.payload).toMatchObject({
      runId: 'run-1',
      node: 'send',
      via: 'plugin_tool',
      tool: 'demo__write',
      recipient: 'alice',
      outcome: 'delivered',
    });
    expect((await world.store.plays.get('run-1'))?.state).toBe('done');
  });

  it('goes through the effect journal: the same visit never delivers twice', async () => {
    const { world } = rigOf();
    const first = runtimeOf(world);
    await startRun(world, first, flow());
    await first.idle();
    expect(world.tools.world).toEqual(['alice']);
    const record = await world.store.sideEffects.get('run-1:send:1');
    expect(record).toMatchObject({ type: 'demo.write', state: 'done' });
    // a second runtime over the same world (a restart) finds nothing open
    const second = runtimeOf(world);
    await second.resumeAll();
    await second.idle();
    expect(world.tools.world).toEqual(['alice']);
  });

  it('fails with delivery_empty, and calls nothing, when the artifact is empty', async () => {
    const { world, capture } = rigOf();
    const runtime = runtimeOf(world);
    await startRun(world, runtime, flow(), { text: '   ' });
    await runtime.idle();
    expect(await finished(world, 'send')).toMatchObject({
      outcome: 'failed',
      reason: 'delivery_empty',
    });
    expect(capture.args).toEqual([]);
    expect(await events(world, 'workflow.delivery.finished')).toHaveLength(0);
  });

  it('fails with delivery_failed, with the code of the tool, when the tool answers an error', async () => {
    const { world } = rigOf({ fail: true });
    const runtime = runtimeOf(world);
    await startRun(world, runtime, flow());
    await runtime.idle();
    expect(await finished(world, 'send')).toMatchObject({
      outcome: 'failed',
      reason: 'delivery_failed',
    });
    const delivered = await events(world, 'workflow.delivery.finished');
    expect(delivered[0]?.payload).toMatchObject({ outcome: 'failed', code: 'plugin_failed' });
  });

  it('the recipient cannot come from an earlier node: the validator refuses ${...} in it', async () => {
    const { world } = rigOf();
    const runtime = runtimeOf(world);
    expect(await startRun(world, runtime, flow({ recipient: '${inputs.text}' }))).toBe(false);
    expect(world.tools.calls).toEqual([]);
  });

  it('refuses a recipient argument that is also the artifact argument', async () => {
    const { world } = rigOf();
    const runtime = runtimeOf(world);
    expect(
      await startRun(world, runtime, flow({ recipient_arg: 'body', artifact_arg: 'body' })),
    ).toBe(false);
    expect(await startRun(world, runtime, flow({ args: { id: 'bob' } }))).toBe(false);
    expect(await startRun(world, runtime, flow({ via: 'sms' }))).toBe(false);
  });

  it('sends a structured artifact as it is', async () => {
    const { world, capture } = rigOf();
    const runtime = runtimeOf(world);
    const artifact: JsonValue = { title: 'Report', items: [1, 2] };
    await startRun(world, runtime, flow({ artifact }));
    await runtime.idle();
    expect(capture.args[0]?.body).toEqual(artifact);
  });
});
