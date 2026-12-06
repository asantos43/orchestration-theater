// SPDX-License-Identifier: MPL-2.0
import { DEFAULT_QUOTA, quotaShowOf, settingsApiOf, type QuotaShowMode } from '@otheater/client';
import { useApiClient } from '../../api-context.js';
import { eventMatcher, useEventSignal } from './use-events.js';
import { useLoad } from './use-load.js';

/** The events after which the key is read again: the configuration changed. */
const CONFIG_EVENTS = eventMatcher(['config.changed', 'config.edited']);

/**
 * `ui.quota.show` of the configuration (`GET /v1/config`): what the percent of a quota window says,
 * `remaining` (default) or `used` (N330). The TUI and the web read the same key (N443, issue #622),
 * so the side bar, the Overview and the Subscriptions say the same of the same account. Until the
 * daemon answers, and in the `sample` data mode (no daemon), it is the default.
 */
export function useQuotaShow(): QuotaShowMode {
  const client = useApiClient();
  const signal = useEventSignal(CONFIG_EVENTS);
  const { state } = useLoad<QuotaShowMode>(
    client === undefined
      ? undefined
      : async () => quotaShowOf((await settingsApiOf(client).config()).config),
    [client, signal],
  );
  return state.status === 'ready' ? state.data : DEFAULT_QUOTA.show;
}
