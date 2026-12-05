// SPDX-License-Identifier: MPL-2.0
import {
  PairRedeemedSchema,
  type ApiPairRejectReason,
  type ApiRemoteDegradedReason,
} from '@otheater/protocol';
import type { ApiProxyForwardedProtoMode, ApiRemoteOwnerTokenMode } from '../../config.js';
import type { Logger } from '../../logger.js';
import type { SituationSink } from '../../situations.js';
import { ApiFailure, type ApiHandlers } from '../handlers.js';
import type { DeviceSession, DeviceStore } from './devices.js';
import { hostWithPort } from './interfaces.js';
import type { PairCodes } from './pair-code.js';
import type { TlsMaterial } from './tls-store.js';

export { DeviceStore, type DeviceSession } from './devices.js';
export { hostWithPort, pickVpnInterface, systemInterfaces } from './interfaces.js';
export type { InterfaceInfo, InterfaceLister, VpnChoice } from './interfaces.js';
export { PairCodes } from './pair-code.js';
export { loadOrCreateTls, readTlsFingerprint, type TlsMaterial } from './tls-store.js';
export { makeSelfSigned, normalizeFingerprint, readCertificate } from './x509.js';

/**
 * The remote side of the API (Phase 12, P18a; docs/32, N168, N396, N398). `ApiServer` asks it four
 * things: how did this request come in (`channelOf`), is the `Host` (and, behind a proxy, the
 * protocol) right for that way (`refusalOf`), whose token is this (`authenticate`) and may a device
 * call this route (`isOwnerOnly`). Everything stays as it was for a request that comes in on the loopback
 * with no sign of a proxy: the `local` channel.
 *
 * The three channels:
 * - `local`: the loopback listener. Host `127.0.0.1:<port>` or `localhost:<port>`, the owner token (or the
 *   web session), as before.
 * - `vpn`: the TLS listener on the address of the VPN interface. `Host` is that address (or one of
 *   `api.vpn.hosts`) with the port. The token of a device or, with `api.remote_owner_token: accept`,
 *   the owner token. No web files and no cookie.
 * - `proxy`: the loopback listener when a request carries what a reverse proxy adds (`X-Forwarded-*`,
 *   `Forwarded`) or the public `Host`. [proposta] The host the proxy says (`X-Forwarded-Host`, else
 *   `Host`) must be the one of `api.proxy.public_url`, `X-Forwarded-Proto` must be `https` (unless
 *   `api.proxy.forwarded_proto: ignore`), and `X-Forwarded-For` is never trusted for anything. The same
 *   credentials as `vpn`. Limit: a proxy that rewrites `Host` to the loopback and adds no `X-Forwarded-*`
 *   header looks like a local client; the documentation tells the person to keep one of them.
 */

export type Channel = 'local' | 'vpn' | 'proxy';

/** The listener the VPN side runs on (made by `startRemoteGateway`). */
export interface VpnSettings {
  readonly interfaceName: string;
  /** The address the daemon binds to (one address of the interface, never a wildcard). */
  readonly address: string;
  readonly port: number | 'auto';
  /** `api.vpn.hosts`: names (and addresses) a device may use for the `Host` besides the address. */
  readonly hosts: readonly string[];
  readonly tls: TlsMaterial;
}

export interface ProxySettings {
  /** `api.proxy.public_url`: the https origin the devices call. */
  readonly publicUrl: string;
  readonly forwardedProto: ApiProxyForwardedProtoMode;
}

export interface RemoteGatewayOptions {
  readonly mode: 'vpn' | 'proxy';
  readonly daemonId: string;
  readonly vpn?: VpnSettings;
  readonly proxy?: ProxySettings;
  readonly ownerToken: ApiRemoteOwnerTokenMode;
  readonly devices: DeviceStore;
  readonly pairCodes: PairCodes;
  readonly maxDevices: number;
  /**
   * Whether `GET /v1/discovery/beacon` is answered with no token on the VPN channel (Phase 12, P19;
   * `discovery.beacon`). [proposta] Default `false`.
   */
  readonly beacon?: boolean;
  /** `api.rejection_events.every`: the window of the rate limit of `api.pair.rejected`, in ms. */
  readonly rejectionWindowMs: number;
  readonly now: () => number;
  readonly logger: Logger;
  readonly situations?: SituationSink;
}

/**
 * The routes a device token never opens. [proposta] A device is for using the daemon, not for
 * administering it: it cannot make a code, list or revoke devices (a lost phone must not enroll
 * another one, or revoke the owner's), rotate the owner token or open a web session.
 */
const OWNER_ONLY_ROUTES: ReadonlySet<string> = new Set([
  'createPairCode',
  'listDevices',
  'revokeDevice',
  'rotateApiToken',
  'createWebCode',
  'createWebSession',
  'deleteWebSession',
  // Phase 12, P19 [proposta]: the list of the nodes of the tailnet (names and addresses) is administration.
  'getDiscovery',
  // Phase 12, P17 [proposta]: the extension's pairing code, its list and its revocation are the owner's.
  'createExtensionPairCode',
  'listExtensionDevices',
  'revokeExtensionDevice',
]);

const REDEEM_PATH = '/v1/pair/redeem';
const BEACON_PATH = '/v1/discovery/beacon';

/** The headers a reverse proxy adds; one of them makes a request on the loopback a `proxy` request. */
const PROXY_HEADERS = [
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-forwarded-for',
  'forwarded',
  'x-real-ip',
];

export class RemoteGateway {
  readonly mode: 'vpn' | 'proxy';
  readonly devices: DeviceStore;
  readonly pairCodes: PairCodes;
  readonly #options: RemoteGatewayOptions;
  readonly #publicHost: string | undefined;
  readonly #rejections = new Map<ApiPairRejectReason, { lastAt: number; suppressed: number }>();
  #vpnPort = 0;
  #vpnHosts: ReadonlySet<string> = new Set();
  #vpnUp = false;

  constructor(options: RemoteGatewayOptions) {
    this.#options = options;
    this.mode = options.mode;
    this.devices = options.devices;
    this.pairCodes = options.pairCodes;
    this.#publicHost =
      options.proxy === undefined ? undefined : new URL(options.proxy.publicUrl).host.toLowerCase();
  }

  /** The settings of the VPN listener, or `undefined` when the mode is not `vpn` or it is down. */
  get vpn(): VpnSettings | undefined {
    return this.#options.vpn;
  }

  /** The TLS material of the VPN listener. */
  get tls(): TlsMaterial | undefined {
    return this.#options.vpn?.tls;
  }

  get ownerTokenAllowed(): boolean {
    return this.#options.ownerToken === 'accept';
  }

  /** Whether something is reachable from outside the loopback now. */
  get active(): boolean {
    return this.mode === 'vpn' ? this.#vpnUp : this.#options.proxy !== undefined;
  }

  /** What a device calls: `https://<address>:<port>` of the VPN, or the public URL of the proxy. */
  get publicUrl(): string | undefined {
    if (this.mode === 'proxy') return this.#options.proxy?.publicUrl;
    const { vpn } = this.#options;
    return vpn === undefined || !this.#vpnUp
      ? undefined
      : `https://${hostWithPort(vpn.address, this.#vpnPort)}`;
  }

  /** The VPN listener is up on `port`: the `Host` values it answers to are known from here on. */
  attachVpn(port: number): void {
    const { vpn } = this.#options;
    if (vpn === undefined) return;
    this.#vpnPort = port;
    this.#vpnUp = true;
    this.#vpnHosts = new Set(
      [vpn.address, ...vpn.hosts].map((host) => hostWithPort(host, port).toLowerCase()),
    );
  }

  /** The VPN listener could not come up (the port is taken): the API stays on the loopback. */
  vpnFailed(error: unknown): void {
    this.#vpnUp = false;
    this.#options.logger.warn({ err: error }, 'the VPN listener could not start');
    this.degraded('bind_failed');
  }

  /** `api.remote.degraded` and a warning: the remote side did not come up, the loopback goes on. */
  degraded(reason: ApiRemoteDegradedReason): void {
    this.#options.logger.warn({ mode: this.mode, reason }, 'the remote API did not start');
    this.#options.situations?.record('api.remote.degraded', { mode: this.mode, reason });
  }

  /** `api.remote.started`, once the listeners are up. */
  started(): void {
    const { vpn, proxy, situations, logger } = this.#options;
    if (this.mode === 'vpn' && vpn !== undefined && this.#vpnUp) {
      const address = hostWithPort(vpn.address, this.#vpnPort);
      logger.info({ address, interface: vpn.interfaceName }, 'the API also listens on the VPN');
      situations?.record('api.remote.started', {
        mode: 'vpn',
        address,
        interface: vpn.interfaceName,
        fingerprint: vpn.tls.fingerprint,
      });
    } else if (this.mode === 'proxy' && proxy !== undefined && this.#publicHost !== undefined) {
      logger.info({ host: this.#publicHost }, 'the API accepts requests through a reverse proxy');
      situations?.record('api.remote.started', {
        mode: 'proxy',
        address: this.#publicHost,
        interface: null,
        fingerprint: null,
      });
    }
  }

  /**
   * How a request came in. `listener` is `vpn` for a request the TLS listener received. A request on
   * the loopback is `proxy` only in proxy mode, when it carries a header of a reverse proxy or the
   * public `Host`; else `local`.
   */
  channelOf(request: Request, listener: 'vpn' | undefined): Channel {
    if (listener === 'vpn') return 'vpn';
    if (this.mode !== 'proxy' || this.#publicHost === undefined) return 'local';
    const { headers } = request;
    if (PROXY_HEADERS.some((name) => headers.has(name))) return 'proxy';
    return headers.get('host')?.toLowerCase() === this.#publicHost ? 'proxy' : 'local';
  }

  /**
   * Why a request on a remote channel is turned away before its credential is looked at: `host` (the
   * `Host` is not one this channel answers to) or `transport` (behind a proxy, the request did not come
   * in over HTTPS). `undefined` when it may go on.
   */
  refusalOf(channel: 'vpn' | 'proxy', request: Request): 'host' | 'transport' | undefined {
    const { headers } = request;
    if (channel === 'vpn') {
      return this.#vpnHosts.has(headers.get('host')?.toLowerCase() ?? '') ? undefined : 'host';
    }
    const forwarded = headers.get('x-forwarded-host');
    // One hop only: a list of hosts ("a, b") means more than one proxy, which is not the setup that was set.
    if (forwarded?.includes(',') === true) return 'host';
    const host = (forwarded ?? headers.get('host'))?.trim().toLowerCase();
    if (host !== this.#publicHost) return 'host';
    if (this.#options.proxy?.forwardedProto === 'require') {
      if (headers.get('x-forwarded-proto')?.trim().toLowerCase() !== 'https') return 'transport';
    }
    return undefined;
  }

  /** The device a token belongs to, or `undefined`. */
  authenticate(token: string): DeviceSession | undefined {
    return this.devices.authenticate(token);
  }

  /** Whether a device token is turned away from this route. */
  isOwnerOnly(routeId: string): boolean {
    return OWNER_ONLY_ROUTES.has(routeId);
  }

  /** `POST /v1/pair/redeem`: the one route a remote channel lets in with no token (the code is the credential). */
  isRedeem(request: Request): boolean {
    return request.method === 'POST' && new URL(request.url).pathname === REDEEM_PATH;
  }

  /**
   * `GET /v1/discovery/beacon` on the VPN channel, while `discovery.beacon` allows it (Phase 12, P19): the
   * probe another daemon of the tailnet makes, which has no token to show yet. [proposta] It says the
   * daemon id, the version and the fingerprint of the certificate, which the handshake shows anyway.
   * Never on a proxy.
   */
  isBeacon(request: Request): boolean {
    return (
      this.#options.beacon === true &&
      this.mode === 'vpn' &&
      request.method === 'GET' &&
      new URL(request.url).pathname === BEACON_PATH
    );
  }

  /** `api.pair.rejected`, at most once per reason and window, with the count of the ones held back. */
  #recordRejected(reason: ApiPairRejectReason): void {
    const { now, rejectionWindowMs, logger, situations } = this.#options;
    const at = now();
    const state = this.#rejections.get(reason);
    if (state === undefined || at - state.lastAt >= rejectionWindowMs) {
      const suppressed = state?.suppressed ?? 0;
      this.#rejections.set(reason, { lastAt: at, suppressed: 0 });
      logger.warn({ reason }, 'a pairing was rejected');
      situations?.record('api.pair.rejected', { reason, suppressed });
    } else {
      state.suppressed += 1;
      logger.debug({ reason }, 'a pairing was rejected');
    }
  }

  /** The four routes of the pairing and the devices. None is held by the recovery gate. */
  register(handlers: ApiHandlers): void {
    const { situations, logger, daemonId, maxDevices } = this.#options;
    handlers.register(
      'createPairCode',
      () => {
        const url = this.publicUrl;
        if (!this.active || url === undefined) {
          throw new ApiFailure('not_found', 'The remote API is not running');
        }
        const code = this.pairCodes.issue();
        situations?.record('api.pair.issued', { ttlMs: this.pairCodes.ttlMs });
        logger.info('a pairing code was issued');
        return {
          code,
          expiresInMs: this.pairCodes.ttlMs,
          mode: this.mode,
          url,
          fingerprint: this.mode === 'vpn' ? (this.tls?.fingerprint ?? null) : null,
          daemonId,
        };
      },
      { command: false },
    );
    handlers.register(
      'redeemPairCode',
      async ({ body }) => {
        const outcome = this.pairCodes.redeem(body.code, () =>
          this.devices.size >= maxDevices ? 'devices_full' : undefined,
        );
        if (!outcome.ok) {
          this.#recordRejected(outcome.reason);
          if (outcome.reason === 'devices_full') {
            throw new ApiFailure('conflict', 'The list of devices is full', {
              details: { reason: outcome.reason, maxDevices },
            });
          }
          throw new ApiFailure('unauthorized', 'The code is not valid', {
            details: { reason: outcome.reason },
          });
        }
        const added = await this.devices.add(body.name);
        situations?.record('api.pair.completed', { deviceId: added.id, devices: added.devices });
        logger.info({ deviceId: added.id, devices: added.devices }, 'a device was paired');
        return new Response(
          JSON.stringify(
            PairRedeemedSchema.parse({ deviceId: added.id, token: added.token, daemonId }),
          ),
          {
            status: 200,
            headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
          },
        );
      },
      { command: false },
    );
    handlers.register('listDevices', () => ({ devices: this.devices.list() }), { command: false });
    handlers.register(
      'revokeDevice',
      async ({ params }) => {
        if (!(await this.devices.revoke(params.id))) {
          throw new ApiFailure('not_found', 'No such device');
        }
        situations?.record('api.device.revoked', {
          deviceId: params.id,
          devices: this.devices.size,
        });
        logger.info({ deviceId: params.id, devices: this.devices.size }, 'a device was revoked');
        return { revoked: true as const };
      },
      { command: false },
    );
  }

  /** At stop: writes the dates of last use. */
  async stop(): Promise<void> {
    await this.devices.flush();
  }
}
