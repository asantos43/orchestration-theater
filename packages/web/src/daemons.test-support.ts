// SPDX-License-Identifier: MPL-2.0
import { apiError, type ApiEventEnvelope } from '@otheater/protocol';
import { fakeEvent, type FakeDaemon, type FakeRouteCall } from './test-support.js';

/*
 * The pairing of the fake daemon, for the tests of the tab Daemons (P18b of Phase 12): the code of six
 * digits (`POST /v1/pair/codes`), the list of devices and the revoke. The codes and the fingerprint are
 * values of the test; nothing real is paired and nothing leaves the process.
 */

/** A fingerprint of the test: the SHA-256 of nothing in particular, in the form the daemon sends (lower-case hex). */
export const FAKE_FINGERPRINT = 'ab'.repeat(32);
/** The same, as the tab writes it. */
export const FAKE_FINGERPRINT_COLONS = Array.from({ length: 32 }, () => 'AB').join(':');

const DAEMON_ID = '3f0c9b52-6d5e-4b8e-9d57-0a1b2c3d4e5f';

/** A paired device as the test seeds it. */
export interface FakeDevice {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly lastSeenAt: number | null;
}

export class FakeDevices {
  devices: FakeDevice[];
  /** `false`: the remote side is not running, so the code route answers `not_found`. */
  running = true;
  /** How long a code is good for, in milliseconds. */
  ttlMs = 300_000;
  /** `null` is the proxy mode, whose certificate is not the daemon's. */
  fingerprint: string | null = FAKE_FINGERPRINT;
  mode: 'vpn' | 'proxy' = 'vpn';
  url = 'https://100.64.0.1:7421';
  /** The codes the daemon hands out, in order (the last one repeats). */
  codes: string[] = ['482913', '135790', '246810'];
  /** How many codes were asked for. */
  issued = 0;
  /** The ids the tab revoked, in order. */
  readonly revoked: string[] = [];
  /** The answer of `GET /v1/discovery` (P19); `undefined`: the route is not there (`not_found`). */
  discovery: unknown;

  constructor(devices: readonly FakeDevice[] = []) {
    this.devices = [...devices];
  }

  /** Plugs the routes into a fake daemon. */
  attach(daemon: FakeDaemon): this {
    daemon.routes.push((call) => this.#answer(call));
    return this;
  }

  /** `api.pair.completed`, as the daemon writes it. */
  pairedEvent(id: number, deviceId: string): ApiEventEnvelope {
    return fakeEvent(id, 'api.pair.completed', { deviceId, devices: this.devices.length });
  }

  /** `api.device.revoked`, as the daemon writes it. */
  revokedEvent(id: number, deviceId: string): ApiEventEnvelope {
    return fakeEvent(id, 'api.device.revoked', { deviceId, devices: this.devices.length });
  }

  /** `api.remote.degraded`, as the daemon writes it. */
  degradedEvent(
    id: number,
    reason: 'no_interface' | 'bind_failed' | 'tls_failed' | 'no_public_url',
  ) {
    return fakeEvent(id, 'api.remote.degraded', { mode: 'vpn', reason });
  }

  #answer({ method, url }: FakeRouteCall): Response | undefined {
    const path = url.pathname;
    if (method === 'POST' && path === '/v1/pair/codes') {
      if (!this.running) {
        return Response.json(apiError('not_found', 'remote access is not running'), {
          status: 404,
        });
      }
      const code = this.codes[Math.min(this.issued, this.codes.length - 1)] ?? '000000';
      this.issued += 1;
      return Response.json({
        code,
        expiresInMs: this.ttlMs,
        mode: this.mode,
        url: this.url,
        fingerprint: this.fingerprint,
        daemonId: DAEMON_ID,
      });
    }
    if (method === 'GET' && path === '/v1/discovery') {
      if (this.discovery === undefined) {
        return Response.json(apiError('not_found', 'no discovery'), { status: 404 });
      }
      return Response.json(this.discovery);
    }
    if (method === 'GET' && path === '/v1/devices') return Response.json({ devices: this.devices });
    const one = /^\/v1\/devices\/([^/]+)$/.exec(path);
    if (method === 'DELETE' && one !== null) {
      const id = decodeURIComponent(one[1] ?? '');
      if (!this.devices.some((device) => device.id === id)) {
        return Response.json(apiError('not_found', 'no such device'), { status: 404 });
      }
      this.devices = this.devices.filter((device) => device.id !== id);
      this.revoked.push(id);
      return Response.json({ revoked: true });
    }
    return undefined;
  }
}
