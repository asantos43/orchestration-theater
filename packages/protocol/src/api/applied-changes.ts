// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import {
  APPLIED_CHANGE_APPLY_FAILURES,
  APPLIED_CHANGE_UNDO_FAILURES,
} from '../applied-change-events.js';
import { ScenarioIdSchema } from './ids.js';
import { IdempotencyHeadersSchema } from './page.js';
import { defineRoute, defineRoutes } from './route.js';

/**
 * The changes a scenario delivered through a plugin (`delivery.mode: applied_change`; Phase 11c,
 * P9, D4) and the way to take one back. [proposta] The routes hang from the scenario; the receipt
 * is the id the journal of side effects gave it (it has `:` and `~` in it: send it encoded in the
 * path). The arguments of a receipt are shown with what could be a secret already masked.
 */

export const AppliedChangeParamsSchema = z.strictObject({ scenarioId: ScenarioIdSchema });
export const AppliedChangeReceiptParamsSchema = z.strictObject({
  scenarioId: ScenarioIdSchema,
  receiptId: z.string().min(1).max(512),
});

export const ApiAppliedChangeReceiptSchema = z.strictObject({
  id: z.string().min(1),
  scenarioId: ScenarioIdSchema,
  playId: z.string().nullable(),
  plugin: z.string().min(1),
  tool: z.string().min(1),
  target: z.string().min(1),
  /** The arguments of the call, secrets masked. */
  args: z.record(z.string(), z.json()),
  /** What the tool answered. */
  response: z.json().nullable(),
  externalId: z.string().nullable(),
  /** The undo tool the scenario declared, or `null`. */
  undoTool: z.string().nullable(),
  appliedAt: z.number().int().nonnegative(),
  undoneAt: z.number().int().nonnegative().nullable(),
  /** The plugin has an undo tool, `delivery.applied_change.undo` is `offer`, and the receipt is in time. */
  undoable: z.boolean(),
});
export type ApiAppliedChangeReceipt = z.infer<typeof ApiAppliedChangeReceiptSchema>;

export const listAppliedChanges = defineRoute({
  id: 'listAppliedChanges',
  scope: 'use',
  method: 'GET',
  path: '/v1/scenarios/:scenarioId/applied-changes',
  summary:
    'The receipts of the changes delivered through a plugin, inside delivery.applied_change.receipt_retention, newest first',
  params: AppliedChangeParamsSchema,
  response: z.strictObject({ receipts: z.array(ApiAppliedChangeReceiptSchema) }),
  errors: ['not_found', 'unavailable'],
});

export const ApplyChangeBodySchema = z.strictObject({
  /** The plugin and its tool that applies the work (`effects: external_write`). */
  plugin: z.string().min(1).max(64),
  applyTool: z.string().min(1).max(64),
  /** The tool that takes the change back, when the plugin has one. */
  undoTool: z.string().min(1).max(64).optional(),
  /** What the change acts on; the key of `delivery.applied_change.approval: first_per_target`. */
  target: z.string().min(1).max(512),
  /** The arguments of the call. A secret never goes here: it goes in the environment of the plugin. */
  args: z.record(z.string(), z.json()).default({}),
});
export type ApplyChangeBody = z.input<typeof ApplyChangeBodySchema>;

export const ApplyChangeResultSchema = z.strictObject({
  /** `applied`, or `failed` with the reason (the status is 200: the question was answered). */
  outcome: z.enum(['applied', 'failed']),
  reason: z.enum(APPLIED_CHANGE_APPLY_FAILURES).nullable(),
  detail: z.string().nullable(),
  receipt: ApiAppliedChangeReceiptSchema.nullable(),
});
export type ApplyChangeResult = z.infer<typeof ApplyChangeResultSchema>;

export const applyChange = defineRoute({
  id: 'applyChange',
  scope: 'operate',
  method: 'POST',
  path: '/v1/scenarios/:scenarioId/applied-changes',
  summary:
    'Delivers a change through a tool of a plugin (delivery mode applied_change): it asks the Producer, calls the tool and keeps a receipt',
  params: AppliedChangeParamsSchema,
  headers: IdempotencyHeadersSchema,
  body: ApplyChangeBodySchema,
  response: ApplyChangeResultSchema,
  errors: ['not_found', 'unavailable'],
});

export const UndoAppliedChangeResultSchema = z.strictObject({
  /** `undone`, or `failed` with the reason (the status is 200: the question was answered). */
  outcome: z.enum(['undone', 'failed']),
  reason: z.enum(APPLIED_CHANGE_UNDO_FAILURES).nullable(),
  detail: z.string().nullable(),
  receipt: ApiAppliedChangeReceiptSchema.nullable(),
});
export type UndoAppliedChangeResult = z.infer<typeof UndoAppliedChangeResultSchema>;

export const undoAppliedChange = defineRoute({
  id: 'undoAppliedChange',
  scope: 'operate',
  method: 'POST',
  path: '/v1/scenarios/:scenarioId/applied-changes/:receiptId/undo',
  summary:
    'Takes a delivered change back with the undo tool of the plugin; it asks the Producer first',
  params: AppliedChangeReceiptParamsSchema,
  headers: IdempotencyHeadersSchema,
  body: z.strictObject({}).optional(),
  response: UndoAppliedChangeResultSchema,
  errors: ['not_found', 'unavailable'],
});

export const APPLIED_CHANGE_ROUTES = defineRoutes(
  listAppliedChanges,
  applyChange,
  undoAppliedChange,
);
