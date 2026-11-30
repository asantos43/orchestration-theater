// SPDX-License-Identifier: MPL-2.0
import { NOTIFICATION_FAILURE_REASONS } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import { DAEMON_EVENT_TYPES } from './events.js';
import {
  NotificationFailedPayloadSchema,
  NotificationSentPayloadSchema,
} from './notification-events.js';
import { ScenarioSystemMessagePayloadSchema } from './scenario-events.js';

const sent = {
  channel: 'chat',
  kind: 'finished',
  severity: 'info',
  title: 'The task finished',
  scenarioId: 's1',
  playId: 'p1',
} as const;

const failed = {
  ...sent,
  channel: 'os',
  kind: 'failed',
  severity: 'error',
  reason: 'no_session',
  detail: 'no graphical session was found',
} as const;

describe('the events of the Notifier (Phase 9b, P3)', () => {
  it('registers notification.sent and notification.failed with a strict payload', () => {
    expect(DAEMON_EVENT_TYPES['notification.sent'].payload).toBe(NotificationSentPayloadSchema);
    expect(DAEMON_EVENT_TYPES['notification.failed'].payload).toBe(NotificationFailedPayloadSchema);
    expect(NotificationSentPayloadSchema.parse(sent)).toEqual(sent);
    expect(NotificationFailedPayloadSchema.parse(failed)).toEqual(failed);
    expect(NotificationSentPayloadSchema.safeParse({ ...sent, extra: 1 }).success).toBe(false);
    expect(NotificationFailedPayloadSchema.safeParse({ ...failed, extra: 1 }).success).toBe(false);
  });

  it('takes the plugin of the plugin channel and no scenario at all', () => {
    const bare = { channel: 'chat', kind: 'info', severity: 'info', title: 'Hello' } as const;
    expect(NotificationSentPayloadSchema.safeParse(bare).success).toBe(true);
    expect(
      NotificationSentPayloadSchema.safeParse({ ...bare, channel: 'plugin', plugin: 'mail' })
        .success,
    ).toBe(true);
  });

  it('refuses a channel, a kind, a severity or a reason outside the lists', () => {
    expect(NotificationSentPayloadSchema.safeParse({ ...sent, channel: 'sms' }).success).toBe(
      false,
    );
    expect(NotificationSentPayloadSchema.safeParse({ ...sent, kind: 'party' }).success).toBe(false);
    expect(NotificationSentPayloadSchema.safeParse({ ...sent, severity: 'loud' }).success).toBe(
      false,
    );
    expect(NotificationFailedPayloadSchema.safeParse({ ...failed, reason: 'nope' }).success).toBe(
      false,
    );
    expect(NotificationFailedPayloadSchema.safeParse({ ...sent }).success).toBe(false);
    expect(NotificationSentPayloadSchema.safeParse({ ...sent, title: '' }).success).toBe(false);
  });

  it('takes every failure reason of the port', () => {
    for (const reason of NOTIFICATION_FAILURE_REASONS) {
      expect(NotificationFailedPayloadSchema.safeParse({ ...failed, reason }).success).toBe(true);
    }
  });
});

describe('the scenario.system_message of kind notification', () => {
  const notice = {
    scenarioId: 's1',
    kind: 'notification',
    notificationKind: 'decision_needed',
    severity: 'warning',
    title: 'The play needs an answer',
    body: 'Choose one of the two options.',
    playId: 'p1',
  } as const;

  it('is one of the system messages and keeps its fields', () => {
    expect(ScenarioSystemMessagePayloadSchema.parse(notice)).toEqual(notice);
  });

  it('refuses an unknown field, a kind or a severity outside the lists', () => {
    expect(ScenarioSystemMessagePayloadSchema.safeParse({ ...notice, extra: 1 }).success).toBe(
      false,
    );
    expect(
      ScenarioSystemMessagePayloadSchema.safeParse({ ...notice, notificationKind: 'party' })
        .success,
    ).toBe(false);
    expect(
      ScenarioSystemMessagePayloadSchema.safeParse({ ...notice, severity: 'loud' }).success,
    ).toBe(false);
  });
});
