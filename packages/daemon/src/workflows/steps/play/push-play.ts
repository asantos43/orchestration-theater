// SPDX-License-Identifier: MPL-2.0
import { hasErrorCode } from '@otheater/core';
import {
  buildDaemonEvent,
  type WorkflowPushRefusal,
  type WorkflowPushTarget,
} from '@otheater/protocol';
import type { PlayDeliveries } from '../../../orchestration/play-effects.js';
import { codeHostOf, guardPublicWrite, numberOf, portFailure } from '../codehost/support.js';
import type { JsonObject } from '@otheater/core';
import type { StepContext, StepResult, StepRunner } from '../types.js';
import { runPlayKey } from './run-play.js';

/**
 * `push_play` (Phase 11b, P10f-b; docs/24 section 11): the push of a play that stopped before it.
 * `run_play` with `delivery: hold` does the work and leaves it on the local branch of the play; this
 * step, after the `approval` of the Producer, is what leaves the machine. With a Deny there is
 * no such step, so nothing is pushed. [proposta] Everything below; the decision of the owner fixes
 * the approval after the work and the push to the branch of the pull request.
 *
 * - `play` names the `run_play` node whose play is pushed (its result is on the blackboard of the
 *   run, `run_play:<node>`).
 * - `target: pr` (default) pushes the branch of the play and opens a pull request, with the text the
 *   play would have delivered with (`OrchestrationEffects.deliverHeld`).
 * - `target: pr_branch` pushes to the branch of the pull request the play worked on, after the
 *   checks below, and opens nothing. It never forces: a branch that moved is `pr_moved`.
 * - A step with a public write needs an approved `approval` first: the validator refuses a
 *   definition without it and `guardPublicWrite` checks it again at run time.
 * - Every refusal is a failed step with its reason and a `workflow.push.refused` event; every push
 *   is a `workflow.push.completed` event, whose count is the cap of `pr_branch_max_attempts`.
 */

export const PUSH_PLAY_STEP = 'push_play';

/** A late port, bound when the orchestration exists (the workflows are composed before it). */
export interface LatePlayDeliveries {
  readonly deliveries: PlayDeliveries;
  bind(real: PlayDeliveries): void;
}

export function createLatePlayDeliveries(): LatePlayDeliveries {
  let real: PlayDeliveries | undefined;
  const bound = (): PlayDeliveries => {
    if (real === undefined) throw new Error('the daemon has no plays to push (no orchestration)');
    return real;
  };
  return {
    deliveries: {
      heldOf: async (playId) => await bound().heldOf(playId),
      deliverHeld: async (playId) => await bound().deliverHeld(playId),
      pushHeldTo: async (playId, remoteBranch) => await bound().pushHeldTo(playId, remoteBranch),
    },
    bind(port) {
      real = port;
    },
  };
}

/**
 * How many events of `workflow.push.completed` the log holds for a `pr_branch` push to this pull
 * request of this scenario (the number of a pull request repeats across repositories, and a
 * scenario has one repository).
 */
async function pushesTo(ctx: StepContext, pr: number): Promise<number> {
  const log = ctx.deps.store.events;
  let count = 0;
  let cursor = 0;
  for (;;) {
    const page = await log.readFrom(cursor, 500);
    for (const event of page) {
      if (event.type !== 'workflow.push.completed' || event.scenarioId !== ctx.scenarioId) continue;
      const payload = event.payload as { target?: unknown; pr?: unknown };
      if (payload.target === 'pr_branch' && payload.pr === pr) count += 1;
    }
    const last = page[page.length - 1];
    if (last === undefined) return count;
    cursor = last.id;
  }
}

export function createPushPlayStep(deliveries: PlayDeliveries): StepRunner {
  return {
    type: PUSH_PLAY_STEP,
    async run(ctx: StepContext): Promise<StepResult> {
      const host = codeHostOf(ctx);
      if (!host.ok) return host.result;
      const { deps } = host;
      const refused = await guardPublicWrite(ctx, deps.security, 'push');
      if (refused !== undefined) return refused;

      const target: WorkflowPushTarget = ctx.params.target === 'pr_branch' ? 'pr_branch' : 'pr';
      const node = typeof ctx.params.play === 'string' ? ctx.params.play : '';
      const saved = await ctx.deps.store.blackboard.get(ctx.runId, runPlayKey(node));
      const playId = (saved?.value as { playId?: unknown } | undefined)?.playId;
      if (typeof playId !== 'string') {
        return {
          kind: 'failed',
          reason: 'push_play_source_missing',
          detail: `the node "${node}" left no play on this run`,
        };
      }
      // A restart after the push finds what the visit did, and does not look at a branch that
      // moved because of this very push.
      const prior = ctx.memo.get('result');
      if (typeof prior === 'object' && prior !== null && !Array.isArray(prior)) {
        return { kind: 'done', output: prior };
      }
      const refuse = async (
        reason: WorkflowPushRefusal,
        detail: string,
        pr?: number,
      ): Promise<StepResult> => {
        await ctx.deps.store.events.append({
          ...buildDaemonEvent('workflow.push.refused', {
            runId: ctx.runId,
            node: ctx.node,
            target,
            play: playId,
            reason,
            ...(pr === undefined ? {} : { pr }),
            detail: detail.slice(0, 500),
          }),
          scenarioId: ctx.scenarioId,
          playId: ctx.runId,
        });
        return { kind: 'failed', reason, detail };
      };
      const announce = async (done: {
        readonly branch: string;
        readonly sha: string;
        readonly pr: number;
        readonly attempt?: number;
      }): Promise<void> => {
        await ctx.deps.store.events.append({
          ...buildDaemonEvent('workflow.push.completed', {
            runId: ctx.runId,
            node: ctx.node,
            target,
            play: playId,
            ...done,
          }),
          scenarioId: ctx.scenarioId,
          playId: ctx.runId,
        });
      };
      const finish = async (output: JsonObject): Promise<StepResult> => {
        await ctx.memo.set('result', output);
        return { kind: 'done', output };
      };

      try {
        const held = await deliveries.heldOf(playId);
        if (held === undefined) {
          return await refuse('nothing_held', `the play ${playId} did not stop before a push`);
        }
        if (target === 'pr') {
          const result = await deliveries.deliverHeld(playId);
          if (result.kind === 'no_code_host')
            return { kind: 'failed', reason: 'code_host_unavailable' };
          if (result.kind === 'nothing_held') {
            return await refuse('nothing_held', `the play ${playId} did not stop before a push`);
          }
          if (result.kind === 'ambiguous') {
            return {
              kind: 'failed',
              reason: 'push_ambiguous',
              detail: `${result.step}: ${result.reason}`,
            };
          }
          if (result.kind !== 'delivered' || result.pullRequest === undefined) {
            return { kind: 'failed', reason: 'push_not_delivered', detail: result.kind };
          }
          await announce({
            branch: result.branch,
            sha: result.pushedSha,
            pr: result.pullRequest.number,
          });
          return await finish({
            pushed: true,
            branch: result.branch,
            sha: result.pushedSha,
            pr_number: result.pullRequest.number,
            pr_url: result.pullRequest.url,
            summary: `Pushed ${result.branch} (${result.pushedSha.slice(0, 12)}) and opened pull request #${String(result.pullRequest.number)}: ${result.pullRequest.url}`,
          });
        }

        // target: pr_branch. The pull request must still be what the play worked on.
        const number = numberOf(ctx, 'pr');
        if (number === undefined) return { kind: 'failed', reason: 'number_missing' };
        const repo = await deps.repoOf(ctx.scenarioId);
        const pr = await deps.codeHost.fetchPullRequest({ repo, number });
        if (pr.state !== 'open') {
          return await refuse(
            'pr_not_open',
            `the pull request #${String(number)} is ${pr.state}`,
            number,
          );
        }
        if (pr.headBranch !== held.held.base || pr.headSha !== held.held.baseSha) {
          return await refuse(
            'pr_moved',
            `the pull request #${String(number)} is at ${pr.headBranch}@${pr.headSha.slice(0, 12)}, and the play worked on ${held.held.base}@${(held.held.baseSha ?? '?').slice(0, 12)}`,
            number,
          );
        }
        // The push goes to the branch of that name on the remote of the checkout: it must be the
        // head of the pull request, or the pull request lives elsewhere (a fork) and the push would
        // create or move another branch.
        const remoteHead = await deps.codeHost.remoteRef({ repo, branch: pr.headBranch });
        if (remoteHead !== pr.headSha) {
          return await refuse(
            'pr_head_elsewhere',
            `the branch ${pr.headBranch} of the remote is at ${(remoteHead ?? 'nothing').slice(0, 12)}, not at the head of the pull request #${String(number)} (${pr.headSha.slice(0, 12)})`,
            number,
          );
        }
        const done = await pushesTo(ctx, number);
        const max = deps.security.prBranchMaxAttempts;
        if (done >= max) {
          return await refuse(
            'attempts_exhausted',
            `the pull request #${String(number)} already got ${String(done)} pushes (workflows.codehost.pr_branch_max_attempts: ${String(max)})`,
            number,
          );
        }
        let pushed;
        try {
          pushed = await deliveries.pushHeldTo(playId, pr.headBranch);
        } catch (error) {
          if (hasErrorCode(error, 'CONFLICT')) {
            return await refuse(
              'pr_moved',
              'the branch of the pull request cannot be fast-forwarded',
              number,
            );
          }
          throw error;
        }
        if (pushed.kind === 'no_code_host')
          return { kind: 'failed', reason: 'code_host_unavailable' };
        if (pushed.kind === 'nothing_held') {
          return await refuse(
            'nothing_held',
            `the play ${playId} did not stop before a push`,
            number,
          );
        }
        if (pushed.kind === 'unsupported') {
          return await refuse(
            'push_unsupported',
            'the code host cannot push to a branch of another name',
            number,
          );
        }
        if (pushed.kind === 'ambiguous') {
          return { kind: 'failed', reason: 'push_ambiguous', detail: pushed.reason };
        }
        await announce({
          branch: pushed.branch,
          sha: pushed.sha,
          pr: number,
          attempt: done + 1,
        });
        return await finish({
          pushed: true,
          branch: pushed.branch,
          sha: pushed.sha,
          pr_number: number,
          pr_url: pr.url,
          summary: `Pushed a fix (${pushed.sha.slice(0, 12)}) to ${pushed.branch}, the branch of pull request #${String(number)}: ${pr.url}`,
        });
      } catch (error) {
        return portFailure(error);
      }
    },
  };
}
