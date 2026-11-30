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
 * The modes of `workflows.runtime.code.on_resume` (Phase 9b, P2). [proposta] What a `code` step does
 * when the daemon stopped in the middle of its script and the journal cannot say whether it
 * finished: `rerun` runs the script again (the script gets the same `OT_IDEMPOTENCY_KEY`, so it can
 * tell it is a repetition); `fail` ends the step with `effect_ambiguous` and never repeats it.
 */
export const WORKFLOW_CODE_ON_RESUME = ['rerun', 'fail'] as const;
export type WorkflowCodeOnResume = (typeof WORKFLOW_CODE_ON_RESUME)[number];

/**
 * The modes of `workflows.runtime.code.unconfined` (P2). [proposta] What a `code` step does when the
 * daemon has no sandbox (`sandbox` is off or there is none on the platform): `allow` runs the script
 * as the local tools run their commands and writes `workflow.code.unconfined`; `refuse` does not
 * run it and writes `workflow.code.refused`.
 */
export const WORKFLOW_CODE_UNCONFINED = ['allow', 'refuse'] as const;
export type WorkflowCodeUnconfined = (typeof WORKFLOW_CODE_UNCONFINED)[number];

/**
 * The modes of `workflows.runtime.model.on_invalid_output` (P2). [proposta] The same two the `agent`
 * step has: `retry_once` asks the role once more, telling it what was wrong; `fail` ends the step.
 */
export const WORKFLOW_MODEL_ON_INVALID_OUTPUT = ['fail', 'retry_once'] as const;
export type WorkflowModelOnInvalidOutput = (typeof WORKFLOW_MODEL_ON_INVALID_OUTPUT)[number];

/**
 * `workflows.runtime.code.interpreters` (P2). [proposta] The program (and its leading arguments)
 * that runs a script, by the extension of the file. A script whose extension is not here is refused
 * (`workflow.code.refused`, reason `interpreter`): no script runs by its own mode bits.
 */
export type WorkflowCodeInterpreters = Readonly<Record<string, readonly string[]>>;

/** The interpreters the configuration starts with. */
export const DEFAULT_CODE_INTERPRETERS: WorkflowCodeInterpreters = {
  '.js': ['node'],
  '.mjs': ['node'],
  '.sh': ['sh'],
  '.py': ['python3'],
};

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
  /** `code.timeout`: the deadline of a `code` whose node names none; `null`: no deadline. */
  readonly codeTimeoutMs: number | null;
  /** `code.output_max_bytes`: how much of stdout and of stderr a `code` keeps (each). */
  readonly codeOutputMaxBytes: number;
  /** `code.on_resume`: what a `code` does when it cannot tell whether its script finished. */
  readonly codeOnResume: WorkflowCodeOnResume;
  /** `code.unconfined`: what a `code` does with no sandbox. */
  readonly codeUnconfined: WorkflowCodeUnconfined;
  /** `code.interpreters`: the program of each script extension. */
  readonly codeInterpreters: WorkflowCodeInterpreters;
  /** `model.timeout`: the deadline of a `model` whose node names none; `null` waits for the role. */
  readonly modelTimeoutMs: number | null;
  /** `model.on_invalid_output`: what a `model` does with an answer outside its schema. */
  readonly modelOnInvalidOutput: WorkflowModelOnInvalidOutput;
  /** `delivery.timeout`: the deadline of a `delivery` whose node names none; `null`: only `plugins.call_timeout`. */
  readonly deliveryTimeoutMs: number | null;
}

/** The defaults of `workflows.runtime`, for an engine built without a configuration. */
export const DEFAULT_WORKFLOW_RUNTIME: WorkflowRuntimeSettings = {
  waitEventPollMs: 2_000,
  approvalTimeoutMs: null,
  approvalOnTimeout: 'stop',
  callToolTimeoutMs: null,
  agentTimeoutMs: 1_800_000,
  agentOnInvalidOutput: 'retry_once',
  codeTimeoutMs: 600_000,
  codeOutputMaxBytes: 1_048_576,
  codeOnResume: 'rerun',
  codeUnconfined: 'allow',
  codeInterpreters: DEFAULT_CODE_INTERPRETERS,
  modelTimeoutMs: 600_000,
  modelOnInvalidOutput: 'retry_once',
  deliveryTimeoutMs: null,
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
    readonly code: {
      readonly timeout: number | null;
      readonly output_max_bytes: number;
      readonly on_resume: WorkflowCodeOnResume;
      readonly unconfined: WorkflowCodeUnconfined;
      readonly interpreters: WorkflowCodeInterpreters;
    };
    readonly model: {
      readonly timeout: number | null;
      readonly on_invalid_output: WorkflowModelOnInvalidOutput;
    };
    readonly delivery: { readonly timeout: number | null };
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
    codeTimeoutMs: runtime.code.timeout,
    codeOutputMaxBytes: runtime.code.output_max_bytes,
    codeOnResume: runtime.code.on_resume,
    codeUnconfined: runtime.code.unconfined,
    codeInterpreters: runtime.code.interpreters,
    modelTimeoutMs: runtime.model.timeout,
    modelOnInvalidOutput: runtime.model.on_invalid_output,
    deliveryTimeoutMs: runtime.delivery.timeout,
  };
}
