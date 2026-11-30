// SPDX-License-Identifier: MPL-2.0
import {
  integrationBranch,
  type HeldDelivery,
  type JsonObject,
  type JsonValue,
} from '@otheater/core';
import type { SimulatedAnswer, WorkflowSimulateApprovals } from '@otheater/protocol';
import { BUILTIN_STEP_TYPES, outputOfStep, type StepTypeSpec } from '@otheater/workflows';
import { APPROVE_LABEL, DENY_LABEL, type AskApproval } from '../../browser/approval.js';
import type { WorkflowSecuritySettings } from '../security-config.js';
import { outputOf, sampleOf, type SimulatedOutputs, type SimulatedSource } from '../simulate.js';
import { CODE_HOST_STEP_RUNNERS, GENERIC_STEP_RUNNERS } from '../steps/index.js';
import type { CodeHostStepDeps } from '../steps/codehost/deps.js';
import { AGENT_STEP } from '../steps/agent/agent.js';
import type { PlayDeliveries } from '../../orchestration/play-effects.js';
import { createPushPlayStep } from '../steps/play/push-play.js';
import { createRunPlayStep, type PlayRunPort } from '../steps/play/run-play.js';
import type {
  StepContext,
  StepResult,
  StepRunner,
  ToolCaller,
  ToolCallResult,
  ToolRef,
} from '../steps/types.js';
import { createSimulatedHosts, SIMULATED_REPO, type SimulatedHosts } from './hosts.js';
import type { SimulationRecorder } from './recorder.js';

/**
 * The step types of a simulated run (P10f-c; [proposta]). The real code runs wherever it can run
 * with no outside world: `branch`, `notify`, `approval` (over a policy in place of the Producer),
 * `call_tool` and `delivery` (over a tool caller that only writes the call down), the five code host steps (over
 * the simulated code host) and `run_play` and `push_play` (over a play that ends at once, and holds the push when it is asked to). What would need an
 * Executor, the stages of the play and any step type that has no code here, is made by the fake
 * agent: the output of its typed spec (`model` and `code` included: no model is called and no script runs), or, for the step types of the play, the output of a play
 * where everything goes well. `wait_event` is answered as if the event had come.
 *
 * Every step type of `BUILTIN_STEP_TYPES` gets a runner, so a step type added to the table later is
 * simulated with no change here.
 */

/** The reason of the visit the walk did not start, because `workflows.simulate.max_steps` was reached. */
export const SIMULATION_LIMIT_REASON = 'simulate_step_limit';

/** The reason of a node the caller asked to fail (`fail`). */
export const SIMULATION_FAIL_REASON = 'simulated_failure';

/** The answers to the questions to the Producer: a default, and the answers of the nodes named. */
export interface ApprovalPolicy {
  readonly fallback: WorkflowSimulateApprovals;
  readonly nodes: Readonly<Record<string, SimulatedAnswer>>;
}

export function answerOf(policy: ApprovalPolicy, node: string): SimulatedAnswer {
  return policy.nodes[node] ?? (policy.fallback === 'deny_all' ? 'deny' : 'approve');
}

/** The output of each play step type when everything goes well. [proposta] */
const HAPPY_PATH: Readonly<Record<string, JsonObject>> = {
  plan: { has_open_questions: false, submit_failed: false },
  clarify: {},
  review: { approved: true, kept_all: false },
  script: { valid: true },
  execute_dag: { outcome: 'completed' },
  integrate: { ok: true },
  critique: { approved: true, restart_plan: false },
  decide: { decision: 'execution' },
  deliver: { outcome: 'delivered' },
};

/** The step types of the play that push (`deliver`): the effect a real stage would have. */
const PUSHES: ReadonlySet<string> = new Set(['deliver']);

interface Sourced {
  readonly runner: StepRunner;
  readonly source: SimulatedSource;
}

/** The typed sample of a node: of the output its params make (the `agent` step), else of the type's. */
function objectOutput(spec: StepTypeSpec, params?: Readonly<Record<string, unknown>>): JsonObject {
  const sample = sampleOf(outputOfStep(spec, params));
  return sample !== null && typeof sample === 'object' && !Array.isArray(sample) ? sample : {};
}

/**
 * The answer of the fake agent to the generic `agent` step (P10f-a): the sample of the fields the
 * node declares (the first value of an enum), with a summary that is not empty, so a comment made
 * of it has a body. [proposta]
 */
function agentAnswer(ctx: StepContext, spec: StepTypeSpec): JsonObject {
  const role = ctx.role ?? 'agent';
  return {
    ...objectOutput(spec, ctx.params),
    summary: `Simulated answer of the ${role} at ${ctx.node}.`,
  };
}

/** The fake Executor of a step type: the happy output of the play, else the typed sample. */
function fakeAgent(
  spec: StepTypeSpec,
  policy: ApprovalPolicy,
  recorder: SimulationRecorder,
): Sourced {
  return {
    source: spec.id === 'await_producer' ? 'policy' : 'fake_agent',
    runner: {
      type: spec.id,
      run(ctx: StepContext): Promise<StepResult> {
        if (spec.id === 'await_producer') {
          // The fixed menu of the Producer: `deliver` when the answer is yes, `cancel` when it is no.
          const choice = answerOf(policy, ctx.node) === 'approve' ? 'deliver' : 'cancel';
          return Promise.resolve({
            kind: 'done',
            output: { ...objectOutput(spec, ctx.params), choice },
          });
        }
        // `applied_change` pushes nothing: it calls a tool of a plugin (the simulation never does).
        if (PUSHES.has(spec.id) && ctx.params.mode !== 'applied_change') {
          recorder.effect('push', `integration:${ctx.runId}`, {
            mode: typeof ctx.params.mode === 'string' ? ctx.params.mode : 'delivery.mode',
          });
        }
        // `code` runs no script in a simulation: the script is written down, and the output is the sample.
        if (spec.id === 'code') {
          recorder.effect('code', String(ctx.params.script), {
            from: typeof ctx.params.from === 'string' ? ctx.params.from : 'task',
          });
        }
        if (spec.id === AGENT_STEP) {
          return Promise.resolve({ kind: 'done', output: agentAnswer(ctx, spec) });
        }
        return Promise.resolve({
          kind: 'done',
          output: { ...objectOutput(spec, ctx.params), ...(HAPPY_PATH[spec.id] ?? {}) },
        });
      },
    },
  };
}

/** `wait_event` as if the event had come: nothing waits, nothing polls the log. */
const simulatedWaitEvent: StepRunner = {
  type: 'wait_event',
  run(ctx: StepContext): Promise<StepResult> {
    const filter = ctx.params.filter;
    return Promise.resolve({
      kind: 'done',
      output: {
        timed_out: false,
        event: {
          id: 0,
          type: String(ctx.params.event),
          payload:
            filter !== null && typeof filter === 'object'
              ? (JSON.parse(JSON.stringify(filter)) as JsonObject)
              : {},
          timestamp: ctx.deps.clock.now(),
        },
      },
    });
  },
};

/** The tools of the plugins, as a caller that writes the call down and answers `ok`. */
export function createSimulatedTools(recorder: SimulationRecorder): ToolCaller {
  return {
    find(_project: string, name: string): ToolRef | undefined {
      const at = name.indexOf('__');
      if (at < 1 || at + 2 >= name.length) return undefined;
      // [proposta] A tool is taken for a write: it is written down, never called.
      return { plugin: name.slice(0, at), tool: name.slice(at + 2), effects: 'external_write' };
    },
    call(_project: string, ref: ToolRef, args: Record<string, unknown>): Promise<ToolCallResult> {
      recorder.effect('tool', `${ref.plugin}__${ref.tool}`, {
        args: JSON.parse(JSON.stringify(args)) as JsonObject,
      });
      return Promise.resolve({ ok: true, result: { simulated: true } });
    },
  };
}

/**
 * The play the simulated `run_play` opens: it opens and ends at once, as `DONE` with a pull request.
 * With `delivery: hold` (P10f-b) it stops before the push: it writes down only the play, and the
 * `push_play` step that follows the approval is what pushes (over `deliveries`, the same host).
 */
export function createSimulatedPlays(
  recorder: SimulationRecorder,
  hosts: SimulatedHosts,
): { readonly port: PlayRunPort; readonly deliveries: PlayDeliveries } {
  const ended = new Map<string, Awaited<ReturnType<PlayRunPort['outcome']>>>();
  const held = new Map<string, HeldDelivery>();
  const port: PlayRunPort = {
    exists: (playId) => Promise.resolve(ended.has(playId)),
    async open({ playId, need, delivery }) {
      recorder.effect('play', playId, { need: need.slice(0, 300) });
      const branch = integrationBranch(playId);
      if (delivery?.hold === true) {
        const base = delivery.base?.branch ?? 'main';
        const work: HeldDelivery = {
          branch,
          head: '3'.repeat(40),
          base,
          ...(delivery.base === undefined ? {} : { baseSha: delivery.base.sha }),
          demandIds: [],
          partial: false,
          criticWaived: false,
          changes: ' simulated.txt | 1 +',
        };
        held.set(playId, work);
        ended.set(playId, {
          state: 'DONE',
          branch,
          pullRequest: null,
          summary: `Play ${playId} ended DONE and stopped before the push: nothing was pushed. The work is on the local branch ${branch}, for ${base}. Changes: ${work.changes}`,
          held: { head: work.head, base, changes: work.changes },
        });
        return { ok: true };
      }
      // What the play would do on its way out, through the simulated host, which writes it down.
      await hosts.codeHost.pushRef({ repo: SIMULATED_REPO, branch });
      const pr = await hosts.codeHost.openPullRequest({
        repo: SIMULATED_REPO,
        head: branch,
        base: 'main',
        title: `Simulated play ${playId}`,
        body: '',
      });
      ended.set(playId, {
        state: 'DONE',
        branch,
        pullRequest: { number: pr.number, url: pr.url },
        summary: `Play ${playId} ended DONE. Branch ${branch}. Pull request #${String(pr.number)}: ${pr.url}`,
      });
      return { ok: true };
    },
    outcome: (playId) => Promise.resolve(ended.get(playId)),
    link: () => Promise.resolve(),
    cancel: (playId) => Promise.resolve(ended.has(playId) ? 'already_final' : 'not_found'),
  };
  const deliveries: PlayDeliveries = {
    heldOf: (playId) => {
      const found = held.get(playId);
      return Promise.resolve(found === undefined ? undefined : { held: found });
    },
    async deliverHeld(playId) {
      const work = held.get(playId);
      if (work === undefined) return { kind: 'nothing_held' };
      const pushedSha = await hosts.codeHost.pushRef({ repo: SIMULATED_REPO, branch: work.branch });
      const pr = await hosts.codeHost.openPullRequest({
        repo: SIMULATED_REPO,
        head: work.branch,
        base: work.base,
        title: `Simulated play ${playId}`,
        body: '',
      });
      return {
        kind: 'delivered',
        mode: 'pr',
        decision: {
          mode: 'pr',
          requestedMode: 'pr',
          requestedBy: 'producer',
          downgraded: false,
        },
        branch: work.branch,
        base: work.base,
        pushedSha,
        pullRequest: { number: pr.number, url: pr.url },
      };
    },
    async pushHeldTo(playId, remoteBranch) {
      const work = held.get(playId);
      if (work === undefined) return { kind: 'nothing_held' };
      const sha = await hosts.codeHost.pushRefTo({
        repo: SIMULATED_REPO,
        branch: work.branch,
        remoteBranch,
      });
      return { kind: 'pushed', branch: remoteBranch, sha };
    },
  };
  return { port, deliveries };
}

/** Questions to the Producer, answered at once by the policy; the node is the one the step in flight is. */
function policyAsk(policy: ApprovalPolicy, current: () => string): AskApproval {
  let asked = 0;
  return () => {
    asked += 1;
    const answer: JsonValue =
      answerOf(policy, current()) === 'approve' ? APPROVE_LABEL : DENY_LABEL;
    return Promise.resolve({
      decisionId: `simulated-decision-${String(asked)}`,
      answer: Promise.resolve(answer),
    });
  };
}

export interface SimulationKitOptions {
  readonly recorder: SimulationRecorder;
  readonly clock: Parameters<typeof createSimulatedHosts>[1];
  readonly policy: ApprovalPolicy;
  readonly security: WorkflowSecuritySettings;
  readonly maxSteps: number;
  readonly outputs?: SimulatedOutputs | undefined;
  readonly fail?: readonly string[] | undefined;
}

export interface SimulationKit {
  readonly steps: readonly StepRunner[];
  readonly tools: ToolCaller;
  readonly ask: AskApproval;
  readonly codeHost: CodeHostStepDeps;
  /** The node the walk stopped at because `max_steps` was reached; `null` when it was not. */
  limitAt(): string | null;
}

/** Everything the engine needs to run a definition in a simulation: the runners and the ports. */
export function createSimulationKit(options: SimulationKitOptions): SimulationKit {
  const { recorder, policy } = options;
  const hosts = createSimulatedHosts(recorder, options.clock);
  const real = new Map<string, Sourced>();
  for (const runner of [...GENERIC_STEP_RUNNERS, ...CODE_HOST_STEP_RUNNERS]) {
    real.set(runner.type, { runner, source: runner.type === 'approval' ? 'policy' : 'step' });
  }
  real.set('wait_event', { runner: simulatedWaitEvent, source: 'fake_agent' });
  // `notify` runs for real, over the throwaway store (its `workflow.notified` event stays there); the
  // notice the Producer would have got is also written down as an effect of the run.
  const realNotify = real.get('notify');
  if (realNotify !== undefined) {
    real.set('notify', {
      source: realNotify.source,
      runner: {
        type: 'notify',
        async run(ctx: StepContext): Promise<StepResult> {
          const result = await realNotify.runner.run(ctx);
          if (result.kind === 'done') {
            recorder.effect('notify', ctx.node, { message: String(ctx.params.message) });
          }
          return result;
        },
      },
    });
  }
  const plays = createSimulatedPlays(recorder, hosts);
  const playRunner = createRunPlayStep(plays.port);
  real.set(playRunner.type, { runner: playRunner, source: 'step' });
  const pushRunner = createPushPlayStep(plays.deliveries);
  real.set(pushRunner.type, { runner: pushRunner, source: 'step' });

  let started = 0;
  let limitAt: string | null = null;
  let current = '';

  const instrument = (spec: StepTypeSpec, inner: Sourced): StepRunner => ({
    type: spec.id,
    async run(ctx: StepContext): Promise<StepResult> {
      if (started >= options.maxSteps) {
        limitAt ??= ctx.node;
        return { kind: 'cancelled', reason: SIMULATION_LIMIT_REASON };
      }
      started += 1;
      current = ctx.node;
      recorder.begin(ctx.node, ctx.ordinal);
      try {
        let result: StepResult;
        let source = inner.source;
        if (options.fail?.includes(ctx.node) === true) {
          result = { kind: 'failed', reason: SIMULATION_FAIL_REASON };
          source = 'forced';
        } else if (options.outputs?.[ctx.node] !== undefined) {
          // The caller gave the output of this node: the step does not run.
          result = {
            kind: 'done',
            output: outputOf(
              ctx.node,
              ctx.ordinal - 1,
              outputOfStep(spec, ctx.params),
              options.outputs,
            ),
          };
          source = 'forced';
        } else {
          result = await inner.runner.run(ctx);
        }
        if (result.kind === 'done') {
          recorder.visit({ node: ctx.node, ordinal: ctx.ordinal, output: result.output, source });
        }
        return result;
      } finally {
        recorder.end();
      }
    },
    ...(inner.runner.onCancel === undefined
      ? {}
      : { onCancel: (ctx: StepContext) => inner.runner.onCancel?.(ctx) ?? Promise.resolve() }),
  });

  const steps = BUILTIN_STEP_TYPES.map((spec) =>
    instrument(spec, real.get(spec.id) ?? fakeAgent(spec, policy, recorder)),
  );

  return {
    steps,
    tools: createSimulatedTools(recorder),
    ask: policyAsk(policy, () => current),
    codeHost: {
      codeHost: hosts.codeHost,
      issueTracker: hosts.issueTracker,
      repoOf: () => SIMULATED_REPO,
      security: options.security,
    },
    limitAt: () => limitAt,
  };
}
