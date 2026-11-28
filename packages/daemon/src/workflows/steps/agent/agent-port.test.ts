// SPDX-License-Identifier: MPL-2.0
import { OFFICIAL_TOOLS } from '@otheater/core';
import { FakeClock, InMemoryPromptSource, InMemoryStore } from '@otheater/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { parseConfig } from '../../../config.js';
import type { AttemptOutcome } from '../../../execution/attempt-runner.js';
import type { AgentRunRequest } from './agent.js';
import {
  agentDecisionId,
  createAgentRunPort,
  directorAgentPrompt,
  executorAgentPrompt,
  type AgentPortDeps,
} from './agent-port.js';

const SCENARIO = 's1';

function request(patch: Partial<AgentRunRequest> = {}): AgentRunRequest {
  return {
    runId: 'run-1',
    scenarioId: SCENARIO,
    node: 'triage',
    role: 'director',
    key: 'run-1:triage:1',
    attempt: 1,
    prompt: 'Decide.',
    fields: { summary: 'string' },
    ...patch,
  };
}

interface Rig {
  readonly store: InMemoryStore;
  readonly deps: AgentPortDeps;
  readonly submitted: string[];
  readonly ensured: string[];
  readonly removed: string[];
  readonly cancelledAttempts: string[];
  readonly runs: Parameters<AgentPortDeps['runner']['run']>[0][];
  /** What the fake runner does when the Executor runs. */
  behave: (attemptId: string) => Promise<Partial<AttemptOutcome>>;
  /** What the selection gives. */
  selection: { kind: 'selected' } | { kind: 'unavailable'; reason: string };
}

async function makeRig(): Promise<Rig> {
  const clock = new FakeClock();
  const store = new InMemoryStore({ clock });
  await store.scenarios.create({
    id: SCENARIO,
    kind: 'project',
    flowId: 'play',
    name: SCENARIO,
    folder: '/work/s1',
    baseBranch: 'main',
  });
  const rig: Rig = {
    store,
    submitted: [],
    ensured: [],
    removed: [],
    cancelledAttempts: [],
    runs: [],
    behave: () => Promise.resolve({}),
    selection: { kind: 'selected' },
    deps: undefined as unknown as AgentPortDeps,
  };
  const deps: AgentPortDeps = {
    store,
    vcs: {
      removeWorktree: (path) => {
        rig.removed.push(path);
        return Promise.resolve();
      },
    },
    runner: {
      run: async (spec) => {
        rig.runs.push(spec);
        const attemptId = `${spec.playId}/${spec.demandId}/${String(spec.attempt)}`;
        const patch = await rig.behave(attemptId);
        return {
          attemptId,
          state: 'completed',
          cause: undefined,
          worktree: '/tmp/wt',
          branch: 'b',
          ...patch,
        } as AttemptOutcome;
      },
      cancelAttempt: (attemptId) => {
        rig.cancelledAttempts.push(attemptId);
        return Promise.resolve({ attemptId, state: 'cancelled' } as AttemptOutcome);
      },
    },
    registries: { tools: { list: () => OFFICIAL_TOOLS } } as unknown as AgentPortDeps['registries'],
    prompts: new InMemoryPromptSource({ critic: 'You review.', director: 'You direct.' }),
    config: parseConfig(''),
    selection: {
      once: () =>
        Promise.resolve(
          rig.selection.kind === 'selected'
            ? { kind: 'selected', profile: 'p', settings: {} }
            : rig.selection,
        ),
    } as unknown as AgentPortDeps['selection'],
    directors: {
      ensure: (id) => {
        rig.ensured.push(id);
        return Promise.resolve(undefined as never);
      },
    },
    dispatcher: {
      submit: (input) => {
        rig.submitted.push(input.text);
        return Promise.resolve(undefined as never);
      },
    },
    pollMs: 5,
  };
  return Object.assign(rig, { deps });
}

/** What the runner leaves in the log when the Executor calls `submit`. */
async function submit(rig: Rig, attemptId: string, result: unknown): Promise<void> {
  await rig.store.events.append({
    type: 'attempt.submitted',
    schemaVersion: 1,
    payload: { tool: 'submit', role: 'critic', attemptId, output: { result }, calls: 1 },
  } as never);
}

describe('the agent port: the Director', () => {
  it('makes a decision of the kind workflow.agent, tells the Director and gives back what it decided', async () => {
    const rig = await makeRig();
    const port = createAgentRunPort(rig.deps);
    const running = port.run(request(), new AbortController().signal);
    const id = agentDecisionId(SCENARIO, 'run-1:triage:1', 1);
    await vi.waitFor(async () => {
      expect(await rig.store.decisions.get(id)).toBeDefined();
    });
    const decision = await rig.store.decisions.get(id);
    expect(decision).toMatchObject({
      kind: 'workflow.agent',
      playId: null,
      input: { runId: 'run-1', node: 'triage', prompt: 'Decide.', fields: { summary: 'string' } },
    });
    expect(rig.ensured).toEqual([SCENARIO]);
    await vi.waitFor(() => {
      expect(rig.submitted).toHaveLength(1);
    });
    expect(rig.submitted[0]).toBe(directorAgentPrompt(request(), id));
    expect(rig.submitted[0]).toContain(id);
    await rig.store.decisions.decide(id, { answer: { summary: 'ok' }, decidedBy: 'director' });
    expect(await running).toEqual({ kind: 'answer', value: { summary: 'ok' } });
  });

  it('a restart finds the decision that is there and does not tell the Director again', async () => {
    const rig = await makeRig();
    const id = agentDecisionId(SCENARIO, 'run-1:triage:1', 1);
    await rig.store.decisions.create({
      id,
      scenarioId: SCENARIO,
      kind: 'workflow.agent',
      input: { runId: 'run-1', node: 'triage', prompt: 'Decide.', fields: {} },
    });
    await rig.store.decisions.decide(id, {
      answer: { summary: 'done before' },
      decidedBy: 'director',
    });
    const port = createAgentRunPort(rig.deps);
    expect(await port.run(request(), new AbortController().signal)).toEqual({
      kind: 'answer',
      value: { summary: 'done before' },
    });
    expect(rig.submitted).toHaveLength(0);
  });

  it('the second attempt is another decision', () => {
    expect(agentDecisionId(SCENARIO, 'k', 1)).not.toBe(agentDecisionId(SCENARIO, 'k', 2));
    expect(agentDecisionId(SCENARIO, 'k', 1)).toBe(agentDecisionId(SCENARIO, 'k', 1));
  });

  it('an aborted signal ends the wait, and cancel drops the decision nobody will answer', async () => {
    const rig = await makeRig();
    const port = createAgentRunPort(rig.deps);
    const controller = new AbortController();
    const running = port.run(request(), controller.signal);
    const id = agentDecisionId(SCENARIO, 'run-1:triage:1', 1);
    await vi.waitFor(async () => {
      expect(await rig.store.decisions.get(id)).toBeDefined();
    });
    await port.cancel('run-1:triage:1', 'run-1');
    controller.abort();
    expect(['aborted', 'failed']).toContain((await running).kind);
    expect((await rig.store.decisions.get(id))?.state).toBe('cancelled');
  });

  it('an abort with the decision still pending gives aborted', async () => {
    const rig = await makeRig();
    const port = createAgentRunPort(rig.deps);
    const controller = new AbortController();
    const running = port.run(request(), controller.signal);
    await vi.waitFor(() => {
      expect(rig.submitted).toHaveLength(1);
    });
    controller.abort();
    expect(await running).toEqual({ kind: 'aborted' });
  });
});

describe('the agent port: an Executor', () => {
  it('runs the role in a worktree with the policy of the role and gives back what it submitted', async () => {
    const rig = await makeRig();
    rig.behave = async (attemptId) => {
      await submit(rig, attemptId, { summary: 'Reviewed' });
      return {};
    };
    const port = createAgentRunPort(rig.deps);
    const result = await port.run(
      request({ role: 'critic', node: 'review', key: 'run-1:review:1' }),
      new AbortController().signal,
    );
    expect(result).toEqual({ kind: 'answer', value: { summary: 'Reviewed' } });
    expect(rig.runs).toHaveLength(1);
    const [run] = rig.runs;
    expect(run?.role).toBe('critic');
    expect(run?.repo).toBe('/work/s1');
    expect(run?.base).toBe('main');
    expect(run?.prompt).toContain(executorAgentPrompt(request({ role: 'critic', node: 'review' })));
    expect(run?.prompt).toContain('`submit`');
    expect(rig.removed).toEqual(['/tmp/wt']);
    expect(rig.submitted).toHaveLength(0); // the Director is not told
  });

  it('an unavailable Executor is a failure with the reason of the selector', async () => {
    const rig = await makeRig();
    rig.selection = { kind: 'unavailable', reason: 'no critic is configured' };
    const result = await createAgentRunPort(rig.deps).run(
      request({ role: 'critic' }),
      new AbortController().signal,
    );
    expect(result).toEqual({
      kind: 'failed',
      code: 'unavailable',
      message: 'no critic is configured',
    });
    expect(rig.runs).toHaveLength(0);
  });

  it('a turn that ends without submit is no_answer', async () => {
    const rig = await makeRig();
    const result = await createAgentRunPort(rig.deps).run(
      request({ role: 'critic' }),
      new AbortController().signal,
    );
    expect(result).toMatchObject({ kind: 'failed', code: 'no_answer' });
    expect(rig.removed).toEqual(['/tmp/wt']);
  });

  it('a session that does not complete is session_failed, with the cause', async () => {
    const rig = await makeRig();
    rig.behave = () => Promise.resolve({ state: 'failed', cause: 'the client crashed' });
    const result = await createAgentRunPort(rig.deps).run(
      request({ role: 'critic' }),
      new AbortController().signal,
    );
    expect(result).toMatchObject({ kind: 'failed', code: 'session_failed' });
    expect(result.kind === 'failed' ? result.message : '').toContain('the client crashed');
  });

  it('a submission refused by the schema of the tool is no_answer with the errors', async () => {
    const rig = await makeRig();
    rig.behave = async (attemptId) => {
      await rig.store.events.append({
        type: 'attempt.submit_failed',
        schemaVersion: 1,
        payload: {
          tool: 'submit',
          role: 'critic',
          attemptId,
          errors: 'result must be an object',
          calls: 2,
        },
      });
      return {};
    };
    const result = await createAgentRunPort(rig.deps).run(
      request({ role: 'critic' }),
      new AbortController().signal,
    );
    expect(result).toMatchObject({ kind: 'failed', code: 'no_answer' });
    expect(result.kind === 'failed' ? result.message : '').toContain('result must be an object');
  });

  it('an abort stops the attempt and gives aborted', async () => {
    const rig = await makeRig();
    const controller = new AbortController();
    rig.behave = (attemptId) =>
      new Promise((resolve) => {
        controller.signal.addEventListener('abort', () => {
          expect(rig.cancelledAttempts).toContain(attemptId);
          resolve({ state: 'cancelled' });
        });
        queueMicrotask(() => {
          controller.abort();
        });
      });
    const result = await createAgentRunPort(rig.deps).run(
      request({ role: 'critic' }),
      controller.signal,
    );
    expect(result).toEqual({ kind: 'aborted' });
    expect(rig.cancelledAttempts).toHaveLength(1);
  });

  it('a port that throws inside gives session_failed and never rejects', async () => {
    const rig = await makeRig();
    rig.behave = () => Promise.reject(new Error('boom'));
    const result = await createAgentRunPort(rig.deps).run(
      request({ role: 'critic' }),
      new AbortController().signal,
    );
    expect(result).toMatchObject({ kind: 'failed', code: 'session_failed' });
  });
});
