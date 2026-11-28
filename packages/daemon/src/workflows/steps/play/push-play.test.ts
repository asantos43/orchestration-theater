// SPDX-License-Identifier: MPL-2.0
import { Conflict, type EventEnvelope } from '@otheater/core';
import { FakeCodeHost, FakeIssueTracker } from '@otheater/core/testing';
import { buildDaemonEvent } from '@otheater/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  makeRuntime,
  makeWorld,
  publish,
  SCENARIO,
  type World,
} from '../../runtime.test-support.js';
import type { WorkflowRuntime } from '../../runtime.js';
import { DEFAULT_WORKFLOW_SECURITY, type WorkflowSecuritySettings } from '../../security-config.js';
import { CODE_HOST_STEP_RUNNERS, type CodeHostStepDeps } from '../codehost/index.js';
import { GENERIC_STEP_RUNNERS } from '../index.js';
import {
  deliveredPr,
  FakePlayDeliveries,
  FakePlayRunPort,
  heldOutcome,
  heldWork,
} from './play.test-support.js';
import { createLatePlayDeliveries, createPushPlayStep } from './push-play.js';
import { createRunPlayStep, playIdOfVisit } from './run-play.js';

const REPO = '/repo';
const stoppers: WorkflowRuntime[] = [];
afterEach(async () => {
  await Promise.all(stoppers.splice(0).map((runtime) => runtime.stop()));
});

interface Rig {
  readonly world: World;
  readonly tracker: FakeIssueTracker;
  readonly host: FakeCodeHost;
  readonly port: FakePlayRunPort;
  readonly deliveries: FakePlayDeliveries;
  readonly deps: CodeHostStepDeps;
}

function makeRig(security: Partial<WorkflowSecuritySettings> = {}): Rig {
  const world = makeWorld();
  const tracker = new FakeIssueTracker({ clock: world.clock });
  const host = new FakeCodeHost({ clock: world.clock });
  const deps: CodeHostStepDeps = {
    codeHost: host,
    issueTracker: tracker,
    repoOf: () => REPO,
    security: { ...DEFAULT_WORKFLOW_SECURITY, ...security },
  };
  const port = new FakePlayRunPort();
  port.autoFinish = heldOutcome();
  return { world, tracker, host, port, deliveries: new FakePlayDeliveries(), deps };
}

function runtimeOf(rig: Rig, options: { validatorApproval?: boolean } = {}): WorkflowRuntime {
  const runtime = makeRuntime(rig.world, {
    steps: [
      ...GENERIC_STEP_RUNNERS,
      ...CODE_HOST_STEP_RUNNERS,
      createRunPlayStep(rig.port),
      createPushPlayStep(rig.deliveries),
    ],
    codeHost: rig.deps,
    validate: options.validatorApproval === false ? { requireApproval: [] } : {},
  });
  stoppers.push(runtime);
  return runtime;
}

async function events(world: World, type: string): Promise<EventEnvelope[]> {
  const all = await world.store.events.readFrom(0, 10_000);
  return all.filter((event) => event.type === type);
}

async function finished(world: World, node: string): Promise<EventEnvelope['payload'] | undefined> {
  const all = await events(world, 'workflow.step.finished');
  return all.find((event) => event.payload.node === node)?.payload;
}

interface Definition {
  readonly id: string;
  readonly version: string;
}

function define(nodes: Record<string, unknown>, edges: string[], id = 'push-flow'): Definition {
  return {
    id,
    version: '1.0.0',
    engine: '>=1 <2',
    inputs: { issue: { type: 'number', required: false }, pr: { type: 'number', required: false } },
    nodes,
    edges,
  } as Definition;
}

/** work (held) -> ask -> push: the shape of github-issues and of ci-fix. */
function flow(target: 'pr' | 'pr_branch'): Definition {
  const prBranch = target === 'pr_branch';
  return define(
    {
      work: {
        step: 'run_play',
        params: prBranch
          ? { from: 'pr', delivery: 'hold', base: 'pr' }
          : { from: 'issue', delivery: 'hold' },
      },
      ask: { step: 'approval', params: { prompt: 'Push it?' } },
      push: { step: 'push_play', params: { play: 'work', target } },
    },
    [
      'work -> ask when output.held',
      'work -> done',
      'ask -> push when output.approved',
      'ask -> cancelled',
      'push -> done',
    ],
  );
}

/** The same without the approval: the validator refuses it unless it is told not to. */
function bareFlow(): Definition {
  return define(
    {
      work: { step: 'run_play', params: { from: 'issue', delivery: 'hold' } },
      push: { step: 'push_play', params: { play: 'work' } },
    },
    ['work -> push when output.held', 'work -> done', 'push -> done'],
    'bare-push',
  );
}

async function startRun(
  rig: Rig,
  runtime: WorkflowRuntime,
  definition: Definition,
  inputs: Record<string, unknown>,
  runId = 'run-1',
): Promise<boolean> {
  publish(rig.world, definition);
  const started = await runtime.start({ runId, scenarioId: SCENARIO, definition, inputs });
  return started.ok;
}

async function answer(rig: Rig, value: string, index = 0): Promise<void> {
  await vi.waitFor(() => {
    expect(rig.world.asks.opened.length).toBeGreaterThan(index);
  });
  rig.world.asks.opened[index]?.answer(value);
}

/** The play of a run holds a delivery: what `run_play` with `hold` left on the machine. */
function hold(rig: Rig, runId: string, work = heldWork()): string {
  const playId = playIdOfVisit(`${runId}:work:1`);
  rig.deliveries.held.set(playId, work);
  return playId;
}

/** A pull request whose head the play worked on, and what the held work says about it. */
async function seedPullRequest(rig: Rig): Promise<{ number: number; sha: string }> {
  rig.host.seedRemote(REPO, 'main');
  const sha = rig.host.seedRemote(REPO, 'fix-it');
  const pr = await rig.host.openPullRequest({
    repo: REPO,
    head: 'fix-it',
    base: 'main',
    title: 'Fix it',
    body: '',
  });
  return { number: pr.number, sha };
}

describe('push_play: target pr', () => {
  it('after the approval it pushes the play and opens its pull request, once', async () => {
    const rig = makeRig();
    const playId = hold(rig, 'run-1');
    rig.deliveries.deliverAnswer = deliveredPr(21);
    const issue = rig.tracker.seedIssue({ title: 'T' });
    const runtime = runtimeOf(rig);
    expect(await startRun(rig, runtime, flow('pr'), { issue: issue.number })).toBe(true);
    await answer(rig, 'Allow');
    await runtime.idle();
    expect(rig.deliveries.delivered).toEqual([playId]);
    expect(await finished(rig.world, 'push')).toMatchObject({ outcome: 'done' });
    const sent = await events(rig.world, 'workflow.push.completed');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.payload).toMatchObject({
      runId: 'run-1',
      node: 'push',
      target: 'pr',
      play: playId,
      branch: 'otheater/play-x',
      pr: 21,
    });
    expect(await events(rig.world, 'workflow.push.refused')).toHaveLength(0);
  });

  it('with a Deny nothing leaves the machine', async () => {
    const rig = makeRig();
    hold(rig, 'run-1');
    const issue = rig.tracker.seedIssue({ title: 'T' });
    const runtime = runtimeOf(rig);
    await startRun(rig, runtime, flow('pr'), { issue: issue.number });
    await answer(rig, 'Deny');
    await runtime.idle();
    expect(rig.deliveries.delivered).toHaveLength(0);
    expect(rig.deliveries.pushedTo).toHaveLength(0);
    expect(await events(rig.world, 'workflow.push.completed')).toHaveLength(0);
    expect(await finished(rig.world, 'push')).toBeUndefined();
  });

  it('the validator refuses a push_play with no approval before it', async () => {
    const rig = makeRig();
    const runtime = runtimeOf(rig);
    expect(await startRun(rig, runtime, bareFlow(), { issue: 1 })).toBe(false);
    expect(rig.deliveries.delivered).toHaveLength(0);
  });

  it('the runtime refuses it again when the validator was told to let it pass', async () => {
    const rig = makeRig();
    hold(rig, 'run-1');
    const issue = rig.tracker.seedIssue({ title: 'T' });
    const runtime = runtimeOf(rig, { validatorApproval: false });
    expect(await startRun(rig, runtime, bareFlow(), { issue: issue.number })).toBe(true);
    await runtime.idle();
    expect(rig.deliveries.delivered).toHaveLength(0);
    expect(await finished(rig.world, 'push')).toMatchObject({
      outcome: 'failed',
      reason: 'approval_required',
    });
    expect((await events(rig.world, 'workflow.write.refused'))[0]?.payload).toMatchObject({
      node: 'push',
      write: 'push',
      reason: 'approval_missing',
    });
  });

  it('a play that held nothing is refused as nothing_held, with an event', async () => {
    const rig = makeRig();
    const issue = rig.tracker.seedIssue({ title: 'T' });
    const runtime = runtimeOf(rig);
    await startRun(rig, runtime, flow('pr'), { issue: issue.number });
    await answer(rig, 'Allow');
    await runtime.idle();
    expect(rig.deliveries.delivered).toHaveLength(0);
    expect(await finished(rig.world, 'push')).toMatchObject({
      outcome: 'failed',
      reason: 'nothing_held',
    });
    expect((await events(rig.world, 'workflow.push.refused'))[0]?.payload).toMatchObject({
      target: 'pr',
      reason: 'nothing_held',
    });
  });

  it('an ambiguous delivery is a failed step, not a second push', async () => {
    const rig = makeRig();
    hold(rig, 'run-1');
    rig.deliveries.deliverAnswer = {
      kind: 'ambiguous',
      step: 'push',
      key: 'k',
      reason: 'the push may have gone',
    };
    const issue = rig.tracker.seedIssue({ title: 'T' });
    const runtime = runtimeOf(rig);
    await startRun(rig, runtime, flow('pr'), { issue: issue.number });
    await answer(rig, 'Allow');
    await runtime.idle();
    expect(rig.deliveries.delivered).toHaveLength(1);
    expect(await finished(rig.world, 'push')).toMatchObject({
      outcome: 'failed',
      reason: 'push_ambiguous',
    });
  });

  it('a code host that is not there is code_host_unavailable', async () => {
    const rig = makeRig();
    hold(rig, 'run-1');
    rig.deliveries.deliverAnswer = { kind: 'no_code_host' };
    const issue = rig.tracker.seedIssue({ title: 'T' });
    const runtime = runtimeOf(rig);
    await startRun(rig, runtime, flow('pr'), { issue: issue.number });
    await answer(rig, 'Allow');
    await runtime.idle();
    expect(await finished(rig.world, 'push')).toMatchObject({
      outcome: 'failed',
      reason: 'code_host_unavailable',
    });
  });
});

describe('push_play: target pr_branch', () => {
  const HELD = { head: 'b'.repeat(40), base: 'fix-it', changes: '' };

  it('pushes the fix to the branch of the pull request and opens nothing', async () => {
    const rig = makeRig();
    const pr = await seedPullRequest(rig);
    rig.port.autoFinish = heldOutcome({ held: HELD });
    const playId = hold(rig, 'run-1', heldWork({ base: 'fix-it', baseSha: pr.sha }));
    const runtime = runtimeOf(rig);
    expect(await startRun(rig, runtime, flow('pr_branch'), { pr: pr.number })).toBe(true);
    await answer(rig, 'Allow');
    await runtime.idle();
    expect(rig.deliveries.pushedTo).toEqual([{ playId, remoteBranch: 'fix-it' }]);
    expect(rig.deliveries.delivered).toHaveLength(0);
    expect(await finished(rig.world, 'push')).toMatchObject({ outcome: 'done' });
    const sent = await events(rig.world, 'workflow.push.completed');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.payload).toMatchObject({
      target: 'pr_branch',
      branch: 'fix-it',
      pr: pr.number,
      attempt: 1,
    });
  });

  it('a pull request that moved since the play began is refused as pr_moved, nothing pushed', async () => {
    const rig = makeRig();
    const pr = await seedPullRequest(rig);
    rig.port.autoFinish = heldOutcome({ held: HELD });
    hold(rig, 'run-1', heldWork({ base: 'fix-it', baseSha: 'e'.repeat(40) }));
    const runtime = runtimeOf(rig);
    await startRun(rig, runtime, flow('pr_branch'), { pr: pr.number });
    await answer(rig, 'Allow');
    await runtime.idle();
    expect(rig.deliveries.pushedTo).toHaveLength(0);
    expect(await finished(rig.world, 'push')).toMatchObject({
      outcome: 'failed',
      reason: 'pr_moved',
    });
    expect((await events(rig.world, 'workflow.push.refused'))[0]?.payload).toMatchObject({
      target: 'pr_branch',
      reason: 'pr_moved',
      pr: pr.number,
    });
  });

  it('a pull request that is no longer open is refused as pr_not_open', async () => {
    const rig = makeRig();
    const pr = await seedPullRequest(rig);
    rig.port.autoFinish = heldOutcome({ held: HELD });
    hold(rig, 'run-1', heldWork({ base: 'fix-it', baseSha: pr.sha }));
    const runtime = runtimeOf(rig);
    await startRun(rig, runtime, flow('pr_branch'), { pr: pr.number });
    await answer(rig, 'Allow');
    rig.host.setPullRequestState(pr.number, 'closed');
    await runtime.idle();
    expect(rig.deliveries.pushedTo).toHaveLength(0);
    expect(await finished(rig.world, 'push')).toMatchObject({
      outcome: 'failed',
      reason: 'pr_not_open',
    });
  });

  it('a branch that cannot be fast-forwarded is pr_moved: it is never forced', async () => {
    const rig = makeRig();
    const pr = await seedPullRequest(rig);
    rig.port.autoFinish = heldOutcome({ held: HELD });
    hold(rig, 'run-1', heldWork({ base: 'fix-it', baseSha: pr.sha }));
    rig.deliveries.pushAnswer = new Conflict('not a fast-forward');
    const runtime = runtimeOf(rig);
    await startRun(rig, runtime, flow('pr_branch'), { pr: pr.number });
    await answer(rig, 'Allow');
    await runtime.idle();
    expect(rig.deliveries.pushedTo).toHaveLength(1);
    expect(await finished(rig.world, 'push')).toMatchObject({
      outcome: 'failed',
      reason: 'pr_moved',
    });
    expect(await events(rig.world, 'workflow.push.completed')).toHaveLength(0);
  });

  it('a code host that cannot push to another name is push_unsupported', async () => {
    const rig = makeRig();
    const pr = await seedPullRequest(rig);
    rig.port.autoFinish = heldOutcome({ held: HELD });
    hold(rig, 'run-1', heldWork({ base: 'fix-it', baseSha: pr.sha }));
    rig.deliveries.pushAnswer = { kind: 'unsupported' };
    const runtime = runtimeOf(rig);
    await startRun(rig, runtime, flow('pr_branch'), { pr: pr.number });
    await answer(rig, 'Allow');
    await runtime.idle();
    expect(await finished(rig.world, 'push')).toMatchObject({
      outcome: 'failed',
      reason: 'push_unsupported',
    });
    expect((await events(rig.world, 'workflow.push.refused'))[0]?.payload).toMatchObject({
      reason: 'push_unsupported',
    });
  });

  it('the cap of pr_branch_max_attempts: past it the next push is attempts_exhausted', async () => {
    const rig = makeRig({ prBranchMaxAttempts: 1 });
    const pr = await seedPullRequest(rig);
    rig.port.autoFinish = heldOutcome({ held: HELD });
    hold(rig, 'run-1', heldWork({ base: 'fix-it', baseSha: pr.sha }));
    hold(rig, 'run-2', heldWork({ base: 'fix-it', baseSha: pr.sha }));
    const runtime = runtimeOf(rig);
    await startRun(rig, runtime, flow('pr_branch'), { pr: pr.number }, 'run-1');
    await answer(rig, 'Allow', 0);
    await runtime.idle();
    expect(await events(rig.world, 'workflow.push.completed')).toHaveLength(1);

    await startRun(rig, runtime, flow('pr_branch'), { pr: pr.number }, 'run-2');
    await answer(rig, 'Allow', 1);
    await runtime.idle();
    expect(rig.deliveries.pushedTo).toHaveLength(1);
    const refused = await events(rig.world, 'workflow.push.refused');
    expect(refused).toHaveLength(1);
    expect(refused[0]?.payload).toMatchObject({
      runId: 'run-2',
      reason: 'attempts_exhausted',
      pr: pr.number,
    });
  });
});

describe('push_play: pr_branch, the remote and the scenario', () => {
  const HELD = { head: 'b'.repeat(40), base: 'fix-it', changes: '' };

  it('a branch of the remote that is not the head of the pull request is pr_head_elsewhere', async () => {
    const rig = makeRig();
    const pr = await seedPullRequest(rig);
    rig.port.autoFinish = heldOutcome({ held: HELD });
    hold(rig, 'run-1', heldWork({ base: 'fix-it', baseSha: pr.sha }));
    // A pull request from a fork: the remote of the checkout has no branch of that name.
    vi.spyOn(rig.host, 'remoteRef').mockResolvedValue(undefined);
    const runtime = runtimeOf(rig);
    await startRun(rig, runtime, flow('pr_branch'), { pr: pr.number });
    await answer(rig, 'Allow');
    await runtime.idle();
    expect(rig.deliveries.pushedTo).toHaveLength(0);
    expect(await finished(rig.world, 'push')).toMatchObject({
      outcome: 'failed',
      reason: 'pr_head_elsewhere',
    });
    expect((await events(rig.world, 'workflow.push.refused'))[0]?.payload).toMatchObject({
      target: 'pr_branch',
      reason: 'pr_head_elsewhere',
      pr: pr.number,
    });
  });

  it('the cap counts the pushes of this scenario only: the same number elsewhere does not', async () => {
    const rig = makeRig({ prBranchMaxAttempts: 1 });
    const pr = await seedPullRequest(rig);
    await rig.world.store.events.append({
      ...buildDaemonEvent('workflow.push.completed', {
        runId: 'other-run',
        node: 'push',
        target: 'pr_branch',
        play: 'other-play',
        branch: 'fix-it',
        sha: 'c'.repeat(40),
        pr: pr.number,
        attempt: 1,
      }),
      scenarioId: 'another-scenario',
      playId: 'other-run',
    });
    rig.port.autoFinish = heldOutcome({ held: HELD });
    hold(rig, 'run-1', heldWork({ base: 'fix-it', baseSha: pr.sha }));
    const runtime = runtimeOf(rig);
    await startRun(rig, runtime, flow('pr_branch'), { pr: pr.number });
    await answer(rig, 'Allow');
    await runtime.idle();
    expect(rig.deliveries.pushedTo).toHaveLength(1);
    expect(await finished(rig.world, 'push')).toMatchObject({ outcome: 'done' });
  });
});

describe('the late port of the deliveries', () => {
  it('fails before the orchestration is bound and delegates after', async () => {
    const late = createLatePlayDeliveries();
    await expect(late.deliveries.heldOf('p')).rejects.toThrow(/no orchestration/);
    const real = new FakePlayDeliveries();
    real.held.set('p', heldWork());
    late.bind(real);
    expect((await late.deliveries.heldOf('p'))?.held.branch).toBe('otheater/play-x');
    await late.deliveries.deliverHeld('p');
    await late.deliveries.pushHeldTo('p', 'fix-it');
    expect(real.delivered).toEqual(['p']);
    expect(real.pushedTo).toEqual([{ playId: 'p', remoteBranch: 'fix-it' }]);
  });
});
