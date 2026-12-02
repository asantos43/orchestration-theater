// SPDX-License-Identifier: MPL-2.0
import { settingsApiOf, type ApiClient, type SettingsApi } from '@otheater/client';
import type { ApiConfig, ApiExecutor, ApiProfile, ApiRoles } from '@otheater/protocol';
import { useMemo } from 'react';
import { eventMatcher, useEventSignal } from '../shared/use-events.js';
import { useLoad } from '../shared/use-load.js';

/** What the Settings tab reads of the daemon, all at once (the TUI tab reads the same four). */
export interface SettingsData {
  readonly profiles: readonly ApiProfile[];
  readonly executors: readonly ApiExecutor[];
  readonly roles: ApiRoles;
  readonly config: ApiConfig;
}

/** The events after which the tab reads again: the TUI tab does the same (P16 of Phase 7). */
const SETTINGS_EVENTS = eventMatcher(
  ['executor.changed', 'config.changed', 'config.edited'],
  ['profile.'],
);

/** The settings API over the client, made once per client. */
export function useSettingsApi(client: ApiClient): SettingsApi {
  return useMemo(() => settingsApiOf(client), [client]);
}

/** Loads the accounts, the Executors, the roles and the configuration, and keeps them current. */
export function useSettingsData(api: SettingsApi) {
  const signal = useEventSignal(SETTINGS_EVENTS);
  return useLoad<SettingsData>(async () => {
    const [profiles, executors, roles, config] = await Promise.all([
      api.profiles(),
      api.executors(),
      api.roles(),
      api.config(),
    ]);
    return { profiles, executors, roles, config };
  }, [api, signal]);
}

/** The `limits` object of the effective configuration (empty when the daemon sends none). */
export function limitsOf(config: ApiConfig): Readonly<Record<string, unknown>> {
  const limits = config.config.limits;
  return typeof limits === 'object' && limits !== null && !Array.isArray(limits) ? limits : {};
}
