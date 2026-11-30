// SPDX-License-Identifier: MPL-2.0
import {
  NOTIFIER_PORT_VERSION,
  PLUGIN_NOTIFY_TOOL,
  type NotificationChannel,
  type NotificationDelivery,
  type ParsedNotificationMessage,
} from '@otheater/core';
import type { ActivePluginSource, PluginAggregator } from '../plugins/aggregate.js';
import { toolResultOf } from '../workflows/plugin-tool-caller.js';

export interface PluginNotificationChannelOptions {
  /** Which plugins are active in the project of the message. */
  readonly source: Pick<ActivePluginSource, 'activeFor'>;
  /** The door to the tools of the plugins; tests give a fake. */
  readonly aggregator: Pick<PluginAggregator, 'callTool'>;
}

/**
 * The arguments of the tool `notify`: the message as it is, with only the fields that were set.
 * [proposta] The names are the ones of {@link NotificationMessage}, so a plugin author reads one
 * contract.
 */
export function notifyArguments(message: ParsedNotificationMessage): Record<string, unknown> {
  return {
    kind: message.kind,
    severity: message.severity,
    title: message.title,
    body: message.body,
    ...(message.scenarioId === undefined ? {} : { scenarioId: message.scenarioId }),
    ...(message.playId === undefined ? {} : { playId: message.playId }),
    ...(message.executionId === undefined ? {} : { executionId: message.executionId }),
  };
}

/**
 * The `plugin` channel of the `Notifier` (architecture 5.15, 5.18): calls the tool `notify` of
 * every plugin active in the project of the message that declares `capabilities: [notification]`
 * (e-mail, webhook, corporate chat). One delivery for each plugin asked, `sent` or `failed`; a
 * plugin that does not declare the capability is never called. Without a `project`, or with no
 * plugin of the kind, the channel has nobody to deliver to and returns no delivery. [proposta]
 *
 * The plugins are asked one after the other in the order of the source, and a failing plugin
 * (an error of the tool, a deadline, an exception) never stops the next.
 */
export function createPluginNotificationChannel(
  options: PluginNotificationChannelOptions,
): NotificationChannel {
  const { source, aggregator } = options;
  return {
    id: 'plugin',
    implements: { port: 'Notifier', range: `^${NOTIFIER_PORT_VERSION}` },
    channel: 'plugin',
    async deliver(
      message: ParsedNotificationMessage,
      signal?: AbortSignal,
    ): Promise<readonly NotificationDelivery[]> {
      const { project } = message;
      if (project === undefined) return [];
      const deliveries: NotificationDelivery[] = [];
      for (const plugin of source.activeFor(project)) {
        if (plugin.manifest.capabilities?.includes('notification') !== true) continue;
        try {
          const raw = await aggregator.callTool(
            plugin,
            project,
            PLUGIN_NOTIFY_TOOL,
            notifyArguments(message),
            signal,
          );
          const result = toolResultOf(raw);
          if (result.ok) {
            deliveries.push({ channel: 'plugin', plugin: plugin.id, status: 'sent' });
          } else {
            deliveries.push({
              channel: 'plugin',
              plugin: plugin.id,
              status: 'failed',
              reason: result.code === 'plugin_timeout' ? 'timeout' : 'failed',
              detail: `the tool ${PLUGIN_NOTIFY_TOOL} answered with the error ${result.code ?? 'unknown'}`,
            });
          }
        } catch {
          deliveries.push({
            channel: 'plugin',
            plugin: plugin.id,
            status: 'failed',
            reason: 'failed',
            detail: `the call to the tool ${PLUGIN_NOTIFY_TOOL} threw`,
          });
        }
      }
      return deliveries;
    },
  };
}
