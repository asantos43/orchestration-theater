// SPDX-License-Identifier: MPL-2.0
import { createHash, randomUUID } from 'node:crypto';
import {
  assemblePrefix,
  rolePromptOf,
  type EventEnvelope,
  type JsonObject,
  type JsonValue,
  type PromptSource,
  type Registries,
  type Store,
  type Vcs,
} from '@otheater/core';
import type { DaemonConfig } from '../../../config.js';
import type { AttemptRunner } from '../../../execution/attempt-runner.js';
import { DECISION_KINDS } from '../../../orchestration/play-effects.js';
import type { DirectorSessions } from '../../../orchestration/director.js';
import { resolveRolePolicy } from '../../../orchestration/role-policy.js';
import type { RoleSelection } from '../../../orchestration/role-selection.js';
import type { PromptDispatcher } from '../../../prompt-dispatcher.js';
import { situationText } from '../../../situations.js';
import type { AgentRunPort, AgentRunRequest, AgentRunResult } from './agent.js';

/**
 * The adapter of the `agent` step over the sessions of the roles (P10f-a): the one path the roles
 * already have, with no second one.
 *
 * - The Director answers in its own session of the scenario. The task becomes a decision of the
 *   kind `workflow.agent` (it belongs to no play), the Director is told through its queue of
 *   prompts, reads it with `next_action` and answers with `decide` (the handlers keep the payload as
 *   it came; the step checks it). The decision has a fixed id (`<scenario>:wf-agent:<key>:<n>`), so
 *   a restart of the step finds the one that is there and only waits for it.
 * - Any other role runs as an Executor, as the Author of the idea queue does: the selector picks the
 *   Executor, the attempt runs in a worktree cut from the repository (removed at the end) with the
 *   policy of the role, and the answer is what it submits with the `submit` tool (`result`). A
 *   restart runs it again, with a new attempt: the step has no effect outside the run.
 */

export interface AgentPortDeps {
  readonly store: Pick<Store, 'decisions' | 'events' | 'scenarios' | 'scenarioRepos'>;
  readonly vcs: Pick<Vcs, 'removeWorktree'>;
  readonly runner: Pick<AttemptRunner, 'run' | 'cancelAttempt'>;
  readonly registries: Pick<Registries, 'tools'>;
  readonly prompts: PromptSource;
  readonly config: DaemonConfig;
  readonly selection: Pick<RoleSelection, 'once'>;
  readonly directors: Pick<DirectorSessions, 'ensure'>;
  readonly dispatcher: Pick<PromptDispatcher, 'submit'>;
  /** How often the wait for the Director reads the decision, in ms. Default 500. */
  readonly pollMs?: number | undefined;
}

const DIRECTOR_ROLE = 'director';

/** The id of the decision of a visit: short, and the same after a restart. */
export function agentDecisionId(scenarioId: string, key: string, attempt: number): string {
  const hash = createHash('sha256').update(key).digest('hex').slice(0, 16);
  return `${scenarioId}:wf-agent:${hash}:${String(attempt)}`;
}

/** What the Director is told: the decision and how to answer it. */
export function directorAgentPrompt(request: AgentRunRequest, decisionId: string): string {
  return [
    '#ot-workflow-agent',
    `#ot-decision: ${decisionId}`,
    `The workflow step "${request.node}" (run ${request.runId}) needs your answer. Call \`next_action\`, read the decision ${decisionId} (the task is in its \`input.prompt\`) and settle it with \`decide {decisionId, payload}\`. The payload is one JSON object that follows \`answer.schema\` (see \`answer.example\`).`,
  ].join('\n');
}

/** What an Executor is told besides the task: how to deliver the answer. */
export function executorAgentPrompt(request: AgentRunRequest): string {
  return [
    `#ot-role: ${request.role}`,
    `#ot-workflow-agent: ${request.node}`,
    request.prompt,
    '',
    request.mode === 'model'
      ? 'Deliver the answer by calling the `submit` tool once, with `result` set to that JSON object. Call no other tool: read no file, run no command and change nothing.'
      : 'Deliver the answer by calling the `submit` tool once, with `result` set to that JSON object. Do not change any file.',
  ].join('\n');
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

export function createAgentRunPort(deps: AgentPortDeps): AgentRunPort {
  /** The attempts of the Executors that are running, by the key of their visit. */
  const running = new Map<string, string>();
  /** The decisions the Director has not settled, by the key of their visit. */
  const waiting = new Map<string, string>();

  async function viaDirector(
    request: AgentRunRequest,
    signal: AbortSignal,
  ): Promise<AgentRunResult> {
    const { store, directors, dispatcher } = deps;
    const id = agentDecisionId(request.scenarioId, request.key, request.attempt);
    const decision =
      (await store.decisions.get(id)) ??
      (await store.decisions.create({
        id,
        scenarioId: request.scenarioId,
        kind: DECISION_KINDS.workflowAgent,
        input: {
          runId: request.runId,
          node: request.node,
          prompt: request.prompt,
          // the field types are plain JSON (`FieldTypeSchema`)
          fields: request.fields as unknown as JsonObject,
        },
      }));
    waiting.set(request.key, id);
    try {
      if (decision.state === 'pending') {
        await directors.ensure(request.scenarioId);
        await dispatcher.submit({
          scenarioId: request.scenarioId,
          source: 'daemon',
          text: directorAgentPrompt(request, id),
        });
      }
      const pollMs = deps.pollMs ?? 500;
      for (;;) {
        const current = await store.decisions.get(id);
        if (current === undefined) {
          return {
            kind: 'failed',
            code: 'no_answer',
            message: 'the decision of the Director is gone',
          };
        }
        if (current.state === 'decided' && current.answer !== null) {
          return { kind: 'answer', value: current.answer };
        }
        if (current.state === 'cancelled') {
          return {
            kind: 'failed',
            code: 'no_answer',
            message: 'the decision of the Director was cancelled',
          };
        }
        if (signal.aborted) return { kind: 'aborted' };
        // the sleep ends early when the signal aborts: the next turn of the loop reads it again
        await sleep(pollMs, signal);
      }
    } finally {
      waiting.delete(request.key);
    }
  }

  async function viaExecutor(
    request: AgentRunRequest,
    signal: AbortSignal,
  ): Promise<AgentRunResult> {
    const { store, vcs, runner, registries, prompts, config, selection } = deps;
    const scenario = await store.scenarios.get(request.scenarioId);
    if (scenario === undefined) {
      return { kind: 'failed', code: 'unavailable', message: 'the scenario is gone' };
    }
    const picked = await selection.once({ role: request.role, scenarioId: request.scenarioId });
    if (picked.kind !== 'selected') {
      return { kind: 'failed', code: 'unavailable', message: picked.reason };
    }
    const repos = await store.scenarioRepos.list(request.scenarioId);
    const prefix = assemblePrefix({
      role: request.role,
      ...(await rolePromptOf(prompts, request.role)),
      tools: registries.tools.list(),
    });
    const demandId = `wf-${randomUUID().slice(0, 6)}`;
    const attemptId = `${request.scenarioId}/${demandId}/1`;
    const mark = await store.events.lastId();
    const stop = (): void => {
      void runner.cancelAttempt(attemptId).catch(() => undefined);
    };
    running.set(request.key, attemptId);
    signal.addEventListener('abort', stop, { once: true });
    let outcome;
    try {
      outcome = await runner.run({
        playId: request.scenarioId,
        demandId,
        attempt: 1,
        repo: repos[0]?.path ?? scenario.folder,
        base: repos[0]?.mainBranch ?? scenario.baseBranch ?? 'main',
        profile: picked.profile,
        executor: picked.settings,
        policy: await resolveRolePolicy(
          { config, scenarios: store.scenarios, tools: () => registries.tools.list() },
          request.role,
          request.scenarioId,
        ),
        prompt: `${prefix}\n${executorAgentPrompt(request)}`,
        role: request.role,
      });
    } finally {
      signal.removeEventListener('abort', stop);
      running.delete(request.key);
    }
    await vcs.removeWorktree(outcome.worktree, { force: true }).catch(() => undefined);
    if (signal.aborted) return { kind: 'aborted' };
    if (outcome.state !== 'completed') {
      return {
        kind: 'failed',
        code: 'session_failed',
        message: `The ${request.role} session ${outcome.state}${outcome.cause === undefined ? '' : `: ${outcome.cause}`}.`,
      };
    }
    const submitted = await submissionOf(store, outcome.attemptId, mark);
    if (submitted === undefined) {
      return {
        kind: 'failed',
        code: 'no_answer',
        message: `The ${request.role} ended its turn without calling \`submit\`.`,
      };
    }
    if (typeof submitted === 'string') {
      return { kind: 'failed', code: 'no_answer', message: submitted };
    }
    const output = submitted.output;
    const result =
      typeof output === 'object' && output !== null && 'result' in output
        ? (output as { result: JsonValue }).result
        : output;
    return { kind: 'answer', value: result as JsonValue };
  }

  return {
    async run(request, signal) {
      try {
        return request.role === DIRECTOR_ROLE
          ? await viaDirector(request, signal)
          : await viaExecutor(request, signal);
      } catch (error) {
        return {
          kind: 'failed',
          code: 'session_failed',
          message: situationText(error, 400) ?? 'the agent session failed',
        };
      }
    },
    async cancel(key) {
      const decisionId = waiting.get(key);
      if (decisionId !== undefined) {
        await deps.store.decisions.cancel(decisionId).catch(() => undefined);
        waiting.delete(key);
      }
      const attemptId = running.get(key);
      if (attemptId !== undefined) {
        await deps.runner.cancelAttempt(attemptId).catch(() => undefined);
      }
    },
  };
}

async function submissionOf(
  store: Pick<Store, 'events'>,
  attemptId: string,
  mark: number,
): Promise<{ output: unknown } | string | undefined> {
  let after = mark;
  let found: { output: unknown } | string | undefined;
  for (;;) {
    const page: readonly EventEnvelope[] = await store.events.readFrom(after, 500);
    if (page.length === 0) return found;
    for (const event of page) {
      after = event.id;
      const payload = event.payload as Record<string, unknown>;
      if (payload.attemptId !== attemptId) continue;
      if (event.type === 'attempt.submitted') found = { output: payload.output };
      else if (event.type === 'attempt.submit_failed') found = String(payload.errors);
    }
  }
}
