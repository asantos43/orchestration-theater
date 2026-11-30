// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { DAEMON_EVENT_TYPES } from './events.js';
import { LIMIT_KINDS, LimitsExceededPayloadSchema } from './limits-events.js';

const exceeded = {
  runId: 'run-1',
  workflow: { id: 'nightly', version: '1.0.0' },
  limit: 'budget_usd',
  value: 5.2,
  ceiling: 5,
  node: 'review',
  source: 'schedule',
} as const;

describe('the event of the limits of a run (Phase 9b, P5)', () => {
  it('registers limits.exceeded with a strict payload', () => {
    expect(DAEMON_EVENT_TYPES['limits.exceeded'].payload).toBe(LimitsExceededPayloadSchema);
    expect(LimitsExceededPayloadSchema.parse(exceeded)).toEqual(exceeded);
    expect(LimitsExceededPayloadSchema.safeParse({ ...exceeded, extra: 1 }).success).toBe(false);
  });

  it('takes each limit and each source, and no other', () => {
    for (const limit of LIMIT_KINDS) {
      expect(LimitsExceededPayloadSchema.safeParse({ ...exceeded, limit }).success).toBe(true);
    }
    expect(LimitsExceededPayloadSchema.safeParse({ ...exceeded, limit: 'tokens' }).success).toBe(
      false,
    );
    expect(LimitsExceededPayloadSchema.safeParse({ ...exceeded, source: 'default' }).success).toBe(
      false,
    );
    expect(LimitsExceededPayloadSchema.safeParse({ ...exceeded, ceiling: 0 }).success).toBe(false);
    expect(LimitsExceededPayloadSchema.safeParse({ ...exceeded, value: -1 }).success).toBe(false);
  });
});
