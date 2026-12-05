// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  bearer,
  FIXED_CODE,
  rawCall,
  reasonOf,
  RemoteRig,
  type Answer,
  type Booted,
} from './remote-rig.test-support.js';

/**
 * `api.remote: proxy` against a real server (Phase 12, P18a, N396): the daemon stays on the loopback and a
 * reverse proxy in front of it brings the traffic. The proxy is played by the test (a plain HTTP call with
 * the headers a proxy adds), and the rules of the guard are the same as on the VPN. Since P21a (N439) the
 * proxy has a loopback port of its own (`api.proxy.listener: dedicated`, the default): the calls of the
 * proxy go there, and the main port refuses what looks proxied. The `shared` mode keeps the old way.
 */

const PUBLIC = 'https://ot.example.com';
const PROXY_YAML = `api:\n  remote: proxy\n  proxy:\n    public_url: ${PUBLIC}\n`;
const SHARED_YAML = `${PROXY_YAML}    listener: shared\n`;

const ANY_NUMBER: unknown = expect.any(Number);

describe('api.remote: proxy', () => {
  let rig: RemoteRig;

  beforeEach(async () => {
    rig = await RemoteRig.create();
  });
  afterEach(async () => {
    await rig.dispose();
  });

  const proxied = (extra: Record<string, string> = {}): Record<string, string> => ({
    host: 'ot.example.com',
    'x-forwarded-proto': 'https',
    ...extra,
  });

  /** A call of the proxy: to its own port (`dedicated`) or, with `shared`, to the main one. */
  const callVia = (
    booted: Booted,
    path: string,
    headers: Record<string, string>,
    init: { method?: string; body?: unknown } = {},
  ): Promise<Answer> => rawCall(`${booted.proxy ?? booted.local}${path}`, { ...init, headers });

  /** A call to the main loopback port, as a local client makes it. */
  const callLocal = (
    booted: Booted,
    path: string,
    headers: Record<string, string>,
    init: { method?: string; body?: unknown } = {},
  ): Promise<Answer> => rawCall(`${booted.local}${path}`, { ...init, headers });

  async function pairVia(booted: Booted): Promise<{ token: string; deviceId: string }> {
    const { code } = await rig.issueCode(booted.local);
    const answer = await callVia(booted, '/v1/pair/redeem', proxied(), {
      method: 'POST',
      body: { code, name: 'Phone' },
    });
    expect(answer.status).toBe(200);
    return answer.json() as { token: string; deviceId: string };
  }

  it('opens a loopback port of its own for the proxy and says so (P21a)', async () => {
    const booted = await rig.boot({ yaml: PROXY_YAML });
    expect(booted.remote?.active).toBe(true);
    expect(booted.remote?.publicUrl).toBe(PUBLIC);
    const proxyPort = booted.remote?.proxyPort;
    expect(proxyPort).toBeGreaterThan(0);
    expect(proxyPort).not.toBe(booted.api.port);
    expect(booted.proxy).toBe(`http://127.0.0.1:${String(proxyPort)}`);
    expect(rig.situations.of('api.remote.started')).toEqual([
      expect.objectContaining({ mode: 'proxy', address: 'ot.example.com', proxyPort }),
    ]);
    // The port is in api.json too, where `ot pair` reads it.
    const published = JSON.parse(await readFile(join(rig.dir, 'api.json'), 'utf8')) as {
      proxyPort?: number;
    };
    expect(published.proxyPort).toBe(proxyPort);
    // No certificate: the proxy is the one that has it.
    expect(rig.situations.of('api.tls.generated')).toEqual([]);
  });

  it('hands out a code whose address is the public one and that has no fingerprint', async () => {
    const booted = await rig.boot({ yaml: PROXY_YAML });
    const issued = await rig.issueCode(booted.local);
    expect(issued).toMatchObject({ code: FIXED_CODE, url: PUBLIC, fingerprint: null });
  });

  it('pairs through the proxy with no token, and the device then gets in', async () => {
    const booted = await rig.boot({ yaml: PROXY_YAML });
    const device = await pairVia(booted);
    const answer = await callVia(booted, '/v1/status', proxied(bearer(device.token)));
    expect(answer.status).toBe(200);
    expect(answer.json()).toEqual({ reached: true });
    const said = rig.everythingSaid();
    expect(said).not.toContain(device.token);
    expect(said).not.toContain(FIXED_CODE);
  });

  it('turns away a request through the proxy that has no token, or a wrong one', async () => {
    const booted = await rig.boot({ yaml: PROXY_YAML });
    expect((await callVia(booted, '/v1/status', proxied())).status).toBe(401);
    expect((await callVia(booted, '/v1/status', proxied(bearer('1'.repeat(64))))).status).toBe(401);
  });

  it('turns away the owner token through the proxy: 403 and the reason transport', async () => {
    const booted = await rig.boot({ yaml: PROXY_YAML });
    const answer = await callVia(booted, '/v1/status', proxied(bearer(rig.token)));
    expect(answer.status).toBe(403);
    expect(rig.situations.of('api.client_rejected')).toContainEqual({
      reason: 'transport',
      suppressed: 0,
    });
  });

  it('takes the owner token through the proxy with api.remote_owner_token: accept', async () => {
    const booted = await rig.boot({ yaml: `${PROXY_YAML}  remote_owner_token: accept\n` });
    expect((await callVia(booted, '/v1/status', proxied(bearer(rig.token)))).status).toBe(200);
  });

  it('keeps a device out of the routes of the owner', async () => {
    const booted = await rig.boot({ yaml: PROXY_YAML });
    const device = await pairVia(booted);
    const headers = proxied(bearer(device.token));
    expect((await callVia(booted, '/v1/devices', headers)).status).toBe(403);
    expect((await callVia(booted, '/v1/pair/codes', headers, { method: 'POST' })).status).toBe(403);
    expect(
      (await callVia(booted, `/v1/devices/${device.deviceId}`, headers, { method: 'DELETE' }))
        .status,
    ).toBe(403);
  });

  describe('the headers of the proxy', () => {
    it('refuses a request that was not made to the public host: 403 and the reason host', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      const device = await pairVia(booted);
      const answer = await callVia(
        booted,
        '/v1/status',
        proxied({ ...bearer(device.token), host: 'other.example.com' }),
      );
      expect(answer.status).toBe(403);
      expect(rig.situations.of('api.client_rejected')).toContainEqual({
        reason: 'host',
        suppressed: 0,
      });
    });

    it('takes the public host from X-Forwarded-Host when the proxy keeps its own Host', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      const device = await pairVia(booted);
      const answer = await callVia(booted, '/v1/status', {
        ...bearer(device.token),
        host: '127.0.0.1:9',
        'x-forwarded-host': 'ot.example.com',
        'x-forwarded-proto': 'https',
      });
      expect(answer.status).toBe(200);
      const wrong = await callVia(booted, '/v1/status', {
        ...bearer(device.token),
        host: 'ot.example.com',
        'x-forwarded-host': 'evil.example.com',
        'x-forwarded-proto': 'https',
      });
      expect(wrong.status).toBe(403);
    });

    it('refuses a list in X-Forwarded-Host (more than one proxy, or a forged header)', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      const device = await pairVia(booted);
      const answer = await callVia(booted, '/v1/status', {
        ...bearer(device.token),
        host: '127.0.0.1:9',
        'x-forwarded-host': 'ot.example.com, evil.example.com',
        'x-forwarded-proto': 'https',
      });
      expect(answer.status).toBe(403);
    });

    it('refuses plain http or no X-Forwarded-Proto: 403 and the reason transport', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      const device = await pairVia(booted);
      const plain = await callVia(
        booted,
        '/v1/status',
        proxied({ ...bearer(device.token), 'x-forwarded-proto': 'http' }),
      );
      expect(plain.status).toBe(403);
      const missing = await callVia(booted, '/v1/status', {
        ...bearer(device.token),
        host: 'ot.example.com',
        'x-forwarded-for': '203.0.113.9',
      });
      expect(missing.status).toBe(403);
      expect(rig.situations.of('api.client_rejected')).toContainEqual({
        reason: 'transport',
        suppressed: ANY_NUMBER,
      });
    });

    it('with forwarded_proto: ignore the proto header is not asked for', async () => {
      const booted = await rig.boot({
        yaml: PROXY_YAML.replace('public_url', 'forwarded_proto: ignore\n    public_url'),
      });
      const device = await pairVia(booted);
      const answer = await callVia(booted, '/v1/status', {
        ...bearer(device.token),
        host: 'ot.example.com',
        'x-forwarded-for': '203.0.113.9',
      });
      expect(answer.status).toBe(200);
    });

    it('a request with proxy headers and a local Host is a proxy request, not a local one', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      // The owner token is good on the loopback, and on the proxy port the request is a remote one.
      const answer = await callVia(booted, '/v1/status', {
        ...bearer(rig.token),
        'x-forwarded-for': '203.0.113.9',
      });
      expect(answer.status).toBe(403);
    });

    it('a request with no proxy header stays on the loopback and takes the owner token', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      expect((await callLocal(booted, '/v1/status', bearer(rig.token))).status).toBe(200);
    });

    it('does not take the token of a device from the loopback', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      const device = await pairVia(booted);
      expect((await callLocal(booted, '/v1/status', bearer(device.token))).status).toBe(401);
    });
  });

  describe('the dedicated listener (P21a; N396, N439)', () => {
    it('is the proxy channel whatever the headers: a bare request on it is not a local one', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      // No header of a proxy and the owner token: on the main port this is the local client; here it is not.
      const answer = await callVia(booted, '/v1/status', bearer(rig.token));
      expect(answer.status).toBe(403);
      expect(rig.situations.of('api.client_rejected')).toContainEqual({
        reason: 'host',
        suppressed: 0,
      });
    });

    it('refuses the owner token on it even with the right Host', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      const owner = await callVia(booted, '/v1/status', proxied(bearer(rig.token)));
      expect(owner.status).toBe(403);
    });

    it.each([
      ['X-Forwarded-For', { 'x-forwarded-for': '203.0.113.9' }],
      ['X-Forwarded-Proto', { 'x-forwarded-proto': 'https' }],
      ['X-Forwarded-Host', { 'x-forwarded-host': 'ot.example.com' }],
      ['Forwarded', { forwarded: 'for=203.0.113.9;proto=https' }],
      ['X-Real-IP', { 'x-real-ip': '203.0.113.9' }],
      ['the public Host', { host: 'ot.example.com' }],
    ])(
      'refuses on the main port a request with %s, even with the owner token: 403 and proxy_port',
      async (_name, marks) => {
        const booted = await rig.boot({ yaml: PROXY_YAML });
        const answer = await callLocal(booted, '/v1/status', { ...bearer(rig.token), ...marks });
        expect(answer.status).toBe(403);
        expect(rig.situations.of('api.client_rejected')).toContainEqual({
          reason: 'proxy_port',
          suppressed: 0,
        });
      },
    );

    it('refuses on the main port the pairing a proxy would carry, and the preflight of a page', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      const { code } = await rig.issueCode(booted.local);
      const redeem = await callLocal(booted, '/v1/pair/redeem', proxied(), {
        method: 'POST',
        body: { code, name: 'Phone' },
      });
      expect(redeem.status).toBe(403);
      const preflight = await callLocal(
        booted,
        '/v1/status',
        { ...proxied(), origin: 'https://page.example', 'access-control-request-method': 'GET' },
        { method: 'OPTIONS' },
      );
      expect(preflight.status).toBe(403);
      // The code was not spent: the proxy port still redeems it.
      const ok = await callVia(booted, '/v1/pair/redeem', proxied(), {
        method: 'POST',
        body: { code, name: 'Phone' },
      });
      expect(ok.status).toBe(200);
    });

    it('with the port taken, the proxy reaches nothing, the loopback goes on and degraded is told', async () => {
      const taken = createServer();
      await new Promise<void>((resolve) => taken.listen(0, '127.0.0.1', resolve));
      const address = taken.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      try {
        const booted = await rig.boot({
          yaml: PROXY_YAML.replace('public_url', `port: ${String(port)}\n    public_url`),
        });
        expect(booted.proxy).toBeUndefined();
        expect(booted.remote?.active).toBe(false);
        expect(rig.situations.of('api.remote.degraded')).toEqual([
          { mode: 'proxy', reason: 'bind_failed' },
        ]);
        expect(rig.situations.of('api.remote.started')).toEqual([]);
        expect((await callLocal(booted, '/v1/status', bearer(rig.token))).status).toBe(200);
        // Fail closed: what looks proxied is still refused on the main port.
        const looks = await callLocal(booted, '/v1/status', proxied(bearer(rig.token)));
        expect(looks.status).toBe(403);
        // And no pairing code is handed out for an address nothing answers on.
        const code = await callLocal(booted, '/v1/pair/codes', bearer(rig.token), {
          method: 'POST',
        });
        expect(code.status).toBe(404);
      } finally {
        await new Promise<void>((resolve) => {
          taken.close(() => {
            resolve();
          });
        });
      }
    });
  });

  describe('api.proxy.listener: shared (the way before P21a)', () => {
    it('opens no second port, and the proxy calls the main one', async () => {
      const booted = await rig.boot({ yaml: SHARED_YAML });
      expect(booted.proxy).toBeUndefined();
      expect(booted.remote?.active).toBe(true);
      expect(booted.remote?.proxyPort).toBeUndefined();
      expect(rig.situations.of('api.remote.started')).toEqual([
        { mode: 'proxy', address: 'ot.example.com', interface: null, fingerprint: null },
      ]);
    });

    it('tells the proxy from a local client by the headers: pairs, lets the device in, refuses the owner token', async () => {
      const booted = await rig.boot({ yaml: SHARED_YAML });
      const device = await pairVia(booted);
      expect((await callVia(booted, '/v1/status', proxied(bearer(device.token)))).status).toBe(200);
      expect((await callVia(booted, '/v1/status', proxied(bearer(rig.token)))).status).toBe(403);
      const forged = { ...bearer(rig.token), 'x-forwarded-for': '203.0.113.9' };
      expect((await callVia(booted, '/v1/status', forged)).status).toBe(403);
      expect((await callLocal(booted, '/v1/status', bearer(rig.token))).status).toBe(200);
      expect(rig.situations.of('api.client_rejected')).not.toContainEqual(
        expect.objectContaining({ reason: 'proxy_port' }),
      );
    });
  });

  describe('pairing through the proxy', () => {
    it('a code works once, and five wrong tries burn it', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      const { code } = await rig.issueCode(booted.local);
      const redeem = (digits: string) =>
        callVia(booted, '/v1/pair/redeem', proxied(), {
          method: 'POST',
          body: { code: digits, name: 'Phone' },
        });
      expect((await redeem(code)).status).toBe(200);
      const again = await redeem(code);
      expect(again.status).toBe(401);
      expect(reasonOf(again)).toBe('used');

      const second = await rig.issueCode(booted.local);
      const wrong = second.code === '000000' ? '000001' : '000000';
      const reasons: unknown[] = [];
      for (let i = 0; i < 5; i += 1) reasons.push(reasonOf(await redeem(wrong)));
      expect(reasons).toEqual([
        'wrong_code',
        'wrong_code',
        'wrong_code',
        'wrong_code',
        'too_many_attempts',
      ]);
      expect(reasonOf(await redeem(second.code))).toBe('wrong_code');
    });

    it('a code expires', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      const { code } = await rig.issueCode(booted.local);
      rig.clock += 120_001;
      const answer = await callVia(booted, '/v1/pair/redeem', proxied(), {
        method: 'POST',
        body: { code, name: 'Phone' },
      });
      expect(answer.status).toBe(401);
      expect(reasonOf(answer)).toBe('expired');
    });

    it('the pairing is not open to a request that does not come through the proxy', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      const { code } = await rig.issueCode(booted.local);
      // On the loopback the redeem route needs the owner token like any other route.
      const answer = await rawCall(`${booted.local}/v1/pair/redeem`, {
        method: 'POST',
        body: { code, name: 'Phone' },
      });
      expect(answer.status).toBe(401);
    });

    it('revoking a device through the owner on the loopback cuts it off the proxy', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      const device = await pairVia(booted);
      const revoked = await rawCall(`${booted.local}/v1/devices/${device.deviceId}`, {
        method: 'DELETE',
        headers: bearer(rig.token),
      });
      expect(revoked.status).toBe(200);
      expect((await callVia(booted, '/v1/status', proxied(bearer(device.token)))).status).toBe(401);
      expect(rig.situations.of('api.device.revoked')).toEqual([
        { deviceId: device.deviceId, devices: 0 },
      ]);
    });
  });
});
