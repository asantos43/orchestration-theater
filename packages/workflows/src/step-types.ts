// SPDX-License-Identifier: MPL-2.0
import { DELIVERY_MODES, type RoleId } from '@otheater/core';
import { z } from 'zod';
import { relativePathProblem } from './code-path.js';
import { DURATION_PATTERN } from './definition.js';
import { FieldTypeSchema, FIELD_NAME_PATTERN, NO_OUTPUT, type FieldType } from './field-types.js';
import { compileJsonSchema } from './json-schema-check.js';

/**
 * The step types the engine knows (docs/24, §4). This package only declares them: the params, the
 * typed output the conditions read, the role, the effects and the safe points. The runtime that
 * executes them is in the daemon (P2, P3). A new step type only comes in through an official
 * module, so through a new version; what does not change the engine goes through `call_tool`.
 */

/** A write that others see: what `workflows.security.require_approval` names. */
export const PUBLIC_WRITES = ['push', 'comment', 'label'] as const;
export type PublicWrite = (typeof PUBLIC_WRITES)[number];

/** What a step can cause, for the permissions of a package (N298) and the audit. */
export const STEP_EFFECTS = [
  'none',
  'read_code_host',
  'write_code_host',
  'agent',
  'workspace',
  'producer',
  'notify',
  'tool',
] as const;
export type StepEffect = (typeof STEP_EFFECTS)[number];

export interface StepRoleSpec {
  /** The role when the node names none; absent when `required`. */
  readonly default?: RoleId;
  /**
   * The roles a node may name: a list, or `'registered'` for every role of the role registry (the
   * `agent` step; Phase 11c, P2), which the validation checks against the roles it was given.
   */
  readonly allowed: readonly RoleId[] | 'registered';
  /** The node must name its role (the `agent` step has no default). */
  readonly required?: boolean;
}

export interface StepTypeSpec {
  readonly id: string;
  readonly description: string;
  /** The params of a node of this type. */
  readonly params: z.ZodType;
  /** The typed output, read by `output.<field>` in the conditions of the edges that leave it. */
  readonly output: FieldType;
  /**
   * The typed output of a node with these params, when it depends on them (the `output` schema of
   * the `agent` step); absent, {@link StepTypeSpec.output}.
   */
  readonly outputFor?: (params: Readonly<Record<string, unknown>>) => FieldType;
  /** `null`: the step uses no role. */
  readonly role: StepRoleSpec | null;
  readonly effects: readonly StepEffect[];
  /**
   * The effects of a node with these params, when they depend on them (the `deliver` step, whose
   * `applied_change` mode calls a tool of a plugin instead of writing code); absent,
   * {@link StepTypeSpec.effects}.
   */
  readonly effectsFor?: (params: Readonly<Record<string, unknown>>) => readonly StepEffect[];
  /** A run may move to a new version of its definition between steps only at a safe point (N295). */
  readonly safePoint: boolean;
  /** The public writes of a node with these params (already checked against `params`). */
  readonly publicWrites: (params: Readonly<Record<string, unknown>>) => readonly PublicWrite[];
  /**
   * Whether a node of this type stands for the human approval before the public writes after it
   * (or its own). `approval` always does.
   */
  readonly approves: (params: Readonly<Record<string, unknown>>) => boolean;
}

const none = (): readonly PublicWrite[] => [];
const never = (): boolean => false;
const Duration = z.string().regex(DURATION_PATTERN, 'a duration like 30m or 4h');
const NoParams = z.strictObject({});

function role(defaultRole: RoleId, allowed: readonly RoleId[] = [defaultRole]): StepRoleSpec {
  return { default: defaultRole, allowed };
}

/** The typed output of a node: what its params make of it, or what the step type declares. */
export function outputOfStep(
  type: StepTypeSpec,
  params: Readonly<Record<string, unknown>> | undefined,
): FieldType {
  return type.outputFor !== undefined && params !== undefined
    ? type.outputFor(params)
    : type.output;
}

/** The effects of a node: what its params make of them, or what the step type declares. */
export function effectsOfStep(
  type: StepTypeSpec,
  params: Readonly<Record<string, unknown>> | undefined,
): readonly StepEffect[] {
  return type.effectsFor !== undefined && params !== undefined
    ? type.effectsFor(params)
    : type.effects;
}

function spec(
  fields: Omit<StepTypeSpec, 'publicWrites' | 'approves' | 'params'> &
    Partial<Pick<StepTypeSpec, 'publicWrites' | 'approves' | 'params'>>,
): StepTypeSpec {
  return { params: NoParams, publicWrites: none, approves: never, ...fields };
}

/** Generic steps (docs/24, §4). */
export const GENERIC_STEP_TYPES: readonly StepTypeSpec[] = [
  spec({
    id: 'call_tool',
    description: 'Calls a framework or plugin tool, by MCP, out of the process.',
    params: z.strictObject({
      tool: z.string().min(1),
      args: z.record(z.string(), z.unknown()).optional(),
      timeout: Duration.optional(),
    }),
    output: { object: { ok: 'boolean', result: 'unknown' } },
    role: null,
    effects: ['tool'],
    safePoint: true,
  }),
  spec({
    id: 'wait_event',
    description: 'Waits for a typed event, with a deadline.',
    params: z.strictObject({
      event: z.string().min(1),
      filter: z.record(z.string(), z.unknown()).optional(),
      timeout: Duration,
    }),
    output: { object: { timed_out: 'boolean', event: 'unknown' } },
    role: null,
    effects: ['none'],
    safePoint: true,
  }),
  spec({
    id: 'branch',
    description: 'Chooses the edge by condition; does nothing else.',
    output: NO_OUTPUT,
    role: null,
    effects: ['none'],
    safePoint: true,
  }),
  spec({
    id: 'approval',
    description: 'Human approval by the chat or the interface, with a deadline.',
    params: z.strictObject({
      prompt: z.string().min(1).optional(),
      timeout: Duration.optional(),
      /**
       * [proposta] `stop`: the run ends as cancelled; `reject`: the output is not approved;
       * `recommended` (Phase 9b, P7): the run goes on with the recommended option, under the rule
       * for a question nobody answers (`chat.unanswered`, or `schedule.unattended_decision` in a
       * task). Without a `timeout` it waits as long as that rule says.
       */
      on_timeout: z.enum(['stop', 'reject', 'recommended']).optional(),
      /** [proposta] (P7) The recommended option; `deny` when the node says none. */
      recommended: z.enum(['allow', 'deny']).optional(),
      /**
       * [proposta] (P7) The approval cannot be undone. When nobody answers, the engine goes on only
       * with `safe_option`, and pauses (the question stays open) when the node names none.
       */
      irreversible: z.boolean().optional(),
      /** [proposta] (P7) The option that is safe when nobody answers an irreversible approval. */
      safe_option: z.enum(['allow', 'deny']).optional(),
    }),
    output: { object: { approved: 'boolean' } },
    role: null,
    effects: ['producer'],
    safePoint: true,
    approves: () => true,
  }),
  spec({
    id: 'notify',
    description: 'Sends a notice to the Producer.',
    params: z.strictObject({ message: z.string().min(1) }),
    output: NO_OUTPUT,
    role: null,
    effects: ['notify'],
    safePoint: true,
  }),
];

const IssueOutput: FieldType = {
  object: {
    number: 'number',
    title: 'string',
    state: { enum: ['open', 'closed'] },
    labels: { list: 'string' },
    author: 'string',
  },
};

/** Code host steps (docs/24, §4): three that only read, two that write in public. */
export const CODE_HOST_STEP_TYPES: readonly StepTypeSpec[] = [
  spec({
    id: 'fetch_issue',
    description: 'Reads the issue of the trigger or of `params.number`.',
    params: z.strictObject({ number: z.number().int().positive().optional() }),
    output: IssueOutput,
    role: null,
    effects: ['read_code_host'],
    safePoint: true,
  }),
  spec({
    id: 'fetch_pr',
    description: 'Reads the pull request of the trigger or of `params.number`.',
    params: z.strictObject({ number: z.number().int().positive().optional() }),
    output: {
      object: {
        number: 'number',
        title: 'string',
        state: { enum: ['open', 'closed', 'merged'] },
        draft: 'boolean',
        labels: { list: 'string' },
        author: 'string',
      },
    },
    role: null,
    effects: ['read_code_host'],
    safePoint: true,
  }),
  spec({
    id: 'fetch_ci_log',
    description: 'Reads the log of the failed checks of a pull request.',
    params: z.strictObject({ max_bytes: z.number().int().positive().optional() }),
    output: { object: { failed: 'boolean', checks: { list: 'string' } } },
    role: null,
    effects: ['read_code_host'],
    safePoint: true,
  }),
  spec({
    id: 'comment',
    description:
      'Comments on the issue or the pull request. The body is `body` (it may read an earlier node, ' +
      'as ${nodes.<node>.summary}).',
    params: z.strictObject({
      target: z.enum(['issue', 'pr']),
      body: z.string().min(1).optional(),
    }),
    output: { object: { url: 'string' } },
    role: null,
    effects: ['write_code_host'],
    safePoint: true,
    publicWrites: () => ['comment'],
  }),
  spec({
    id: 'label',
    description: 'Adds or removes labels on the issue or the pull request.',
    params: z.strictObject({
      target: z.enum(['issue', 'pr']),
      add: z.array(z.string().min(1)).optional(),
      remove: z.array(z.string().min(1)).optional(),
    }),
    output: NO_OUTPUT,
    role: null,
    effects: ['write_code_host'],
    safePoint: true,
    publicWrites: () => ['label'],
  }),
];

/**
 * The steps of the play (docs/24, §4), with the outputs of the events of the machine of today
 * (`PLAN_SUBMITTED.hasOpenQuestions`, `PLAN_REVIEWED.approved` and the others). [proposta]
 */
export const PLAY_STEP_TYPES: readonly StepTypeSpec[] = [
  spec({
    id: 'plan',
    description: 'The Director writes the plan of the need.',
    params: z.strictObject({ prompt: z.string().min(1).optional() }),
    // `submit_failed`: the session spent `limits.submit_retries` and the plan is still invalid.
    output: { object: { has_open_questions: 'boolean', submit_failed: 'boolean' } },
    role: role('director'),
    effects: ['agent'],
    safePoint: true,
  }),
  spec({
    id: 'clarify',
    description: 'Asks the open questions of the plan to the Producer.',
    output: NO_OUTPUT,
    role: null,
    effects: ['producer'],
    safePoint: true,
  }),
  spec({
    id: 'review',
    description: 'The Reviewer reviews the plan or the script.',
    params: z.strictObject({ subject: z.enum(['plan', 'script']) }),
    // `kept_all`: every demand of the script was kept from the previous one (N84), so nothing is
    // left to run (always false for the plan).
    output: { object: { approved: 'boolean', kept_all: 'boolean' } },
    role: role('reviewer'),
    effects: ['agent'],
    safePoint: true,
  }),
  spec({
    id: 'script',
    description: 'The Scriptwriter turns the plan into the DAG of demands.',
    output: { object: { valid: 'boolean' } },
    role: role('scriptwriter'),
    effects: ['agent'],
    safePoint: true,
  }),
  spec({
    id: 'execute_dag',
    description: 'The Actors run the demands of the script, by the DAG.',
    output: { object: { outcome: { enum: ['completed', 'restart_script', 'restart_plan'] } } },
    role: role('actor'),
    effects: ['agent', 'workspace'],
    // A run in the middle of its demands is not a safe point (N295).
    safePoint: false,
  }),
  spec({
    id: 'integrate',
    description: 'Integrates the branches of the demands.',
    output: { object: { ok: 'boolean' } },
    role: null,
    effects: ['workspace'],
    safePoint: true,
  }),
  spec({
    id: 'critique',
    description: 'The Critic judges the integrated result.',
    // `restart_plan`: the rejections went over `critic_rejections`, a structural failure (5.4).
    output: { object: { approved: 'boolean', restart_plan: 'boolean' } },
    role: role('critic'),
    effects: ['agent'],
    safePoint: true,
  }),
  spec({
    id: 'decide',
    description: 'The Director judges what the rejection of the Critic calls for.',
    output: { object: { decision: { enum: ['plan', 'script', 'execution', 'producer'] } } },
    role: role('director'),
    effects: ['agent'],
    safePoint: true,
  }),
  spec({
    id: 'deliver',
    description: 'Delivers by branch, PR, merge or a tool of a plugin, by `delivery.mode`.',
    params: z
      .strictObject({
        /** Absent: the `delivery.mode` of the rules (5.5, 5.17). */
        mode: z.enum(DELIVERY_MODES).optional(),
        link_issue: z.enum(['fixes', 'refs', 'none']).optional(),
        /**
         * Only with `mode: applied_change` (Phase 11c, P16b): what the node delivers. The plugin
         * and the tool that applies it (the public name is `<plugin>__<tool>`), the tool that takes
         * it back, the target and the arguments of the call. [proposta]
         */
        plugin: z.string().min(1).optional(),
        tool: z.string().min(1).optional(),
        undo_tool: z.string().min(1).optional(),
        /** Absent: the target the scenario picks for the plugin (`plugins.<id>.target`). */
        target: z.string().min(1).optional(),
        args: z.record(z.string(), z.unknown()).optional(),
      })
      .refine(
        (params) =>
          params.mode === 'applied_change'
            ? params.plugin !== undefined && params.tool !== undefined
            : [params.plugin, params.tool, params.undo_tool, params.target, params.args].every(
                (value) => value === undefined,
              ),
        'plugin and tool go together with mode applied_change, and only with it',
      ),
    // `base_moved`: the base moved and does not merge cleanly; `delivery.base_drift: update` goes
    // back to the script (N83).
    output: { object: { outcome: { enum: ['delivered', 'ask_producer', 'base_moved'] } } },
    // `applied_change` answers `delivered` or `failed` (the Producer did not approve, the tool
    // answered an error, nothing was declared...), and the receipt it left when it did.
    outputFor: (params) =>
      params.mode === 'applied_change'
        ? {
            object: {
              outcome: { enum: ['delivered', 'failed'] },
              receipt: 'string',
              target: 'string',
              external_id: 'string',
              reason: 'string',
            },
          }
        : { object: { outcome: { enum: ['delivered', 'ask_producer', 'base_moved'] } } },
    role: null,
    effects: ['workspace', 'write_code_host'],
    // [proposta] `applied_change` touches neither the workspace nor the code host: it calls a tool
    // of a plugin (`tool`, the effect of `call_tool`), and the tool itself is `external_write`.
    effectsFor: (params) =>
      params.mode === 'applied_change' ? ['tool'] : ['workspace', 'write_code_host'],
    safePoint: true,
    // `applied_change` (Phase 11c, P9) pushes nothing: it calls a tool of a plugin, which the
    // Producer approves in the delivery itself.
    publicWrites: (params) => (params.mode === 'applied_change' ? [] : ['push']),
    // [proposta] With no mode, the delivery follows the `delivery.mode` of the Producer's rules
    // (where `ask` asks before the push); `ask` itself asks, and so does `applied_change` (the
    // approval of the call of the tool). A mode fixed as `pr` or `direct_merge` in the definition
    // goes around those rules, so it needs an `approval` first.
    approves: (params) =>
      params.mode === undefined || params.mode === 'ask' || params.mode === 'applied_change',
  }),
  spec({
    id: 'await_producer',
    description: 'Waits for the choice of the Producer on an exception or a question. [proposta]',
    output: {
      object: { choice: { enum: ['plan', 'script', 'execution', 'deliver', 'cancel'] } },
    },
    role: null,
    effects: ['producer'],
    safePoint: true,
  }),
];

/**
 * The bridge between a generic workflow and the play of today (Phase 11b, P12; decision of the owner
 * of 2026-11-28). [proposta] The params and the output.
 *
 * `run_play` opens a play through the runner that exists (the machine of `pipeline/`), with the need
 * built from the issue, the pull request or the CI log of the run, waits for the play to reach a
 * final state and returns what it left. The play delivers by itself (push and PR, by
 * `delivery.mode`), so the node counts as a `push`: the definition needs an `approval` before it.
 * It goes away when the `play` runs on this engine (P10c).
 */
export const BRIDGE_STEP_TYPES: readonly StepTypeSpec[] = [
  spec({
    id: 'run_play',
    description:
      'Opens a play for the issue, the pull request or the CI log, and waits for its end.',
    params: z.strictObject({
      /** What the need of the play is built from. */
      from: z.enum(['issue', 'pr', 'ci_log']),
      /** Absent: the number the trigger gave (`issue` or `pr` input of the run). */
      number: z.number().int().positive().optional(),
      /** What the play is asked to do with it; absent: a default by `from`. */
      instructions: z.string().min(1).optional(),
      /** The longest the step waits for the play; absent: until it ends. The play keeps running. */
      timeout: Duration.optional(),
      /**
       * [proposta] P10f-b. `push` (default): the play delivers by itself, so the node is a `push`.
       * `hold`: the play does its work and stops before the push; a `push_play` node after the
       * approval pushes it, and this node writes nothing in public.
       */
      delivery: z.enum(['push', 'hold']).optional(),
      /**
       * [proposta] P10f-b. `main` (default): the play works on top of the base branch of the
       * project. `pr`: on top of the head of the pull request (`ci-fix`), pinned to the commit
       * the step read; it needs `from: ci_log` or `pr` and the number of the pull request.
       */
      base: z.enum(['main', 'pr']).optional(),
    }),
    output: {
      object: {
        ended: { enum: ['done', 'cancelled'] },
        // the play stopped before the push (`delivery: hold`); `delivered` is then false
        held: 'boolean',
        delivered: 'boolean',
        branch: 'string',
        pr_number: 'number',
        pr_url: 'string',
        summary: 'string',
        play_id: 'string',
      },
    },
    role: null,
    effects: ['agent', 'workspace', 'write_code_host'],
    // A run in the middle of a play is not a safe point (N295).
    safePoint: false,
    // a held play pushes nothing: the `push_play` node after the approval is the push (P10f-b)
    publicWrites: (params) => (params.delivery === 'hold' ? [] : ['push']),
  }),
  spec({
    id: 'push_play',
    description:
      'Pushes the work of a play that stopped before the push: to a pull request of its own, or to ' +
      'the branch of the pull request it worked on. Needs an approval first.',
    params: z.strictObject({
      /** The id of the `run_play` node (with `delivery: hold`) whose play is pushed. */
      play: z.string().regex(/^[a-z][a-z0-9_-]*$/, 'the id of a node'),
      /** `pr` (default): push and open a pull request. `pr_branch`: push to the branch of the pull request. */
      target: z.enum(['pr', 'pr_branch']).optional(),
      /** With `pr_branch`: absent, the number the trigger gave (`pr` input of the run). */
      number: z.number().int().positive().optional(),
    }),
    output: {
      object: {
        pushed: 'boolean',
        branch: 'string',
        sha: 'string',
        pr_number: 'number',
        pr_url: 'string',
        // one line for a comment: what was pushed, where, and the pull request
        summary: 'string',
      },
    },
    role: null,
    effects: ['workspace', 'write_code_host'],
    // A run in the middle of a push is not a safe point (N295).
    safePoint: false,
    publicWrites: () => ['push'],
  }),
];

/**
 * The generic `agent` step (Phase 11b, P10f-a; decision N337 of the owner, 2026-11-28). [proposta]
 * The params and the output.
 *
 * The node names the role (`role:` of the node, required, one that exists in the registry), the
 * `prompt` (it may read an earlier node, as `${nodes.read.title}`), the `output` schema (the fields
 * the answer must have, in the types of the conditions) and a `timeout`. The answer is the text of
 * the agent (`summary`) and the fields of the schema, checked before the run moves on: a field
 * missing or of another type is an error of the step with its reason, never a value that goes on.
 * The step opens a session of the role (the Director's, or an Executor's in a worktree of the
 * repository), so it spends quota; it does not push.
 *
 * `context` reads the issue, the pull request or the CI log of the run and puts it in the prompt
 * as untrusted text (`number`: absent, the one the trigger gave), the way `run_play` builds its need.
 */
export const AGENT_STEP_TYPES: readonly StepTypeSpec[] = [
  spec({
    id: 'agent',
    description:
      'Runs one agent of a role on a prompt and returns its answer: a summary and the fields of the ' +
      'output schema. Opens a session and spends quota; writes nothing in public.',
    params: z.strictObject({
      prompt: z.string().min(1),
      /** The fields the answer must have; `summary` is always there and cannot be declared. */
      output: z
        .record(
          z.string().regex(FIELD_NAME_PATTERN, 'a field is lowercase snake case'),
          FieldTypeSchema,
        )
        .refine((fields) => !Object.hasOwn(fields, 'summary'), 'summary is always in the output')
        .optional(),
      /** What the prompt carries besides its text; absent: nothing. */
      context: z.enum(['issue', 'pr', 'ci_log']).optional(),
      /** With `context`: absent, the number the trigger gave (`issue` or `pr` input of the run). */
      number: z.number().int().positive().optional(),
      /** The longest the step waits for the agent; absent: `workflows.runtime.agent.timeout`. */
      timeout: Duration.optional(),
    }),
    output: { object: { summary: 'string' } },
    outputFor: (params) => ({
      object: {
        summary: 'string',
        ...((params.output ?? {}) as Readonly<Record<string, FieldType>>),
      },
    }),
    role: { required: true, allowed: 'registered' },
    effects: ['agent'],
    // A run in the middle of an agent session is not a safe point (the session is not resumed).
    safePoint: false,
  }),
];

/**
 * The params the two steps of `bundle-author` share (Phase 11c, P15): the header of the draft and
 * its files. Each may be a reference to an earlier node (`${nodes.draft.files}`), which the runtime
 * resolves before the step runs, so a field accepts the reference as text. [proposta]
 */
const DraftParams = {
  id: z.string().min(1),
  version: z.string().min(1),
  description: z.string().min(1).optional(),
  files: z.union([
    z.string().min(1),
    z.array(z.strictObject({ path: z.string().min(1), content: z.string() })).min(1),
  ]),
};

/**
 * The steps of the `bundle-author` workflow (Phase 11c, P15, D13). [proposta] Both: the plan fixes
 * `validate_bundle` and the delivery by `bundle_author.delivery`; the names, params and outputs are
 * ours.
 *
 * - `validate_bundle` writes the `bundle.yaml` of a draft (the files an agent wrote), reads it back
 *   with the validator of the installer and says what it would bring and ask. It installs nothing,
 *   signs nothing, writes nothing outside a staging folder it removes. An invalid draft is not an
 *   error of the step: `valid` is false, `reason` and `detail` say why, and the event
 *   `bundle.draft.invalid` tells it.
 * - `deliver_bundle` puts the draft where `bundle_author.delivery` says: a folder
 *   (`bundle_author.output_dir`) or a branch and a pull request of the repository of the scenario.
 *   The `pr` mode pushes, so it counts as a public write and the workflow needs an `approval` before
 *   it. It never installs the bundle.
 */
export const BUNDLE_AUTHOR_STEP_TYPES: readonly StepTypeSpec[] = [
  spec({
    id: 'validate_bundle',
    description:
      'Seals a draft of a bundle (bundle.yaml with the hashes), checks it with the validator of the ' +
      'installer and shows its permissions. Installs nothing.',
    params: z.strictObject(DraftParams),
    output: {
      object: {
        valid: 'boolean',
        bundle_id: 'string',
        version: 'string',
        hash: 'string',
        files: 'number',
        plugin: 'boolean',
        permissions: 'string',
        reason: 'string',
        detail: 'string',
      },
    },
    role: null,
    effects: ['workspace'],
    safePoint: true,
  }),
  spec({
    id: 'deliver_bundle',
    description:
      'Delivers a validated draft of a bundle: a folder, or a branch and a pull request. Never ' +
      'installs or signs it.',
    params: z.strictObject({
      ...DraftParams,
      /** The `hash` of `validate_bundle`: the draft delivered must be the one that was validated. */
      expected_hash: z.string().min(1).optional(),
    }),
    output: {
      object: {
        delivered: 'boolean',
        delivery: { enum: ['folder', 'pr'] },
        location: 'string',
        reason: 'string',
      },
    },
    role: null,
    effects: ['workspace', 'write_code_host'],
    safePoint: true,
    // `pr` pushes; `folder` writes nothing in public, but the node does not know the mode (it is a
    // setting read at run time), so the validator asks for the approval in both.
    publicWrites: () => ['push'],
  }),
];

/** The names `code` always puts in its output; a declared field cannot take them. */
export const CODE_RESERVED_OUTPUT_FIELDS = ['exit_code', 'stdout', 'stderr', 'truncated'] as const;

/** Where the script of a `code` step lives: the folder of the task, or the one of the workflow. */
export const CODE_SCRIPT_BASES = ['task', 'workflow'] as const;
export type CodeScriptBase = (typeof CODE_SCRIPT_BASES)[number];

/** How a `delivery` step reaches its recipient. [proposta] One way for now; the enum stays open. */
export const DELIVERY_VIAS = ['plugin_tool'] as const;
export type DeliveryVia = (typeof DELIVERY_VIAS)[number];

/** The name of an argument of a tool: the shape the manifests of the plugins use. */
const TOOL_ARG_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/** A JSON Schema of the params: an object the engine can turn into a check. */
const JsonSchemaParam = z.record(z.string(), z.unknown()).superRefine((schema, context) => {
  const compiled = compileJsonSchema(schema);
  if (!compiled.ok) context.addIssue({ code: 'custom', message: compiled.error });
});

/**
 * The typed steps (Phase 9b, P2; architecture 5.20, "Passos tipados"). [proposta] The params, the
 * outputs and the reasons of failure are ours; the architecture fixes what each one does.
 *
 * - `code` runs a script of the task or workflow folder with no model, under the `ProcessLauncher`
 *   and the sandbox the daemon already uses for local tools. It has an idempotency key (the
 *   `runEffect` of the visit, handed to the script as `OT_IDEMPOTENCY_KEY`) and a timeout. The
 *   output is `exit_code`, `stdout`, `stderr`, `truncated` and the fields of `output` (the script
 *   prints them as one JSON object on stdout). The path is relative and never has `..`.
 * - `model` makes one call to a role, with no tools, and validates the answer against a JSON Schema
 *   (and the input, when it has a schema). A schema failure ends the step with its reason.
 * - `delivery` sends the final artifact through a tool of a plugin to a recipient that the
 *   definition fixes (never read from an earlier node), so what the model wrote cannot choose where
 *   it goes. Only `via: plugin_tool` until the `Notifier` is there.
 */
export const TASK_STEP_TYPES: readonly StepTypeSpec[] = [
  spec({
    id: 'code',
    description:
      'Runs a script of the task or workflow folder with no model, in the sandbox of the local ' +
      'tools, with an idempotency key and a timeout. The output is its exit code, its text and ' +
      'the fields it declares.',
    params: z.strictObject({
      script: z
        .string()
        .min(1)
        .superRefine((path, context) => {
          const problem = relativePathProblem(path);
          if (problem !== null) context.addIssue({ code: 'custom', message: problem });
        }),
      /** The folder the script is looked for in; absent: the folder of the task. */
      from: z.enum(CODE_SCRIPT_BASES).optional(),
      args: z.array(z.string()).max(64).optional(),
      /** The fields the script prints as one JSON object on stdout; absent: only the text. */
      output: z
        .record(
          z.string().regex(FIELD_NAME_PATTERN, 'a field is lowercase snake case'),
          FieldTypeSchema,
        )
        .refine(
          (fields) => CODE_RESERVED_OUTPUT_FIELDS.every((name) => !Object.hasOwn(fields, name)),
          `${CODE_RESERVED_OUTPUT_FIELDS.join(', ')} are always in the output`,
        )
        .optional(),
      /** The longest the script runs; absent: `workflows.runtime.code.timeout`. */
      timeout: Duration.optional(),
    }),
    output: {
      object: { exit_code: 'number', stdout: 'string', stderr: 'string', truncated: 'boolean' },
    },
    outputFor: (params) => ({
      object: {
        exit_code: 'number',
        stdout: 'string',
        stderr: 'string',
        truncated: 'boolean',
        ...((params.output ?? {}) as Readonly<Record<string, FieldType>>),
      },
    }),
    role: null,
    effects: ['workspace'],
    // A run in the middle of a process is not a safe point.
    safePoint: false,
  }),
  spec({
    id: 'model',
    description:
      'One call to a role, with no tools, whose answer is checked against a JSON Schema. A ' +
      'schema failure ends the step with its reason.',
    params: z.strictObject({
      prompt: z.string().min(1),
      /** What the call is about, as JSON; checked against `input_schema` when there is one. */
      input: z.json().optional(),
      input_schema: JsonSchemaParam.optional(),
      /** The JSON Schema the answer must follow. */
      output_schema: JsonSchemaParam,
      /** The longest the step waits for the answer; absent: `workflows.runtime.model.timeout`. */
      timeout: Duration.optional(),
    }),
    output: { object: { result: 'unknown' } },
    role: { required: true, allowed: 'registered' },
    effects: ['agent'],
    // The session of the call is not resumed.
    safePoint: false,
  }),
  spec({
    id: 'delivery',
    description:
      'Sends the final artifact through a tool of a plugin to a recipient the definition fixes.',
    params: z
      .strictObject({
        via: z.enum(DELIVERY_VIAS),
        /** The public name of the tool, `<plugin>__<tool>`. */
        tool: z.string().min(1),
        /** Where it goes. Fixed text: no `${` (an earlier node cannot choose the recipient). */
        recipient: z
          .string()
          .min(1)
          .refine((text) => !text.includes('${'), 'the recipient is fixed in the definition'),
        /** The argument of the tool that takes the recipient. */
        recipient_arg: z.string().regex(TOOL_ARG_NAME, 'the name of an argument of the tool'),
        /** What is sent: usually a reference to an earlier node (`${nodes.write.result}`). */
        artifact: z.json(),
        /** The argument of the tool that takes the artifact. */
        artifact_arg: z.string().regex(TOOL_ARG_NAME, 'the name of an argument of the tool'),
        /** Other arguments of the tool, as they are. */
        args: z.record(z.string(), z.unknown()).optional(),
        timeout: Duration.optional(),
      })
      .superRefine((params, context) => {
        // The recipient and the artifact each have their own argument, and `args` cannot take either.
        if (params.recipient_arg === params.artifact_arg) {
          context.addIssue({
            code: 'custom',
            path: ['artifact_arg'],
            message: 'the recipient and the artifact go in different arguments',
          });
        }
        for (const name of [params.recipient_arg, params.artifact_arg]) {
          if (params.args !== undefined && Object.hasOwn(params.args, name)) {
            context.addIssue({
              code: 'custom',
              path: ['args', name],
              message: `${name} is set by the step: it cannot also be in args`,
            });
          }
        }
      }),
    output: { object: { delivered: 'boolean', recipient: 'string', result: 'unknown' } },
    role: null,
    effects: ['tool'],
    safePoint: true,
  }),
];

/** The registry of step types of engine version 1. */
export const BUILTIN_STEP_TYPES: readonly StepTypeSpec[] = [
  ...GENERIC_STEP_TYPES,
  ...CODE_HOST_STEP_TYPES,
  ...PLAY_STEP_TYPES,
  ...BRIDGE_STEP_TYPES,
  ...AGENT_STEP_TYPES,
  ...BUNDLE_AUTHOR_STEP_TYPES,
  ...TASK_STEP_TYPES,
];

/** A lookup by id; a duplicated id is an error of the caller. */
export function stepTypeRegistry(
  types: readonly StepTypeSpec[],
): ReadonlyMap<string, StepTypeSpec> {
  const map = new Map<string, StepTypeSpec>();
  for (const type of types) {
    if (map.has(type.id)) throw new Error(`step type ${type.id} declared twice`);
    map.set(type.id, type);
  }
  return map;
}
