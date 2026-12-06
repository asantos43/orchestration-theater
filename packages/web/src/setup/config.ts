// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '@otheater/client';
import {
  API_ROUTES,
  WEB_SETUP_FIRST_RUN_MODES,
  WEB_SETUP_GIT_INIT_MODES,
  WEB_SETUP_PROJECT_MODES,
  type WebSetupFirstRunMode,
  type WebSetupGitInitMode,
  type WebSetupProjectMode,
} from '@otheater/protocol';
import { useEffect, useState } from 'react';
import { flattenConfig } from '../files/viewer-config.js';

/*
 * The keys of the setup assistant and the new-project dialog (P9b of docs/32, [proposta]):
 * `web.setup.git_init`, `web.setup.first_run` and `web.setup.project` (N442), read from `GET /v1/config`.
 */

export interface SetupWebConfig {
  /** `web.setup.git_init`: what the dialog does with a folder that has no git. */
  readonly gitInit: WebSetupGitInitMode;
  /** `web.setup.first_run`: whether the assistant opens by itself when the daemon says a first run is needed. */
  readonly firstRun: WebSetupFirstRunMode;
  /** `web.setup.project` (N442): whether the step "Projeto" can be skipped with Pular (`optional`) or must name a folder (`required`). */
  readonly project: WebSetupProjectMode;
}

export const DEFAULT_SETUP_WEB_CONFIG: SetupWebConfig = {
  gitInit: 'ask',
  firstRun: 'auto',
  project: 'optional',
};

function pick<Mode extends string>(modes: readonly Mode[], value: unknown, fallback: Mode): Mode {
  return modes.find((mode) => mode === value) ?? fallback;
}

/** The keys from the flat configuration (`{ 'web.setup.git_init': 'never' }`); an unknown value is the default. */
export function setupConfigFrom(flat: Readonly<Record<string, unknown>>): SetupWebConfig {
  const defaults = DEFAULT_SETUP_WEB_CONFIG;
  return {
    gitInit: pick(WEB_SETUP_GIT_INIT_MODES, flat['web.setup.git_init'], defaults.gitInit),
    firstRun: pick(WEB_SETUP_FIRST_RUN_MODES, flat['web.setup.first_run'], defaults.firstRun),
    project: pick(WEB_SETUP_PROJECT_MODES, flat['web.setup.project'], defaults.project),
  };
}

const loaded = new WeakMap<ApiClient, Promise<SetupWebConfig>>();

/** Reads the keys once per client; a failure is not kept, the next mount tries again. */
function readSetupConfig(client: ApiClient): Promise<SetupWebConfig> {
  const known = loaded.get(client);
  if (known !== undefined) return known;
  const read = client
    .call(API_ROUTES.getConfig, {})
    .then((answer) => setupConfigFrom(flattenConfig(answer.config)));
  loaded.set(client, read);
  read.catch(() => {
    if (loaded.get(client) === read) loaded.delete(client);
  });
  return read;
}

/**
 * The keys of the assistant. `undefined` while the daemon has not answered (or in the `sample` mode,
 * which has no client: the defaults); the defaults when it fails.
 */
export function useSetupConfig(client: ApiClient | undefined): SetupWebConfig | undefined {
  const [config, setConfig] = useState<SetupWebConfig | undefined>(
    client === undefined ? DEFAULT_SETUP_WEB_CONFIG : undefined,
  );
  useEffect(() => {
    if (client === undefined) {
      setConfig(DEFAULT_SETUP_WEB_CONFIG);
      return undefined;
    }
    let current = true;
    readSetupConfig(client).then(
      (read) => {
        if (current) setConfig(read);
      },
      () => {
        if (current) setConfig(DEFAULT_SETUP_WEB_CONFIG);
      },
    );
    return () => {
      current = false;
    };
  }, [client]);
  return config;
}
