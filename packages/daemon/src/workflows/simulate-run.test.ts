// SPDX-License-Identifier: MPL-2.0
import type { Clock, Store } from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { parseWorkflowYaml, PLAY_WORKFLOW } from '@otheater/workflows';
import { describe, expect, it } from 'vitest';
import { READY_WORKFLOWS } from './definitions/ready-workflows.js';
import {
  simulateWithFakeAgent,
  type FakeAgentSimulateOptions,
  type SimulationEnvironment,
} from './simulate-run.js';

/** An environment over memory; it keeps what it opened, to look at it and at the close afterwards. */
class TestEnvironment implements SimulationEnvironment {
  readonly opened: { store: Store; closed: boolean }[] = [];
  open(clock: Clock) {
    const entry = { store: new InMemoryStore({ clock }) as Store, closed: false };
    this.opened.push(entry);
    return Promise.resolve({
      store: entry.store,
      close: () => {
        entry.closed = true;
        return Promise.resolve();
      },
    });
  }
}

function ready(id: string): unknown {
  const found = READY_WORKFLOWS.find((workflow) => workflow.id === id);
  if (found === undefined) throw new Error(`no ready workflow ${id}`);
  const parsed = parseWorkflowYaml(found.yaml);
  if (!parsed.ok) throw new Error(`${id} does not parse`);
  return parsed.value;
}

function options(
  environment: SimulationEnvironment,
  extra: Partial<FakeAgentSimulateOptions> = {},
): FakeAgentSimulateOptions {
  return { maxSteps: 50, onLimit: 'truncate', environment, ...extra };
}

const kinds = (result: { recorded?: readonly { kind: string }[] }): string[] =>
  (result.recorded ?? []).map((effect) => effect.kind);

// P10f-b: the play stops before the push; the push comes after the approval (`push_play`).
const ISSUE_WRITES = ['play', 'push', 'pull_request', 'comment'];
const CI_FIX_WRITES = ['play', 'push', 'comment'];

// id, inputs, the nodes of the approved path, the index of the question, the target of the comment,
// what the comment says, the effects recorded and the ones recorded when the question is denied.
// The `agent` step (P10f-a) is the fake agent's.
describe.each([
  [
    'github-issues',
    { issue: 7 },
    ['read', 'triage', 'work', 'ask', 'push', 'reply'],
    3,
    'issue#7',
    'opened pull request #9001',
    ISSUE_WRITES,
    ['play'],
  ],
  [
    'pr-review',
    { pr: 3 },
    ['read', 'review', 'ask', 'post'],
    2,
    'pr#3',
    'Simulated answer of the critic at review.',
    ['comment'],
    [],
  ],
  [
    'ci-fix',
    { pr: 3 },
    ['log', 'fix', 'ask', 'push', 'reply'],
    2,
    'pr#3',
    'the branch of pull request #3',
    CI_FIX_WRITES,
    ['play'],
  ],
] as const)(
  'the ready workflow %s in fake_agent mode',
  (id, inputs, nodes, ask, target, says, writes, deniedWrites) => {
    it('runs the real engine with the question approved, and only records the writes', async () => {
      const environment = new TestEnvironment();
      const result = await simulateWithFakeAgent(ready(id), options(environment, { inputs }));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.mode).toBe('fake_agent');
      expect(result.status).toBe('done');
      expect(result.path.map((step) => step.node)).toEqual(nodes);
      expect(result.path.map((step) => step.ordinal)).toEqual(nodes.map(() => 1));
      // the question was answered by the policy, the readers and the comment ran the real code
      expect(result.path[ask]).toMatchObject({ source: 'policy', output: { approved: true } });
      expect(result.path[0]?.source).toBe('step');
      // the comment says what the (simulated) agent or play left, and it was recorded, not posted
      const comment = result.recorded?.find((effect) => effect.kind === 'comment');
      expect(comment).toMatchObject({ target, node: nodes.at(-1) });
      expect(JSON.stringify(comment?.detail.body)).toContain(says);
      expect(kinds(result)).toEqual(writes);
      // the events are the engine's, counted in the throwaway store
      expect(result.events?.['workflow.run.started']).toBe(1);
      expect(result.events?.['workflow.step.finished']).toBe(nodes.length);
      expect(result.events?.['workflow.run.finished']).toBe(1);
      // the store was closed after the run
      expect(environment.opened).toHaveLength(1);
      expect(environment.opened[0]?.closed).toBe(true);
    });

    it('ends cancelled when the questions are denied, and pushes and posts nothing', async () => {
      const environment = new TestEnvironment();
      const result = await simulateWithFakeAgent(
        ready(id),
        options(environment, { inputs, approvals: 'deny_all' }),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.status).toBe('cancelled');
      expect(result.path.map((step) => step.node)).toEqual(nodes.slice(0, ask + 1));
      expect(result.path[ask]).toMatchObject({
        source: 'policy',
        output: { approved: false },
        to: 'cancelled',
      });
      // a play that stopped before the push is the only thing a Deny leaves (P10f-b)
      expect(kinds(result)).toEqual(deniedWrites);
    });

    it('writes nothing to a store that is not its own, and the same call gives the same result', async () => {
      const real = new InMemoryStore({ clock: new FakeClock() });
      const before = await real.events.lastId();
      const environment = new TestEnvironment();
      const first = await simulateWithFakeAgent(ready(id), options(environment, { inputs }));
      const second = await simulateWithFakeAgent(ready(id), options(environment, { inputs }));
      expect(await real.events.lastId()).toBe(before);
      expect(environment.opened).toHaveLength(2);
      expect(environment.opened[0]?.store).not.toBe(real);
      expect(await environment.opened[0]?.store.events.lastId()).toBeGreaterThan(0);
      expect(second).toEqual(first);
    });
  },
);

describe('the play in fake_agent mode', () => {
  it('goes through every stage with the fake agent and delivers', async () => {
    const environment = new TestEnvironment();
    const result = await simulateWithFakeAgent(PLAY_WORKFLOW, options(environment));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe('done');
    expect(result.path.every((step) => step.source === 'fake_agent')).toBe(true);
    expect(result.path.at(-1)).toMatchObject({ step: 'deliver', to: 'done' });
    expect(kinds(result)).toEqual(['push']);
  });

  it('asks the Producer at await_producer: approved goes on to deliver, denied cancels', async () => {
    const forced = { outputs: { integrating: { ok: false } } };
    const approved = await simulateWithFakeAgent(
      PLAY_WORKFLOW,
      options(new TestEnvironment(), forced),
    );
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    expect(approved.path.find((step) => step.node === 'integrating')).toMatchObject({
      source: 'forced',
      to: 'awaiting_producer',
    });
    const awaited = approved.path.find((step) => step.step === 'await_producer');
    expect(awaited).toMatchObject({ source: 'policy', output: { choice: 'deliver' } });
    expect(approved.status).toBe('done');

    const denied = await simulateWithFakeAgent(
      PLAY_WORKFLOW,
      options(new TestEnvironment(), { ...forced, approvals: 'deny_all' }),
    );
    expect(denied.ok).toBe(true);
    if (!denied.ok) return;
    expect(denied.path.find((step) => step.step === 'await_producer')).toMatchObject({
      output: { choice: 'cancel' },
    });
    expect(denied.status).toBe('cancelled');
    expect(kinds(denied)).toEqual([]);
  });
});

describe('the approval after the work (P10f-b)', () => {
  it('github-issues: the work holds the push, which only happens after the question', async () => {
    const result = await simulateWithFakeAgent(
      ready('github-issues'),
      options(new TestEnvironment(), { inputs: { issue: 7 } }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.path.find((step) => step.node === 'work')).toMatchObject({
      source: 'step',
      output: { ended: 'done', held: true, delivered: false, pr_number: 0 },
    });
    expect(result.path.find((step) => step.node === 'push')).toMatchObject({
      source: 'step',
      output: { pushed: true, pr_number: 9001 },
    });
    // the order of the effects is the order of the nodes: the play, the question, the push
    expect(kinds(result)).toEqual(['play', 'push', 'pull_request', 'comment']);
  });

  it('ci-fix: the fix goes to the branch of the pull request itself, and opens no other', async () => {
    const result = await simulateWithFakeAgent(
      ready('ci-fix'),
      options(new TestEnvironment(), { inputs: { pr: 3 } }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.path.find((step) => step.node === 'push')).toMatchObject({
      output: { pushed: true, pr_number: 3, branch: 'simulated/pr-3' },
    });
    const push = result.recorded?.find((effect) => effect.kind === 'push');
    expect(push).toMatchObject({ target: 'simulated/pr-3' });
    expect(kinds(result)).not.toContain('pull_request');
  });

  it('a denied question leaves the held play where it is: no push, no pull request, no comment', async () => {
    const result = await simulateWithFakeAgent(
      ready('ci-fix'),
      options(new TestEnvironment(), { inputs: { pr: 3 }, approvals: 'deny_all' }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe('cancelled');
    expect(kinds(result)).toEqual(['play']);
  });
});

describe('a notice', () => {
  it('runs the real notify step over the throwaway store and writes the notice down', async () => {
    const definition = {
      id: 'tell',
      version: '1.0.0',
      engine: '>=1 <2',
      nodes: { tell: { step: 'notify', params: { message: 'hello' } } },
      edges: ['tell -> done'],
    };
    const environment = new TestEnvironment();
    const result = await simulateWithFakeAgent(definition, options(environment));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe('done');
    expect(result.recorded).toMatchObject([
      { kind: 'notify', target: 'tell', node: 'tell', detail: { message: 'hello' } },
    ]);
    expect(result.events?.['workflow.notified']).toBe(1);
  });
});

describe('what the caller can set', () => {
  it('follows an answer by node', async () => {
    const result = await simulateWithFakeAgent(
      ready('github-issues'),
      options(new TestEnvironment(), { inputs: { issue: 1 }, nodeAnswers: { ask: 'deny' } }),
    );
    expect(result.ok && result.status).toBe('cancelled');
  });

  it('uses an output the caller gave in place of running the node', async () => {
    const result = await simulateWithFakeAgent(
      ready('github-issues'),
      options(new TestEnvironment(), {
        inputs: { issue: 1 },
        outputs: { read: { state: 'closed' } },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.path.map((step) => step.node)).toEqual(['read']);
    expect(result.path[0]).toMatchObject({ source: 'forced', to: 'done' });
    expect(result.status).toBe('done');
  });

  it('fails a node the caller named', async () => {
    const result = await simulateWithFakeAgent(
      ready('github-issues'),
      options(new TestEnvironment(), { inputs: { issue: 1 }, fail: ['work'] }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe('failed');
    expect(result.path.at(-1)).toMatchObject({
      node: 'work',
      via: 'step_failed',
      source: 'forced',
      reason: 'simulated_failure',
    });
    expect(kinds(result)).toEqual([]);
  });

  it('stops at max_steps: truncated, or an error with on_limit fail', async () => {
    const cut = await simulateWithFakeAgent(
      ready('github-issues'),
      options(new TestEnvironment(), { inputs: { issue: 1 }, maxSteps: 2 }),
    );
    expect(cut.ok).toBe(true);
    if (!cut.ok) return;
    expect(cut.status).toBe('truncated');
    expect(cut.ended).toBe('work');
    expect(cut.path.map((step) => step.node)).toEqual(['read', 'triage']);
    const failed = await simulateWithFakeAgent(
      ready('github-issues'),
      options(new TestEnvironment(), { inputs: { issue: 1 }, maxSteps: 2, onLimit: 'fail' }),
    );
    expect(failed).toMatchObject({ ok: false, reason: 'step_limit' });
  });

  it('refuses what the dry walk refuses, and opens no store for it', async () => {
    const environment = new TestEnvironment();
    const bad = await simulateWithFakeAgent(
      ready('github-issues'),
      options(environment, { inputs: { issue: 1 }, fail: ['nope'] }),
    );
    expect(bad).toMatchObject({ ok: false, reason: 'invalid_outputs' });
    const missing = await simulateWithFakeAgent(ready('github-issues'), options(environment));
    expect(missing).toMatchObject({ ok: false, reason: 'invalid_inputs' });
    expect(environment.opened).toHaveLength(0);
  });
});
