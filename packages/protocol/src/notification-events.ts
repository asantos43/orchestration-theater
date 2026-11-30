// SPDX-License-Identifier: MPL-2.0
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_FAILURE_REASONS,
  NOTIFICATION_KINDS,
  NOTIFICATION_SEVERITIES,
} from '@otheater/core';
import { z } from 'zod';

/**
 * Payloads of the events of the `Notifier` port (Phase 9b, P3; architecture 5.15 and 5.18).
 * Registered in `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; strict objects.
 * [proposta] The names of the fields.
 *
 * One event for each delivery tried: `notification.sent` when a channel (or one plugin of the
 * `plugin` channel) delivered, `notification.failed` when it did not, with the `reason`. A channel
 * with nobody to deliver to writes nothing. The events say what was told and where, never the
 * body of the message: the title is a line the sender wrote for the Producer, without a secret.
 */

const id = z.string().min(1).max(256);

/** What the two events share: what the notification was and where it came from. */
const origin = {
  channel: z.enum(NOTIFICATION_CHANNELS),
  /** The plugin that took it, when the channel is `plugin`. */
  plugin: z.string().min(1).max(64).optional(),
  kind: z.enum(NOTIFICATION_KINDS),
  severity: z.enum(NOTIFICATION_SEVERITIES),
  title: z.string().min(1).max(200),
  scenarioId: id.optional(),
  playId: id.optional(),
  executionId: id.optional(),
};

/** `notification.sent`: a channel delivered the notification. */
export const NotificationSentPayloadSchema = z.strictObject({ ...origin });

/** `notification.failed`: a channel could not deliver, or was skipped (`no_session`). */
export const NotificationFailedPayloadSchema = z.strictObject({
  ...origin,
  reason: z.enum(NOTIFICATION_FAILURE_REASONS),
  /** A short text of the cause for the log: an exit code, a message; never a path or a secret. */
  detail: z.string().max(500).optional(),
});
