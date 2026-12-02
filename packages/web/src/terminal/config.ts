// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';
import { useEffect, useState } from 'react';
import { flattenConfig } from '../files/viewer-config.js';
import { terminalConfigFrom, type TerminalWebConfig } from './model.js';

const loaded = new WeakMap<ApiClient, Promise<TerminalWebConfig>>();

/** Reads the keys of the tab once per client; a failure is not kept, the next mount tries again. */
function readTerminalConfig(client: ApiClient): Promise<TerminalWebConfig> {
  const known = loaded.get(client);
  if (known !== undefined) return known;
  const read = client
    .call(API_ROUTES.getConfig, {})
    .then((answer) => terminalConfigFrom(flattenConfig(answer.config)));
  loaded.set(client, read);
  read.catch(() => {
    if (loaded.get(client) === read) loaded.delete(client);
  });
  return read;
}

/**
 * `app.terminal`, `web.terminal.input` and `terminal.snippet.*` from `GET /v1/config`. `undefined`
 * while the daemon has not answered; the defaults when it fails (the daemon still refuses a session
 * its `app.terminal` does not allow).
 */
export function useTerminalConfig(client: ApiClient): TerminalWebConfig | undefined {
  const [config, setConfig] = useState<TerminalWebConfig | undefined>(undefined);
  useEffect(() => {
    let current = true;
    readTerminalConfig(client).then(
      (read) => {
        if (current) setConfig(read);
      },
      () => {
        if (current) setConfig(terminalConfigFrom({}));
      },
    );
    return () => {
      current = false;
    };
  }, [client]);
  return config;
}
