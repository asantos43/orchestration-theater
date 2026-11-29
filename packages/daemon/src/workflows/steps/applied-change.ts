// SPDX-License-Identifier: MPL-2.0
import type { AppliedChangeDeclaration, JsonObject } from '@otheater/core';
import type {
  AppliedChangeReceipt,
  ApplyOutcome,
  ApplyRequest,
} from '../../workspace/applied-change.js';
import type { StepContext, StepResult, StepRunner } from './types.js';

/**
 * The `deliver` step of a generic workflow, for `mode: applied_change` (Phase 11c, P16b; decision
 * of the owner of 2026-11-29, criterion 4a). [proposta] Everything below.
 *
 * - There is ONE path to deliver a change through a plugin: `AppliedChangeService.apply`, the same
 *   the play and the API use. The step only builds the declaration from its params and calls it, so
 *   the approval of the Producer (`delivery.applied_change.approval`), the permission check, the
 *   journal, the receipt, the events and the undo are the ones that already exist; the step makes
 *   no second approval and writes no second receipt. For that the definition needs no `approval`
 *   node before it (the `deliver` step with this mode stands for the approval).
 * - `plugin` and `tool` name what is applied (the public name is `<plugin>__<tool>`), `undo_tool`
 *   the tool that takes it back, `args` the arguments of the call (already interpolated by the
 *   engine, so `${nodes.write.title}` reaches the tool).
 * - `target`, absent, is the one the scenario picks for the plugin (`plugins.<id>.target`, else
 *   `plugins.targets.default`), so the receipt names the place the server of the plugin really ran
 *   against; the node only names it to fix it against the scenario.
 * - The run is the play of the receipt (`playId` = the id of the run): a node visited again in the
 *   same run, for the same target, finds the receipt of the first visit instead of a second call.
 * - The output is `{outcome, receipt, target, external_id, reason}`: `delivered` with the receipt,
 *   or `failed` with the reason of the service (`denied`, `tool_error`, `tool_unavailable`...). A
 *   failure is the output, not an error of the step, so the edges decide (a `failed` node, a retry).
 */

/** The port the step needs: the service of the daemon and the target the scenario picked. */
export interface AppliedChangePort {
  apply(request: ApplyRequest): Promise<ApplyOutcome>;
  /** The target the scenario picks for the plugin (never empty). */
  targetOf(scenarioId: string, plugin: string): Promise<string>;
}

export interface LateAppliedChange {
  readonly port: AppliedChangePort;
  /** The daemon calls it once the service exists (it is built after the workflows). */
  bind(real: AppliedChangePort): void;
}

export function createLateAppliedChange(): LateAppliedChange {
  let real: AppliedChangePort | undefined;
  const bound = (): AppliedChangePort => {
    if (real === undefined) throw new Error('the daemon has no applied changes to deliver');
    return real;
  };
  return {
    port: {
      apply: async (request) => await bound().apply(request),
      targetOf: async (scenarioId, plugin) => await bound().targetOf(scenarioId, plugin),
    },
    bind(port) {
      real = port;
    },
  };
}

function receiptOutput(receipt: AppliedChangeReceipt): JsonObject {
  return {
    outcome: 'delivered',
    receipt: receipt.id,
    target: receipt.target,
    external_id: receipt.externalId ?? '',
    reason: '',
  };
}

export function createDeliverStep(port: AppliedChangePort): StepRunner {
  return {
    type: 'deliver',
    async run(ctx: StepContext): Promise<StepResult> {
      const { params } = ctx;
      if (params.mode !== 'applied_change') {
        // The other modes are the delivery of the play, which no generic workflow runs.
        return {
          kind: 'failed',
          reason: 'deliver_mode_unsupported',
          detail: 'A workflow delivers only with mode applied_change',
        };
      }
      const plugin = String(params.plugin);
      const target =
        typeof params.target === 'string'
          ? params.target
          : await port.targetOf(ctx.scenarioId, plugin);
      const declaration: AppliedChangeDeclaration = {
        plugin,
        applyTool: String(params.tool),
        ...(typeof params.undo_tool === 'string' ? { undoTool: params.undo_tool } : {}),
        target,
        args: (params.args ?? {}) as Readonly<Record<string, unknown>>,
      };
      const outcome = await port.apply({
        scenarioId: ctx.scenarioId,
        playId: ctx.runId,
        declaration,
        signal: ctx.signal,
      });
      if (ctx.signal.aborted) return { kind: 'cancelled' };
      if (outcome.kind === 'applied') {
        return { kind: 'done', output: receiptOutput(outcome.receipt) };
      }
      return {
        kind: 'done',
        output: {
          outcome: 'failed',
          receipt: '',
          target,
          external_id: '',
          reason: outcome.reason,
        },
      };
    },
  };
}
