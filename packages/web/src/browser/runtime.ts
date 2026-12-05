// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';
import { createContext, useContext, useEffect, useState } from 'react';
import { flattenConfig } from '../files/viewer-config.js';

/**
 * How the Browser tab makes its socket. The page leaves it empty (the `WebSocket` of the browser);
 * a test gives a fake `WebSocket` and fast retries.
 */
export interface BrowserRuntime {
  readonly socket?: Parameters<ApiClient['browser']>[1] | undefined;
}

export const BrowserRuntimeContext = createContext<BrowserRuntime>({});

export function useBrowserRuntime(): BrowserRuntime {
  return useContext(BrowserRuntimeContext);
}

const loaded = new WeakMap<ApiClient, Promise<string | undefined>>();

/** `browser.screen.mode` from `GET /v1/config`, once per client; a failure is not kept. */
function readMode(client: ApiClient): Promise<string | undefined> {
  const known = loaded.get(client);
  if (known !== undefined) return known;
  const read = client.call(API_ROUTES.getConfig, {}).then((answer) => {
    const value = flattenConfig(answer.config)['browser.screen.mode'];
    return typeof value === 'string' ? value : undefined;
  });
  loaded.set(client, read);
  read.catch(() => {
    if (loaded.get(client) === read) loaded.delete(client);
  });
  return read;
}

/**
 * `browser.screen.mode` (`off`, `view` or `control`): `undefined` while the daemon has not answered,
 * `control` (the default of the daemon) when it fails: the daemon refuses a socket the mode does not allow.
 */
export function useBrowserScreenMode(client: ApiClient): string | undefined {
  const [mode, setMode] = useState<string | undefined>(undefined);
  useEffect(() => {
    let current = true;
    readMode(client).then(
      (read) => {
        if (current) setMode(read ?? 'control');
      },
      () => {
        if (current) setMode('control');
      },
    );
    return () => {
      current = false;
    };
  }, [client]);
  return mode;
}
