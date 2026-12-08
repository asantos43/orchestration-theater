// SPDX-License-Identifier: MPL-2.0
import type { ApiStatus } from '@otheater/protocol';
import { createContext, useContext, useEffect, useState } from 'react';
import { useApiClient, useApiConnection } from '../api-context.js';
import { SAMPLE_DAEMON_ADDRESS } from '../sample.js';
import { aboutInfo } from './about-info.js';

/*
 * What the About screen says about the daemon (Phase 13, P12): the version and the state. The
 * version comes from `GET /v1/status` (`ApiStatus.version`), asked when the screen opens and again
 * each time the event stream opens; the state comes from the stream (`useApiConnection`) and from
 * the `state` of that same answer. The screen opens even with no daemon: it then reads `offline`
 * and comes back to `connected` when the daemon does. In the `sample` data mode there is no daemon
 * and the screen shows the version of the page, as the mockup does.
 */

/** `connected`: the daemon answers and runs; `connecting`: still waiting for it; `offline`: nothing answers. */
export type DaemonLink = 'connected' | 'connecting' | 'offline';

export interface DaemonInfo {
  readonly link: DaemonLink;
  /** The version the daemon says it is; `undefined` while it does not say. */
  readonly version: string | undefined;
  /** The state the daemon says it is in (`running`, `starting`...); `undefined` with no answer. */
  readonly daemonState: ApiStatus['state'] | undefined;
  /** Where the page reaches the daemon (`127.0.0.1:7420`). */
  readonly address: string;
}

/**
 * Set by the page when it could not open a session (`#/about` with no daemon, a code that was
 * refused): the screen still opens, and it says so. `address` is where the page looked.
 */
export const NoDaemonContext = createContext<{ readonly address: string } | undefined>(undefined);

type Answer =
  | { readonly kind: 'pending' }
  | { readonly kind: 'ok'; readonly status: ApiStatus }
  | { readonly kind: 'failed' };

export function useDaemonInfo(): DaemonInfo {
  const client = useApiClient();
  const noDaemon = useContext(NoDaemonContext);
  const connection = useApiConnection();
  const [answer, setAnswer] = useState<Answer>({ kind: 'pending' });
  const open = connection === 'open';

  useEffect(() => {
    if (client === undefined) return undefined;
    // Not open: whatever was known about the daemon is stale (a closed stream means no daemon).
    if (!open) {
      setAnswer({ kind: 'pending' });
      return undefined;
    }
    let live = true;
    client.status().then(
      (status) => {
        if (live) setAnswer({ kind: 'ok', status });
      },
      () => {
        if (live) setAnswer({ kind: 'failed' });
      },
    );
    return () => {
      live = false;
    };
  }, [client, open]);

  if (client === undefined && noDaemon !== undefined) {
    return {
      link: 'offline',
      version: undefined,
      daemonState: undefined,
      address: noDaemon.address,
    };
  }
  if (client === undefined) {
    return {
      link: 'connected',
      version: aboutInfo().version,
      daemonState: 'running',
      address: SAMPLE_DAEMON_ADDRESS,
    };
  }
  const address = new URL(client.url).host;
  if (connection === 'closed' || connection === 'retrying' || answer.kind === 'failed') {
    return { link: 'offline', version: undefined, daemonState: undefined, address };
  }
  if (answer.kind === 'ok' && open) {
    const running = answer.status.state === 'running';
    return {
      link: running ? 'connected' : 'connecting',
      version: answer.status.version,
      daemonState: answer.status.state,
      address,
    };
  }
  return { link: 'connecting', version: undefined, daemonState: undefined, address };
}
