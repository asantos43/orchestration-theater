// SPDX-License-Identifier: MPL-2.0
// Shared by the end-to-end tests of the ready workflows and of the acceptance of Phase 11b.
import { join } from 'node:path';
import type { JsonObject, WorkflowBindingRecord } from '@otheater/core';
import { FakeClock, FakeCodeHost, FakeIssueTracker, InMemoryStore } from '@otheater/core/testing';
import { expect, vi } from 'vitest';
import { parseConfig } from '../../config.js';
import { createSilentLogger } from '../../logger.js';
import type { PluginAggregator } from '../../plugins/aggregate.js';
import { composeWorkflows, type ComposedWorkflows } from '../compose.js';
import { tempFolder } from '../../bundles/bundles.test-support.js';
import { FakeAsk } from '../runtime.test-support.js';
import { FakeAgentRunPort } from '../steps/agent/agent.test-support.js';
import {
  FakePlayDeliveries,
  FakePlayRunPort,
  heldOutcome,
  heldWork,
} from '../steps/play/play.test-support.js';
import { FakePlugins, FakePullRequests } from '../triggers/triggers.test-support.js';
import { installReadyWorkflows } from './ready-workflows.js';

export const SCENARIO = 's1';
export const REPO = join('work', 's1');
const stoppers: ComposedWorkflows[] = [];

/** To be registered with `afterEach` by the test that makes rigs: stops the triggers and the runtimes. */
export async function stopRigs(): Promise<void> {
  await Promise.all(
    stoppers.splice(0).map(async (composed) => {
      await composed.triggers.stop();
      await composed.runtime.stop();
    }),
  );
}

export interface Rig {
  readonly clock: FakeClock;
  readonly store: InMemoryStore;
  readonly host: FakeCodeHost;
  readonly tracker: FakeIssueTracker;
  readonly pulls: FakePullRequests;
  readonly asks: FakeAsk;
  readonly plays: FakePlayRunPort;
  readonly deliveries: FakePlayDeliveries;
  readonly agents: FakeAgentRunPort;
  readonly composed: ComposedWorkflows;
}

export async function makeRig(workflowsYaml = ''): Promise<Rig> {
  const clock = new FakeClock();
  const store = new InMemoryStore({ clock });
  const host = new FakeCodeHost({ clock });
  const tracker = new FakeIssueTracker({ clock });
  const pulls = new FakePullRequests();
  const asks = new FakeAsk();
  const plays = new FakePlayRunPort();
  const deliveries = new FakePlayDeliveries();
  const agents = new FakeAgentRunPort();
  const config = parseConfig(
    `workflows:\n  triggers:\n    authors_list: [fake-user]\n${workflowsYaml}`,
  );
  const composed = composeWorkflows({
    config: () => config.workflows,
    store,
    clock,
    logger: createSilentLogger(),
    dataDir: await tempFolder('otready-'),
    aggregator: {} as PluginAggregator,
    plugins: new FakePlugins(),
    ask: asks.ask,
    codeHost: host,
    issueTracker: tracker,
    pullRequests: pulls,
  });
  stoppers.push(composed);
  composed.plays.bind(plays);
  composed.deliveries.bind(deliveries);
  composed.agents.bind(agents);
  await installReadyWorkflows(composed.library);
  await store.scenarios.create({
    id: SCENARIO,
    kind: 'project',
    flowId: 'play',
    name: SCENARIO,
    folder: REPO,
    baseBranch: 'main',
  });
  return { clock, store, host, tracker, pulls, asks, plays, deliveries, agents, composed };
}

/**
 * Binds a ready workflow to the scenario and lets a second go by, so what comes next is newer. A
 * binding has its own list of triggers (it does not inherit the definition's), so the test gives it
 * the ones the definition declares, as the Producer would when binding it.
 */
export async function bind(rig: Rig, workflowId: string): Promise<WorkflowBindingRecord> {
  const record = await rig.composed.library.active(workflowId);
  const definition = record?.definition as { triggers?: JsonObject[] } | undefined;
  const binding = await rig.composed.bindings.create({
    scenarioId: SCENARIO,
    workflowId,
    triggers: definition?.triggers ?? [],
    concurrency: 5,
  });
  await rig.clock.advance(1_000);
  return binding;
}

export async function events(rig: Rig, type: string): Promise<readonly Record<string, unknown>[]> {
  const all = await rig.store.events.readFrom(0, 10_000);
  return all.filter((event) => event.type === type).map((event) => event.payload);
}

export async function runs(rig: Rig) {
  return await rig.store.plays.list({ scenarioId: SCENARIO });
}

export async function theRun(rig: Rig) {
  const all = await runs(rig);
  expect(all).toHaveLength(1);
  const [run] = all;
  if (run === undefined) throw new Error('no run');
  return run;
}

export async function answer(rig: Rig, value: string): Promise<void> {
  await vi.waitFor(() => {
    expect(rig.asks.opened.length).toBe(1);
  });
  rig.asks.opened[0]?.answer(value);
}

/**
 * Waits for the play the run opened and ends it before the push, as the machine does with
 * `delivery: hold` (P10f-b): the work is left on a local branch, which `held` records, and the step
 * sees the end of the play on its next look.
 */
export async function holdPlay(
  rig: Rig,
  summary: string,
  base?: { readonly branch: string; readonly sha: string },
): Promise<string> {
  await vi.waitFor(() => {
    expect(rig.plays.opened).toHaveLength(1);
  });
  const playId = rig.plays.opened[0]?.playId ?? '';
  rig.deliveries.held.set(
    playId,
    heldWork(base === undefined ? {} : { base: base.branch, baseSha: base.sha }),
  );
  rig.plays.finishAll(heldOutcome({ summary }));
  await vi.waitFor(() => {
    expect(rig.clock.pendingSleeps).toBeGreaterThan(0);
  });
  await rig.clock.advance(2_000);
  return playId;
}

/** Waits until the run has asked its question (the approval node), without answering it. */
export async function answerNotYet(rig: Rig): Promise<void> {
  await vi.waitFor(() => {
    expect(rig.asks.opened.length).toBe(1);
  });
}
