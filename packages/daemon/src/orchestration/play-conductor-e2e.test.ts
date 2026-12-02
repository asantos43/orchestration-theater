// SPDX-License-Identifier: MPL-2.0
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  FakeClientAdapter,
  FakeClock,
  FakeCodeHost,
  InMemorySecretVault,
} from '@otheater/core/testing';
import { disposeTestGitIsolation } from '@otheater/sdk';
import {
  assertFakeAgentBuilt,
  waitFor,
  withPlayDaemon as withDaemon,
  type PlayFakes,
  type PlayHarness,
} from './e2e-fixture.js';
import { describeWithLauncher } from '../launcher-fixture.js';

/**
 * Phase 12, P20 (N338): a whole play with the fake agent while the generic engine follows it. With
 * `workflows.play.engine: workflow_runtime` each new play has a conductor, a run of the workflow
 * `play-conductor` that goes through the same nodes as the real play. The client is the compiled
 * `dist/cli.js` of the fake agent, so `pnpm build` comes first.
 */

beforeAll(assertFakeAgentBuilt);
afterAll(disposeTestGitIsolation);

/** The conductor reads the log every 1ms of the clock; the clock of the fixture is frozen, so it is moved. */
const ENGINE_ON = `
workflows:
  play:
    engine: workflow_runtime
  runtime:
    wait_event:
      poll: 1ms
`;

async function withConductor(
  extra: string,
  body: (harness: PlayHarness) => Promise<void>,
): Promise<void> {
  const clock = new FakeClock();
  const fakes: PlayFakes = {
    codeHost: new FakeCodeHost(),
    clock,
    vault: new InMemorySecretVault(),
    client: (launcher, command, env) =>
      new FakeClientAdapter({ launcher, baseEnv: {}, env, adapterVersion: '1.0.0', command }),
  };
  // 1ms of the fake clock per tick: enough for the poll of the conductor, too little for anything else.
  const ticker = setInterval(() => {
    void clock.advance(1);
  }, 20);
  try {
    await withDaemon(fakes, { extra }, body);
  } finally {
    clearInterval(ticker);
  }
}

async function openPlay(harness: PlayHarness, outcome: string): Promise<string> {
  const scenarioId = await harness.openChat();
  await harness.producer.send(scenarioId, `#ot-play write alpha and beta #outcome:${outcome}`);
  const play = await waitFor('the play to exist', async () =>
    (await harness.plays(scenarioId)).find((record) => record.flowId === 'play'),
  );
  return play.id;
}

/** The real path without the repeats of a stage that made progress inside itself. */
function distinct(path: readonly string[]): string[] {
  return path.filter((state, index) => state !== path[index - 1]);
}

/** The nodes of the conductor: the first one, then each `to` of a step that finished. */
async function conductorPath(harness: PlayHarness, conductor: string): Promise<string[]> {
  const events = await harness.eventsOf(conductor);
  const nodes = events
    .filter((event) => event.type === 'workflow.step.finished')
    .map((event) => (event.payload as { to: string }).to)
    .filter((to) => to !== 'done' && to !== 'cancelled' && to !== 'failed')
    .map((to) => to.toUpperCase());
  return ['PLANNING', ...nodes];
}

/** What the log says about the engine and the conductor, to read a failure without a debugger. */
async function logOf(harness: PlayHarness, conductor: string): Promise<string> {
  const all = await harness.daemon.store.events.readFrom(0, 100_000);
  return all
    .filter(
      (event) =>
        (event.type.startsWith('workflow.') && event.type !== 'workflow.library.changed') ||
        event.playId === conductor,
    )
    .map(
      (event) =>
        `${event.type} ${event.playId ?? ''} ${JSON.stringify(event.payload).slice(0, 300)}`,
    )
    .join('\n');
}

/** Waits for the end of the conductor; a timeout carries what the log says about it. */
async function conductorFinished(harness: PlayHarness, conductor: string) {
  try {
    return await waitFor('the conductor to finish', async () =>
      (await harness.eventsOf(conductor)).find((event) => event.type === 'workflow.run.finished'),
    );
  } catch (error) {
    throw new Error(`${String(error)}\n${await logOf(harness, conductor)}`, { cause: error });
  }
}

async function lostEvents(harness: PlayHarness): Promise<unknown[]> {
  return (await harness.daemon.store.events.readFrom(0, 100_000)).filter(
    (event) => event.type === 'workflow.play.conductor_lost',
  );
}

describeWithLauncher('the conductor of a play on the engine (P20)', { timeout: 120_000 }, () => {
  it('goes through the same nodes as the play and ends done, with no conductor_lost', async () => {
    await withConductor(ENGINE_ON, async (harness) => {
      const playId = await openPlay(harness, 'approved');
      const conductor = `conductor-${playId}`;
      await waitFor(
        'the play to be DONE',
        async () => (await harness.daemon.store.plays.get(playId))?.state === 'DONE',
      );
      const finished = await conductorFinished(harness, conductor);
      expect(finished.payload, await logOf(harness, conductor)).toMatchObject({ outcome: 'done' });

      const real = distinct(await harness.pathOf(playId));
      expect(real.at(-1)).toBe('DONE');
      expect(await conductorPath(harness, conductor)).toEqual(real.slice(0, -1));

      const row = await harness.daemon.store.plays.get(conductor);
      expect(row).toMatchObject({ flowId: 'play-conductor', state: 'done' });
      expect(row?.finishedAt).not.toBeNull();
      expect(await lostEvents(harness)).toEqual([]);
    });
  });

  it('follows a play that goes back (the critique rejects) and still ends done', async () => {
    await withConductor(ENGINE_ON, async (harness) => {
      const playId = await openPlay(harness, 'execution_failure');
      const conductor = `conductor-${playId}`;
      await waitFor(
        'the play to be DONE',
        async () => (await harness.daemon.store.plays.get(playId))?.state === 'DONE',
      );
      await conductorFinished(harness, conductor);
      const real = distinct(await harness.pathOf(playId));
      expect(real.filter((state) => state === 'EXECUTING').length).toBeGreaterThan(1);
      expect(await conductorPath(harness, conductor)).toEqual(real.slice(0, -1));
      expect(await lostEvents(harness)).toEqual([]);
    });
  });

  it('with play_runner (the default) starts no conductor', async () => {
    await withConductor('', async (harness) => {
      const playId = await openPlay(harness, 'approved');
      await waitFor(
        'the play to be DONE',
        async () => (await harness.daemon.store.plays.get(playId))?.state === 'DONE',
      );
      expect(await harness.daemon.store.plays.get(`conductor-${playId}`)).toBeUndefined();
      expect(await lostEvents(harness)).toEqual([]);
    });
  });
});
