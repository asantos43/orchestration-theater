// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import type { Adapter } from './adapter.js';

/** Semver of the `Notifier` port contract (architecture 5.18, "Versão dos contratos"). */
export const NOTIFIER_PORT_VERSION = '0.1.0';

/**
 * What a notification is about (docs/10, "Notificações"): a task or a play that ended, failed,
 * paused or asks for a decision, or any other news (`info`). [proposta] The five kinds.
 */
export const NOTIFICATION_KINDS = [
  'finished',
  'failed',
  'paused',
  'decision_needed',
  'info',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** How much it matters. [proposta] Three levels, as the chat and the system notifications have. */
export const NOTIFICATION_SEVERITIES = ['info', 'warning', 'error'] as const;
export type NotificationSeverity = (typeof NOTIFICATION_SEVERITIES)[number];

/**
 * Where a notification goes (architecture 5.15, 5.18): the chat of the scenario, the notification
 * of the operating system and the plugins that declare the capability `notification` (e-mail,
 * webhook, corporate chat).
 */
export const NOTIFICATION_CHANNELS = ['chat', 'os', 'plugin'] as const;
export type NotificationChannelName = (typeof NOTIFICATION_CHANNELS)[number];

const id = z.string().min(1).max(256);

/**
 * The message a `Notifier` takes: ready to show, with no secret and no path of the user. The
 * words are the ones of the sender. `scenarioId`, `playId` and `executionId` say where it comes
 * from; `project` is the project whose plugins are asked (the active plugins are per project).
 */
export const NotificationMessageSchema = z.strictObject({
  kind: z.enum(NOTIFICATION_KINDS),
  severity: z.enum(NOTIFICATION_SEVERITIES).default('info'),
  title: z.string().min(1).max(200),
  body: z.string().max(4000).default(''),
  scenarioId: id.optional(),
  playId: id.optional(),
  /** The execution of a scheduled task or a workflow run that raised it. */
  executionId: id.optional(),
  project: id.optional(),
});
export type NotificationMessage = z.input<typeof NotificationMessageSchema>;
export type ParsedNotificationMessage = z.output<typeof NotificationMessageSchema>;

/** Why a delivery did not happen. [proposta] */
export const NOTIFICATION_FAILURE_REASONS = [
  /** The operating system has no graphical session to show a notification in. */
  'no_session',
  /** This system has no way to show a notification (no `notify-send`, an unknown platform). */
  'unsupported',
  /** The command or the tool was started and ended with an error. */
  'failed',
  /** It did not answer within the deadline. */
  'timeout',
  /** The message did not pass its schema. */
  'invalid_message',
] as const;
export type NotificationFailureReason = (typeof NOTIFICATION_FAILURE_REASONS)[number];

/**
 * What one channel did, for one target: the channel itself (`chat`, `os`) or one plugin
 * (`plugin`, with its id in `plugin`). A channel with nothing to deliver to (no plugin declares
 * the capability) gives no delivery at all, which is not a failure.
 */
export type NotificationDelivery =
  | {
      readonly channel: NotificationChannelName;
      readonly plugin?: string | undefined;
      readonly status: 'sent';
    }
  | {
      readonly channel: NotificationChannelName;
      readonly plugin?: string | undefined;
      readonly status: 'failed';
      readonly reason: NotificationFailureReason;
      /** A short text for the log (a cause, an exit code), never a path or a credential. */
      readonly detail?: string | undefined;
    };

/** What `notify` tells the caller: every delivery tried, in the order of the channels. */
export interface NotificationReport {
  readonly deliveries: readonly NotificationDelivery[];
}

/**
 * One channel of a `Notifier` (architecture 5.18): the chat, the operating system, the plugins.
 *
 * Contract:
 * - `deliver` never rejects: whatever goes wrong is a `failed` delivery with its `reason`.
 * - It gives one delivery for each target it tried and none when it had nobody to deliver to.
 * - `signal` aborts a slow delivery, which then fails with `timeout`.
 */
export interface NotificationChannel extends Adapter {
  readonly channel: NotificationChannelName;
  deliver(
    message: ParsedNotificationMessage,
    signal?: AbortSignal,
  ): Promise<readonly NotificationDelivery[]>;
}

/**
 * Tells the Producer, and whoever else wants to know, that something of a task needs to be known
 * (architecture 5.15, 5.18). The daemon's `Notifier` sends the message to the channels the
 * configuration turns on (`notification.channels`, `notification.os`).
 *
 * Contract:
 * - `notify` never rejects, and a channel that fails never stops the others: the caller (the
 *   scheduler, a workflow step) must not fall because a notification could not be delivered.
 * - A message that does not pass {@link NotificationMessageSchema} is not delivered anywhere: the
 *   report has one `failed` delivery with `invalid_message`.
 */
export interface Notifier extends Adapter {
  notify(message: NotificationMessage, signal?: AbortSignal): Promise<NotificationReport>;
}
