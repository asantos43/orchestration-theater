// SPDX-License-Identifier: MPL-2.0
/**
 * The modes of `workflows.runtime.approval.on_timeout` (plan of Phase 11b, P2). [proposta] The
 * same ones the `approval` step takes in its own `on_timeout`: `stop` ends the run as cancelled,
 * `reject` gives `approved: false` and lets the edges decide, and `recommended` (Phase 9b, P7,
 * N362) goes on with the recommended option of the question once the time is up, under the rule
 * `chat.unanswered` or `schedule.unattended_decision` (an irreversible approval goes on only with
 * its safe option, and pauses with none).
 */
export const WORKFLOW_APPROVAL_ON_TIMEOUT = ['stop', 'reject', 'recommended'] as const;
export type WorkflowApprovalOnTimeout = (typeof WORKFLOW_APPROVAL_ON_TIMEOUT)[number];

/**
 * The modes of `workflows.runtime.agent.on_invalid_output` (P10f-a). [proposta] What an `agent`
 * step does when the answer does not fit its `output` schema: `fail` ends the step with
 * `agent_invalid_output`; `retry_once` asks the agent once more, telling it what was wrong, and
 * fails if the second answer is invalid too.
 */
export const WORKFLOW_AGENT_ON_INVALID_OUTPUT = ['fail', 'retry_once'] as const;
export type WorkflowAgentOnInvalidOutput = (typeof WORKFLOW_AGENT_ON_INVALID_OUTPUT)[number];

/**
 * `workflows.runtime` as the engine reads it (plan of Phase 11b, P2). Every key is [proposta]; the
 * schema is in `config.ts`. A duration is in milliseconds; `null` is `off`.
 */
export interface WorkflowRuntimeSettings {
  /** `wait_event.poll`: how often the log is read while a `wait_event` waits. */
  readonly waitEventPollMs: number;
  /** `approval.timeout`: the deadline of an `approval` whose node names none; `null` waits for ever. */
  readonly approvalTimeoutMs: number | null;
  /** `approval.on_timeout`: what an `approval` does at its deadline when the node names no mode. */
  readonly approvalOnTimeout: WorkflowApprovalOnTimeout;
  /** `call_tool.timeout`: the deadline of a `call_tool` whose node names none; `null`: only `plugins.call_timeout`. */
  readonly callToolTimeoutMs: number | null;
  /** `agent.timeout`: the deadline of an `agent` whose node names none; `null` waits for the agent. */
  readonly agentTimeoutMs: number | null;
  /** `agent.on_invalid_output`: what an `agent` does with an answer outside its schema. */
  readonly agentOnInvalidOutput: WorkflowAgentOnInvalidOutput;
}

/** The defaults of `workflows.runtime`, for an engine built without a configuration. */
export const DEFAULT_WORKFLOW_RUNTIME: WorkflowRuntimeSettings = {
  waitEventPollMs: 2_000,
  approvalTimeoutMs: null,
  approvalOnTimeout: 'stop',
  callToolTimeoutMs: null,
  agentTimeoutMs: 1_800_000,
  agentOnInvalidOutput: 'retry_once',
};

/**
 * The part of the resolved `workflows` block this module reads. It is structural, so the module
 * does not import `config.ts` (which imports this one for the mode list).
 */
export interface WorkflowsConfigView {
  readonly runtime: {
    readonly wait_event: { readonly poll: number };
    readonly approval: {
      readonly timeout: number | null;
      readonly on_timeout: WorkflowApprovalOnTimeout;
    };
    readonly call_tool: { readonly timeout: number | null };
    readonly agent: {
      readonly timeout: number | null;
      readonly on_invalid_output: WorkflowAgentOnInvalidOutput;
    };
  };
}

/** `workflows.runtime` of the resolved configuration as the settings the engine reads. */
export function workflowRuntimeSettings(config: WorkflowsConfigView): WorkflowRuntimeSettings {
  const { runtime } = config;
  return {
    waitEventPollMs: runtime.wait_event.poll,
    approvalTimeoutMs: runtime.approval.timeout,
    approvalOnTimeout: runtime.approval.on_timeout,
    callToolTimeoutMs: runtime.call_tool.timeout,
    agentTimeoutMs: runtime.agent.timeout,
    agentOnInvalidOutput: runtime.agent.on_invalid_output,
  };
}
