// SPDX-License-Identifier: MPL-2.0
import type { JsonObject } from '@otheater/core';
import { z } from 'zod';

/**
 * What a task does when a `code` step of one of its runs fails (Phase 9b, P14; architecture 5.4,
 * judgment point 5, `task_step_failed`). The engine of the workflows has no pause: a step that
 * fails ends the run `failed` [V]. So the judgment is made on the run that ended: the daemon opens
 * the decision `judge.task_step_failed` (it belongs to no play, as the decision of an `agent` node
 * does not), wakes the Director of the task, and the answer is applied here:
 *
 * - `retry`: a new run with the same inputs (the newest version of the definition);
 * - `fix_definition`: a `task.define` over the definition, with the one the Director sends; it
 *   leaves a draft for the Producer, as any `define` does;
 * - `stop`: nothing more;
 * - `skip`: refused, the engine cannot skip a step [N].
 *
 * [proposta] The shape of the decision and of the prompt; the keys are `tasks.step_failed.*`.
 */

/** The kind of the decision: the prefix of the judgment points plus the point. */
export const TASK_STEP_FAILED_KIND = 'judge.task_step_failed';

/** The step type this judgment is for. */
export const TASK_STEP_FAILED_STEP = 'code';

/** The id of the decision of a run: the same after a restart, so there is never a second one. */
export function stepFailedDecisionId(runId: string): string {
  return `${runId}:judge:task_step_failed`;
}

/** What the decision carries (`input` of the row of `decisions`). */
export const StepFailedInputSchema = z.looseObject({
  taskId: z.string().min(1),
  runId: z.string().min(1),
  n: z.int().min(1),
  version: z.string().min(1),
  node: z.string().min(1),
  reason: z.string().min(1),
  streak: z.int().min(1),
  inputs: z.record(z.string(), z.json()),
});
export type StepFailedInput = z.infer<typeof StepFailedInputSchema>;

/** The answer of the Director, once it fits the judgment point. */
export interface StepFailedAnswer {
  readonly action: 'fix_definition' | 'retry' | 'skip' | 'stop';
  readonly definition?: JsonObject | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Where and why a run ended `failed`, from the snapshot of its play; none for another ending. */
export function stepFailureOf(
  snapshot: JsonObject | null,
): { readonly node: string; readonly reason: string } | undefined {
  const machine = snapshot?.machine;
  if (!isRecord(machine) || !isRecord(machine.context)) return undefined;
  const { failure } = machine.context;
  if (!isRecord(failure) || failure.kind !== 'step_failed') return undefined;
  const { node, reason } = failure;
  if (typeof node !== 'string' || node === '') return undefined;
  return { node, reason: typeof reason === 'string' && reason !== '' ? reason : 'step_failed' };
}

/** The node `nodeId` of a task definition (`{workflow: {nodes}}`), when it is there. */
export function nodeOf(definition: unknown, nodeId: string): JsonObject | undefined {
  if (!isRecord(definition) || !isRecord(definition.workflow)) return undefined;
  const { nodes } = definition.workflow;
  if (!isRecord(nodes)) return undefined;
  const node = nodes[nodeId];
  return isRecord(node) ? (node as JsonObject) : undefined;
}

/** The step type of a node (`code`, `agent`, ...), when the definition has the node. */
export function stepTypeOf(definition: unknown, nodeId: string): string | undefined {
  const step = nodeOf(definition, nodeId)?.step;
  return typeof step === 'string' ? step : undefined;
}

/**
 * How many runs in a row, ending at `n`, failed at `node`. `previous` are the records of the runs
 * before `n`, in any order: the count stops at the first one that is not a failure at that node.
 */
export function failureStreak(
  previous: readonly { readonly n: number; readonly status: string; readonly failure?: unknown }[],
  n: number,
  node: string,
): number {
  const byNumber = new Map(previous.map((record) => [record.n, record]));
  let streak = 1;
  for (let at = n - 1; at >= 1; at -= 1) {
    const record = byNumber.get(at);
    if (record?.status !== 'failed') break;
    const failure = record.failure;
    if (!isRecord(failure) || failure.node !== node) break;
    streak += 1;
  }
  return streak;
}

/** What the Director is told through its queue of prompts. */
export function stepFailedPrompt(input: {
  readonly decisionId: string;
  readonly taskId: string;
  readonly runId: string;
  readonly node: string;
  readonly reason: string;
  readonly streak: number;
  readonly retriesLeft: number;
}): string {
  return [
    '#ot-task-step-failed',
    `#ot-decision: ${input.decisionId}`,
    `The \`code\` step "${input.node}" of the task ${input.taskId} failed (run ${input.runId}, reason ${input.reason}, ${String(input.streak)} run(s) in a row). The run ended \`failed\`. Call \`next_action\`, read the decision ${input.decisionId} and settle it with \`decide {decisionId, payload}\`: {"action":"retry"} runs it again (${String(input.retriesLeft)} retr${input.retriesLeft === 1 ? 'y' : 'ies'} left), {"action":"fix_definition","definition":{...}} sends the whole corrected definition (a newer version) as a draft for the Producer, {"action":"stop"} leaves it as it is.`,
  ].join('\n');
}
