// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the events of the MCP server of Phase 11c, P13 (N336). Registered in
 * `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; strict objects.
 *
 * The three `mcp.task.*` are named in the plan (docs/28); the fields and the other two events
 * (`mcp.elicitation.answered`, `mcp.skills.digest_mismatch`) are [proposta]. None carries the text
 * of a question, an answer, a tool argument or a prompt: only names, ids and counts.
 */

const text = z.string().min(1).max(256);

/** The ids that tie a task to its play, as the other events of an attempt carry them (N54). */
const taskCorrelation = {
  playId: z.string().min(1).optional(),
  demandId: z.string().min(1).optional(),
  attemptId: z.string().min(1),
};

/** Where the work of a task runs: a tool of the framework (`ask_director`) or of a plugin. */
export const MCP_TASK_SOURCES = ['framework', 'plugin'] as const;

/** `mcp.task.started`: a long call became an MCP task (`mcp.long_calls: task`, or `auto` with the extension). */
export const McpTaskStartedPayloadSchema = z.strictObject({
  taskId: text,
  tool: text,
  source: z.enum(MCP_TASK_SOURCES),
  /** The value of `mcp.long_calls` that made it a task. */
  mode: z.enum(['task', 'auto']),
  ...taskCorrelation,
});
export type McpTaskStartedPayload = z.infer<typeof McpTaskStartedPayloadSchema>;

/**
 * `mcp.task.input_required`: the task waits for the Producer (`approval`: the card of a plugin tool;
 * `elicitation`: a plugin asked for input). The client sees the status `input_required`; the answer
 * comes through the Producer's approval queue, never through the client.
 */
export const McpTaskInputRequiredPayloadSchema = z.strictObject({
  taskId: text,
  tool: text,
  reason: z.enum(['approval', 'elicitation']),
  ...taskCorrelation,
});
export type McpTaskInputRequiredPayload = z.infer<typeof McpTaskInputRequiredPayloadSchema>;

/** The last states of a task. `expired`: its time to live ended before the work did. */
export const MCP_TASK_FINAL_STATUSES = ['completed', 'failed', 'cancelled', 'expired'] as const;

/** `mcp.task.finished`: the task ended. */
export const McpTaskFinishedPayloadSchema = z.strictObject({
  taskId: text,
  tool: text,
  status: z.enum(MCP_TASK_FINAL_STATUSES),
  durationMs: z.int().min(0),
  ...taskCorrelation,
});
export type McpTaskFinishedPayload = z.infer<typeof McpTaskFinishedPayloadSchema>;

/**
 * `mcp.elicitation.answered`: a plugin asked for input (`elicitation/create`) and the Producer's
 * approval queue answered it (not the client). `outcome` is what the plugin got back. [proposta]
 */
export const McpElicitationAnsweredPayloadSchema = z.strictObject({
  plugin: text,
  outcome: z.enum(['accept', 'decline', 'cancel']),
  /**
   * `approved`, `denied`: the Producer's answer; `unavailable`: nobody could be asked (the daemon
   * is still starting); `cancelled`: the question was withdrawn; `unsupported`: a form with fields
   * to fill, which a yes or a no cannot answer (declined).
   */
  reason: z.enum(['approved', 'denied', 'unavailable', 'cancelled', 'unsupported']),
});
export type McpElicitationAnsweredPayload = z.infer<typeof McpElicitationAnsweredPayloadSchema>;

/**
 * `mcp.skills.digest_mismatch`: with `mcp.skills: role_prompts`, the text of a role prompt of a
 * bundle does not match the digest the bundle was approved with, so it was not put into the role
 * prompt. [proposta]
 */
export const McpSkillsDigestMismatchPayloadSchema = z.strictObject({
  bundle: text,
  role: text,
  expected: z.string().regex(/^[0-9a-f]{64}$/u),
  actual: z.string().regex(/^[0-9a-f]{64}$/u),
});
export type McpSkillsDigestMismatchPayload = z.infer<typeof McpSkillsDigestMismatchPayloadSchema>;
