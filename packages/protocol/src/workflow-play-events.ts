// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * `workflow.play.cancelled` (plan of Phase 11b, P10c): a run was cancelled while a `run_play` node
 * had opened a play, so the runtime asked the play to cancel too. The run is in the envelope
 * (`playId` is the run's id there; the play the step opened is `play` here). [proposta] The names
 * of the fields and of the outcomes.
 *
 * - `cancelled`: the play was asked to cancel and its machine took the cancel;
 * - `already_final`: the play had ended before (nothing to cancel);
 * - `failed`: the cancel could not be sent or the play refused it; the play keeps running and is
 *   the Producer's, in the chat. `detail` says why.
 */
export const WORKFLOW_PLAY_CANCEL_OUTCOMES = ['cancelled', 'already_final', 'failed'] as const;
export type WorkflowPlayCancelOutcome = (typeof WORKFLOW_PLAY_CANCEL_OUTCOMES)[number];

export const WorkflowPlayCancelledPayloadSchema = z.strictObject({
  runId: z.string().min(1),
  /** The `run_play` node that opened the play. */
  node: z.string().min(1),
  /** The play the step opened. */
  play: z.string().min(1),
  outcome: z.enum(WORKFLOW_PLAY_CANCEL_OUTCOMES),
  detail: z.string().max(500).optional(),
});

/**
 * Why the conductor of a play stopped (`workflow.play.conductor_lost`, Phase 12, P20). [proposta]
 *
 * - `not_started`: with `workflows.play.engine: workflow_runtime` the play was born, but its
 *   conductor could not be (no active `play` in the library, a definition or inputs the runtime
 *   refused). The play goes on by the `PlayRunner`, as it always did;
 * - `diverged`: the play and the conductor are not in the same state any more (the machine of the
 *   `PlayRunner` took a path the definition does not take: a limit counted another way, a
 *   transition the definition has no edge for). The play goes on by the `PlayRunner`;
 * - `failed`: the run of the conductor ended `failed` for another reason.
 */
export const WORKFLOW_PLAY_CONDUCTOR_LOSSES = ['not_started', 'diverged', 'failed'] as const;
export type WorkflowPlayConductorLoss = (typeof WORKFLOW_PLAY_CONDUCTOR_LOSSES)[number];

/**
 * `workflow.play.conductor_lost` (Phase 12, P20, N338): the run of the generic engine that follows a
 * real play stopped following it. The play is in the envelope (`playId`); `conductor` is the run of
 * the engine. Never ends or touches the play. [proposta] The name and the fields.
 */
export const WorkflowPlayConductorLostPayloadSchema = z.strictObject({
  conductor: z.string().min(1),
  reason: z.enum(WORKFLOW_PLAY_CONDUCTOR_LOSSES),
  /** The node of the definition the conductor was in, when it was in one. */
  node: z.string().min(1).optional(),
  /** The state of the real play the conductor expected (`diverged`). */
  expected: z.string().min(1).optional(),
  /** The state the real play was in (`diverged`). */
  actual: z.string().min(1).optional(),
  detail: z.string().max(500).optional(),
});

/**
 * `delivery.held` (plan of Phase 11b, P10f-b): a play whose `run_play` node asked for the delivery
 * `hold` finished its work and stopped before the push. The branch stays on this machine
 * (`branch`, at `head`, on top of `base`), and nothing left it. A later `push_play` node pushes
 * it, after the approval of the Producer. [proposta] The name and the fields.
 */
export const DeliveryHeldPayloadSchema = z.strictObject({
  playId: z.string().min(1),
  scenarioId: z.string().min(1),
  /** The integration branch of the play (local). */
  branch: z.string().min(1),
  /** The branch the work is for: the base of the project, or the branch of the pull request. */
  base: z.string().min(1),
  /** The commit the branch had when it was held. */
  head: z.string().min(1),
});

/**
 * Where a `push_play` node sends the held branch: `pr` pushes it and opens a pull request,
 * `pr_branch` pushes it on the branch of a pull request that already exists (never forced).
 */
export const WORKFLOW_PUSH_TARGETS = ['pr', 'pr_branch'] as const;
export type WorkflowPushTarget = (typeof WORKFLOW_PUSH_TARGETS)[number];

/**
 * `workflow.push.completed` (P10f-b): a `push_play` node put the held work on the remote. For
 * `pr`, `pr` is the pull request it opened; for `pr_branch`, the one whose branch got the push.
 * The run is in the envelope (`playId` is the run's id there; the play is `play` here).
 */
export const WorkflowPushCompletedPayloadSchema = z.strictObject({
  runId: z.string().min(1),
  node: z.string().min(1),
  target: z.enum(WORKFLOW_PUSH_TARGETS),
  play: z.string().min(1),
  /** The branch that was pushed (on the remote). */
  branch: z.string().min(1),
  /** The commit that is on the remote now. */
  sha: z.string().min(1),
  pr: z.int().positive(),
  /** For `pr_branch`: which push to this pull request this was (the cap of `pr_branch_max_attempts`). */
  attempt: z.int().positive().optional(),
});

/** Why a `push_play` node did not push (the run fails with the same reason). */
export const WORKFLOW_PUSH_REFUSALS = [
  /** The play did not stop before a push: there is nothing held. */
  'nothing_held',
  /** `pr_branch`: the pull request is not open any more. */
  'pr_not_open',
  /** `pr_branch`: the branch of the pull request is not the one the play worked on, or it moved. */
  'pr_moved',
  /**
   * `pr_branch`: the branch of that name on the remote of the checkout is not at the head of the
   * pull request (it comes from a fork, or the remote has no such branch), so a push would create or
   * move another branch.
   */
  'pr_head_elsewhere',
  /** `pr_branch`: the pull request already got `workflows.codehost.pr_branch_max_attempts` pushes. */
  'attempts_exhausted',
  /** `pr_branch`: the code host cannot push to a branch of another name. */
  'push_unsupported',
] as const;
export type WorkflowPushRefusal = (typeof WORKFLOW_PUSH_REFUSALS)[number];

/**
 * `workflow.push.refused` (P10f-b): a `push_play` node refused to push, and nothing left the
 * machine. It is a situation of the engine, not an error of the code host (`workflow.write.refused`
 * is the one for a missing approval).
 */
export const WorkflowPushRefusedPayloadSchema = z.strictObject({
  runId: z.string().min(1),
  node: z.string().min(1),
  target: z.enum(WORKFLOW_PUSH_TARGETS),
  play: z.string().min(1),
  reason: z.enum(WORKFLOW_PUSH_REFUSALS),
  pr: z.int().positive().optional(),
  detail: z.string().max(500).optional(),
});
