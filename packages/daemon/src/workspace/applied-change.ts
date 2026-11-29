// SPDX-License-Identifier: MPL-2.0
import type {
  AppliedChangeDeclaration,
  Clock,
  JsonObject,
  JsonValue,
  SideEffectRecord,
  SideEffectRegistry,
} from '@otheater/core';
import type {
  AppliedChangeApplyFailure,
  AppliedChangeUndoFailure,
  DeliveryAppliedPayload,
} from '@otheater/protocol';
import { redactTree } from '../api/routes/redact.js';
import type { AskApproval } from '../browser/approval.js';
import {
  approvalDetailOf,
  askProducerToApprove,
  type ApprovalOutcome,
} from '../plugins/approval.js';
import type { PluginPermissionSettings } from '../plugins/permissions.js';
import type { SituationSink } from '../situations.js';
import { toJsonValue, withDeadline } from '../workflows/steps/support.js';
import type { ToolCaller, ToolRef } from '../workflows/steps/types.js';
import {
  EffectFailed,
  effectKey,
  MAX_EFFECT_ATTEMPTS,
  runEffect,
  type EffectVerdict,
} from './effects.js';
import type { PluginEffectRegistry } from './plugin-effects.js';

/**
 * The delivery `applied_change` (Phase 11c, P9, D4): the work is delivered by a tool of a plugin
 * (a publication, a change in a service), not by git. The scenario declares the plugin, the tool
 * that applies the work and, when there is one, the tool that takes it back
 * (`AppliedChangeDeclaration`).
 *
 * [proposta] The rules:
 * - the apply tool must have the effect `external_write` and may not be marked `delivery: undo`:
 *   anything else is refused for this mode (`not_external_write`), and nothing is asked or called;
 * - `plugins.permissions.external_write: deny` refuses it too (`denied`): the owner's block on
 *   writes out of the machine holds for the delivery as it does for an agent;
 * - the Producer approves before the call (`delivery.applied_change.approval`): `always`, or
 *   `first_per_target`, which asks only when no earlier receipt of the scenario has the same target;
 * - the call goes through the journal (`runEffect`, architecture 5.21) as a `<plugin>.<tool>`
 *   effect. The RECEIPT is that record (no new table): its `params` say it is a receipt of this
 *   delivery (`kind: applied_change`, the scenario, the tool, the arguments WITHOUT secrets), and
 *   its `result` keeps the response of the tool and the external identifier. After a restart in
 *   the middle of the call the verifier of the plugin settles it; without one it stays ambiguous
 *   and is never repeated blindly (`delivery.apply_failed`, `ambiguous`);
 * - the undo (`undo`) takes the id of a receipt and needs `delivery.applied_change.undo: offer`,
 *   the undo tool declared, a receipt inside `receipt_retention` and not undone yet. It asks the
 *   Producer every time, and it is a journal effect too (`<receipt>:undo`);
 * - the receipts older than `receipt_retention` are no longer listed and cannot be undone: the
 *   records stay in the journal, the retention is applied on read.
 *
 * The arguments of the undo call are `{target, external_id}` (`external_id` only when the apply
 * answered one): the plugin that offers an undo tool takes them.
 */

export const APPLIED_CHANGE_KIND = 'applied_change';
export const APPLIED_CHANGE_UNDO_KIND = 'applied_change_undo';

export interface AppliedChangeSettings {
  readonly approval: 'always' | 'first_per_target';
  readonly undo: 'offer' | 'off';
  /** How long a receipt is listed and may be undone, in ms. */
  readonly receiptRetentionMs: number;
  /** The deadline of one call, in ms (`null`: none). */
  readonly callTimeoutMs: number | null;
}

export interface AppliedChangeDeps {
  readonly sideEffects: SideEffectRegistry;
  readonly tools: ToolCaller;
  readonly clock: Clock;
  readonly situations: SituationSink;
  /** The question to the Producer; absent, nothing is approved. */
  readonly ask?: AskApproval | undefined;
  readonly pluginEffects?: PluginEffectRegistry | undefined;
  readonly settings: () => AppliedChangeSettings;
  readonly permissions: () => PluginPermissionSettings;
  /** A new id for the key of an apply that no play asked for (the API). */
  readonly newId: () => string;
}

/** A receipt as the API and the events show it: never more than the journal kept. */
export interface AppliedChangeReceipt {
  readonly id: string;
  readonly scenarioId: string;
  readonly playId: string | null;
  readonly plugin: string;
  readonly tool: string;
  readonly target: string;
  /** The arguments of the call, with what could be a secret masked. */
  readonly args: JsonObject;
  readonly response: JsonValue;
  readonly externalId: string | null;
  readonly undoTool: string | null;
  readonly appliedAt: number;
  readonly undoneAt: number | null;
  /** The plugin declared an undo tool, the config offers it, the receipt is in time and not undone. */
  readonly undoable: boolean;
}

export type ApplyOutcome =
  | { readonly kind: 'applied'; readonly receipt: AppliedChangeReceipt }
  | {
      readonly kind: 'failed';
      readonly reason: AppliedChangeApplyFailure;
      readonly detail: string;
    };

export type UndoOutcome =
  | { readonly kind: 'undone'; readonly receipt: AppliedChangeReceipt }
  | { readonly kind: 'failed'; readonly reason: AppliedChangeUndoFailure; readonly detail: string };

export interface ApplyRequest {
  readonly scenarioId: string;
  readonly playId?: string | undefined;
  /** `undefined` when the scenario declared nothing (`not_declared`). */
  readonly declaration: AppliedChangeDeclaration | undefined;
  readonly signal: AbortSignal;
}

const publicName = (plugin: string, tool: string): string => `${plugin}__${tool}`;

/** What the response of the apply calls the change, when it says: `external_id`, `id` or `url`. */
export function externalIdOf(response: JsonValue): string | undefined {
  // A plugin of the SDK answers with a text block of JSON and no structured content (P16b), so a
  // text that holds a JSON object is read as the object.
  let body: JsonValue = response;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body) as JsonValue;
    } catch {
      return undefined;
    }
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  for (const name of ['external_id', 'externalId', 'id', 'url']) {
    const value = body[name];
    if (typeof value === 'string' && value !== '') return value.slice(0, 512);
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return undefined;
}

export class AppliedChangeService {
  readonly #deps: AppliedChangeDeps;

  constructor(deps: AppliedChangeDeps) {
    this.#deps = deps;
  }

  /** Applies the declared change: approval, the call through the journal, the receipt, the event. */
  async apply(request: ApplyRequest): Promise<ApplyOutcome> {
    const { scenarioId, playId, declaration, signal } = request;
    const { tools, situations } = this.#deps;
    const correlation = { scenarioId, ...(playId === undefined ? {} : { playId }) };
    if (declaration === undefined) {
      const detail = 'The scenario declared no plugin and tool for the delivery applied_change';
      situations.record(
        'delivery.apply_failed',
        { scenarioId, ...(playId === undefined ? {} : { playId }), reason: 'not_declared', detail },
        correlation,
      );
      return { kind: 'failed', reason: 'not_declared', detail };
    }
    const base = {
      scenarioId,
      ...(playId === undefined ? {} : { playId }),
      plugin: declaration.plugin,
      tool: declaration.applyTool,
      target: declaration.target,
    };
    const fail = (reason: AppliedChangeApplyFailure, detail: string): ApplyOutcome => {
      situations.record('delivery.apply_failed', { ...base, reason, detail }, correlation);
      return { kind: 'failed', reason, detail };
    };

    const name = publicName(declaration.plugin, declaration.applyTool);
    const ref = tools.find(scenarioId, name);
    if (ref?.plugin !== declaration.plugin) {
      return fail('tool_unavailable', `The tool ${name} is not active in this scenario`);
    }
    if (ref.effects !== 'external_write' || ref.delivery === 'undo') {
      return fail(
        'not_external_write',
        `The tool ${name} is not an external_write tool: the delivery applied_change refuses it`,
      );
    }
    if (this.#deps.permissions().externalWrite === 'deny') {
      return fail('denied', 'plugins.permissions.external_write is deny');
    }

    const remembered =
      this.#deps.settings().approval === 'first_per_target' &&
      (await this.#appliedBefore(scenarioId, declaration));
    if (!remembered) {
      const outcome = await this.#approve(
        scenarioId,
        `Deliver with the tool ${name} on ${declaration.target}? ` +
          approvalDetailOf(redactTree(toObject(declaration.args)).value, this.#detailMode()),
      );
      if (outcome !== 'approved')
        return fail('denied', `The Producer did not approve (${outcome})`);
    }

    const args = toObject(declaration.args);
    const receiptId = `applied_change:${scenarioId}:${playId ?? this.#deps.newId()}:${declaration.target}`;
    const redacted = redactTree(args).value;
    let outcome;
    try {
      outcome = await runEffect(this.#deps.sideEffects, {
        key: receiptId,
        type: `${ref.plugin}.${ref.tool}`,
        target: declaration.target,
        params: {
          kind: APPLIED_CHANGE_KIND,
          scenario: scenarioId,
          ...(playId === undefined ? {} : { play: playId }),
          plugin: ref.plugin,
          tool: ref.tool,
          ...(declaration.undoTool === undefined ? {} : { undoTool: declaration.undoTool }),
          args: redacted,
        },
        execute: async () => {
          const answer = await this.#call(scenarioId, ref, args, signal);
          if (!answer.ok) {
            const failed: JsonObject = {
              ok: false,
              response: answer.result,
              ...(answer.code === undefined ? {} : { code: answer.code }),
            };
            throw new EffectFailed(`The tool ${name} failed`, failed);
          }
          const id = externalIdOf(answer.result);
          return {
            ok: true,
            response: answer.result,
            ...(id === undefined ? {} : { externalId: id }),
          };
        },
        verify: (record) => this.#verify(record),
      });
    } catch (error) {
      if (error instanceof EffectFailed) {
        return fail('tool_error', `The tool ${name} answered an error`);
      }
      throw error;
    }
    if (outcome.kind === 'ambiguous') return fail('ambiguous', outcome.reason);

    const record = await this.#deps.sideEffects.get(outcome.key);
    const receipt = record === undefined ? undefined : await this.#view(record);
    if (receipt === undefined)
      return fail('tool_error', 'The receipt was not found after the call');
    const payload: DeliveryAppliedPayload = {
      ...base,
      receiptId: receipt.id,
      ...(receipt.externalId === null ? {} : { externalId: receipt.externalId }),
      approval: remembered ? 'remembered' : 'asked',
      origin: outcome.origin,
      undoOffered: receipt.undoable,
    };
    situations.record('delivery.applied', payload, correlation);
    return { kind: 'applied', receipt };
  }

  /** Takes a change back with the undo tool of its receipt. */
  async undo(scenarioId: string, receiptId: string, signal: AbortSignal): Promise<UndoOutcome> {
    const { tools, situations } = this.#deps;
    const correlation = { scenarioId };
    const fail = (reason: AppliedChangeUndoFailure, detail: string): UndoOutcome => {
      situations.record(
        'delivery.undo_failed',
        { scenarioId, receiptId, reason, detail },
        correlation,
      );
      return { kind: 'failed', reason, detail };
    };

    if (this.#deps.settings().undo === 'off') {
      return fail('not_offered', 'delivery.applied_change.undo is off');
    }
    const record = await this.#deps.sideEffects.get(receiptId);
    const receipt = record?.state !== 'done' ? undefined : await this.#view(record);
    if (receipt?.scenarioId !== scenarioId) {
      return fail('no_receipt', `There is no receipt ${receiptId} in this scenario`);
    }
    if (receipt.undoneAt !== null) {
      return fail('already_undone', 'The change was already undone');
    }
    if (this.#expired(receipt)) {
      return fail('no_receipt', 'The receipt is past delivery.applied_change.receipt_retention');
    }
    if (receipt.undoTool === null) {
      return fail('not_offered', `The plugin ${receipt.plugin} declares no undo tool`);
    }

    const name = publicName(receipt.plugin, receipt.undoTool);
    const ref = tools.find(scenarioId, name);
    if (ref?.plugin !== receipt.plugin) {
      return fail('tool_unavailable', `The tool ${name} is not active in this scenario`);
    }
    if (ref.effects !== 'external_write' || ref.delivery === 'apply') {
      return fail('not_external_write', `The tool ${name} is not an external_write tool`);
    }
    if (this.#deps.permissions().externalWrite === 'deny') {
      return fail('denied', 'plugins.permissions.external_write is deny');
    }
    const outcome = await this.#approve(
      scenarioId,
      `Undo the change on ${receipt.target} with the tool ${name}? ` +
        (receipt.externalId === null ? 'no identifier' : `identifier ${receipt.externalId}`),
    );
    if (outcome !== 'approved') return fail('denied', `The Producer did not approve (${outcome})`);

    const args: JsonObject = {
      target: receipt.target,
      ...(receipt.externalId === null ? {} : { external_id: receipt.externalId }),
    };
    let done;
    try {
      done = await runEffect(this.#deps.sideEffects, {
        key: undoKey(receiptId),
        type: `${ref.plugin}.${ref.tool}`,
        target: receipt.target,
        params: {
          kind: APPLIED_CHANGE_UNDO_KIND,
          scenario: scenarioId,
          receipt: receiptId,
          plugin: ref.plugin,
          tool: ref.tool,
        },
        execute: async () => {
          const answer = await this.#call(scenarioId, ref, args, signal);
          if (!answer.ok) {
            throw new EffectFailed(`The tool ${name} failed`, {
              ok: false,
              response: answer.result,
              ...(answer.code === undefined ? {} : { code: answer.code }),
            });
          }
          return { ok: true, response: answer.result };
        },
        verify: (found) => this.#verify(found),
      });
    } catch (error) {
      if (error instanceof EffectFailed) {
        return fail('tool_error', `The tool ${name} answered an error`);
      }
      throw error;
    }
    if (done.kind === 'ambiguous') return fail('ambiguous', done.reason);

    situations.record(
      'delivery.undone',
      {
        scenarioId,
        receiptId,
        plugin: receipt.plugin,
        tool: ref.tool,
        target: receipt.target,
        ...(receipt.externalId === null ? {} : { externalId: receipt.externalId }),
        origin: done.origin,
      },
      correlation,
    );
    const after = await this.#deps.sideEffects.get(receiptId);
    const view = after === undefined ? undefined : await this.#view(after);
    return {
      kind: 'undone',
      receipt: view ?? { ...receipt, undoneAt: this.#deps.clock.now(), undoable: false },
    };
  }

  /** The receipts of a scenario inside the retention, the newest first. */
  async list(scenarioId: string): Promise<AppliedChangeReceipt[]> {
    const records = await this.#deps.sideEffects.list({ states: ['done'] });
    const byKey = new Map(records.map((record) => [record.idempotencyKey, record]));
    const undoOf = (key: string): SideEffectRecord | undefined => {
      let last: SideEffectRecord | undefined;
      for (let n = 1; n <= MAX_EFFECT_ATTEMPTS; n += 1) {
        const found = byKey.get(effectKey(undoKey(key), n));
        if (found !== undefined) last = found;
      }
      return last;
    };
    const out: AppliedChangeReceipt[] = [];
    for (const record of records) {
      const receipt = this.#receiptOf(record, undoOf(record.idempotencyKey));
      if (receipt?.scenarioId !== scenarioId || this.#expired(receipt)) continue;
      out.push(receipt);
    }
    return out.sort((a, b) => b.appliedAt - a.appliedAt || a.id.localeCompare(b.id));
  }

  /** One receipt, or `undefined` for none, one of another scenario, or one past the retention. */
  async receipt(scenarioId: string, receiptId: string): Promise<AppliedChangeReceipt | undefined> {
    const record = await this.#deps.sideEffects.get(receiptId);
    if (record?.state !== 'done') return undefined;
    const receipt = await this.#view(record);
    if (receipt?.scenarioId !== scenarioId || this.#expired(receipt)) {
      return undefined;
    }
    return receipt;
  }

  // -------------------------------------------------------------------------------------------

  #detailMode(): PluginPermissionSettings['approvalDetail'] {
    return this.#deps.permissions().approvalDetail;
  }

  async #approve(scenarioId: string, question: string): Promise<ApprovalOutcome> {
    return askProducerToApprove(this.#deps.ask, scenarioId, question);
  }

  async #call(
    scenarioId: string,
    ref: ToolRef,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) {
    const { clock, tools } = this.#deps;
    const deadline = withDeadline(clock, this.#deps.settings().callTimeoutMs, signal);
    try {
      const answer = await tools.call(scenarioId, ref, args, deadline.signal);
      return deadline.expired()
        ? { ok: false, result: { error: 'timeout' } as JsonValue, code: 'timeout' }
        : answer;
    } finally {
      deadline.dispose();
    }
  }

  async #verify(record: SideEffectRecord): Promise<EffectVerdict> {
    return (
      (await this.#deps.pluginEffects?.verify(record)) ?? {
        verdict: 'ambiguous',
        reason: `No plugin verifier for ${record.type}`,
      }
    );
  }

  /** An earlier receipt of the scenario for the same plugin tool and target (`first_per_target`). */
  async #appliedBefore(
    scenarioId: string,
    declaration: AppliedChangeDeclaration,
  ): Promise<boolean> {
    return (await this.list(scenarioId)).some(
      (receipt) =>
        receipt.plugin === declaration.plugin &&
        receipt.tool === declaration.applyTool &&
        receipt.target === declaration.target,
    );
  }

  /** The receipt of a record, with what the journal says about its undo. */
  async #view(record: SideEffectRecord): Promise<AppliedChangeReceipt | undefined> {
    let undone: SideEffectRecord | undefined;
    for (let n = 1; n <= MAX_EFFECT_ATTEMPTS; n += 1) {
      const found = await this.#deps.sideEffects.get(effectKey(undoKey(record.idempotencyKey), n));
      if (found === undefined) break;
      undone = found;
      if (found.state === 'done') break;
    }
    return this.#receiptOf(record, undone);
  }

  #expired(receipt: AppliedChangeReceipt): boolean {
    return this.#deps.clock.now() - receipt.appliedAt > this.#deps.settings().receiptRetentionMs;
  }

  /** The receipt a journal record is, or `undefined` when it is another effect. */
  #receiptOf(
    record: SideEffectRecord,
    undoRecord?: SideEffectRecord,
  ): AppliedChangeReceipt | undefined {
    const params = record.params;
    if (params?.kind !== APPLIED_CHANGE_KIND) return undefined;
    const text = (value: unknown): string | undefined =>
      typeof value === 'string' && value !== '' ? value : undefined;
    const scenarioId = text(params.scenario);
    const plugin = text(params.plugin);
    const tool = text(params.tool);
    if (scenarioId === undefined || plugin === undefined || tool === undefined) return undefined;
    const undoTool = text(params.undoTool);
    const result = record.result ?? {};
    const argsValue = params.args;
    const args: JsonObject =
      typeof argsValue === 'object' && argsValue !== null && !Array.isArray(argsValue)
        ? argsValue
        : {};
    const externalId = text(result.externalId);
    const appliedAt = record.resolvedAt ?? record.createdAt;
    const expired = this.#deps.clock.now() - appliedAt > this.#deps.settings().receiptRetentionMs;
    const undoneAt =
      undoRecord?.state === 'done' ? (undoRecord.resolvedAt ?? undoRecord.createdAt) : null;
    return {
      id: record.idempotencyKey,
      scenarioId,
      playId: text(params.play) ?? null,
      plugin,
      tool,
      target: record.target,
      args,
      response: result.response ?? null,
      externalId: externalId ?? null,
      undoTool: undoTool ?? null,
      appliedAt,
      undoneAt,
      undoable:
        undoTool !== undefined &&
        this.#deps.settings().undo === 'offer' &&
        !expired &&
        undoneAt === null,
    };
  }
}

function undoKey(receiptId: string): string {
  return `${receiptId}:undo`;
}

function toObject(args: Readonly<Record<string, unknown>>): JsonObject {
  const value = toJsonValue(args);
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {};
}
