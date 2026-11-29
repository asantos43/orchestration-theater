// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  APPLIED_CHANGE_APPLY_FAILURES,
  APPLIED_CHANGE_UNDO_FAILURES,
  DeliveryAppliedPayloadSchema,
  DeliveryApplyFailedPayloadSchema,
  DeliveryUndoFailedPayloadSchema,
  DeliveryUndonePayloadSchema,
} from './applied-change-events.js';
import { DAEMON_EVENT_TYPES } from './events.js';

const valid = {
  'delivery.applied': [
    DeliveryAppliedPayloadSchema,
    {
      scenarioId: 's1',
      playId: 'p1',
      receiptId: 'applied_change:s1:p1:site/main',
      plugin: 'blog',
      tool: 'publish',
      target: 'site/main',
      externalId: 'post-1',
      approval: 'asked',
      origin: 'executed',
      undoOffered: true,
    },
  ],
  'delivery.apply_failed': [
    DeliveryApplyFailedPayloadSchema,
    {
      scenarioId: 's1',
      plugin: 'blog',
      tool: 'publish',
      target: 'site/main',
      reason: 'not_external_write',
      detail: 'The tool blog__publish is not an external_write tool',
    },
  ],
  'delivery.undone': [
    DeliveryUndonePayloadSchema,
    {
      scenarioId: 's1',
      receiptId: 'applied_change:s1:p1:site/main',
      plugin: 'blog',
      tool: 'unpublish',
      target: 'site/main',
      origin: 'executed',
    },
  ],
  'delivery.undo_failed': [
    DeliveryUndoFailedPayloadSchema,
    {
      scenarioId: 's1',
      receiptId: 'applied_change:s1:p1:site/main',
      reason: 'already_undone',
      detail: 'The change was already undone',
    },
  ],
} as const;

describe('the events of the delivery applied_change (P9)', () => {
  it.each(Object.entries(valid))(
    '%s is registered with a strict payload',
    (type, [schema, sample]) => {
      expect(DAEMON_EVENT_TYPES[type as keyof typeof DAEMON_EVENT_TYPES].payload).toBe(schema);
      expect(schema.parse(sample)).toEqual(sample);
      expect(schema.safeParse({ ...sample, extra: 1 }).success).toBe(false);
      expect(schema.safeParse({ ...sample, scenarioId: '' }).success).toBe(false);
    },
  );

  it('refuses a reason outside the lists and a bad origin or approval', () => {
    const failed = valid['delivery.apply_failed'][1];
    expect(DeliveryApplyFailedPayloadSchema.safeParse({ ...failed, reason: 'nope' }).success).toBe(
      false,
    );
    for (const reason of APPLIED_CHANGE_APPLY_FAILURES) {
      expect(DeliveryApplyFailedPayloadSchema.safeParse({ ...failed, reason }).success).toBe(true);
    }
    const undoFailed = valid['delivery.undo_failed'][1];
    for (const reason of APPLIED_CHANGE_UNDO_FAILURES) {
      expect(DeliveryUndoFailedPayloadSchema.safeParse({ ...undoFailed, reason }).success).toBe(
        true,
      );
    }
    const applied = valid['delivery.applied'][1];
    expect(DeliveryAppliedPayloadSchema.safeParse({ ...applied, origin: 'guessed' }).success).toBe(
      false,
    );
    expect(DeliveryAppliedPayloadSchema.safeParse({ ...applied, approval: 'never' }).success).toBe(
      false,
    );
  });

  it('takes an apply that no play asked for and a refusal with no tool', () => {
    expect(
      DeliveryApplyFailedPayloadSchema.safeParse({
        scenarioId: 's1',
        reason: 'not_declared',
        detail: 'nothing declared',
      }).success,
    ).toBe(true);
    const rest = Object.fromEntries(
      Object.entries(valid['delivery.applied'][1]).filter(
        ([name]) => name !== 'playId' && name !== 'externalId',
      ),
    );
    expect(DeliveryAppliedPayloadSchema.safeParse(rest).success).toBe(true);
  });
});
