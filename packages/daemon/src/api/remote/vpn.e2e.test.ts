// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { connect, createServer as createTlsServer } from 'node:tls';
import { join } from 'node:path';
import { DaemonDirectory, MemoryDaemonListStore } from '@otheater/client';
import {
  FINGERPRINT_MISMATCH,
  PairingError,
  PinnedFetchError,
  pairDaemon,
  pinnedFetch,
  pinnedWebSocket,
  redeemPairCode,
} from '@otheater/client/node';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readTlsFingerprint } from './tls-store.js';
import {
  bearer,
  FIXED_CODE,
  rawCall,
  reasonOf,
  RemoteRig,
  type Booted,
} from './remote-rig.test-support.js';

/**
 * `api.remote: vpn` against a real server (Phase 12, P18a): the TLS listener, the certificate of the
 * data folder, the pairing, the pinned `fetch` of the client, the guard on the remote channel and the
 * revocation. The VPN interface is a table handed in (it points at the loopback): no real VPN and no
 * external network is touched.
 */

const VPN_YAML = 'api:\n  remote: vpn\n  vpn:\n    port: auto\n';
const posix = process.platform !== 'win32';

const ANY_NUMBER: unknown = expect.any(Number);

describe('api.remote: vpn', () => {
  let rig: RemoteRig;

  beforeEach(async () => {
    rig = await RemoteRig.create();
  });
  afterEach(async () => {
    await rig.dispose();
  });

  /** Boots the VPN side and gives the address a device calls and the fingerprint it pinned. */
  async function bootVpn(yaml = VPN_YAML): Promise<Booted & { url: string; fingerprint: string }> {
    const booted = await rig.boot({ yaml });
    const url = booted.remote?.publicUrl;
    const fingerprint = booted.remote?.tls?.fingerprint;
    if (url === undefined || fingerprint === undefined)
      throw new Error('the VPN side did not start');
    return { ...booted, url, fingerprint };
  }

  async function pair(url: string, fingerprint: string, local: string, name = 'Phone') {
    const { code } = await rig.issueCode(local);
    return redeemPairCode({ url, code, deviceName: name, fingerprint });
  }

  const statusOf = async (url: string, fingerprint: string, token: string): Promise<number> =>
    (
      await pinnedFetch(fingerprint)(`${url}/v1/status`, {
        headers: bearer(token),
      })
    ).status;

  describe('the listener and the certificate', () => {
    it('listens with TLS on the address, makes the certificate in the data folder and says so', async () => {
      const { remote, url, fingerprint } = await bootVpn();
      expect(url).toMatch(/^https:\/\/127\.0\.0\.1:\d+$/);
      expect(remote?.active).toBe(true);
      expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
      expect(await readTlsFingerprint(rig.paths.apiTlsCert)).toBe(fingerprint);
      if (posix) expect((await stat(rig.paths.apiTlsKey)).mode & 0o777).toBe(0o600);
      expect(rig.situations.of('api.tls.generated')).toEqual([
        expect.objectContaining({ reason: 'first', fingerprint }),
      ]);
      expect(rig.situations.of('api.remote.started')).toEqual([
        { mode: 'vpn', address: new URL(url).host, interface: 'tailscale0', fingerprint },
      ]);
    });

    it('the certificate the socket shows is the one in the file', async () => {
      const { url, fingerprint } = await bootVpn();
      const shown = await new Promise<string>((resolve, reject) => {
        const socket = connect(
          { host: '127.0.0.1', port: Number(new URL(url).port), rejectUnauthorized: false },
          () => {
            const found = socket.getPeerCertificate().fingerprint256;
            socket.destroy();
            resolve(found.replace(/:/g, '').toLowerCase());
          },
        );
        socket.once('error', reject);
      });
      expect(shown).toBe(fingerprint);
    });

    it('the loopback stays plain http, and no TLS listener sits on its port', async () => {
      const { local, url } = await bootVpn();
      expect(local.startsWith('http://127.0.0.1:')).toBe(true);
      expect(new URL(local).port).not.toBe(new URL(url).port);
      const answer = await rawCall(`${local}/v1/status`, { headers: bearer(rig.token) });
      expect(answer.status).toBe(200);
      expect(answer.json()).toEqual({ reached: true });
    });

    it('a restart keeps the fingerprint and the devices, and makes no new certificate', async () => {
      const first = await bootVpn();
      const device = await pair(first.url, first.fingerprint, first.local);
      await rig.stop(first.api);
      const second = await bootVpn();
      expect(second.fingerprint).toBe(first.fingerprint);
      expect(rig.situations.of('api.tls.generated')).toHaveLength(1);
      expect(await statusOf(second.url, second.fingerprint, device.token)).toBe(200);
    });
  });

  describe('pairing', () => {
    it('trades the code for the token of a device, over a connection pinned to the fingerprint', async () => {
      const { local, url, fingerprint, remote } = await bootVpn();
      const issued = await rig.issueCode(local);
      expect(issued).toMatchObject({ code: FIXED_CODE, url, fingerprint });
      expect((issued as { mode?: string }).mode).toBe('vpn');
      const device = await redeemPairCode({
        url,
        code: issued.code,
        deviceName: 'Phone',
        fingerprint,
      });
      expect(device.token).toMatch(/^[\w-]{40,}$/);
      expect(await statusOf(url, fingerprint, device.token)).toBe(200);
      expect(remote?.devices.size).toBe(1);

      const list = await rawCall(`${local}/v1/devices`, { headers: bearer(rig.token) });
      expect(list.status).toBe(200);
      expect(list.json()).toEqual({
        devices: [
          expect.objectContaining({
            id: device.deviceId,
            name: 'Phone',
            lastSeenAt: ANY_NUMBER,
          }),
        ],
      });
      expect(list.text).not.toContain(device.token);
    });

    it('keeps only the hash of the token on the disk, and the code and the token in no event and no log', async () => {
      const { local, url, fingerprint } = await bootVpn();
      const issued = await rig.issueCode(local);
      const device = await redeemPairCode({
        url,
        code: issued.code,
        deviceName: 'Phone',
        fingerprint,
      });
      await statusOf(url, fingerprint, device.token);
      const file = await readFile(rig.paths.apiDevices, 'utf8');
      expect(file).not.toContain(device.token);
      expect(file).toContain(createHash('sha256').update(device.token).digest('hex'));
      if (posix) expect((await stat(rig.paths.apiDevices)).mode & 0o777).toBe(0o600);
      const said = rig.everythingSaid();
      expect(said).not.toContain(device.token);
      expect(said).not.toContain(rig.token);
      expect(said).not.toContain(`"${issued.code}"`);
      expect(said).not.toContain(issued.code);
      expect(rig.situations.of('api.pair.issued')).toEqual([{ ttlMs: 120_000 }]);
      expect(rig.situations.of('api.pair.completed')).toEqual([
        { deviceId: device.deviceId, devices: 1 },
      ]);
    });

    it('pairDaemon saves the daemon with the normalized fingerprint', async () => {
      const { local, url, fingerprint } = await bootVpn();
      const { code } = await rig.issueCode(local);
      const store = new MemoryDaemonListStore();
      const colons = fingerprint.toUpperCase().replace(/(..)(?=.)/g, '$1:');
      const saved = await pairDaemon(new DaemonDirectory({ store }), {
        url,
        code,
        deviceName: 'Phone',
        name: 'Home',
        fingerprint: colons,
      });
      expect(saved.fingerprint).toBe(fingerprint);
      const [kept] = await store.load();
      expect(kept?.token).toMatch(/^[\w-]{40,}$/);
      expect(kept?.fingerprint).toBe(fingerprint);
    });

    it('a wrong fingerprint never gets the code or the token: the connection is cut before a byte is sent', async () => {
      const { local, url, fingerprint } = await bootVpn();
      const { code } = await rig.issueCode(local);
      const wrong = 'ab'.repeat(32);
      const failure = await redeemPairCode({
        url,
        code,
        deviceName: 'Phone',
        fingerprint: wrong,
      }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(PairingError);
      const cause = (failure as PairingError).cause;
      expect(cause).toBeInstanceOf(PinnedFetchError);
      expect((cause as PinnedFetchError).code).toBe(FINGERPRINT_MISMATCH);
      // The code was never tried: it is still good for the right fingerprint, and nothing was rejected.
      expect(rig.situations.of('api.pair.rejected')).toEqual([]);
      const device = await redeemPairCode({ url, code, deviceName: 'Phone', fingerprint });
      expect(device.deviceId).toBeTruthy();
    });

    it('a wrong fingerprint reaches no route with the token of a device either', async () => {
      const { local, url, fingerprint, api } = await bootVpn();
      let reached = 0;
      api.handlers.register('listSchedules', () => {
        reached += 1;
        return new Response('{}', { headers: { 'content-type': 'application/json' } });
      });
      const device = await pair(url, fingerprint, local);
      const wrong = pinnedFetch('cd'.repeat(32));
      await expect(
        wrong(`${url}/v1/schedules`, { headers: bearer(device.token) }),
      ).rejects.toMatchObject({ code: FINGERPRINT_MISMATCH });
      expect(reached).toBe(0);
    });

    it('a code works once', async () => {
      const { local, url, fingerprint } = await bootVpn();
      const { code } = await rig.issueCode(local);
      await redeemPairCode({ url, code, deviceName: 'Phone', fingerprint });
      const again = await redeemPairCode({ url, code, deviceName: 'Tablet', fingerprint }).catch(
        (error: unknown) => error,
      );
      expect(again).toMatchObject({ status: 401, reason: 'used' });
      expect(rig.situations.of('api.pair.rejected')).toEqual([{ reason: 'used', suppressed: 0 }]);
    });

    it('a new code replaces the one that was open', async () => {
      const { local, url, fingerprint } = await bootVpn();
      const first = await rig.issueCode(local);
      const second = await rig.issueCode(local);
      expect(first.code).toBe(second.code); // The test source of numbers is fixed.
      await redeemPairCode({ url, code: second.code, deviceName: 'Phone', fingerprint });
      expect(rig.situations.of('api.pair.issued')).toHaveLength(2);
    });

    it('a code expires', async () => {
      const { local, url, fingerprint } = await bootVpn();
      const { code } = await rig.issueCode(local);
      rig.clock += 120_001;
      const failure = await redeemPairCode({ url, code, deviceName: 'Phone', fingerprint }).catch(
        (error: unknown) => error,
      );
      expect(failure).toMatchObject({ status: 401, reason: 'expired' });
      expect(rig.situations.of('api.pair.rejected')).toEqual([
        { reason: 'expired', suppressed: 0 },
      ]);
    });

    it('five wrong tries burn the code, and then even the right digits do not work', async () => {
      const { local, url, fingerprint, remote } = await bootVpn();
      const { code } = await rig.issueCode(local);
      const wrong = code === '000000' ? '000001' : '000000';
      const reasons: unknown[] = [];
      for (let i = 0; i < 5; i += 1) {
        const failure = await redeemPairCode({
          url,
          code: wrong,
          deviceName: 'Intruder',
          fingerprint,
        }).catch((error: unknown) => error);
        reasons.push((failure as PairingError).reason);
      }
      expect(reasons).toEqual([
        'wrong_code',
        'wrong_code',
        'wrong_code',
        'wrong_code',
        'too_many_attempts',
      ]);
      const right = await redeemPairCode({ url, code, deviceName: 'Phone', fingerprint }).catch(
        (error: unknown) => error,
      );
      expect(right).toMatchObject({ status: 401, reason: 'wrong_code' });
      expect(remote?.devices.size).toBe(0);
      // At most one event per reason and window, with the count of the ones held back.
      const rejected = rig.situations.of('api.pair.rejected');
      expect(
        rejected.filter((event) => (event as { reason: string }).reason === 'wrong_code'),
      ).toEqual([{ reason: 'wrong_code', suppressed: 0 }]);
      expect(rejected).toContainEqual({ reason: 'too_many_attempts', suppressed: 0 });
      expect(rig.everythingSaid()).not.toContain(wrong);
    });

    it('the window limit refuses with 429 and Retry-After before the code is looked at (P21c, A5)', async () => {
      const { local, url, fingerprint, remote } = await bootVpn(
        `${VPN_YAML}  pair:\n    throttle_max: 2\n    throttle_window: 1m\n`,
      );
      const { code } = await rig.issueCode(local);
      const wrong = code === '000000' ? '000001' : '000000';
      const attempt = (digits: string) =>
        rawCall(`${url}/v1/pair/redeem`, {
          method: 'POST',
          body: { code: digits, name: 'Phone' },
        });
      expect((await attempt(wrong)).status).toBe(401);
      expect((await attempt(wrong)).status).toBe(401);
      // The window is full: even the right digits get 429, and the refusal spends no try of the code.
      const refused = await attempt(code);
      expect(refused.status).toBe(429);
      expect(refused.headers['retry-after']).toBe('60');
      expect(refused.json()).toMatchObject({
        error: { code: 'rate_limited', details: { reason: 'throttled', retryAfterMs: 60_000 } },
      });
      expect(rig.situations.of('api.pair.throttled')).toEqual([
        { surface: 'device', retryAfterMs: 60_000, suppressed: 0 },
      ]);
      expect(remote?.devices.size).toBe(0);
      // A minute later the same code, with two wrong tries spent of five, still works.
      rig.clock += 60_001;
      const device = await redeemPairCode({ url, code, deviceName: 'Phone', fingerprint });
      expect(device.deviceId).toBeTruthy();
    });

    it('the window limit can be turned off', async () => {
      const { local, url } = await bootVpn(
        `${VPN_YAML}  pair:\n    throttle: off\n    throttle_max: 1\n    max_attempts: 20\n`,
      );
      const { code } = await rig.issueCode(local);
      const wrong = code === '000000' ? '000001' : '000000';
      for (let i = 0; i < 5; i += 1) {
        const answer = await rawCall(`${url}/v1/pair/redeem`, {
          method: 'POST',
          body: { code: wrong, name: 'Phone' },
        });
        expect(answer.status).toBe(401);
      }
      expect(rig.situations.of('api.pair.throttled')).toEqual([]);
    });

    it('cleans a hostile name before the list, the event and the log (P21c, A9)', async () => {
      const { local, url, fingerprint, remote } = await bootVpn();
      const { code } = await rig.issueCode(local);
      const device = await redeemPairCode({
        url,
        code,
        deviceName: '\u001b[31mEvil‮\u0007\u001b]0;owned\u0007 Phone\n',
        fingerprint,
      });
      expect(remote?.devices.list().map((item) => item.name)).toEqual(['Evil Phone']);
      expect(device.deviceId).toBeTruthy();
      const said = rig.everythingSaid();
      expect(said).not.toContain('\\u001b');
      expect(said).not.toContain('\\u202e');
      expect(said).not.toContain('owned');
    });

    it('a name with nothing printable left is 400 and costs no code', async () => {
      const { local, url, fingerprint } = await bootVpn();
      const { code } = await rig.issueCode(local);
      const answer = await rawCall(`${url}/v1/pair/redeem`, {
        method: 'POST',
        body: { code, name: '\u001b[2J‮' },
      });
      expect(answer.status).toBe(400);
      const device = await redeemPairCode({ url, code, deviceName: 'Phone', fingerprint });
      expect(device.deviceId).toBeTruthy();
    });

    it('refuses a pairing when the list of devices is full, and keeps the code', async () => {
      const { local, url, fingerprint } = await bootVpn(`${VPN_YAML}  pair:\n    max_devices: 1\n`);
      await pair(url, fingerprint, local, 'First');
      const { code } = await rig.issueCode(local);
      const failure = await redeemPairCode({ url, code, deviceName: 'Second', fingerprint }).catch(
        (error: unknown) => error,
      );
      expect(failure).toMatchObject({ status: 409, reason: 'devices_full' });
      const list = await rawCall(`${local}/v1/devices`, { headers: bearer(rig.token) });
      const [only] = (list.json() as { devices: { id: string }[] }).devices;
      await rawCall(`${local}/v1/devices/${only?.id ?? ''}`, {
        method: 'DELETE',
        headers: bearer(rig.token),
      });
      const device = await redeemPairCode({ url, code, deviceName: 'Second', fingerprint });
      expect(device.deviceId).toBeTruthy();
    });

    it('rejects a body that is not a code of six digits', async () => {
      const { url } = await bootVpn();
      const answer = await rawCall(`${url}/v1/pair/redeem`, {
        method: 'POST',
        body: { code: 'abc', name: 'Phone' },
      });
      expect(answer.status).toBe(400);
    });
  });

  describe('the pinned socket (P21c, A6)', () => {
    /** A TLS server with the certificate of the daemon that counts the bytes it is sent, and answers none. */
    async function spy(): Promise<{
      url: string;
      received: () => number;
      stop: () => Promise<void>;
    }> {
      let received = 0;
      const server = createTlsServer(
        {
          cert: await readFile(rig.paths.apiTlsCert),
          key: await readFile(rig.paths.apiTlsKey),
        },
        (socket) => {
          socket.on('data', (chunk: Buffer) => {
            received += chunk.length;
          });
          socket.on('error', () => undefined);
        },
      );
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as { port: number }).port;
      return {
        url: `wss://127.0.0.1:${String(port)}/v1/chat?ticket=secret-ticket`,
        received: () => received,
        stop: () =>
          new Promise<void>((resolve) =>
            server.close(() => {
              resolve();
            }),
          ),
      };
    }

    const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

    it('a wrong fingerprint cuts the socket before a byte, the ticket in the URL included', async () => {
      await bootVpn();
      const server = await spy();
      try {
        const Socket = pinnedWebSocket('ab'.repeat(32));
        const socket = new Socket(server.url);
        const error = await new Promise<unknown>((resolve) => {
          socket.addEventListener('error', (event) => {
            resolve((event as { error?: unknown }).error);
          });
        });
        expect(error).toBeInstanceOf(PinnedFetchError);
        expect((error as PinnedFetchError).code).toBe(FINGERPRINT_MISMATCH);
        await sleep(100);
        expect(server.received()).toBe(0);
      } finally {
        await server.stop();
      }
    });

    it('the right fingerprint lets the upgrade request go out', async () => {
      const { fingerprint } = await bootVpn();
      const server = await spy();
      try {
        const Socket = pinnedWebSocket(fingerprint);
        const socket = new Socket(server.url);
        socket.addEventListener('error', () => undefined);
        for (let i = 0; i < 100 && server.received() === 0; i += 1) await sleep(20);
        expect(server.received()).toBeGreaterThan(0);
        socket.close();
      } finally {
        await server.stop();
      }
    });
  });

  describe('the guard on the VPN', () => {
    it('answers 401 with no token and with a wrong one, and 200 to a device', async () => {
      const { local, url, fingerprint } = await bootVpn();
      const device = await pair(url, fingerprint, local);
      expect((await rawCall(`${url}/v1/status`)).status).toBe(401);
      expect((await rawCall(`${url}/v1/status`, { headers: bearer('0'.repeat(64)) })).status).toBe(
        401,
      );
      expect((await rawCall(`${url}/v1/status`, { headers: bearer(device.token) })).status).toBe(
        200,
      );
      expect(await statusOf(url, fingerprint, device.token)).toBe(200);
    });

    it('turns the owner token away on the VPN: 403 and the reason transport', async () => {
      const { url } = await bootVpn();
      const answer = await rawCall(`${url}/v1/status`, { headers: bearer(rig.token) });
      expect(answer.status).toBe(403);
      expect(answer.json()).toMatchObject({ error: { code: 'forbidden' } });
      expect(rig.situations.of('api.client_rejected')).toContainEqual({
        reason: 'transport',
        suppressed: 0,
      });
    });

    it('takes the owner token on the VPN with api.remote_owner_token: accept', async () => {
      const { url } = await bootVpn(`${VPN_YAML}  remote_owner_token: accept\n`);
      expect((await rawCall(`${url}/v1/status`, { headers: bearer(rig.token) })).status).toBe(200);
    });

    it('does not take the token of a device on the loopback', async () => {
      const { local, url, fingerprint } = await bootVpn();
      const device = await pair(url, fingerprint, local);
      expect((await rawCall(`${local}/v1/status`, { headers: bearer(device.token) })).status).toBe(
        401,
      );
    });

    it('keeps a device out of the routes of the owner', async () => {
      const { local, url, fingerprint } = await bootVpn();
      const device = await pair(url, fingerprint, local);
      const headers = bearer(device.token);
      for (const [method, path] of [
        ['POST', '/v1/pair/codes'],
        ['GET', '/v1/devices'],
        ['DELETE', `/v1/devices/${device.deviceId}`],
        ['POST', '/v1/api-token/rotate'],
      ] as const) {
        const answer = await rawCall(`${url}${path}`, { method, headers });
        expect([path, answer.status]).toEqual([path, 403]);
      }
      // The device is still there: the refused delete did nothing.
      const list = await rawCall(`${local}/v1/devices`, { headers: bearer(rig.token) });
      expect((list.json() as { devices: unknown[] }).devices).toHaveLength(1);
    });

    it('answers 403 for a Host the VPN does not answer to, even with a good token', async () => {
      const { local, url, fingerprint } = await bootVpn();
      const device = await pair(url, fingerprint, local);
      for (const host of ['evil.example', 'localhost', `127.0.0.1:${new URL(local).port}`]) {
        const answer = await rawCall(`${url}/v1/status`, {
          headers: { ...bearer(device.token), host },
        });
        expect([host, answer.status]).toEqual([host, 403]);
      }
      expect(rig.situations.of('api.client_rejected')).toContainEqual({
        reason: 'host',
        suppressed: ANY_NUMBER,
      });
    });

    it('answers to the names of api.vpn.hosts', async () => {
      const { local, url, fingerprint } = await bootVpn(
        `${VPN_YAML}    hosts: [daemon.example.test]\n`,
      );
      const device = await pair(url, fingerprint, local);
      const host = `daemon.example.test:${new URL(url).port}`;
      const answer = await rawCall(`${url}/v1/status`, {
        headers: { ...bearer(device.token), host },
      });
      expect(answer.status).toBe(200);
    });

    it('does not serve the web page or take the web cookie on the VPN', async () => {
      const { url } = await bootVpn();
      const answer = await rawCall(`${url}/`, { headers: { cookie: 'ot_session=whatever' } });
      expect([401, 403, 404]).toContain(answer.status);
    });
  });

  describe('revocation', () => {
    it('cuts the token at once and closes what the device had open', async () => {
      const { local, url, fingerprint, api } = await bootVpn();
      api.handlers.register('streamEvents', ({ sessionSignal }) => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(': hello\n\n'));
            sessionSignal?.addEventListener('abort', () => {
              controller.close();
            });
          },
        });
        return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
      });
      const device = await pair(url, fingerprint, local);

      const stream = await pinnedFetch(fingerprint)(`${url}/v1/events`, {
        headers: { ...bearer(device.token), accept: 'text/event-stream' },
      });
      expect(stream.status).toBe(200);
      const reader = stream.body?.getReader();
      expect((await reader?.read())?.done).toBe(false);

      const revoked = await rawCall(`${local}/v1/devices/${device.deviceId}`, {
        method: 'DELETE',
        headers: bearer(rig.token),
      });
      expect(revoked.status).toBe(200);
      expect(revoked.json()).toEqual({ revoked: true });
      // The stream ends (the server closes it) and the token no longer opens anything.
      const ended = await reader?.read().catch(() => ({ done: true }));
      expect(ended?.done).toBe(true);
      expect(await statusOf(url, fingerprint, device.token)).toBe(401);
      expect(rig.situations.of('api.device.revoked')).toEqual([
        { deviceId: device.deviceId, devices: 0 },
      ]);
      expect((await readFile(rig.paths.apiDevices, 'utf8')).includes(device.deviceId)).toBe(false);
    });

    it('says 404 for a device that does not exist, and the list still holds the others', async () => {
      const { local, url, fingerprint } = await bootVpn();
      const device = await pair(url, fingerprint, local);
      const missing = await rawCall(`${local}/v1/devices/no-such-device`, {
        method: 'DELETE',
        headers: bearer(rig.token),
      });
      expect(missing.status).toBe(404);
      expect(await statusOf(url, fingerprint, device.token)).toBe(200);
    });

    it('the owner token needs no revoking on the VPN: a rotation of it leaves the devices alone', async () => {
      const { local, url, fingerprint } = await bootVpn();
      const device = await pair(url, fingerprint, local);
      const rotated = await rawCall(`${local}/v1/api-token/rotate`, {
        method: 'POST',
        headers: bearer(rig.token),
      });
      expect(rotated.status).toBe(200);
      expect(await statusOf(url, fingerprint, device.token)).toBe(200);
    });
  });

  describe('when it cannot come up', () => {
    it('with no interface: the loopback goes on, nothing remote is up, and an event says why', async () => {
      const booted = await rig.boot({ yaml: VPN_YAML, interfaces: () => [] });
      expect(booted.remote).toBeUndefined();
      expect(rig.situations.of('api.remote.degraded')).toEqual([
        { mode: 'vpn', reason: 'no_interface' },
      ]);
      expect(rig.situations.of('api.remote.started')).toEqual([]);
      expect(
        (await rawCall(`${booted.local}/v1/status`, { headers: bearer(rig.token) })).status,
      ).toBe(200);
      expect(
        (
          await rawCall(`${booted.local}/v1/pair/codes`, {
            method: 'POST',
            headers: bearer(rig.token),
          })
        ).status,
      ).toBe(404);
    });

    it('with two VPN interfaces and api.vpn_interface: auto, it does not guess', async () => {
      const booted = await rig.boot({
        yaml: VPN_YAML,
        interfaces: () => [
          { name: 'wg0', addresses: [{ address: '10.8.0.2', family: 4 }] },
          { name: 'wg1', addresses: [{ address: '10.9.0.2', family: 4 }] },
        ],
      });
      expect(booted.remote).toBeUndefined();
      expect(rig.situations.of('api.remote.degraded')).toEqual([
        { mode: 'vpn', reason: 'no_interface' },
      ]);
    });

    it('with api.vpn_interface naming the interface, the choice is made', async () => {
      const booted = await rig.boot({
        yaml: `${VPN_YAML}  vpn_interface: lo-test\n`,
        interfaces: () => [{ name: 'lo-test', addresses: [{ address: '127.0.0.1', family: 4 }] }],
      });
      expect(booted.remote?.active).toBe(true);
      expect(rig.situations.of('api.remote.started')).toEqual([
        expect.objectContaining({ interface: 'lo-test' }),
      ]);
    });

    it('with a certificate that cannot be written: tls_failed, and the loopback goes on', async () => {
      const blocker = join(rig.dir, 'blocker');
      await writeFile(blocker, 'a file where a folder should be');
      const booted = await rig.boot({
        yaml: VPN_YAML,
        paths: {
          apiTlsKey: join(blocker, 'key.pem'),
          apiTlsCert: join(blocker, 'cert.pem'),
        },
      });
      expect(booted.remote).toBeUndefined();
      expect(rig.situations.of('api.remote.degraded')).toEqual([
        { mode: 'vpn', reason: 'tls_failed' },
      ]);
      expect(
        (await rawCall(`${booted.local}/v1/status`, { headers: bearer(rig.token) })).status,
      ).toBe(200);
    });

    describe('with the port taken', () => {
      let squatter: Server;
      let port: number;

      beforeEach(async () => {
        squatter = createServer();
        await new Promise<void>((resolve) => {
          squatter.listen(0, '127.0.0.1', resolve);
        });
        const address = squatter.address();
        port = typeof address === 'object' && address !== null ? address.port : 0;
      });
      afterEach(async () => {
        await new Promise<void>((resolve) => {
          squatter.close(() => {
            resolve();
          });
        });
      });

      it('says bind_failed, answers on the loopback and hands out no pairing code', async () => {
        const booted = await rig.boot({
          yaml: `api:\n  remote: vpn\n  vpn:\n    port: ${String(port)}\n`,
        });
        expect(booted.remote?.active).toBe(false);
        expect(booted.remote?.publicUrl).toBeUndefined();
        expect(rig.situations.of('api.remote.degraded')).toEqual([
          { mode: 'vpn', reason: 'bind_failed' },
        ]);
        expect(rig.situations.of('api.remote.started')).toEqual([]);
        expect(
          (await rawCall(`${booted.local}/v1/status`, { headers: bearer(rig.token) })).status,
        ).toBe(200);
        const code = await rawCall(`${booted.local}/v1/pair/codes`, {
          method: 'POST',
          headers: bearer(rig.token),
        });
        expect(code.status).toBe(404);
      });
    });

    it('with api.remote: off there is no remote side and no event', async () => {
      const booted = await rig.boot({ yaml: 'api:\n  remote: off\n' });
      expect(booted.remote).toBeUndefined();
      expect(rig.situations.recorded.filter((item) => item.type.startsWith('api.remote'))).toEqual(
        [],
      );
      expect(rig.situations.of('api.tls.generated')).toEqual([]);
      const answer = await rawCall(`${booted.local}/v1/pair/codes`, {
        method: 'POST',
        headers: bearer(rig.token),
      });
      expect(answer.status).toBe(404);
      expect(reasonOf(answer)).toBeUndefined();
    });
  });
});
