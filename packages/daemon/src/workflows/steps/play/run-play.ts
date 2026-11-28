// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import type { DeliverySettings } from '@otheater/core';
import { buildDaemonEvent, type WorkflowPlayCancelOutcome } from '@otheater/protocol';
import { durationMs } from '@otheater/workflows';
import { situationText } from '../../../situations.js';
import type { CodeHostStepDeps } from '../codehost/deps.js';
import { readSourceText, type ContextSource } from '../codehost/context.js';
import { codeHostOf, guardPublicWrite, numberOf, portFailure } from '../codehost/support.js';
import { sleepOrAbort } from '../support.js';
import type { StepContext, StepResult, StepRunner } from '../types.js';

/**
 * `run_play` (Phase 11b, P12; decision of the owner of 2026-11-28): the bridge between a generic
 * workflow and the play of today. The play runs on the stage reducers (`pipeline/reducer.ts`, P10d), so this step opens a play through the current runner, waits for it to reach a final
 * state and returns what it left. [proposta] Everything below; the decision fixes only the bridge.
 *
 * - The need is built from the issue, the pull request or the CI log (`params.from`), by the readers
 *   of the code host steps. What comes from outside is marked as data (`markExternalText`, in the
 *   mode of `workflows.security.untrusted_text`), as `fetch_issue` and the others do.
 * - The play opens with an id derived from the key of the visit (`<run>:<node>:<ordinal>`), so a
 *   restart finds the play that is there and only waits for it: it never opens a second one. The
 *   boot of the daemon starts a play that was cut between its creation and its start.
 * - The wait reads the play every `workflows.runtime.wait_event.poll`, on the clock of the daemon,
 *   and the deadline (`params.timeout`) is saved in the memo as `wait_event` does. A timeout fails
 *   the step (`play_timeout`) and leaves the play running: it is the Producer's, in the chat.
 * - The play delivers by itself (push and PR, by `delivery.mode`), so the node counts as a `push`
 *   (spec of `run_play`): the definition needs an `approval` before it, and the step checks
 *   `workflows.security.require_approval` again (`guardPublicWrite`).
 * - `delivery: hold` (P10f-b, docs/24 section 11): the play does its work and stops before the push.
 *   The node is then not a `push` (a `push_play` node after the approval is), the output has
 *   `held: true` and the summary says where the work is and what changed; nothing leaves the
 *   machine. `base: pr` makes the play work on top of the head of the pull request (`ci-fix`).
 * - A play opened from an issue records it (`port.link`, the blackboard key `origin`), and its
 *   delivery ends the text of the PR with `Fixes #N`.
 * - What the play left (state, branch, PR, a summary) is also written in the blackboard of the run
 *   under `run_play:<node>` (a later node reads the summary as `${nodes.<node>.summary}`, P10c).
 */

export const RUN_PLAY_STEP = 'run_play';

/** The key of the blackboard of the run where the result of a `run_play` node stays. */
export function runPlayKey(node: string): string {
  return `${RUN_PLAY_STEP}:${node}`;
}

/** What opening the play can answer. */
export type PlayRunOpen =
  { readonly ok: true } | { readonly ok: false; readonly code: string; readonly message: string };

/** What a play left when it ended. */
export interface PlayRunOutcome {
  readonly state: 'DONE' | 'CANCELLED';
  /** The branch the play delivered on; empty when it never got to deliver. */
  readonly branch: string;
  readonly pullRequest: { readonly number: number; readonly url: string } | null;
  /** A short text of how it ended (the last reason of the machine, the branch, the PR). */
  readonly summary: string;
  /** P10f-b: the play stopped before the push; where the work is and what changed. */
  readonly held?: {
    readonly head: string;
    readonly base: string;
    /** The diff stat as text; empty when `workflows.codehost.held_summary` is `none`. */
    readonly changes: string;
  };
}

/**
 * The door of `run_play` to the plays. [proposta] A port of the engine, so the step does not know the
 * runner and the tests give it a fake; `createPlayRunPort` is the adapter over the orchestration.
 */
export interface PlayRunPort {
  /** Whether a play with this id exists (a restart of the step finds it). */
  exists(playId: string): Promise<boolean>;
  /** Opens and starts the play. Only called when `exists` was false. */
  open(request: {
    readonly playId: string;
    readonly scenarioId: string;
    readonly need: string;
    /** P10f-b: stop before the push and/or work on top of the branch of a pull request. */
    readonly delivery?: DeliverySettings;
  }): Promise<PlayRunOpen>;
  /** `undefined` while the play has not reached a final state. */
  outcome(playId: string): Promise<PlayRunOutcome | undefined>;
  /**
   * Records where the play came from (the issue it resolves), so the PR it delivers ends with
   * `Fixes #N` (P10d, docs/24 section 11). Idempotent: called on every visit of the step, so a
   * restart between opening the play and this call still ends with the link written.
   */
  link(playId: string, origin: { readonly issue: number }): Promise<void>;
  /**
   * Asks the play to cancel (P10c: the run that opened it was cancelled). `not_found` when there
   * is no such play, `already_final` when it ended before, `cancelled` when it took the cancel.
   * It rejects when the cancel could not be sent.
   */
  cancel(playId: string, reason: string): Promise<'cancelled' | 'already_final' | 'not_found'>;
}

/** The id of the play of a visit: short, valid as a branch name, and the same after a restart. */
export function playIdOfVisit(key: string): string {
  return `play-${createHash('sha256').update(key).digest('hex').slice(0, 8)}`;
}

const DEFAULT_INSTRUCTIONS = {
  issue: 'Resolve the issue below.',
  pr: 'Work on the pull request below.',
  ci_log: 'The CI of the pull request below failed. Find the cause in the log and fix it.',
} as const;

/** The need of the play: the instructions of the node and the text of the source. */
async function needOf(
  ctx: StepContext,
  deps: CodeHostStepDeps,
  from: ContextSource,
): Promise<{ readonly need: string } | { readonly failure: StepResult }> {
  const instructions =
    typeof ctx.params.instructions === 'string'
      ? ctx.params.instructions
      : DEFAULT_INSTRUCTIONS[from];
  const read = await readSourceText(ctx, deps, from);
  if ('failure' in read) return read;
  return { need: `${instructions}\n\n${read.text}` };
}

/** The step of `run_play`, over a port (late: the orchestration exists after the workflows). */
export function createRunPlayStep(port: PlayRunPort): StepRunner {
  return {
    type: RUN_PLAY_STEP,
    async run(ctx: StepContext): Promise<StepResult> {
      const host = codeHostOf(ctx);
      if (!host.ok) return host.result;
      const { deps } = host;
      // a held play pushes nothing: the `push_play` node after the approval is the push (P10f-b)
      const holds = ctx.params.delivery === 'hold';
      if (!holds) {
        const refused = await guardPublicWrite(ctx, deps.security, 'push');
        if (refused !== undefined) return refused;
      }

      const playId = playIdOfVisit(ctx.key);
      try {
        if (!(await port.exists(playId))) {
          const from = ctx.params.from;
          if (from !== 'issue' && from !== 'pr' && from !== 'ci_log') {
            return { kind: 'failed', reason: 'run_play_source_invalid' };
          }
          const built = await needOf(ctx, deps, from);
          if ('failure' in built) return built.failure;
          const delivery = await deliveryOf(ctx, deps, holds);
          if (delivery !== undefined && 'failure' in delivery) return delivery.failure;
          const opened = await port.open({
            playId,
            scenarioId: ctx.scenarioId,
            need: built.need,
            ...(delivery === undefined ? {} : { delivery: delivery.settings }),
          });
          if (!opened.ok) {
            return {
              kind: 'failed',
              reason: 'play_refused',
              detail: `${opened.code}: ${opened.message}`,
            };
          }
        }
        if (ctx.params.from === 'issue') {
          const issue = numberOf(ctx, 'issue');
          if (issue !== undefined) await port.link(playId, { issue });
        }
        const { clock, settings } = ctx.deps;
        let deadline: number | null = null;
        if (typeof ctx.params.timeout === 'string') {
          const saved = ctx.memo.get('deadline');
          deadline =
            typeof saved === 'number' ? saved : clock.now() + durationMs(ctx.params.timeout);
          if (typeof saved !== 'number') await ctx.memo.set('deadline', deadline);
        }
        for (;;) {
          const outcome = await port.outcome(playId);
          if (outcome !== undefined) return await finish(ctx, playId, outcome);
          const left = deadline === null ? Number.POSITIVE_INFINITY : deadline - clock.now();
          if (left <= 0) {
            return {
              kind: 'failed',
              reason: 'play_timeout',
              detail: `the play ${playId} is still running`,
            };
          }
          if (!(await sleepOrAbort(clock, Math.min(settings.waitEventPollMs, left), ctx.signal))) {
            return { kind: 'cancelled', reason: 'aborted' };
          }
        }
      } catch (error) {
        return portFailure(error);
      }
    },
    async onCancel(ctx: StepContext): Promise<void> {
      const playId = playIdOfVisit(ctx.key);
      const report = async (outcome: WorkflowPlayCancelOutcome, detail?: string): Promise<void> => {
        await ctx.deps.store.events.append({
          ...buildDaemonEvent('workflow.play.cancelled', {
            runId: ctx.runId,
            node: ctx.node,
            play: playId,
            outcome,
            ...(detail === undefined ? {} : { detail: detail.slice(0, 500) }),
          }),
          scenarioId: ctx.scenarioId,
          playId: ctx.runId,
        });
      };
      try {
        const result = await port.cancel(playId, `The run ${ctx.runId} was cancelled.`);
        if (result !== 'not_found') await report(result);
      } catch (error) {
        // A play that keeps running is the Producer's: the event is how they (and the hooks) know.
        await report('failed', situationText(error, 400) ?? 'the cancel was not sent');
      }
    },
  };
}

/**
 * The delivery settings the play opens with, or `undefined` for a play that delivers as always.
 * `base: pr` reads the pull request now and pins the play to its branch and head (P10f-b): a head
 * that moves later is found by the `push_play` step, which refuses to push on top of it.
 */
async function deliveryOf(
  ctx: StepContext,
  deps: CodeHostStepDeps,
  hold: boolean,
): Promise<{ readonly settings: DeliverySettings } | { readonly failure: StepResult } | undefined> {
  if (ctx.params.base !== 'pr') return hold ? { settings: { hold } } : undefined;
  const number = numberOf(ctx, 'pr');
  if (number === undefined) {
    return { failure: { kind: 'failed', reason: 'run_play_base_needs_pr' } };
  }
  const repo = await deps.repoOf(ctx.scenarioId);
  const pr = await deps.codeHost.fetchPullRequest({ repo, number });
  if (pr.state !== 'open') {
    return {
      failure: {
        kind: 'failed',
        reason: 'pr_not_open',
        detail: `the pull request #${String(number)} is ${pr.state}`,
      },
    };
  }
  return { settings: { hold, base: { branch: pr.headBranch, sha: pr.headSha } } };
}

async function finish(
  ctx: StepContext,
  playId: string,
  outcome: PlayRunOutcome,
): Promise<StepResult> {
  const held = outcome.held;
  const result = {
    playId,
    state: outcome.state,
    held: held !== undefined,
    branch: outcome.branch,
    prNumber: outcome.pullRequest?.number ?? 0,
    prUrl: outcome.pullRequest?.url ?? '',
    summary: outcome.summary,
  };
  await ctx.deps.store.blackboard.put({
    playId: ctx.runId,
    key: runPlayKey(ctx.node),
    value: result,
    author: 'daemon',
  });
  return {
    kind: 'done',
    output: {
      ended: outcome.state === 'DONE' ? 'done' : 'cancelled',
      held: held !== undefined,
      delivered: outcome.state === 'DONE' && held === undefined,
      branch: result.branch,
      pr_number: result.prNumber,
      pr_url: result.prUrl,
      summary: result.summary,
      play_id: playId,
    },
  };
}

/** A port the orchestration binds when it exists (the workflows are composed before it). */
export interface LatePlayRunPort {
  readonly port: PlayRunPort;
  bind(real: PlayRunPort): void;
}

export function createLatePlayRunPort(): LatePlayRunPort {
  let real: PlayRunPort | undefined;
  const bound = (): PlayRunPort => {
    if (real === undefined) throw new Error('the daemon has no plays to run (no orchestration)');
    return real;
  };
  return {
    port: {
      exists: async (playId) => await bound().exists(playId),
      open: async (request) => await bound().open(request),
      outcome: async (playId) => await bound().outcome(playId),
      link: async (playId, origin) => {
        await bound().link(playId, origin);
      },
      cancel: async (playId, reason) => await bound().cancel(playId, reason),
    },
    bind(port) {
      real = port;
    },
  };
}
