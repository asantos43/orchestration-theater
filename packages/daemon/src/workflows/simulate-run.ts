// SPDX-License-Identifier: MPL-2.0
import type { Clock, JsonObject, Store } from '@otheater/core';
import type { SimulatedAnswer, WorkflowSimulateApprovals } from '@otheater/protocol';
import {
  BUILTIN_STEP_TYPES,
  chooseEdge,
  stepTypeRegistry,
  type ValidationIssue,
  type ValidWorkflow,
} from '@otheater/workflows';
import { DEFAULT_WORKFLOW_RUNTIME, type WorkflowRuntimeSettings } from './runtime-config.js';
import { WorkflowRuntime } from './runtime.js';
import { DEFAULT_WORKFLOW_SECURITY, type WorkflowSecuritySettings } from './security-config.js';
import {
  prepareSimulation,
  type SimulateOptions,
  type SimulateResult,
  type SimulatedSource,
  type SimulatedStep,
  type SimulateStatus,
} from './simulate.js';
import { VirtualClock } from './simulation/clock.js';
import { SimulationRecorder } from './simulation/recorder.js';
import {
  createSimulationKit,
  SIMULATION_FAIL_REASON,
  SIMULATION_LIMIT_REASON,
  type ApprovalPolicy,
} from './simulation/runners.js';

/**
 * `ot flow simulate` in the `fake_agent` mode (Phase 11b, P10f-c; [proposta]). Where the dry walk
 * only follows the edges over made-up outputs, this one RUNS the definition: the real
 * `WorkflowRuntime`, with its machine, its edges, its limits, its approvals and its journal, over a
 * store made for the run and thrown away after it. What the steps would do outside the process (a
 * comment, a label, a push, a pull request, a call to a plugin) goes to simulated ports that only
 * write it down; what needs an Executor is answered by the fake agent; the Producer is the policy
 * of the caller. The path is read back from the events the engine wrote, and the output of every
 * step from the recorder, so what the result tells is what the engine did, not a copy of its rules.
 *
 * Nothing here reaches the real store, the real clock, the network, git or an Executor.
 */

/** A store that lives for one simulation. */
export interface ThrowawayStore {
  readonly store: Store;
  /** Closes the store and deletes whatever it wrote. */
  close(): Promise<void>;
}

/** Where a simulation gets its store; the daemon gives a SQLite file in a temporary folder (`compose.ts`). */
export interface SimulationEnvironment {
  open(clock: Clock): Promise<ThrowawayStore>;
}

/** What the routes need to run a simulation: the store, and the settings of the engine of now. */
export interface SimulationServices {
  readonly environment: SimulationEnvironment;
  /** `workflows.runtime`, read at each call. */
  readonly runtime: () => WorkflowRuntimeSettings;
  /** `workflows.security` and `workflows.codehost`, read at each call. */
  readonly security: () => WorkflowSecuritySettings;
}

export interface FakeAgentSimulateOptions extends SimulateOptions {
  readonly environment: SimulationEnvironment;
  /** `workflows.simulate.approvals`: the answer of a node `nodeAnswers` does not name. */
  readonly approvals?: WorkflowSimulateApprovals | undefined;
  /** The answer of the nodes the caller named (`approvals` as a record in the body). */
  readonly nodeAnswers?: Readonly<Record<string, SimulatedAnswer>> | undefined;
  readonly runtime?: WorkflowRuntimeSettings | undefined;
  readonly security?: WorkflowSecuritySettings | undefined;
  /** How long, in real time, the run may take before it is cancelled. Default 60 s. */
  readonly wallLimitMs?: number | undefined;
}

const SCENARIO_ID = 'simulation';
const RUN_ID = 'simulation-run';
const DEFAULT_WALL_LIMIT_MS = 60_000;
const READ_BATCH = 500;

interface FinishedEvent {
  readonly node: string;
  readonly step: string;
  readonly ordinal: number;
  readonly outcome: 'done' | 'failed' | 'cancelled';
  readonly to: string;
  readonly reason: string | undefined;
}

function finishedOf(payload: JsonObject): FinishedEvent | undefined {
  const { node, step, ordinal, outcome, to, reason } = payload;
  if (
    typeof node !== 'string' ||
    typeof step !== 'string' ||
    typeof ordinal !== 'number' ||
    typeof to !== 'string' ||
    (outcome !== 'done' && outcome !== 'failed' && outcome !== 'cancelled')
  ) {
    return undefined;
  }
  return {
    node,
    step,
    ordinal,
    outcome,
    to,
    reason: typeof reason === 'string' ? reason : undefined,
  };
}

/** Runs a definition in the throwaway environment (see the header). */
export async function simulateWithFakeAgent(
  definition: unknown,
  options: FakeAgentSimulateOptions,
): Promise<SimulateResult> {
  const prepared = prepareSimulation(definition, options);
  if (!prepared.ok) return prepared;
  const { workflow, inputs } = prepared;

  const clock = new VirtualClock();
  const throwaway = await options.environment.open(clock);
  try {
    return await run(workflow, inputs, options, clock, throwaway.store);
  } finally {
    await throwaway.close();
  }
}

async function run(
  workflow: ValidWorkflow,
  inputs: JsonObject,
  options: FakeAgentSimulateOptions,
  clock: VirtualClock,
  store: Store,
): Promise<SimulateResult> {
  const recorder = new SimulationRecorder();
  const policy: ApprovalPolicy = {
    fallback: options.approvals ?? 'approve_all',
    nodes: options.nodeAnswers ?? {},
  };
  const kit = createSimulationKit({
    recorder,
    clock,
    policy,
    security: options.security ?? DEFAULT_WORKFLOW_SECURITY,
    maxSteps: options.maxSteps,
    outputs: options.outputs,
    fail: options.fail,
  });
  const notes: ValidationIssue<string>[] = [];
  const runtime = new WorkflowRuntime({
    store,
    clock,
    settings: options.runtime ?? DEFAULT_WORKFLOW_RUNTIME,
    steps: kit.steps,
    tools: kit.tools,
    ask: kit.ask,
    codeHost: kit.codeHost,
    validate: options.validate ?? {},
    // What the engine would only log (a step that threw, a parameter that did not resolve) is
    // told in the result, so the Producer sees it without a log.
    logger: {
      warn: (fields, message) => {
        const node = typeof fields.node === 'string' ? fields.node : '';
        const detail = typeof fields.detail === 'string' ? ` (${fields.detail})` : '';
        notes.push({
          path: node === '' ? '' : `nodes.${node}`,
          segments: node === '' ? [] : ['nodes', node],
          code: 'engine_warning',
          message: `${message}${detail}`,
        });
      },
    },
  });

  const started = await runtime.start({
    runId: RUN_ID,
    scenarioId: SCENARIO_ID,
    definition: workflow.definition,
    inputs,
  });
  if (!started.ok) {
    return {
      ok: false,
      reason: 'invalid_definition',
      detail: started.detail,
      errors: [],
    };
  }
  const guard = setTimeout(() => {
    void runtime.cancel(RUN_ID, 'simulate_timeout');
  }, options.wallLimitMs ?? DEFAULT_WALL_LIMIT_MS);
  try {
    await runtime.idle();
  } finally {
    clearTimeout(guard);
    await runtime.stop();
  }

  // The events of the throwaway store, in order: the path of the run, and the count of each type.
  const finished: FinishedEvent[] = [];
  const events: Record<string, number> = {};
  let cursor = 0;
  for (;;) {
    const batch = await store.events.readFrom(cursor, READ_BATCH);
    for (const event of batch) {
      cursor = event.id;
      events[event.type] = (events[event.type] ?? 0) + 1;
      if (event.type !== 'workflow.step.finished') continue;
      const seen = finishedOf(event.payload);
      if (seen !== undefined) finished.push(seen);
    }
    if (batch.length < READ_BATCH) break;
  }

  const limitAt = kit.limitAt();
  if (limitAt !== null && options.onLimit === 'fail') {
    return {
      ok: false,
      reason: 'step_limit',
      detail: `the walk passed ${String(options.maxSteps)} steps (workflows.simulate.max_steps)`,
      errors: [],
    };
  }

  const registry = stepTypeRegistry(BUILTIN_STEP_TYPES);
  const counts: Record<string, number> = {};
  const path: SimulatedStep[] = [];
  const failed = new Set(options.fail ?? []);
  for (const seen of finished) {
    // The visit the walk did not start: the step answered `cancelled` because the limit was reached.
    if (seen.outcome === 'cancelled' && seen.reason === SIMULATION_LIMIT_REASON) continue;
    const node = workflow.nodes[seen.node];
    const visit = recorder.visitOf(seen.node, seen.ordinal);
    const output = visit?.output ?? {};
    const source: SimulatedSource | undefined =
      visit?.source ??
      (seen.outcome === 'failed' && seen.reason === SIMULATION_FAIL_REASON && failed.has(seen.node)
        ? 'forced'
        : undefined);
    const common = {
      node: seen.node,
      step: seen.step,
      role: node?.role ?? null,
      output,
      effects: registry.get(seen.step)?.effects ?? [],
      to: seen.to,
      ordinal: seen.ordinal,
      ...(source === undefined ? {} : { source }),
      ...(seen.reason === undefined ? {} : { reason: seen.reason }),
    };
    if (seen.outcome !== 'done') {
      path.push({ ...common, via: seen.outcome === 'failed' ? 'step_failed' : 'step_cancelled' });
      continue;
    }
    // The edge: the one `chooseEdge` gives over the output the step made, when it leads where the
    // engine went (it always should; if it does not, the event wins and no edge is named).
    const choice = chooseEdge(workflow, seen.node, { output, inputs, counts });
    if (choice.kind === 'none' || choice.target !== seen.to) {
      path.push({ ...common, via: choice.kind === 'none' ? 'no_edge' : 'edge' });
      continue;
    }
    if (choice.kind === 'edge' && choice.edge.limit !== undefined) {
      counts[choice.edge.limit] = (counts[choice.edge.limit] ?? 0) + 1;
    }
    path.push({
      ...common,
      via: choice.kind === 'edge' ? 'edge' : 'limit',
      edge: choice.edge.index,
    });
  }

  const record = await store.plays.get(RUN_ID);
  const state = record?.state ?? 'failed';
  const status: SimulateStatus =
    limitAt !== null
      ? 'truncated'
      : state === 'done'
        ? 'done'
        : state === 'cancelled'
          ? 'cancelled'
          : 'failed';
  return {
    ok: true,
    mode: 'fake_agent',
    workflow: { id: workflow.id, version: workflow.version },
    status,
    ended: limitAt ?? state,
    inputs,
    path,
    counts: { ...(record?.counters ?? counts) },
    warnings: notes,
    recorded: recorder.effects,
    events,
  };
}
