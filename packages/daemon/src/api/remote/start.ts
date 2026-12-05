// SPDX-License-Identifier: MPL-2.0
import type { DaemonConfig } from '../../config.js';
import type { Logger } from '../../logger.js';
import type { DataPaths } from '../../paths.js';
import type { SituationSink } from '../../situations.js';
import { makePairThrottle, type PairThrottle } from '../pair-throttle.js';
import { DeviceStore } from './devices.js';
import { RemoteGateway } from './index.js';
import { pickVpnInterface, systemInterfaces, type InterfaceLister } from './interfaces.js';
import { PairCodes } from './pair-code.js';
import { loadOrCreateTls } from './tls-store.js';

export interface StartRemoteOptions {
  /** Where the interfaces come from. Default the system; a test hands in a table (no real network). */
  readonly interfaces?: InterfaceLister;
  /** The random source of the pairing code; a test passes a fixed one. */
  readonly random?: () => number;
  /** How often the date of last use of a device is written, in ms. */
  readonly saveEveryMs?: number;
  /** The limit by window of the redeems shared by the three pairings (P21c, A5); else it makes its own. */
  readonly pairThrottle?: PairThrottle;
}

/**
 * The remote side of the API from the configuration (Phase 12, P18a): `undefined` for `api.remote: off`,
 * so the API is exactly what it was. For `vpn` it looks up the interface (`api.vpn_interface`), loads or
 * makes the certificate and opens the list of devices. [proposta] Anything that cannot be done (no
 * interface, a certificate that cannot be written) does not stop the daemon: the API stays on the
 * loopback, the log says it and `api.remote.degraded` tells the plugins and hooks. For `proxy` there is
 * nothing to look up: the list of devices and the rules for the headers.
 */
export async function startRemoteGateway(
  config: Pick<DaemonConfig, 'api'> & Partial<Pick<DaemonConfig, 'discovery'>>,
  context: {
    readonly paths: Pick<DataPaths, 'apiTlsKey' | 'apiTlsCert' | 'apiDevices'>;
    readonly daemonId: string;
    readonly logger: Logger;
    readonly situations: SituationSink | undefined;
    readonly now: () => number;
  },
  options: StartRemoteOptions = {},
): Promise<RemoteGateway | undefined> {
  const { api } = config;
  if (api.remote === 'off') return undefined;
  const mode = api.remote;
  const { paths, daemonId, logger, situations, now } = context;
  const degrade = (reason: 'no_interface' | 'tls_failed' | 'no_public_url'): undefined => {
    logger.warn({ mode, reason }, 'the remote API did not start');
    situations?.record('api.remote.degraded', { mode, reason });
    return undefined;
  };
  const devices = await DeviceStore.open({
    file: paths.apiDevices,
    now,
    logger,
    ...(options.saveEveryMs === undefined ? {} : { saveEveryMs: options.saveEveryMs }),
    // A7 (P21c): a device not used for `api.remote_device_idle_expiry` is refused and removed.
    idleExpiryMs: api.remote_device_idle_expiry,
    onIdleExpired: ({ deviceId, devices: left }) => {
      logger.info({ deviceId, devices: left }, 'a device was removed: its token sat idle');
      situations?.record('api.device.revoked', { deviceId, devices: left, reason: 'idle' });
    },
  });
  const pairCodes = new PairCodes({
    ttlMs: api.pair.ttl,
    maxAttempts: api.pair.max_attempts,
    now,
    ...(options.random === undefined ? {} : { random: options.random }),
  });
  const common = {
    daemonId,
    ownerToken: api.remote_owner_token,
    deviceScope: api.remote_device_scope,
    devices,
    pairCodes,
    pairThrottle: options.pairThrottle ?? makePairThrottle(config, { now, logger, situations }),
    maxDevices: api.pair.max_devices,
    // Phase 12, P19: `auto` answers the probe only while this daemon looks for others itself.
    beacon:
      config.discovery?.beacon === 'on' ||
      (config.discovery?.beacon !== 'off' && config.discovery?.mode === 'tailnet'),
    rejectionWindowMs: api.rejection_events.every,
    now,
    logger,
    ...(situations === undefined ? {} : { situations }),
  } as const;

  if (api.remote === 'proxy') {
    if (api.proxy.public_url === undefined) {
      degrade('no_public_url');
      return undefined;
    }
    return new RemoteGateway({
      ...common,
      mode: 'proxy',
      proxy: {
        publicUrl: api.proxy.public_url,
        forwardedProto: api.proxy.forwarded_proto,
        listener: api.proxy.listener,
        port: api.proxy.port,
      },
    });
  }

  const choice = pickVpnInterface((options.interfaces ?? systemInterfaces)(), api.vpn_interface);
  if (choice === undefined) {
    degrade('no_interface');
    return undefined;
  }
  try {
    const tls = await loadOrCreateTls({
      keyFile: paths.apiTlsKey,
      certFile: paths.apiTlsCert,
      validityMs: api.vpn.cert_validity,
      hosts: [choice.address, ...api.vpn.hosts],
      commonName: `otheater-${daemonId.slice(0, 8)}`,
      now,
      onGenerated: (reason, info) => {
        logger.info({ reason, fingerprint: info.fingerprint }, 'a TLS certificate was made');
        situations?.record('api.tls.generated', { reason, ...info });
      },
    });
    return new RemoteGateway({
      ...common,
      mode: 'vpn',
      vpn: {
        interfaceName: choice.name,
        address: choice.address,
        port: api.vpn.port,
        hosts: api.vpn.hosts,
        tls,
      },
    });
  } catch (error) {
    logger.warn({ err: error }, 'the TLS certificate of the VPN could not be made');
    degrade('tls_failed');
    return undefined;
  }
}
