// SPDX-License-Identifier: MPL-2.0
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
 * the headers a proxy adds), and the rules of the guard are the same as on the VPN.
 */

const PUBLIC = 'https://ot.example.com';
const PROXY_YAML = `api:\n  remote: proxy\n  proxy:\n    public_url: ${PUBLIC}\n`;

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

  const callVia = (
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

  it('comes up with no listener of its own and says so', async () => {
    const booted = await rig.boot({ yaml: PROXY_YAML });
    expect(booted.remote?.active).toBe(true);
    expect(booted.remote?.publicUrl).toBe(PUBLIC);
    expect(rig.situations.of('api.remote.started')).toEqual([
      expect.objectContaining({ mode: 'proxy', address: 'ot.example.com' }),
    ]);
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
      // The owner token is good on the loopback, and a proxy header turns the request into a remote one.
      const answer = await callVia(booted, '/v1/status', {
        ...bearer(rig.token),
        'x-forwarded-for': '203.0.113.9',
      });
      expect(answer.status).toBe(403);
    });

    it('a request with no proxy header stays on the loopback and takes the owner token', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      expect((await callVia(booted, '/v1/status', bearer(rig.token))).status).toBe(200);
    });

    it('does not take the token of a device from the loopback', async () => {
      const booted = await rig.boot({ yaml: PROXY_YAML });
      const device = await pairVia(booted);
      expect((await callVia(booted, '/v1/status', bearer(device.token))).status).toBe(401);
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
