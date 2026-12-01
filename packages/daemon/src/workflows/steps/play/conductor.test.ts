// SPDX-License-Identifier: MPL-2.0
import { NotFound, type PlayRecord } from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAY_STATES, type PlayState } from '../../../pipeline/definitions.js';
import type { PlayEffects } from '../../../pipeline/effects.js';
import { limitsOf } from '../../../pipeline/model-fixture.js';
import { PlayRunner } from '../../../pipeline/runner.js';
import { load } from '../../play-migration.test-support.js';
import type { StepResult } from '../types.js';
import {
  ConductorHost,
  PLAY_CONDUCTOR_WORKFLOW_ID,
  PlayConductors,
  conductorDefinition,
  conductorInputs,
  conductorRunIdOf,
  outputOfTransition,
  playIdOfConductor,
  type ConductorLogger,
} from './conductor.js';
import type { PlayStageHost } from './runners.js';

/** Phase 12, P20 (N338): the conductor of a play on the generic engine. */

class NoEffects implements PlayEffects {
  dispatch(): Promise<void> {
    return Promise.resolve();
  }
}

class RecordingLogger implements ConductorLogger {
  readonly warnings: { fields: Record<string, unknown>; message: string }[] = [];
  readonly errors: { fields: Record<string, unknown>; message: string }[] = [];

  warn(fields: Record<string, unknown>, message: string): void {
    this.warnings.push({ fields, message });
  }

  error(fields: Record<string, unknown>, message: string): void {
    this.errors.push({ fields, message });
  }
}

const POLL_MS = 10;

type Call = Parameters<PlayStageHost['runStage']>[0];

describe('the inputs of a conductor', () => {
  it('gives only what the definition declares, in the shape it declares it', () => {
    const skipList = { inputs: { skip: { type: 'list' } } };
    const booleans = { inputs: { skip_plan_review: {}, skip_critique: {} } };
    expect(conductorInputs(skipList, ['critique'])).toEqual({ skip: ['critique'] });
    expect(conductorInputs(booleans, ['critique'])).toEqual({
      skip_plan_review: false,
      skip_critique: true,
    });
    expect(conductorInputs({}, ['critique'])).toEqual({});
    expect(conductorInputs(undefined, [])).toEqual({});
  });
});

describe('the ids of a conductor', () => {
  it('are the play id under a prefix, and back', () => {
    expect(conductorRunIdOf('p1')).toBe('conductor-p1');
    expect(playIdOfConductor('conductor-p1')).toBe('p1');
    expect(playIdOfConductor('conductor-')).toBeUndefined();
    expect(playIdOfConductor('p1')).toBeUndefined();
  });

  it('give the definition of the play under the id play-conductor, nothing else changed', () => {
    const play = load();
    const conductor = conductorDefinition(play) as typeof play;
    expect(conductor.id).toBe(PLAY_CONDUCTOR_WORKFLOW_ID);
    expect(conductor.version).toBe(play.version);
    expect({ ...conductor, id: play.id }).toEqual(play);
  });

  it('give nothing when the play is not a definition', () => {
    expect(conductorDefinition(undefined)).toBeUndefined();
    expect(conductorDefinition(null)).toBeUndefined();
    expect(conductorDefinition('play')).toBeUndefined();
    expect(conductorDefinition([])).toBeUndefined();
  });
});

describe('outputOfTransition', () => {
  const cases: readonly [PlayState, PlayState, unknown][] = [
    ['PLANNING', 'REVIEWING_PLAN', { has_open_questions: false, submit_failed: false }],
    ['PLANNING', 'CLARIFYING', { has_open_questions: true, submit_failed: false }],
    ['PLANNING', 'AWAITING_PRODUCER', { has_open_questions: false, submit_failed: true }],
    ['REVIEWING_PLAN', 'SCRIPTING', { approved: true, kept_all: false }],
    ['REVIEWING_PLAN', 'PLANNING', { approved: false, kept_all: false }],
    ['REVIEWING_SCRIPT', 'EXECUTING', { approved: true, kept_all: false }],
    ['REVIEWING_SCRIPT', 'INTEGRATING', { approved: true, kept_all: true }],
    ['REVIEWING_SCRIPT', 'SCRIPTING', { approved: false, kept_all: false }],
    ['SCRIPTING', 'REVIEWING_SCRIPT', { valid: true }],
    ['SCRIPTING', 'AWAITING_PRODUCER', { valid: false }],
    ['EXECUTING', 'INTEGRATING', { outcome: 'completed' }],
    ['EXECUTING', 'PLANNING', { outcome: 'restart_plan' }],
    ['EXECUTING', 'SCRIPTING', { outcome: 'restart_script' }],
    ['INTEGRATING', 'CRITIQUING', { ok: true }],
    ['INTEGRATING', 'DELIVERING', { ok: true }],
    ['INTEGRATING', 'DECIDING', { ok: false }],
    ['CRITIQUING', 'DELIVERING', { approved: true, restart_plan: false }],
    ['CRITIQUING', 'PLANNING', { approved: false, restart_plan: true }],
    ['DECIDING', 'PLANNING', { decision: 'plan' }],
    ['DECIDING', 'SCRIPTING', { decision: 'script' }],
    ['DECIDING', 'EXECUTING', { decision: 'execution' }],
    ['DECIDING', 'AWAITING_PRODUCER', { decision: 'producer' }],
    ['DELIVERING', 'DONE', { outcome: 'delivered' }],
    ['DELIVERING', 'SCRIPTING', { outcome: 'base_moved' }],
    ['DELIVERING', 'AWAITING_PRODUCER', { outcome: 'ask_producer' }],
    ['AWAITING_PRODUCER', 'PLANNING', { choice: 'plan' }],
    ['AWAITING_PRODUCER', 'SCRIPTING', { choice: 'script' }],
    ['AWAITING_PRODUCER', 'EXECUTING', { choice: 'execution' }],
    ['AWAITING_PRODUCER', 'DELIVERING', { choice: 'deliver' }],
    ['CLARIFYING', 'PLANNING', {}],
  ];

  it.each(cases)('%s -> %s reads %j', (from, to, output) => {
    expect(outputOfTransition(from, to)).toEqual(output);
  });

  it('says cancelled for a real play that was cancelled, from any state', () => {
    for (const from of PLAY_STATES) expect(outputOfTransition(from, 'CANCELLED')).toBe('cancelled');
  });
});

describe('the host of the conductors', () => {
  let clock: FakeClock;
  let store: InMemoryStore;
  let runner: PlayRunner;
  let logger: RecordingLogger;
  let host: ConductorHost;
  const stoppers: AbortController[] = [];

  const create = async (playId = 'p1') => {
    const record = await runner.create({
      playId,
      scenarioId: 's1',
      need: 'build the thing',
      limits: limitsOf('moderate'),
    });
    return record;
  };

  const call = (state: PlayState, overrides: Partial<Call> = {}): Call => {
    const controller = new AbortController();
    stoppers.push(controller);
    return {
      runId: conductorRunIdOf('p1'),
      scenarioId: 's1',
      node: state.toLowerCase(),
      ordinal: 1,
      resumed: false,
      state,
      effects: [],
      signal: controller.signal,
      ...overrides,
    };
  };

  /** Moves the clock until the promise settles (the host reads the log between two sleeps). */
  const settle = async (pending: Promise<StepResult>): Promise<StepResult> => {
    let result: StepResult | undefined;
    void pending.then((value) => {
      result = value;
    });
    for (let lap = 0; lap < 400 && result === undefined; lap += 1) {
      await clock.advance(POLL_MS);
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
    }
    if (result === undefined) throw new Error('the host did not settle');
    return result;
  };

  /** Where a promise is, without waiting for it. */
  const watch = (pending: Promise<StepResult>): { value?: StepResult } => {
    const box: { value?: StepResult } = {};
    void pending.then((value) => {
      box.value = value;
    });
    return box;
  };

  const conductorLost = async () =>
    (await store.events.readFrom(0, 1000)).filter(
      (event) => event.type === 'workflow.play.conductor_lost',
    );

  beforeEach(() => {
    clock = new FakeClock();
    store = new InMemoryStore({ clock });
    runner = new PlayRunner({ store, clock, effects: new NoEffects() });
    logger = new RecordingLogger();
    host = new ConductorHost({ store, clock, pollMs: () => POLL_MS, logger });
  });

  afterEach(async () => {
    for (const controller of stoppers.splice(0)) controller.abort();
    await runner.close();
  });

  it('answers the stage with the typed output of what the real play did', async () => {
    await create();
    await runner.send('p1', { type: 'START' });
    await runner.send('p1', { type: 'PLAN_SUBMITTED', hasOpenQuestions: false });
    expect(await settle(host.runStage(call('PLANNING')))).toEqual({
      kind: 'done',
      output: { has_open_questions: false, submit_failed: false },
    });
    await runner.send('p1', { type: 'PLAN_REVIEWED', approved: true });
    expect(await settle(host.runStage(call('REVIEWING_PLAN')))).toEqual({
      kind: 'done',
      output: { approved: true, kept_all: false },
    });
    expect(await conductorLost()).toEqual([]);
  });

  it('waits for the real play while it is still in the state of the node', async () => {
    await create();
    await runner.send('p1', { type: 'START' });
    const pending = host.runStage(call('PLANNING'));
    const seen = watch(pending);
    await clock.advance(POLL_MS * 5);
    expect(seen.value).toBeUndefined();
    await runner.send('p1', { type: 'PLAN_SUBMITTED', hasOpenQuestions: true });
    expect(await settle(pending)).toEqual({
      kind: 'done',
      output: { has_open_questions: true, submit_failed: false },
    });
  });

  it('waits at PLANNING while the real play has not started (NEED)', async () => {
    await create();
    const pending = host.runStage(call('PLANNING'));
    const seen = watch(pending);
    await clock.advance(POLL_MS * 3);
    expect(seen.value).toBeUndefined();
    await runner.send('p1', { type: 'START' });
    await runner.send('p1', { type: 'PLAN_SUBMITTED', hasOpenQuestions: false });
    expect(await settle(pending)).toMatchObject({ kind: 'done' });
  });

  it('answers the second visit of a node with the second way out of it', async () => {
    await create();
    await runner.send('p1', { type: 'START' });
    await runner.send('p1', { type: 'PLAN_SUBMITTED', hasOpenQuestions: false });
    await runner.send('p1', { type: 'PLAN_REVIEWED', approved: false, reason: 'again' });
    await runner.send('p1', { type: 'PLAN_SUBMITTED', hasOpenQuestions: true });
    // visit 1 of PLANNING went to REVIEWING_PLAN, visit 2 goes to CLARIFYING
    expect(await settle(host.runStage(call('PLANNING', { ordinal: 1 })))).toEqual({
      kind: 'done',
      output: { has_open_questions: false, submit_failed: false },
    });
    await settle(host.runStage(call('REVIEWING_PLAN', { ordinal: 1 })));
    expect(await settle(host.runStage(call('PLANNING', { ordinal: 2 })))).toEqual({
      kind: 'done',
      output: { has_open_questions: true, submit_failed: false },
    });
  });

  it('is cancelled when the real play was cancelled', async () => {
    await create();
    await runner.send('p1', { type: 'START' });
    await runner.send('p1', { type: 'CANCEL', reason: 'enough' });
    expect(await settle(host.runStage(call('PLANNING')))).toEqual({
      kind: 'cancelled',
      reason: 'play_cancelled',
    });
    expect(await conductorLost()).toEqual([]);
  });

  it('is cancelled, with no divergence, when the play ended and the node is after it', async () => {
    await create();
    await runner.send('p1', { type: 'START' });
    await runner.send('p1', { type: 'CANCEL' });
    // a node the real play never visited, asked after the end
    expect(await settle(host.runStage(call('SCRIPTING')))).toEqual({
      kind: 'cancelled',
      reason: 'play_ended',
    });
    expect(await conductorLost()).toEqual([]);
  });

  it('stops with the event conductor_lost when the real play is somewhere else', async () => {
    await create();
    await runner.send('p1', { type: 'START' });
    const result = await settle(host.runStage(call('REVIEWING_PLAN')));
    expect(result).toMatchObject({ kind: 'failed', reason: 'play_conductor_diverged' });
    expect(logger.warnings).toHaveLength(1);
    expect(logger.warnings[0]?.fields).toMatchObject({ playId: 'p1', actual: 'PLANNING' });
    const events = await conductorLost();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      scenarioId: 's1',
      playId: 'p1',
      payload: {
        conductor: 'conductor-p1',
        reason: 'diverged',
        node: 'reviewing_plan',
        expected: 'REVIEWING_PLAN',
        actual: 'PLANNING',
      },
    });
  });

  it('stops with the event when the conductor skipped a transition of the play', async () => {
    await create();
    await runner.send('p1', { type: 'START' });
    await runner.send('p1', { type: 'PLAN_SUBMITTED', hasOpenQuestions: false });
    await runner.send('p1', { type: 'PLAN_REVIEWED', approved: true });
    await runner.send('p1', { type: 'SCRIPT_VALIDATED', valid: true, demandIds: ['d1'] });
    await settle(host.runStage(call('PLANNING')));
    // the next transition in order is REVIEWING_PLAN's; the conductor asks for the one after
    const result = await settle(host.runStage(call('SCRIPTING')));
    expect(result).toMatchObject({ kind: 'failed', reason: 'play_conductor_diverged' });
    const events = await conductorLost();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({ reason: 'diverged', expected: 'SCRIPTING' });
  });

  it('is cancelled, and releases the timer, when the run is stopped while it waits', async () => {
    await create();
    await runner.send('p1', { type: 'START' });
    const controller = new AbortController();
    const pending = host.runStage(call('PLANNING', { signal: controller.signal }));
    await clock.advance(POLL_MS * 2);
    controller.abort();
    expect(await pending).toEqual({ kind: 'cancelled', reason: 'aborted' });
    expect(clock.pendingSleeps).toBe(0);
  });

  it('follows a play from the event of its creation when it is told (a warm start)', async () => {
    const record = await create();
    const created = (await store.events.readFrom(0, 10)).find(
      (event) => event.type === 'play.created',
    );
    expect(record.id).toBe('p1');
    host.expect('p1', created?.id ?? 0);
    await runner.send('p1', { type: 'START' });
    await runner.send('p1', { type: 'PLAN_SUBMITTED', hasOpenQuestions: false });
    expect(await settle(host.runStage(call('PLANNING')))).toMatchObject({ kind: 'done' });
  });

  it('rebuilds the transitions from the log when it was not told (after a restart)', async () => {
    await create();
    await runner.send('p1', { type: 'START' });
    await runner.send('p1', { type: 'PLAN_SUBMITTED', hasOpenQuestions: false });
    // a new host knows nothing: it reads the log from its start, and a visit that runs again after the
    // restart is the one it already answered
    const fresh = new ConductorHost({ store, clock, pollMs: () => POLL_MS, logger });
    expect(await settle(fresh.runStage(call('PLANNING', { resumed: true })))).toMatchObject({
      kind: 'done',
    });
    expect(await settle(fresh.runStage(call('PLANNING', { resumed: true })))).toMatchObject({
      kind: 'done',
    });
  });

  it('ignores the transitions of the other plays', async () => {
    await create('p1');
    await create('p2');
    await runner.send('p2', { type: 'START' });
    await runner.send('p2', { type: 'PLAN_SUBMITTED', hasOpenQuestions: false });
    await runner.send('p1', { type: 'START' });
    const pending = host.runStage(call('PLANNING'));
    const seen = watch(pending);
    await clock.advance(POLL_MS * 4);
    expect(seen.value).toBeUndefined();
    await runner.send('p1', { type: 'PLAN_SUBMITTED', hasOpenQuestions: true });
    expect(await settle(pending)).toMatchObject({ output: { has_open_questions: true } });
  });

  it('refuses a run that is not a conductor', async () => {
    expect(await host.runStage(call('PLANNING', { runId: 'run-9' }))).toMatchObject({
      kind: 'failed',
      reason: 'not_a_conductor',
    });
  });

  it('gives the context of the real play, and NotFound when there is none', async () => {
    await create();
    const context = await host.contextOf('conductor-p1');
    expect(context.playId).toBe('p1');
    await expect(host.contextOf('conductor-nope')).rejects.toBeInstanceOf(NotFound);
    await expect(host.contextOf('run-9')).rejects.toBeInstanceOf(NotFound);
  });
});

describe('the conductors of the new plays', () => {
  let clock: FakeClock;
  let store: InMemoryStore;
  let runner: PlayRunner;
  let logger: RecordingLogger;
  let record: PlayRecord;
  const expectation = vi.fn<(playId: string, createdEventId: number) => void>();

  beforeEach(async () => {
    clock = new FakeClock();
    store = new InMemoryStore({ clock });
    runner = new PlayRunner({ store, clock, effects: new NoEffects() });
    logger = new RecordingLogger();
    expectation.mockReset();
    record = await runner.create({
      playId: 'p1',
      scenarioId: 's1',
      need: 'build the thing',
      limits: limitsOf('moderate'),
    });
  });

  afterEach(async () => {
    await runner.close();
  });

  const conductors = (
    engine: 'play_runner' | 'workflow_runtime',
    start: ReturnType<typeof vi.fn>,
    definition: unknown = load(),
  ): PlayConductors =>
    new PlayConductors({
      host: { expect: expectation },
      runtime: { start } as never,
      library: {
        resolve: () => Promise.resolve(definition === null ? undefined : { definition }),
      } as never,
      store,
      engine: () => engine,
      logger,
    });

  const lost = async () =>
    (await store.events.readFrom(0, 1000)).filter(
      (event) => event.type === 'workflow.play.conductor_lost',
    );

  it('with play_runner (the default) follow nothing', async () => {
    const start = vi.fn();
    const follower = conductors('play_runner', start);
    follower.follow(record, 1);
    await follower.idle();
    expect(start).not.toHaveBeenCalled();
    expect(expectation).not.toHaveBeenCalled();
    expect(await lost()).toEqual([]);
  });

  it('with workflow_runtime start a run of the play-conductor for the play', async () => {
    const start = vi.fn().mockResolvedValue({ ok: true });
    const follower = conductors('workflow_runtime', start);
    follower.follow(record, 7);
    await follower.idle();
    expect(expectation).toHaveBeenCalledWith('p1', 7);
    expect(start).toHaveBeenCalledTimes(1);
    const request = start.mock.calls[0]?.[0] as {
      runId: string;
      scenarioId: string;
      need: string;
      inputs: unknown;
      definition: { id: string; version: string };
    };
    expect(request).toMatchObject({
      runId: 'conductor-p1',
      scenarioId: 's1',
      need: 'build the thing',
      inputs: { skip: [] },
      definition: { id: PLAY_CONDUCTOR_WORKFLOW_ID, version: load().version },
    });
    expect(await lost()).toEqual([]);
  });

  it('tell the event not_started when the engine refuses the run', async () => {
    const start = vi
      .fn()
      .mockResolvedValue({ ok: false, refusal: 'unknown_step', detail: 'no runner for plan' });
    const follower = conductors('workflow_runtime', start);
    follower.follow(record, 7);
    await follower.idle();
    const events = await lost();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      scenarioId: 's1',
      playId: 'p1',
      payload: { conductor: 'conductor-p1', reason: 'not_started' },
    });
    expect((events[0]?.payload as { detail?: string }).detail).toContain('unknown_step');
    expect(logger.warnings).toHaveLength(1);
  });

  it('tell the event not_started when starting throws, and never reject', async () => {
    const start = vi.fn().mockRejectedValue(new Error('boom'));
    const follower = conductors('workflow_runtime', start);
    follower.follow(record, 7);
    await expect(follower.idle()).resolves.toBeUndefined();
    const events = await lost();
    expect(events).toHaveLength(1);
    expect((events[0]?.payload as { detail?: string }).detail).toContain('boom');
  });

  it('tell the event not_started when the library has no active play', async () => {
    const start = vi.fn();
    const follower = conductors('workflow_runtime', start, null);
    follower.follow(record, 7);
    await follower.idle();
    expect(start).not.toHaveBeenCalled();
    expect(await lost()).toHaveLength(1);
  });
});
