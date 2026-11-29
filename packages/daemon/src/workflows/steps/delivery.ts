// SPDX-License-Identifier: MPL-2.0
import { buildDaemonEvent, type WorkflowDeliveryOutcome } from '@otheater/protocol';
import { durationMs } from '@otheater/workflows';
import { invokeTool } from './call-tool.js';
import type { StepContext, StepResult, StepRunner } from './types.js';

/**
 * The `delivery` step (Phase 9b, P2; architecture 5.20, "Passos tipados"): sends the final
 * artifact through a tool of a plugin to a recipient the definition fixes. [proposta] Everything
 * below; the architecture fixes only that the delivery goes through a plugin tool (the path of
 * `call_tool`) and that the recipient is fixed in the definition.
 *
 * - `via` is `plugin_tool`, the only way until the `Notifier` is on main (the enum stays open).
 * - It calls the tool as `call_tool` does ({@link invokeTool}): a tool that changes something goes
 *   through the journal with the key of the visit, so a restart never delivers twice, and with no
 *   verifier registered by the plugin the effect is `effect_ambiguous` rather than repeated.
 * - The arguments are the `args` of the node, plus `recipient` in the argument `recipient_arg` and
 *   `artifact` in `artifact_arg`. The recipient has no `${` (the validator refuses it): nothing an
 *   earlier node wrote, a model included, can choose where the artifact goes. The call still goes
 *   through the permissions of the plugin (`plugins.permissions`) and, for an external write, the
 *   rules the aggregator applies.
 * - An empty artifact is not sent: `delivery_empty` (a `null`, a blank text, an empty list or object).
 * - A tool that answers an error ends the step as `delivery_failed` with the code of the answer; the
 *   output of a delivered step is `{delivered: true, recipient, result}`.
 * - Each call that was tried writes `workflow.delivery.finished`.
 */

export const DELIVERY_STEP = 'delivery';

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}

export const deliveryStep: StepRunner = {
  type: DELIVERY_STEP,
  async run(ctx: StepContext): Promise<StepResult> {
    const { params, deps } = ctx;
    const via = params.via;
    if (via !== 'plugin_tool') {
      return { kind: 'failed', reason: 'delivery_via_unsupported', detail: String(via) };
    }
    const tool = String(params.tool);
    const recipient = String(params.recipient);
    const recipientArg = String(params.recipient_arg);
    const artifactArg = String(params.artifact_arg);
    const artifact = params.artifact;
    if (isEmpty(artifact)) {
      return {
        kind: 'failed',
        reason: 'delivery_empty',
        detail: 'There is nothing to deliver: the artifact is empty',
      };
    }
    const args: Record<string, unknown> = {
      ...((params.args ?? {}) as Record<string, unknown>),
      [recipientArg]: recipient,
      [artifactArg]: artifact,
    };
    const timeoutMs =
      typeof params.timeout === 'string'
        ? durationMs(params.timeout)
        : deps.settings.deliveryTimeoutMs;
    const invocation = await invokeTool(ctx, tool, args, timeoutMs);
    if (invocation.kind === 'stopped') return invocation.result;
    const outcome: WorkflowDeliveryOutcome = invocation.ok ? 'delivered' : 'failed';
    await deps.store.events.append({
      ...buildDaemonEvent('workflow.delivery.finished', {
        runId: ctx.runId,
        node: ctx.node,
        via,
        tool: tool.slice(0, 200),
        recipient: recipient.slice(0, 300),
        outcome,
        ...(invocation.code === undefined ? {} : { code: invocation.code.slice(0, 100) }),
      }),
      scenarioId: ctx.scenarioId,
      playId: ctx.runId,
    });
    if (!invocation.ok) {
      return {
        kind: 'failed',
        reason: 'delivery_failed',
        detail: `The tool ${tool} failed${invocation.code === undefined ? '' : ` (${invocation.code})`}`,
      };
    }
    return {
      kind: 'done',
      output: { delivered: true, recipient, result: invocation.result },
      ...(invocation.effect === undefined ? {} : { effect: invocation.effect }),
    };
  },
};
