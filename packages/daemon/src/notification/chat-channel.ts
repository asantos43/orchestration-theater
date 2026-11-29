// SPDX-License-Identifier: MPL-2.0
import {
  NOTIFIER_PORT_VERSION,
  type EventLog,
  type NotificationChannel,
  type NotificationDelivery,
  type ParsedNotificationMessage,
} from '@otheater/core';
import { buildDaemonEvent, type ScenarioSystemMessagePayload } from '@otheater/protocol';
import type { Logger } from '../logger.js';

export interface ChatNotificationChannelOptions {
  readonly events: Pick<EventLog, 'append'>;
  readonly logger: Logger;
}

/**
 * The `chat` channel of the `Notifier` (architecture 5.15, 5.18): the notification becomes a
 * `scenario.system_message` of kind `notification`, the way `recovery/notice.ts` writes its
 * messages, so the chat of the scenario shows it and the record keeps it. [proposta]
 *
 * A message with no `scenarioId` has no chat to go to: the channel returns no delivery (nobody to
 * deliver to is not a failure). A record that cannot be written is a `failed` delivery.
 */
export function createChatNotificationChannel(
  options: ChatNotificationChannelOptions,
): NotificationChannel {
  const { events, logger } = options;
  return {
    id: 'chat',
    implements: { port: 'Notifier', range: `^${NOTIFIER_PORT_VERSION}` },
    channel: 'chat',
    async deliver(message: ParsedNotificationMessage): Promise<readonly NotificationDelivery[]> {
      const { scenarioId } = message;
      if (scenarioId === undefined) return [];
      const payload: ScenarioSystemMessagePayload = {
        scenarioId,
        kind: 'notification',
        notificationKind: message.kind,
        severity: message.severity,
        title: message.title,
        body: message.body,
        ...(message.playId === undefined ? {} : { playId: message.playId }),
        ...(message.executionId === undefined ? {} : { executionId: message.executionId }),
      };
      try {
        await events.append({
          ...buildDaemonEvent('scenario.system_message', payload),
          scenarioId,
          ...(message.playId === undefined ? {} : { playId: message.playId }),
        });
        return [{ channel: 'chat', status: 'sent' }];
      } catch (error) {
        logger.error({ err: error, scenarioId }, 'notification: the chat message was not written');
        return [
          {
            channel: 'chat',
            status: 'failed',
            reason: 'failed',
            detail: 'the message could not be written to the log',
          },
        ];
      }
    },
  };
}
