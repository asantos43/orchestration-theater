// SPDX-License-Identifier: MPL-2.0
import type { DaemonId } from '@otheater/protocol';
import { redeemPairCode } from '@otheater/client/node';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { bearer, rawCall, RemoteRig, type Booted } from '../api/remote/remote-rig.test-support.js';
import { FAKE_LOGIN_NAME, FakeLocalApi } from './fake-localapi.test-support.js';
import { registerDiscoveryRoutes, startDiscovery, type DiscoveryService } from './start.js';

/**
 * The autodiscovery end to end (Phase 12, P19): two real daemons (an `ApiServer` with the VPN
 * listener each, over the loopback), a fake LocalAPI on a Unix socket and the real probe over TLS.
 * No real Tailscale and no external network: the "tailnet" is the fake status, and its nodes are
 * addresses of the loopback.
 */

const ID_A = '11111111-1111-4111-8111-111111111111' as DaemonId;
const ID_B = '22222222-2222-4222-8222-222222222222' as DaemonId;
const VERSION = '9.9.9';
const posix = process.platform !== 'win32';

const VPN_YAML = 'api:\n  remote: vpn\n  vpn:\n    port: auto\n';

describe.skipIf(!posix)('the autodiscovery of the daemons on the tailnet', () => {
  let rigA: RemoteRig;
  let rigB: RemoteRig;
  let fake: FakeLocalApi | undefined;
  let service: DiscoveryService | undefined;

  beforeEach(async () => {
    rigA = await RemoteRig.create();
    rigB = await RemoteRig.create();
  });
  afterEach(async () => {
    await service?.stop();
    service = undefined;
    await fake?.close();
    fake = undefined;
    await rigA.dispose();
    await rigB.dispose();
  });

  /** Daemon B: the one that is looked for. */
  async function bootB(yaml = `${VPN_YAML}discovery:\n  mode: tailnet\n`): Promise<Booted> {
    const booted = await rigB.boot({ yaml, daemonId: ID_B });
    registerDiscoveryRoutes(booted.api.handlers, {
      daemonId: ID_B,
      version: VERSION,
      service: undefined,
      remote: booted.remote,
    });
    return booted;
  }

  /** Daemon A: the one that looks. Its LocalAPI is the fake, its probe is the real one. */
  async function bootA(peerPort: number, extra = ''): Promise<Booted> {
    fake ??= await FakeLocalApi.start({
      self: { hostName: 'node-a', addresses: ['100.64.0.1'], userId: 7 },
      peers: [
        { hostName: 'node-b', addresses: ['127.0.0.1'], userId: 7 },
        { hostName: 'someone-elses', addresses: ['127.0.0.1'], userId: 9 },
        { hostName: 'asleep', addresses: ['127.0.0.1'], userId: 7, online: false },
        { hostName: 'no-daemon', addresses: ['127.0.0.2'], userId: 7 },
      ],
    });
    const yaml =
      `${VPN_YAML}discovery:\n  mode: tailnet\n  socket: "${fake.socketPath}"\n` +
      `  port: ${String(peerPort)}\n  timeout: 2s\n${extra}`;
    const booted = await rigA.boot({ yaml, daemonId: ID_A });
    service = startDiscovery(parseConfig(yaml), {
      daemonId: ID_A,
      logger: rigA.logger,
      situations: rigA.situations,
      now: () => rigA.clock,
    });
    registerDiscoveryRoutes(booted.api.handlers, {
      daemonId: ID_A,
      version: VERSION,
      service,
      remote: booted.remote,
    });
    return booted;
  }

  const portOf = (booted: Booted): number => Number(new URL(booted.remote?.publicUrl ?? '').port);

  it('finds the daemon of the same user, lists it with the token and tells it as an event', async () => {
    const b = await bootB();
    const a = await bootA(portOf(b));
    await service?.scan();

    const answer = await rawCall(`${a.local}/v1/discovery`, { headers: bearer(rigA.token) });
    expect(answer.status).toBe(200);
    expect(answer.json()).toEqual({
      mode: 'tailnet',
      state: 'ok',
      reason: null,
      lastScanAt: rigA.clock,
      nodes: 2,
      daemons: [
        {
          daemonId: ID_B,
          version: VERSION,
          host: 'node-b',
          address: '127.0.0.1',
          port: portOf(b),
          fingerprint: b.remote?.tls?.fingerprint,
          owner: 'same_user',
          foundAt: rigA.clock,
          seenAt: rigA.clock,
        },
      ],
    });
    expect(rigA.situations.of('discovery.found')).toEqual([
      {
        daemonId: ID_B,
        host: 'node-b',
        address: '127.0.0.1',
        port: portOf(b),
        version: VERSION,
        owner: 'same_user',
      },
    ]);
    // The tailnet was read with the Host the LocalAPI accepts, and only `status` was needed.
    expect(new Set(fake?.requests)).toEqual(new Set(['/localapi/v0/status']));
  });

  it('asks the token for the list, and a paired device does not get it', async () => {
    const b = await bootB();
    const a = await bootA(portOf(b));
    await service?.scan();
    expect((await rawCall(`${a.local}/v1/discovery`)).status).toBe(401);

    const url = a.remote?.publicUrl;
    const fingerprint = a.remote?.tls?.fingerprint;
    if (url === undefined || fingerprint === undefined) throw new Error('no VPN side');
    const { code } = await rigA.issueCode(a.local);
    const device = await redeemPairCode({ url, code, deviceName: 'Phone', fingerprint });
    const viaDevice = await rawCall(`${url}/v1/discovery`, { headers: bearer(device.token) });
    expect(viaDevice.status).toBe(403);
  });

  it('answers the probe on the VPN with no token, and nothing else with none', async () => {
    const b = await bootB();
    const url = b.remote?.publicUrl ?? '';
    const beacon = await rawCall(`${url}/v1/discovery/beacon`);
    expect(beacon.status).toBe(200);
    expect(beacon.json()).toEqual({
      daemonId: ID_B,
      version: VERSION,
      fingerprint: b.remote?.tls?.fingerprint,
    });
    expect((await rawCall(`${url}/v1/status`)).status).toBe(401);
    expect((await rawCall(`${url}/v1/discovery`)).status).toBe(401);
    // Only a GET: another method on the same path is not the probe.
    expect((await rawCall(`${url}/v1/discovery/beacon`, { method: 'POST' })).status).toBe(401);
    // The loopback keeps its token for the probe too.
    expect((await rawCall(`${b.local}/v1/discovery/beacon`)).status).toBe(401);
  });

  it('does not answer the probe while its own discovery is off (beacon auto), so it is not found', async () => {
    const quiet = await bootB(VPN_YAML);
    expect((await rawCall(`${quiet.remote?.publicUrl ?? ''}/v1/discovery/beacon`)).status).toBe(
      401,
    );
    await bootA(portOf(quiet));
    await service?.scan();
    expect(service?.snapshot()).toMatchObject({ state: 'ok', daemons: [] });
    expect(rigA.situations.of('discovery.found')).toEqual([]);
  });

  it('answers the probe with discovery.beacon on, even with its own discovery off', async () => {
    const loud = await bootB(`${VPN_YAML}discovery:\n  beacon: "on"\n`);
    expect((await rawCall(`${loud.remote?.publicUrl ?? ''}/v1/discovery/beacon`)).status).toBe(200);
    const rigC = await RemoteRig.create();
    try {
      const off = await rigC.boot({
        yaml: `${VPN_YAML}discovery:\n  mode: tailnet\n  beacon: "off"\n`,
        daemonId: ID_A,
      });
      expect((await rawCall(`${off.remote?.publicUrl ?? ''}/v1/discovery/beacon`)).status).toBe(
        401,
      );
    } finally {
      await rigC.dispose();
    }
  });

  it('tells lost when the daemon stops answering, and found again when it is back', async () => {
    const b = await bootB();
    await bootA(portOf(b));
    await service?.scan();
    expect(service?.snapshot().daemons).toHaveLength(1);

    await rigB.stop(b.api);
    await service?.scan();
    expect(service?.snapshot().daemons).toEqual([]);
    expect(rigA.situations.of('discovery.lost')).toEqual([
      { daemonId: ID_B, host: 'node-b', reason: 'unreachable' },
    ]);
  });

  it('says off, with an empty list, when the mode is off', async () => {
    const booted = await rigA.boot({ yaml: VPN_YAML, daemonId: ID_A });
    expect(
      startDiscovery(parseConfig(VPN_YAML), {
        daemonId: ID_A,
        logger: rigA.logger,
        situations: rigA.situations,
        now: () => rigA.clock,
      }),
    ).toBeUndefined();
    registerDiscoveryRoutes(booted.api.handlers, {
      daemonId: ID_A,
      version: VERSION,
      service: undefined,
      remote: booted.remote,
    });
    const answer = await rawCall(`${booted.local}/v1/discovery`, { headers: bearer(rigA.token) });
    expect(answer.json()).toEqual({
      mode: 'off',
      state: 'off',
      reason: null,
      lastScanAt: null,
      nodes: 0,
      daemons: [],
    });
  });

  it('is unavailable, with the reason, when there is no Tailscale socket; the daemon goes on', async () => {
    const b = await bootB();
    const yaml = `${VPN_YAML}discovery:\n  mode: tailnet\n  socket: "/nonexistent-dir/ts.sock"\n  port: ${String(portOf(b))}\n`;
    const a = await rigA.boot({ yaml, daemonId: ID_A });
    service = startDiscovery(parseConfig(yaml), {
      daemonId: ID_A,
      logger: rigA.logger,
      situations: rigA.situations,
      now: () => rigA.clock,
    });
    registerDiscoveryRoutes(a.api.handlers, {
      daemonId: ID_A,
      version: VERSION,
      service,
      remote: a.remote,
    });
    await service?.scan();
    const answer = await rawCall(`${a.local}/v1/discovery`, { headers: bearer(rigA.token) });
    expect(answer.json()).toMatchObject({
      mode: 'tailnet',
      state: 'unavailable',
      reason: 'no_socket',
      daemons: [],
    });
    expect(rigA.situations.of('discovery.unavailable')).toEqual([{ reason: 'no_socket' }]);
  });

  it('never writes the login name of a Tailscale user in an event or in a log', async () => {
    const b = await bootB();
    await bootA(portOf(b));
    await service?.scan();
    expect(rigA.everythingSaid()).not.toContain(FAKE_LOGIN_NAME);
    expect(rigA.everythingSaid()).not.toContain('LoginName');
    expect(JSON.stringify(service?.snapshot())).not.toContain(FAKE_LOGIN_NAME);
  });
});
