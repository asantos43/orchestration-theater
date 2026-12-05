// SPDX-License-Identifier: MPL-2.0
import type { DiscoveryState } from '@otheater/protocol';
import { ApiFailure, type ApiHandlers } from '../api/handlers.js';
import type { RemoteGateway } from '../api/remote/index.js';
import type { DaemonConfig } from '../config.js';
import type { Logger } from '../logger.js';
import type { SituationSink } from '../situations.js';
import { defaultLocalApiSocket, LocalApi, type LocalApiReader } from './localapi.js';
import { probeBeacon, type Prober } from './probe.js';
import { DiscoveryService } from './service.js';

export { DiscoveryService } from './service.js';

/** The VPN port when neither `discovery.port` nor `api.vpn.port` is a number. */
export const DEFAULT_DISCOVERY_PORT = 7443;

export interface StartDiscoveryOptions {
  /** A test hands in a fake of the LocalAPI; the default reads the socket of the config. */
  readonly localApi?: LocalApiReader;
  /** A test hands in a probe that does not touch the network. */
  readonly probe?: Prober;
}

/**
 * The port the other daemons are looked for on. [proposta] `discovery.port` when it is a number;
 * otherwise this daemon's own `api.vpn.port` when it is a number (the daemons of one person are set up
 * alike); otherwise 7443, the default of `api.vpn.port`.
 */
export function discoveryPort(config: Pick<DaemonConfig, 'api' | 'discovery'>): number {
  if (typeof config.discovery.port === 'number') return config.discovery.port;
  const own = config.api.vpn.port;
  return typeof own === 'number' ? own : DEFAULT_DISCOVERY_PORT;
}

/**
 * The autodiscovery from the configuration (Phase 12, P19; N381): `undefined` for `discovery.mode:
 * off`, so the daemon does not touch the LocalAPI of Tailscale nor probe anyone. The first scan runs
 * on the next turn of the event loop and does not hold the start of the daemon; a Tailscale that is
 * not there is `discovery.unavailable`, never a failure of the start. [proposta] The settings are read
 * at the start of the daemon (a change to `discovery.*` takes effect at the next start).
 */
export function startDiscovery(
  config: Pick<DaemonConfig, 'api' | 'discovery'>,
  context: {
    readonly daemonId: string;
    readonly logger: Logger;
    readonly situations: SituationSink | undefined;
    readonly now: () => number;
  },
  options: StartDiscoveryOptions = {},
): DiscoveryService | undefined {
  const { discovery } = config;
  if (discovery.mode === 'off') return undefined;
  const socketPath = discovery.socket === 'auto' ? defaultLocalApiSocket() : discovery.socket;
  const service = new DiscoveryService({
    settings: {
      owner: discovery.owner,
      tags: discovery.tags,
      intervalMs: discovery.interval,
      port: discoveryPort(config),
      timeoutMs: discovery.timeout,
      concurrency: discovery.concurrency,
    },
    localApi: options.localApi ?? new LocalApi({ socketPath, timeoutMs: discovery.timeout }),
    probe: options.probe ?? probeBeacon,
    daemonId: context.daemonId,
    now: context.now,
    logger: context.logger,
    ...(context.situations === undefined ? {} : { situations: context.situations }),
  });
  service.start();
  return service;
}

const OFF_STATE: DiscoveryState = {
  mode: 'off',
  state: 'off',
  reason: null,
  lastScanAt: null,
  nodes: 0,
  daemons: [],
};

/**
 * The two routes of the autodiscovery. `getDiscovery` (with the token, like the others) is the list
 * of the last scan, or the `off` state when the mode is off. `getDiscoveryBeacon` is what another
 * daemon asks: id, version and the fingerprint of the certificate of the VPN listener; without a VPN
 * listener there is nothing to find, so it is `not_found`. [proposta] See `getDiscoveryBeacon` in the protocol.
 */
export function registerDiscoveryRoutes(
  handlers: ApiHandlers,
  context: {
    readonly daemonId: string;
    readonly version: string;
    readonly service: DiscoveryService | undefined;
    readonly remote: RemoteGateway | undefined;
  },
): void {
  handlers.register('getDiscovery', () => context.service?.snapshot() ?? OFF_STATE);
  handlers.register('getDiscoveryBeacon', () => {
    const tls = context.remote?.tls;
    if (tls === undefined) throw new ApiFailure('not_found', 'This daemon has no VPN listener');
    return { daemonId: context.daemonId, version: context.version, fingerprint: tls.fingerprint };
  });
}
