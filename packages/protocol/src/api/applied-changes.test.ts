// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  APPLIED_CHANGE_ROUTES,
  ApplyChangeBodySchema,
  ApplyChangeResultSchema,
  AppliedChangeReceiptParamsSchema,
  ApiAppliedChangeReceiptSchema,
  UndoAppliedChangeResultSchema,
  applyChange,
  listAppliedChanges,
  undoAppliedChange,
} from './applied-changes.js';
import { API_ROUTES } from './registry.js';

const receipt = {
  id: 'applied_change:s1:p1:site/main',
  scenarioId: 's1',
  playId: 'p1',
  plugin: 'blog',
  tool: 'publish',
  target: 'site/main',
  args: { title: 'Hello' },
  response: { id: 'post-1' },
  externalId: 'post-1',
  undoTool: 'unpublish',
  appliedAt: 1_000,
  undoneAt: null,
  undoable: true,
};

describe('the /v1/scenarios/:scenarioId/applied-changes routes (P9)', () => {
  it('are in the registry, with the methods and the paths', () => {
    expect(
      Object.values(APPLIED_CHANGE_ROUTES).map((route) => [route.id, route.method, route.path]),
    ).toEqual([
      ['listAppliedChanges', 'GET', '/v1/scenarios/:scenarioId/applied-changes'],
      ['applyChange', 'POST', '/v1/scenarios/:scenarioId/applied-changes'],
      ['undoAppliedChange', 'POST', '/v1/scenarios/:scenarioId/applied-changes/:receiptId/undo'],
    ]);
    for (const route of [listAppliedChanges, applyChange, undoAppliedChange]) {
      expect(Object.values(API_ROUTES)).toContain(route);
    }
  });

  it('read a receipt with the shape the API shows, and no more', () => {
    expect(ApiAppliedChangeReceiptSchema.parse(receipt)).toEqual(receipt);
    expect(ApiAppliedChangeReceiptSchema.safeParse({ ...receipt, extra: 1 }).success).toBe(false);
    expect(ApiAppliedChangeReceiptSchema.safeParse({ ...receipt, undoable: 'yes' }).success).toBe(
      false,
    );
  });

  it('take the id of a receipt as the path gives it', () => {
    expect(
      AppliedChangeReceiptParamsSchema.safeParse({ scenarioId: 's1', receiptId: receipt.id })
        .success,
    ).toBe(true);
    expect(
      AppliedChangeReceiptParamsSchema.safeParse({ scenarioId: 's1', receiptId: '' }).success,
    ).toBe(false);
  });

  it('take the declaration of an apply, with no args meaning none', () => {
    const body = ApplyChangeBodySchema.parse({
      plugin: 'blog',
      applyTool: 'publish',
      target: 'site/main',
    });
    expect(body.args).toEqual({});
    expect(
      ApplyChangeBodySchema.safeParse({ plugin: 'blog', applyTool: 'publish', target: '' }).success,
    ).toBe(false);
    expect(
      ApplyChangeBodySchema.safeParse({
        plugin: 'blog',
        applyTool: 'publish',
        target: 't',
        extra: 1,
      }).success,
    ).toBe(false);
  });

  it('answer a refusal as a result, with the reason from the list', () => {
    const applied = { outcome: 'applied', reason: null, detail: null, receipt };
    expect(ApplyChangeResultSchema.parse(applied)).toEqual(applied);
    const refused = {
      outcome: 'failed',
      reason: 'not_external_write',
      detail: 'no',
      receipt: null,
    };
    expect(ApplyChangeResultSchema.parse(refused)).toEqual(refused);
    expect(ApplyChangeResultSchema.safeParse({ ...refused, reason: 'nope' }).success).toBe(false);
    expect(
      UndoAppliedChangeResultSchema.safeParse({
        outcome: 'failed',
        reason: 'already_undone',
        detail: 'x',
        receipt: null,
      }).success,
    ).toBe(true);
    expect(
      UndoAppliedChangeResultSchema.safeParse({ ...refused, reason: 'not_external_write' }).success,
    ).toBe(true);
  });
});
