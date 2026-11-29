// SPDX-License-Identifier: MPL-2.0
import {
  NOTIFICATION_KINDS,
  NOTIFICATION_SEVERITIES,
  NOTIFIER_PORT_VERSION,
  NotificationMessageSchema,
  type Clock,
  type EventLog,
  type NotificationChannel,
  type NotificationChannelName,
  type NotificationDelivery,
  type NotificationFailureReason,
  type NotificationKind,
  type NotificationMessage,
  type NotificationReport,
  type NotificationSeverity,
  type Notifier,
  type ParsedNotificationMessage,
} from '@otheater/core';
import { buildDaemonEvent } from '@otheater/protocol';
import type { NotificationOsMode } from '../config.js';
import type { Logger } from '../logger.js';

/** What the dispatcher reads of the configuration on each notification (`notification.*`). */
export interface NotificationSettings {
  /** `notification.channels`. */
  readonly channels: readonly NotificationChannelName[];
  /** `notification.os`: `off` takes the `os` channel out whatever `channels` says. */
  readonly os: NotificationOsMode;
  /** `notification.timeout`, in milliseconds: how long a channel has before it is `timeout`. */
  readonly timeoutMs: number;
}

export interface NotifierOptions {
  readonly settings: () => NotificationSettings;
  /** Every channel the daemon has; the settings choose which of them are used. */
  readonly channels: readonly NotificationChannel[];
  readonly events: Pick<EventLog, 'append'>;
  readonly logger: Logger;
  readonly clock: Clock;
}

const TIMED_OUT = Symbol('timed_out');
/** A promise that never settles: the half of a race that must not win. */
const NEVER: Promise<never> = new Promise<never>(() => undefined);

/** The channels the settings turn on, in the order they were given to the dispatcher. */
function enabledChannels(
  all: readonly NotificationChannel[],
  settings: NotificationSettings,
): readonly NotificationChannel[] {
  return all.filter(
    (channel) =>
      settings.channels.includes(channel.channel) &&
      !(channel.channel === 'os' && settings.os === 'off'),
  );
}

/**
 * What goes in the events when the message did not pass its schema: the fields that are fine, and
 * a stand-in for the rest, so the failure is in the log of events like any other. [proposta]
 */
interface EventOrigin {
  readonly kind: NotificationKind;
  readonly severity: NotificationSeverity;
  readonly title: string;
  readonly scenarioId?: string | undefined;
  readonly playId?: string | undefined;
  readonly executionId?: string | undefined;
}

function describeInvalid(input: unknown): EventOrigin {
  const record =
    typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
  const text = (key: string, max: number): string | undefined => {
    const value = record[key];
    return typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined;
  };
  const kind = NOTIFICATION_KINDS.find((candidate) => candidate === record.kind);
  const severity = NOTIFICATION_SEVERITIES.find((candidate) => candidate === record.severity);
  const scenarioId = text('scenarioId', 256);
  const playId = text('playId', 256);
  const executionId = text('executionId', 256);
  return {
    kind: kind ?? 'info',
    severity: severity ?? 'error',
    title: text('title', 200) ?? '(invalid notification)',
    ...(scenarioId === undefined ? {} : { scenarioId }),
    ...(playId === undefined ? {} : { playId }),
    ...(executionId === undefined ? {} : { executionId }),
  };
}

/**
 * The `Notifier` of the daemon (architecture 5.15, 5.18): sends the message to the channels the
 * configuration turns on, all at once, and tells what each did.
 *
 * - `notify` never rejects. A channel that throws, answers late or fails is one `failed` delivery;
 *   the others go on. The caller (the scheduler, a workflow step) never falls for a notification.
 * - Every delivery is also an event: `notification.sent`, or `notification.failed` with the
 *   `reason` (`no_session` included), for hooks and plugins. A channel with nobody to deliver to
 *   writes nothing. An event that cannot be written is logged and skipped.
 * - A message that does not pass its schema is delivered nowhere: one `failed` delivery with
 *   `invalid_message`, on the first channel the settings turn on (`chat` when none), and the event.
 * - Each channel has `notification.timeout` of the clock; past it the delivery is `timeout` and the
 *   channel is told to stop through its `AbortSignal`.
 */
export function createNotifier(options: NotifierOptions): Notifier {
  const { events, logger, clock } = options;

  const record = async (delivery: NotificationDelivery, message: EventOrigin): Promise<void> => {
    const common = {
      channel: delivery.channel,
      ...(delivery.plugin === undefined ? {} : { plugin: delivery.plugin }),
      kind: message.kind,
      severity: message.severity,
      title: message.title,
      ...(message.scenarioId === undefined ? {} : { scenarioId: message.scenarioId }),
      ...(message.playId === undefined ? {} : { playId: message.playId }),
      ...(message.executionId === undefined ? {} : { executionId: message.executionId }),
    };
    try {
      const built =
        delivery.status === 'sent'
          ? buildDaemonEvent('notification.sent', common)
          : buildDaemonEvent('notification.failed', {
              ...common,
              reason: delivery.reason,
              ...(delivery.detail === undefined ? {} : { detail: delivery.detail }),
            });
      await events.append({
        ...built,
        ...(message.scenarioId === undefined ? {} : { scenarioId: message.scenarioId }),
        ...(message.playId === undefined ? {} : { playId: message.playId }),
      });
    } catch (error) {
      logger.error(
        { err: error, channel: delivery.channel, status: delivery.status },
        'notification: the event of a delivery was not written',
      );
    }
  };

  const failed = (
    channel: NotificationChannelName,
    reason: NotificationFailureReason,
    detail: string,
  ): NotificationDelivery => ({ channel, status: 'failed', reason, detail });

  /** One channel, with its deadline and its safety net. Never rejects. */
  const run = async (
    channel: NotificationChannel,
    message: ParsedNotificationMessage,
    timeoutMs: number,
    parent: AbortSignal | undefined,
  ): Promise<readonly NotificationDelivery[]> => {
    const controller = new AbortController();
    const stop = new AbortController();
    const onParentAbort = (): void => {
      controller.abort(parent?.reason);
    };
    if (parent?.aborted === true) onParentAbort();
    else parent?.addEventListener('abort', onParentAbort, { once: true });
    const timer = clock.sleep(timeoutMs, stop.signal).then(
      (): typeof TIMED_OUT => TIMED_OUT,
      () => NEVER,
    );
    try {
      const outcome = await Promise.race([
        // An async arrow runs `deliver` at once and turns a synchronous throw into a rejection.
        (async () => channel.deliver(message, controller.signal))().catch((error: unknown) => {
          logger.error({ err: error, channel: channel.channel }, 'notification: a channel threw');
          return [failed(channel.channel, 'failed', 'the channel threw an error')];
        }),
        timer,
      ]);
      if (outcome === TIMED_OUT) {
        controller.abort(new Error('notification deadline'));
        return [failed(channel.channel, 'timeout', `no answer within ${String(timeoutMs)} ms`)];
      }
      return outcome;
    } finally {
      parent?.removeEventListener('abort', onParentAbort);
      stop.abort();
    }
  };

  return {
    id: 'daemon',
    implements: { port: 'Notifier', range: `^${NOTIFIER_PORT_VERSION}` },
    async notify(input: NotificationMessage, signal?: AbortSignal): Promise<NotificationReport> {
      try {
        const settings = options.settings();
        const active = enabledChannels(options.channels, settings);
        const parsed = NotificationMessageSchema.safeParse(input);
        if (!parsed.success) {
          const channel = active[0]?.channel ?? 'chat';
          const delivery = failed(
            channel,
            'invalid_message',
            'the message did not pass its schema',
          );
          logger.warn({ issues: parsed.error.issues.length }, 'notification: invalid message');
          await record(delivery, describeInvalid(input));
          return { deliveries: [delivery] };
        }
        const message = parsed.data;
        const results = await Promise.all(
          active.map((channel) => run(channel, message, settings.timeoutMs, signal)),
        );
        const deliveries = results.flat();
        for (const delivery of deliveries) await record(delivery, message);
        return { deliveries };
      } catch (error) {
        // The caller must not fall because of a notification: whatever got here is logged.
        logger.error({ err: error }, 'notification: the dispatcher failed');
        return { deliveries: [failed('chat', 'failed', 'the dispatcher failed')] };
      }
    },
  };
}
