// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the events of the delivery `applied_change` (Phase 11c, P9, D4): the work is
 * delivered by a tool of a plugin, not by git. Registered in `DAEMON_EVENT_DEFINITIONS`
 * (events.ts) at `schemaVersion` 1; strict objects. [proposta] The names of the fields.
 *
 * None of them carries a secret: the receipt keeps the arguments of the call with every secret
 * already masked, and the events do not carry the arguments at all.
 */

const id = z.string().min(1).max(256);

/** Why an apply was not carried out. */
export const APPLIED_CHANGE_APPLY_FAILURES = [
  /** The scenario declared no plugin or tool for this delivery. */
  'not_declared',
  /** The plugin is not active in the scenario, or does not have the tool. */
  'tool_unavailable',
  /** The apply tool has no `external_write` effect: refused for this mode. */
  'not_external_write',
  /** The Producer said no (or the question went unanswered). */
  'denied',
  /** The tool answered an error, or timed out. */
  'tool_error',
  /** A "before" with no "after" that nobody could settle: never repeated blindly (5.21). */
  'ambiguous',
] as const;
export type AppliedChangeApplyFailure = (typeof APPLIED_CHANGE_APPLY_FAILURES)[number];

/** Why an undo was not carried out. */
export const APPLIED_CHANGE_UNDO_FAILURES = [
  /** `delivery.applied_change.undo` is `off`, or the plugin declares no undo tool. */
  'not_offered',
  /** No receipt with that id, or it is past `receipt_retention`. */
  'no_receipt',
  /** The change was already undone. */
  'already_undone',
  'tool_unavailable',
  'not_external_write',
  'denied',
  'tool_error',
  'ambiguous',
] as const;
export type AppliedChangeUndoFailure = (typeof APPLIED_CHANGE_UNDO_FAILURES)[number];

/** `delivery.applied`: the change was applied and its receipt kept. */
export const DeliveryAppliedPayloadSchema = z.strictObject({
  scenarioId: id,
  /** The play that delivered; absent for an apply asked for by the API. */
  playId: id.optional(),
  /** The id of the receipt (the idempotency key of the effect): the undo takes it. */
  receiptId: z.string().min(1),
  plugin: z.string().min(1),
  tool: z.string().min(1),
  target: z.string().min(1),
  /** What the plugin answered as the identifier of the change, when it said one. */
  externalId: z.string().min(1).optional(),
  /** `asked`: the Producer approved now; `remembered`: `first_per_target` had an earlier yes. */
  approval: z.enum(['asked', 'remembered']),
  /** `executed` now, `replayed` from an earlier run, or `verified` after a restart. */
  origin: z.enum(['executed', 'replayed', 'verified']),
  /** The plugin declares an undo tool and `delivery.applied_change.undo` is `offer`. */
  undoOffered: z.boolean(),
});

/** `delivery.apply_failed`: the change was not applied (nothing is recorded as done). */
export const DeliveryApplyFailedPayloadSchema = z.strictObject({
  scenarioId: id,
  playId: id.optional(),
  plugin: z.string().min(1).optional(),
  tool: z.string().min(1).optional(),
  target: z.string().min(1).optional(),
  reason: z.enum(APPLIED_CHANGE_APPLY_FAILURES),
  detail: z.string().min(1).max(2000),
});

/** `delivery.undone`: the undo tool ran and the receipt is marked undone. */
export const DeliveryUndonePayloadSchema = z.strictObject({
  scenarioId: id,
  receiptId: z.string().min(1),
  plugin: z.string().min(1),
  tool: z.string().min(1),
  target: z.string().min(1),
  externalId: z.string().min(1).optional(),
  origin: z.enum(['executed', 'replayed', 'verified']),
});

/** `delivery.undo_failed`: the change was not taken back; the receipt stays as it was. */
export const DeliveryUndoFailedPayloadSchema = z.strictObject({
  scenarioId: id,
  receiptId: z.string().min(1),
  reason: z.enum(APPLIED_CHANGE_UNDO_FAILURES),
  detail: z.string().min(1).max(2000),
});
