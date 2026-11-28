// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * `workflow.agent.output_invalid` (plan of Phase 11b, P10f-a): an `agent` node got an answer that
 * does not fit the `output` schema of the node (a field missing, of another type, or outside the
 * values of an enum, or no answer at all as an object). The run is in the envelope (`playId` is the
 * run's id there). [proposta] The names of the fields and of the actions.
 *
 * - `retried`: `workflows.runtime.agent.on_invalid_output` is `retry_once`; the agent was asked
 *   once more, told what was wrong;
 * - `failed`: the step failed with `agent_invalid_output` (the key is `fail`, or the second answer
 *   was invalid too).
 */
export const WORKFLOW_AGENT_INVALID_ACTIONS = ['retried', 'failed'] as const;
export type WorkflowAgentInvalidAction = (typeof WORKFLOW_AGENT_INVALID_ACTIONS)[number];

export const WorkflowAgentOutputInvalidPayloadSchema = z.strictObject({
  runId: z.string().min(1),
  /** The `agent` node. */
  node: z.string().min(1),
  /** The role the node named. */
  role: z.string().min(1),
  /** The answer of the agent that was checked: 1, or 2 after a retry. */
  attempt: z.number().int().min(1).max(2),
  /** What was wrong, one line per field (cut at 20 lines). */
  problems: z.array(z.string().min(1).max(300)).min(1).max(20),
  action: z.enum(WORKFLOW_AGENT_INVALID_ACTIONS),
});
