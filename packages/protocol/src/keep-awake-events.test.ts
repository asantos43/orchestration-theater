// SPDX-License-Identifier: MPL-2.0
import { KEEP_AWAKE_FAILURE_REASONS } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import {
  ScheduleKeepAwakeFailedPayloadSchema,
  ScheduleKeepAwakeReleasedPayloadSchema,
  ScheduleKeepAwakeStartedPayloadSchema,
} from './keep-awake-events.js';

describe('schedule.keep_awake_started', () => {
  const ok = { adapter: 'systemd-inhibit', why: 'OTheater: workflow daily-report' };

  it('accepts the adapter and what the hold is for', () => {
    expect(ScheduleKeepAwakeStartedPayloadSchema.parse(ok)).toEqual(ok);
  });

  it('refuses an empty text, a missing field and an extra one', () => {
    expect(ScheduleKeepAwakeStartedPayloadSchema.safeParse({ ...ok, why: '' }).success).toBe(false);
    expect(ScheduleKeepAwakeStartedPayloadSchema.safeParse({ adapter: 'caffeinate' }).success).toBe(
      false,
    );
    expect(ScheduleKeepAwakeStartedPayloadSchema.safeParse({ ...ok, pid: 1 }).success).toBe(false);
  });
});

describe('schedule.keep_awake_released', () => {
  const ok = { adapter: 'caffeinate', why: 'workflow', heldMs: 1500, lost: false };

  it('accepts how long the hold lasted and whether it had been lost', () => {
    expect(ScheduleKeepAwakeReleasedPayloadSchema.parse(ok)).toEqual(ok);
    expect(ScheduleKeepAwakeReleasedPayloadSchema.safeParse({ ...ok, lost: true }).success).toBe(
      true,
    );
  });

  it('refuses a negative or fractional time and an extra field', () => {
    expect(ScheduleKeepAwakeReleasedPayloadSchema.safeParse({ ...ok, heldMs: -1 }).success).toBe(
      false,
    );
    expect(ScheduleKeepAwakeReleasedPayloadSchema.safeParse({ ...ok, heldMs: 1.5 }).success).toBe(
      false,
    );
    expect(ScheduleKeepAwakeReleasedPayloadSchema.safeParse({ ...ok, extra: 1 }).success).toBe(
      false,
    );
  });
});

describe('schedule.keep_awake_failed', () => {
  const ok = {
    adapter: 'systemd-inhibit',
    why: 'workflow',
    reason: 'command_missing',
    detail: 'systemd-inhibit is not installed',
  };

  it('accepts every reason, with or without an adapter', () => {
    for (const reason of KEEP_AWAKE_FAILURE_REASONS) {
      expect(ScheduleKeepAwakeFailedPayloadSchema.safeParse({ ...ok, reason }).success).toBe(true);
    }
    expect(ScheduleKeepAwakeFailedPayloadSchema.safeParse({ ...ok, adapter: null }).success).toBe(
      true,
    );
  });

  it('refuses an unknown reason, an empty detail and an extra field', () => {
    expect(ScheduleKeepAwakeFailedPayloadSchema.safeParse({ ...ok, reason: 'boom' }).success).toBe(
      false,
    );
    expect(ScheduleKeepAwakeFailedPayloadSchema.safeParse({ ...ok, detail: '' }).success).toBe(
      false,
    );
    expect(ScheduleKeepAwakeFailedPayloadSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});
