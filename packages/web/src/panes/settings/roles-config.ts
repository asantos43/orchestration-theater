// SPDX-License-Identifier: MPL-2.0
import { effortStartModeOf, type ApiClient, type SetupEffortStartMode } from '@otheater/client';
import {
  API_ROUTES,
  WEB_ROLES_ADD_ACCOUNTS_MODES,
  WEB_ROLES_ADD_AT_MODES,
  WEB_ROLES_NEW_EXECUTOR_MODES,
  type ApiProfile,
  type SetupDetectedProfile,
  type WebRolesAddAccountsMode,
  type WebRolesAddAtMode,
  type WebRolesNewExecutorMode,
} from '@otheater/protocol';
import { useEffect, useState } from 'react';
import { flattenConfig } from '../../files/viewer-config.js';
import type { EditorAccount } from './role-editor.js';

/*
 * The keys of the role editor (N448, issue #630; [proposta]): `web.roles.add_at`,
 * `web.roles.add_accounts` and `web.roles.new_executor`, read from the configuration the daemon
 * sends (`GET /v1/config`). An unknown value is the default.
 */

export interface RolesWebConfig {
  readonly addAt: WebRolesAddAtMode;
  readonly addAccounts: WebRolesAddAccountsMode;
  readonly newExecutor: WebRolesNewExecutorMode;
  /** `ui.setup.effortStart` (N449): the effort a model starts with in the panel "+ Adicionar". */
  readonly effortStart: SetupEffortStartMode;
}

export const DEFAULT_ROLES_WEB_CONFIG: RolesWebConfig = {
  addAt: 'end',
  addAccounts: 'signed_in',
  newExecutor: 'only_here',
  effortStart: 'preset',
};

function pick<Mode extends string>(modes: readonly Mode[], value: unknown, fallback: Mode): Mode {
  return modes.find((mode) => mode === value) ?? fallback;
}

/** The keys from the configuration object of `GET /v1/config` (its `config`). */
export function rolesConfigOf(config: Readonly<Record<string, unknown>>): RolesWebConfig {
  const flat = flattenConfig(config);
  const defaults = DEFAULT_ROLES_WEB_CONFIG;
  return {
    addAt: pick(WEB_ROLES_ADD_AT_MODES, flat['web.roles.add_at'], defaults.addAt),
    addAccounts: pick(
      WEB_ROLES_ADD_ACCOUNTS_MODES,
      flat['web.roles.add_accounts'],
      defaults.addAccounts,
    ),
    newExecutor: pick(
      WEB_ROLES_NEW_EXECUTOR_MODES,
      flat['web.roles.new_executor'],
      defaults.newExecutor,
    ),
    effortStart: effortStartModeOf(config),
  };
}

/** The accounts of the Settings tab for the editor: the removed ones never, the ones with no key or login by the mode. */
export function accountsOfProfiles(
  profiles: readonly ApiProfile[],
  mode: WebRolesAddAccountsMode,
): readonly EditorAccount[] {
  return profiles
    .filter((entry) => entry.profile.state !== 'removed')
    .map((entry) => ({
      profileId: entry.profile.id,
      usable: entry.profile.state === 'active' && (entry.profile.kind !== 'api' || entry.hasSecret),
    }))
    .filter((account) => mode === 'all' || account.usable);
}

/** The accounts the assistant detected, for the editor of the step Confirmar. */
export function accountsOfDetected(
  profiles: readonly SetupDetectedProfile[],
  mode: WebRolesAddAccountsMode,
): readonly EditorAccount[] {
  return profiles
    .filter((entry) => entry.state !== 'removed')
    .map((entry) => ({ profileId: entry.profileId, usable: entry.usable }))
    .filter((account) => mode === 'all' || account.usable);
}

/**
 * The keys of the role editor for the assistant. The defaults while the daemon has not answered (and in
 * the `sample` mode, which has no client) and when it fails.
 */
export function useRolesConfig(client: ApiClient | undefined): RolesWebConfig {
  const [config, setConfig] = useState<RolesWebConfig>(DEFAULT_ROLES_WEB_CONFIG);
  useEffect(() => {
    if (client === undefined) return undefined;
    let current = true;
    client.call(API_ROUTES.getConfig, {}).then(
      (answer) => {
        if (current) setConfig(rolesConfigOf(answer.config));
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [client]);
  return config;
}
