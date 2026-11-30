// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * The events of the typed steps `code`, `model` and `delivery` (Phase 9b, P2). The run is in the
 * envelope (`playId` is the run's id there). [proposta] The names of the events, of the fields and
 * of the reasons. Each one is a situation that would otherwise only reach the log.
 */

/**
 * Why a `code` step did not start its script.
 *
 * - `path`: the path of the script is absolute or has `..`, or it leaves its folder through a link;
 * - `missing`: there is no file at the path;
 * - `interpreter`: `workflows.runtime.code.interpreters` has none for the extension of the script;
 * - `unconfined`: there is no sandbox and `workflows.runtime.code.unconfined` is `refuse`;
 * - `no_launcher`: the daemon has no way to start a process on this platform.
 */
export const WORKFLOW_CODE_REFUSALS = [
  'path',
  'missing',
  'interpreter',
  'unconfined',
  'no_launcher',
] as const;
export type WorkflowCodeRefusal = (typeof WORKFLOW_CODE_REFUSALS)[number];

/** `workflow.code.refused`: a `code` node did not run its script, and nothing ran. */
export const WorkflowCodeRefusedPayloadSchema = z.strictObject({
  runId: z.string().min(1),
  node: z.string().min(1),
  reason: z.enum(WORKFLOW_CODE_REFUSALS),
  /** The path the node gave (cut at 300 characters). */
  script: z.string().max(300),
  /** What was wrong, in one line. */
  detail: z.string().max(300),
});

/**
 * `workflow.code.unconfined`: a `code` node ran its script with no sandbox around it, because the
 * sandbox is off (`workflows.runtime.code.unconfined` is `allow`, the way the local tools run).
 */
export const WorkflowCodeUnconfinedPayloadSchema = z.strictObject({
  runId: z.string().min(1),
  node: z.string().min(1),
  script: z.string().max(300),
});

/** What of a `model` step did not fit its schema: what the node was given, or what the role answered. */
export const WORKFLOW_MODEL_SCHEMA_SIDES = ['input', 'output'] as const;
export type WorkflowModelSchemaSide = (typeof WORKFLOW_MODEL_SCHEMA_SIDES)[number];

/**
 * What the step did about it. `retried`: `workflows.runtime.model.on_invalid_output` is
 * `retry_once` and the role was asked once more, told what was wrong; `failed`: the step ended with
 * `model_invalid_input` or `model_invalid_output`.
 */
export const WORKFLOW_MODEL_SCHEMA_ACTIONS = ['retried', 'failed'] as const;
export type WorkflowModelSchemaAction = (typeof WORKFLOW_MODEL_SCHEMA_ACTIONS)[number];

/** `workflow.model.schema_invalid`: the input or the answer of a `model` node broke its JSON Schema. */
export const WorkflowModelSchemaInvalidPayloadSchema = z.strictObject({
  runId: z.string().min(1),
  node: z.string().min(1),
  role: z.string().min(1),
  side: z.enum(WORKFLOW_MODEL_SCHEMA_SIDES),
  /** The answer that was checked: 1, or 2 after a retry (always 1 for the input). */
  attempt: z.number().int().min(1).max(2),
  /** What was wrong, one line per problem (cut at 20 lines). */
  problems: z.array(z.string().min(1).max(300)).min(1).max(20),
  action: z.enum(WORKFLOW_MODEL_SCHEMA_ACTIONS),
});

/** How a `delivery` step ended. */
export const WORKFLOW_DELIVERY_OUTCOMES = ['delivered', 'failed'] as const;
export type WorkflowDeliveryOutcome = (typeof WORKFLOW_DELIVERY_OUTCOMES)[number];

/**
 * `workflow.delivery.finished`: a `delivery` node called its tool. `failed` is a tool that
 * answered an error or did not answer (`code` says which); a step that could not try at all (no
 * tool, an ambiguous effect) has no event: it fails with its reason.
 */
export const WorkflowDeliveryFinishedPayloadSchema = z.strictObject({
  runId: z.string().min(1),
  node: z.string().min(1),
  via: z.string().min(1),
  /** The public name of the tool, `<plugin>__<tool>`. */
  tool: z.string().min(1).max(200),
  /** The recipient the definition fixed. */
  recipient: z.string().min(1).max(300),
  outcome: z.enum(WORKFLOW_DELIVERY_OUTCOMES),
  /** For `failed`: the code of the answer (`plugin_failed`, `plugin_timeout`, `timeout`...). */
  code: z.string().min(1).max(100).optional(),
});
