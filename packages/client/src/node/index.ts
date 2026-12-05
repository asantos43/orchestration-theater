// SPDX-License-Identifier: MPL-2.0
import { homedir } from 'node:os';
import { DaemonDirectory, type DaemonDirectoryOptions } from '../directory.js';
import type { WebSocketConstructor } from '../chat-socket.js';
import type { FetchLike } from '../http.js';
import { FileDaemonListStore, localDaemonSource } from './files.js';
import { clientConfigFile, resolveClientConfigDir, resolveDataDir, type Env } from './paths.js';
import { pinnedFetch } from './pinned-fetch.js';
import { pinnedWebSocket } from './pinned-websocket.js';

export * from './paths.js';
export * from './files.js';
export * from './temporaries.js';
export * from './layout-file.js';
export * from './pinned-fetch.js';
export * from './pinned-websocket.js';
export * from './pair.js';

export interface NodeDaemonDirectoryOptions extends Pick<
  DaemonDirectoryOptions,
  'fetch' | 'timeoutMs'
> {
  /** Defaults to `process.env`. */
  readonly env?: Env | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly homedir?: string | undefined;
  /** The folder of `client.json`. Default: {@link resolveClientConfigDir}. */
  readonly configDir?: string | undefined;
  /** The data folder of the local daemon. Default: {@link resolveDataDir}. */
  readonly dataDir?: string | undefined;
}

/**
 * The directory of this machine: the list in `client.json` and the local daemon found in the data
 * folder. Environment, platform and home are arguments so a test points them at a temporary folder.
 */
export function createNodeDaemonDirectory(
  options: NodeDaemonDirectoryOptions = {},
): DaemonDirectory {
  const where = {
    env: options.env ?? process.env,
    platform: options.platform ?? process.platform,
    homedir: options.homedir ?? homedir(),
  };
  const configDir = options.configDir ?? resolveClientConfigDir(where);
  const dataDir = options.dataDir ?? resolveDataDir(where);
  // Phase 12, P18a: an entry with a fingerprint is called through a `fetch` pinned to it (one per
  // fingerprint); the others keep the common one. A pin is not bypassed by the `fetch` option.
  const pinned = new Map<string, FetchLike>();
  // Phase 12, P21c, A6: the sockets of the same entry (chat, terminal, browser) are pinned to the same fingerprint.
  const pinnedSockets = new Map<string, WebSocketConstructor>();
  return new DaemonDirectory({
    fetchFor: ({ fingerprint }) => {
      if (fingerprint === undefined) return undefined;
      let made = pinned.get(fingerprint);
      if (made === undefined) {
        made = pinnedFetch(fingerprint);
        pinned.set(fingerprint, made);
      }
      return made;
    },
    webSocketFor: ({ fingerprint }) => {
      if (fingerprint === undefined) return undefined;
      let made = pinnedSockets.get(fingerprint);
      if (made === undefined) {
        made = pinnedWebSocket(fingerprint);
        pinnedSockets.set(fingerprint, made);
      }
      return made;
    },
    store: new FileDaemonListStore(clientConfigFile(configDir)),
    local: localDaemonSource(dataDir),
    fetch: options.fetch,
    timeoutMs: options.timeoutMs,
  });
}
export * from './ui-catalog.js';
export * from './sea.js';
