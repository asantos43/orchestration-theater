// SPDX-License-Identifier: MPL-2.0
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  FakeClientAdapter,
  FakeClock,
  FakeCodeHost,
  FakeMemoryProbe,
  InMemorySecretVault,
} from '@otheater/core/testing';
import { disposeTestGitIsolation } from '@otheater/sdk';
import type {
  ScenarioDirectorAdmissionNotice,
  ScenarioSystemMessagePayload,
} from '@otheater/protocol';
import {
  assertFakeAgentBuilt,
  waitFor,
  withPlayDaemon as withDaemon,
  type PlayHarness,
} from './e2e-fixture.js';
import { describeWithLauncher } from '../launcher-fixture.js';

/**
 * The Director and the admission by RAM of the session pool (N417, issue #562). On Windows the
 * Director waited minutes for the free RAM to rise above `pool.admission.min_free_mb`, and the chat
 * said only "in a turn". With `pool.admission.director: admit` (the default) the Director opens at
 * once and the chat is told it opened with little free memory; with `wait` it waits, the chat is
 * told why and the state of the chat says the Director waits.
 */

beforeAll(assertFakeAgentBuilt);
afterAll(disposeTestGitIsolation);

/** The fake agent costs 512 MB (an unknown client): 1200 MB free less 1024 kept leaves too little. */
const LOW_RAM = 1200;
const MIN_FREE = 1024;

async function admissions(
  harness: PlayHarness,
  scenarioId: string,
): Promise<ScenarioDirectorAdmissionNotice[]> {
  return (await harness.daemon.store.events.readFrom(0, 100_000))
    .filter((event) => event.scenarioId === scenarioId && event.type === 'scenario.system_message')
    .map((event) => event.payload as ScenarioSystemMessagePayload)
    .filter(
      (payload): payload is ScenarioDirectorAdmissionNotice =>
        payload.kind === 'director_admission',
    );
}

async function withAdmission(
  director: 'admit' | 'wait',
  body: (harness: PlayHarness, memory: FakeMemoryProbe, clock: FakeClock) => Promise<void>,
): Promise<void> {
  const clock = new FakeClock();
  const memory = new FakeMemoryProbe(LOW_RAM);
  await withDaemon(
    {
      codeHost: new FakeCodeHost(),
      clock,
      vault: new InMemorySecretVault(),
      client: (launcher, command, env) =>
        new FakeClientAdapter({ launcher, baseEnv: {}, env, adapterVersion: '1.0.0', command }),
    },
    {
      openDirector: director === 'admit' ? 'wait' : 'background',
      ramAdmission: { memory, minFreeMb: MIN_FREE, director },
    },
    (harness) => body(harness, memory, clock),
  );
}

describeWithLauncher('the Director and the admission by RAM (N417, issue #562)', () => {
  it('opens the Director at once under director: admit, and tells the chat the RAM was low', async () => {
    await withAdmission('admit', async (harness) => {
      const scenarioId = await harness.openGenericChat('talk');
      const notices = await waitFor('the admitted notice', async () => {
        const found = await admissions(harness, scenarioId);
        return found.length > 0 ? found : undefined;
      });
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({
        outcome: 'admitted',
        lowRam: true,
        freeMb: LOW_RAM,
        neededMb: 512,
        minFreeMb: MIN_FREE,
        reason: null,
      });
      expect((await harness.producer.state(scenarioId)).waits).toEqual([]);
    });
  }, 60_000);

  it('holds the Director under director: wait, says why, and opens it when the RAM rises', async () => {
    await withAdmission('wait', async (harness, memory, clock) => {
      const scenarioId = await harness.openGenericChat('talk');
      const waiting = await waitFor('the waiting notice', async () =>
        (await admissions(harness, scenarioId)).find((item) => item.outcome === 'waiting'),
      );
      expect(waiting).toMatchObject({ reason: 'ram', freeMb: LOW_RAM, waitedMs: null });
      const [wait] = (await harness.producer.state(scenarioId)).waits;
      expect(wait).toMatchObject({ role: 'director', playId: null, on: [{ reason: 'ram' }] });

      memory.set(100_000);
      await clock.advance(5_000);
      const admitted = await waitFor('the admitted notice', async () =>
        (await admissions(harness, scenarioId)).find((item) => item.outcome === 'admitted'),
      );
      expect(admitted).toMatchObject({ lowRam: false, reason: null });
      await waitFor(
        'the wait to leave the state of the chat',
        async () => (await harness.producer.state(scenarioId)).waits.length === 0,
      );
    });
  }, 60_000);
});
