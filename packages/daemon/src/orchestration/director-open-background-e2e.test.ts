// SPDX-License-Identifier: MPL-2.0
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  FakeClientAdapter,
  FakeClock,
  FakeCodeHost,
  InMemorySecretVault,
} from '@otheater/core/testing';
import type { Enforcement, Profile, RolePolicy } from '@otheater/core';
import { disposeTestGitIsolation } from '@otheater/sdk';
import type {
  ScenarioDirectorFailoverNotice,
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
 * Opening a scenario and the Director (issue #533). On Windows the client took longer than the 30 s
 * the HTTP client waits, so `openScenario` timed out for a scenario that already existed. With
 * `scenarios.open.director: background` (the default) the opening answers when the scenario exists
 * and the Director opens by itself; with `wait` it answers when the Director is open.
 */

beforeAll(assertFakeAgentBuilt);
afterAll(disposeTestGitIsolation);

/** A client that starts only when the test lets it: the Director that takes long to open. */
class GatedFake extends FakeClientAdapter {
  #release: () => void = () => undefined;
  readonly #gate = new Promise<void>((resolve) => {
    this.#release = resolve;
  });
  /** The launches that reached the gate. */
  reached = 0;
  /** Whether the test has let the client start. */
  released = false;

  open(): void {
    this.released = true;
    this.#release();
  }

  protected override async prepareProfile(profile: Profile, policy: RolePolicy): Promise<void> {
    this.reached += 1;
    await this.#gate;
    await super.prepareProfile(profile, policy);
  }
}

/** The answer of `openChat` or `late` when it did not come in time. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | 'late'> {
  return Promise.race([promise, sleep(ms).then(() => 'late' as const)]);
}

async function withGatedDaemon(
  openDirector: 'background' | 'wait',
  body: (harness: PlayHarness, client: GatedFake) => Promise<void>,
): Promise<void> {
  let gated: GatedFake | undefined;
  await withDaemon(
    {
      codeHost: new FakeCodeHost(),
      clock: new FakeClock(),
      vault: new InMemorySecretVault(),
      client: (launcher, command, env) => {
        gated = new GatedFake({
          launcher,
          baseEnv: {},
          env,
          adapterVersion: '1.0.0',
          command,
        });
        return gated;
      },
    },
    { openDirector },
    async (harness) => {
      if (gated === undefined) throw new Error('the gated client was not built');
      try {
        await body(harness, gated);
      } finally {
        // A daemon that stops with the client still held would wait for it.
        gated.open();
      }
    },
  );
}

async function failovers(
  harness: PlayHarness,
  scenarioId: string,
): Promise<ScenarioDirectorFailoverNotice[]> {
  const events = await harness.daemon.store.events.readFrom(0, 100_000);
  return events
    .filter((event) => event.scenarioId === scenarioId && event.type === 'scenario.system_message')
    .map((event) => event.payload as unknown as ScenarioSystemMessagePayload)
    .filter(
      (payload): payload is ScenarioDirectorFailoverNotice => payload.kind === 'director_failover',
    );
}

/** No layer for the two fields only the sandbox guarantees: with `refuse` the opening fails. */
const SHORT = {
  nativeTools: ['client'],
  nativeShell: ['client'],
  mcpServers: ['client'],
  mcpTools: ['client'],
  onAsk: ['client'],
  bypass: ['client'],
  writeScope: [],
  network: [],
} as unknown as Enforcement;

describeWithLauncher(
  'opening a scenario does not wait for the Director (issue #533)',
  { timeout: 120_000 },
  () => {
    it('background: answers while the Director is still opening, which then opens and answers', async () => {
      await withGatedDaemon('background', async (harness, client) => {
        const lastBefore = await harness.daemon.store.events.lastId();
        const opened = await within(
          harness.producer.openChat({ type: 'chat', name: 'talk' }),
          10_000,
        );
        // The answer came with the client still held: the opening did not wait for it.
        expect(opened).not.toBe('late');
        if (opened === 'late') return;
        expect(client.released).toBe(false);
        expect(opened.cursor).toBe(0);
        expect(opened.lastEventId).toBeGreaterThanOrEqual(lastBefore);
        const scenario = await harness.daemon.store.scenarios.get(opened.scenarioId);
        expect(scenario).toBeDefined();

        // The Director opens by itself once the client starts, and takes the message.
        await waitFor('the client to be asked to start', () =>
          Promise.resolve(client.reached > 0 ? true : undefined),
        );
        client.open();
        await harness.producer.send(opened.scenarioId, '#ot-chat hello');
        const replies = await waitFor('the reply of the Director', async () => {
          const polled = (await harness.producer.poll(opened.scenarioId, 0)).replies;
          return polled.length > 0 ? polled : undefined;
        });
        expect(replies.length).toBeGreaterThan(0);
        // Nothing of the opening reached the chat as a failure.
        expect(await failovers(harness, opened.scenarioId)).toEqual([]);
      });
    });

    it('wait: answers only when the Director is open (the behaviour before #533)', async () => {
      await withGatedDaemon('wait', async (harness, client) => {
        const pending = harness.producer.openChat({ type: 'chat', name: 'talk' });
        expect(await within(pending, 1500)).toBe('late');
        expect(client.reached).toBeGreaterThan(0);
        client.open();
        const opened = await pending;
        expect(opened.scenarioId).not.toBe('');
        // The Director that answered is the one that opened: it takes a message at once.
        await harness.producer.send(opened.scenarioId, '#ot-chat hello');
        const replies = await waitFor('the reply of the Director', async () => {
          const polled = (await harness.producer.poll(opened.scenarioId, 0)).replies;
          return polled.length > 0 ? polled : undefined;
        });
        expect(replies.length).toBeGreaterThan(0);
      });
    });

    it('background: a failure of the opening reaches the chat as an event, not as a rejection', async () => {
      await withDaemon(
        {
          codeHost: new FakeCodeHost(),
          clock: new FakeClock(),
          vault: new InMemorySecretVault(),
          client: (launcher, command, env) =>
            new FakeClientAdapter({
              launcher,
              baseEnv: {},
              env,
              adapterVersion: '1.0.0',
              command,
              enforcement: SHORT,
              unenforced: 'refuse',
            }),
        },
        { openDirector: 'background' },
        async (harness) => {
          const opened = await harness.producer.openChat({ type: 'chat', name: 'talk' });
          const notice = await waitFor('the unavailable notice', async () =>
            (await failovers(harness, opened.scenarioId)).find(
              (item) => item.outcome === 'unavailable',
            ),
          );
          expect(notice).toMatchObject({ cause: 'permission', fromExecutor: null });
          // One try, one notice: the background opening does not tell it twice.
          await sleep(1000);
          expect(
            (await failovers(harness, opened.scenarioId)).filter(
              (item) => item.outcome === 'unavailable',
            ),
          ).toHaveLength(1);
        },
      );
    });
  },
);
