// SPDX-License-Identifier: MPL-2.0
import type { JsonObject, JsonValue } from '@otheater/core';
import { durationMs } from '@otheater/workflows';
import {
  EffectFailed,
  runEffect,
  type EffectOrigin,
  type EffectVerdict,
} from '../../workspace/effects.js';
import { toJsonValue, withDeadline } from './support.js';
import type { StepContext, StepResult, StepRunner, ToolCallResult, ToolRef } from './types.js';

export type { ToolCaller, ToolCallResult, ToolEffectClass, ToolRef } from './types.js';

/** The type of the effect of a tool of a plugin: `<plugin>.<tool>`, the shape `PluginEffectRegistry` takes. */
export function toolEffectType(ref: ToolRef): string {
  return `${ref.plugin}.${ref.tool}`;
}

/**
 * `call_tool` (docs/24 §4; N292): calls a tool of a plugin out of the process. Output
 * `{ok, result}`: `ok` is false when the tool answered an error or did not answer; `result` is what
 * it gave (the structured content, else its text) or the error.
 *
 * [proposta]
 * - The name in `params.tool` is the public name `<plugin>__<tool>` (the one of the aggregator).
 * - A tool that only reads (`effects: read`) is called directly: nothing to protect. Any other
 *   goes through the journal (`runEffect`), as a `<plugin>.<tool>` effect with the key
 *   `<run>:<node>:<ordinal>`: after a restart in the middle of the call, the verifier the plugin
 *   registered says whether it happened, and it is not called again when it did. With no verifier
 *   the effect is `ambiguous` and the step fails with `effect_ambiguous`: it is never repeated blindly.
 * - The args go as they are in the node: there is no interpolation yet (a later step of the plan),
 *   and the key is not handed to the plugin (the MCP call has no field for it).
 * - A tool error is not a failure of the step: the output is `{ok: false, result}` and the edges
 *   decide. The step fails only when it cannot try (`tool_unavailable`, `no_tool_caller`) or cannot
 *   tell what happened (`effect_ambiguous`).
 * - The deadline is the `timeout` of the node, else `workflows.runtime.call_tool.timeout`, else the
 *   one of the plugins (`plugins.call_timeout`).
 */
export const callToolStep: StepRunner = {
  type: 'call_tool',
  async run(ctx: StepContext): Promise<StepResult> {
    const { settings } = ctx.deps;
    const args = (ctx.params.args ?? {}) as Record<string, unknown>;
    const timeoutText = ctx.params.timeout;
    const timeoutMs =
      typeof timeoutText === 'string' ? durationMs(timeoutText) : settings.callToolTimeoutMs;
    const invocation = await invokeTool(ctx, String(ctx.params.tool), args, timeoutMs);
    if (invocation.kind === 'stopped') return invocation.result;
    return {
      kind: 'done',
      output: { ok: invocation.ok, result: invocation.result },
      ...(invocation.effect === undefined ? {} : { effect: invocation.effect }),
    };
  },
};

/** What {@link invokeTool} found out: the tool answered (`called`), or the step cannot go on (`stopped`). */
export type ToolInvocation =
  | {
      readonly kind: 'called';
      /** False for an error of the tool or of the way to it; the effect was tried. */
      readonly ok: boolean;
      readonly result: JsonValue;
      /** For an error: the code of the answer (`plugin_failed`, `timeout`...), when it had one. */
      readonly code?: string | undefined;
      /** How the effect was reached; absent for a tool that only reads. */
      readonly effect?: EffectOrigin | undefined;
    }
  /** `failed` (no caller, no tool, an ambiguous effect) or `cancelled`: the step returns it as it is. */
  | { readonly kind: 'stopped'; readonly result: StepResult };

/**
 * The call of a tool of a plugin that `call_tool` and `delivery` (Phase 9b, P2) share: find the
 * tool, call it with a deadline, and, for a tool that changes something, do it through the journal
 * (`runEffect`) with the key of the visit. See {@link callToolStep} for the rules.
 */
export async function invokeTool(
  ctx: StepContext,
  name: string,
  args: Record<string, unknown>,
  timeoutMs: number | null,
): Promise<ToolInvocation> {
  const { store, tools, pluginEffects, clock } = ctx.deps;
  if (tools === undefined) {
    return { kind: 'stopped', result: { kind: 'failed', reason: 'no_tool_caller' } };
  }
  const ref = tools.find(ctx.scenarioId, name);
  if (ref === undefined) {
    return {
      kind: 'stopped',
      result: {
        kind: 'failed',
        reason: 'tool_unavailable',
        detail: `The tool ${name} is not active`,
      },
    };
  }

  const call = async (): Promise<ToolCallResult> => {
    const deadline = withDeadline(clock, timeoutMs, ctx.signal);
    try {
      const answer = await tools.call(ctx.scenarioId, ref, args, deadline.signal);
      return deadline.expired()
        ? { ok: false, result: { error: 'timeout' }, code: 'timeout' }
        : answer;
    } finally {
      deadline.dispose();
    }
  };

  if (ref.effects === 'read') {
    const answer = await call();
    if (ctx.signal.aborted)
      return { kind: 'stopped', result: { kind: 'cancelled', reason: 'aborted' } };
    return { kind: 'called', ok: answer.ok, result: answer.result, code: answer.code };
  }

  const verify = async (record: Parameters<NonNullable<typeof pluginEffects>['verify']>[0]) =>
    (await pluginEffects?.verify(record)) ??
    ({
      verdict: 'ambiguous',
      reason: `No plugin verifier for ${record.type}`,
    } satisfies EffectVerdict);

  try {
    const outcome = await runEffect(store.sideEffects, {
      key: ctx.key,
      type: toolEffectType(ref),
      target: name,
      params: { run: ctx.runId, node: ctx.node, args: toJsonValue(args) },
      execute: async () => {
        const answer = await call();
        if (!answer.ok) {
          const failed: JsonObject = {
            ok: false,
            result: answer.result,
            ...(answer.code === undefined ? {} : { code: answer.code }),
          };
          throw new EffectFailed(`The tool ${name} failed`, failed);
        }
        return { ok: true, result: answer.result };
      },
      verify,
    });
    if (outcome.kind === 'ambiguous') {
      return {
        kind: 'stopped',
        result: { kind: 'failed', reason: 'effect_ambiguous', detail: outcome.reason },
      };
    }
    return {
      kind: 'called',
      ok: outcome.result.ok !== false,
      result: outcome.result.result ?? null,
      effect: outcome.origin,
    };
  } catch (error) {
    if (error instanceof EffectFailed) {
      if (ctx.signal.aborted) {
        return { kind: 'stopped', result: { kind: 'cancelled', reason: 'aborted' } };
      }
      const code = error.result.code;
      return {
        kind: 'called',
        ok: false,
        result: error.result.result ?? null,
        code: typeof code === 'string' ? code : undefined,
      };
    }
    throw error;
  }
}
