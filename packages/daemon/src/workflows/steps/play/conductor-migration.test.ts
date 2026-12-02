// SPDX-License-Identifier: MPL-2.0
import type { EventEnvelope } from '@otheater/core';
import { FakeClock, FakeCodeHost, FakeIssueTracker, InMemoryStore } from '@otheater/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { removeTempFolders, tempFolder } from '../../../bundles/bundles.test-support.js';
import { parseConfig } from '../../../config.js';
import { createSilentLogger } from '../../../logger.js';
import type { PlayEffects } from '../../../pipeline/effects.js';
import { limitsOf } from '../../../pipeline/model-fixture.js';
import { PlayRunner } from '../../../pipeline/runner.js';
import type { PluginAggregator } from '../../../plugins/aggregate.js';
import { composeWorkflows, type ComposedWorkflows } from '../../compose.js';
import { load, play21Text } from '../../play-migration.test-support.js';
import { FakeAsk } from '../../runtime.test-support.js';
import { FakePlugins } from '../../triggers/triggers.test-support.js';
import { conductorRunIdOf } from './conductor.js';

/**
 * Phase 12, P20 (N338): a play that runs on the engine migrates between versions of the `play` for
 * real. The real pieces: `composeWorkflows` (library, runtime, conductors, the real host), a real
 * `PlayRunner` that drives the play, and the version 2.1.0 of the fixture activated while the
 * conductor is in flight, under `running_on_change: migrate_at_safe_point` (N295).
 */

class NoEffects implements PlayEffects {
  dispatch(): Promise<void> {
    return Promise.resolve();
  }
}

const SCENARIO = 's1';

const YAML = `workflows:
  running_on_change: migrate_at_safe_point
  play:
    engine: workflow_runtime
  runtime:
    wait_event:
      poll: 10ms
`;

describe('a play on the engine, when a new version of the play is activated', () => {
  let clock: FakeClock;
  let store: InMemoryStore;
  let composed: ComposedWorkflows;
  let runner: PlayRunner;

  beforeEach(async () => {
    clock = new FakeClock();
    store = new InMemoryStore({ clock });
    const config = parseConfig(YAML);
    composed = composeWorkflows({
      config: () => config.workflows,
      store,
      clock,
      logger: createSilentLogger(),
      dataDir: await tempFolder('otconductor-'),
      aggregator: {} as PluginAggregator,
      plugins: new FakePlugins(),
      ask: new FakeAsk().ask,
      codeHost: new FakeCodeHost({ clock }),
      issueTracker: new FakeIssueTracker({ clock }),
      onBudgetExhausted: () => undefined,
    });
    await store.scenarios.create({
      id: SCENARIO,
      kind: 'project',
      flowId: 'play',
      name: SCENARIO,
      folder: 'work/s1',
      baseBranch: 'main',
    });
    // The `play` that carries 2.0.0 here is the one of the fixtures (input `skip`), the base the
    // fixture 2.1.0 migrates from; the one the daemon installs declares other inputs.
    await composed.library.install(load(), { source: 'user', activate: true });
    runner = new PlayRunner({ store, clock, effects: new NoEffects() });
    runner.onCreated((play, createdEventId) => {
      composed.conductors.follow(play, createdEventId);
    });
  });

  afterEach(async () => {
    await runner.close();
    await composed.triggers.stop();
    await composed.runtime.stop();
    await removeTempFolders();
  });

  /** Moves the clock, a lap at a time, until `check` holds (the conductor reads the log on a poll). */
  const until = async (what: string, check: () => Promise<boolean>): Promise<void> => {
    for (let lap = 0; lap < 500; lap += 1) {
      if (await check()) return;
      await clock.advance(10);
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
    }
    throw new Error(`Timed out waiting for ${what}\n${await diagnosis()}`);
  };

  /** What the log and the store say, to read a timeout without a debugger. */
  const diagnosis = async (): Promise<string> => {
    const rows = (await store.events.readFrom(0, 100_000)).map(
      (event) =>
        `${event.type} ${event.playId ?? ''} ${JSON.stringify(event.payload).slice(0, 300)}`,
    );
    const plays = await store.plays.list({});
    return [
      `plays: ${plays.map((row) => `${row.id}/${row.flowId}/${row.state}`).join(', ')}`,
      ...rows,
    ].join('\n');
  };

  const eventsOf = async (type: string, runId: string): Promise<EventEnvelope[]> =>
    (await store.events.readFrom(0, 100_000)).filter(
      (event) => event.type === type && event.playId === runId,
    );

  const versionOf = async (runId: string): Promise<string | undefined> => {
    const row = await store.plays.get(runId);
    return (row?.snapshot as { workflow?: { version?: string } } | null | undefined)?.workflow
      ?.version;
  };

  it('moves the conductor to 2.1.0 at a safe point and goes on, in the new version', async () => {
    await runner.create({
      playId: 'p1',
      scenarioId: SCENARIO,
      need: 'build the thing',
      limits: limitsOf('moderate'),
    });
    const conductor = conductorRunIdOf('p1');
    await until('the conductor to start', async () => (await versionOf(conductor)) === '2.0.0');
    expect((await store.plays.get(conductor))?.flowId).toBe('play-conductor');

    // 2.1.0 is activated while the conductor is in flight at PLANNING: the migration waits for the
    // end of the visit
    await composed.library.install(load(play21Text()), { source: 'user', activate: true });
    expect((await composed.library.active('play'))?.version).toBe('2.1.0');
    expect(await versionOf(conductor)).toBe('2.0.0');
    expect(await eventsOf('workflow.migrated', conductor)).toEqual([]);

    // the real play leaves PLANNING: the visit ends and the migration is applied between the nodes
    await runner.send('p1', { type: 'START' });
    await runner.send('p1', { type: 'PLAN_SUBMITTED', hasOpenQuestions: false });
    await until('the migration', async () => (await versionOf(conductor)) === '2.1.0');
    const migrated = await eventsOf('workflow.migrated', conductor);
    expect(migrated).toHaveLength(1);
    expect(migrated[0]?.payload).toMatchObject({
      from: { id: 'play-conductor', version: '2.0.0' },
      to: { id: 'play-conductor', version: '2.1.0' },
    });
    const { fromState, toState } = migrated[0]?.payload as { fromState: string; toState: string };
    expect(toState).toBe(fromState);

    // the run goes on in 2.1.0: the next node answers with what the real play does next
    await runner.send('p1', { type: 'PLAN_REVIEWED', approved: true });
    await until('the next node', async () =>
      (await eventsOf('workflow.step.finished', conductor)).some(
        (event) => (event.payload as { node?: string }).node === 'reviewing_plan',
      ),
    );
    expect(await versionOf(conductor)).toBe('2.1.0');

    // and it ends with the real play
    await runner.send('p1', { type: 'CANCEL', reason: 'enough' });
    await until('the conductor to end', async () =>
      Boolean((await store.plays.get(conductor))?.finishedAt),
    );
    const finished = await eventsOf('workflow.run.finished', conductor);
    expect(finished[0]?.payload).toMatchObject({ outcome: 'cancelled' });
    expect(await versionOf(conductor)).toBe('2.1.0');
    const lost = (await store.events.readFrom(0, 100_000)).filter(
      (event) => event.type === 'workflow.play.conductor_lost',
    );
    expect(lost).toEqual([]);
  });

  it('with play_runner (the default) a new version moves nothing, and no conductor exists', async () => {
    const config = parseConfig('workflows:\n  running_on_change: migrate_at_safe_point\n');
    const other = composeWorkflows({
      config: () => config.workflows,
      store,
      clock,
      logger: createSilentLogger(),
      dataDir: await tempFolder('otconductor-'),
      aggregator: {} as PluginAggregator,
      plugins: new FakePlugins(),
      ask: new FakeAsk().ask,
      codeHost: new FakeCodeHost({ clock }),
      issueTracker: new FakeIssueTracker({ clock }),
      onBudgetExhausted: () => undefined,
    });
    try {
      const quiet = new PlayRunner({ store, clock, effects: new NoEffects() });
      quiet.onCreated((play, createdEventId) => {
        other.conductors.follow(play, createdEventId);
      });
      await quiet.create({
        playId: 'p2',
        scenarioId: SCENARIO,
        need: 'build the thing',
        limits: limitsOf('moderate'),
      });
      await other.conductors.idle();
      expect(await store.plays.get(conductorRunIdOf('p2'))).toBeUndefined();
      await quiet.close();
    } finally {
      await other.triggers.stop();
      await other.runtime.stop();
    }
  });
});
