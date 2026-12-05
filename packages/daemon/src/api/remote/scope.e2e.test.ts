// SPDX-License-Identifier: MPL-2.0
import { API_ROUTE_LIST, API_ROUTES, type AnyApiRoute } from '@otheater/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiHandler } from '../handlers.js';
import { API_REMOTE_DEVICE_SCOPES, type ApiRemoteDeviceScope } from '../../config.js';
import { bearer, rawCall, RemoteRig, type Booted } from './remote-rig.test-support.js';

/**
 * The scope of each route against a real server (Phase 12, P21a; N396, N439): the token of a paired
 * device reaches the scopes `api.remote_device_scope` gives it, and the routes of scope `owner` never.
 * The handlers are stubs (the real ones need a whole daemon): the test is about the door, and a call
 * that gets in is the one that is not a 403.
 */

const PUBLIC = 'https://ot.example.com';
const yamlOf = (scope: string | undefined): string =>
  `api:\n  remote: proxy\n${scope === undefined ? '' : `  remote_device_scope: ${scope}\n`}  proxy:\n    public_url: ${PUBLIC}\n`;

const REACHES: Record<ApiRemoteDeviceScope, readonly string[]> = {
  use: ['use'],
  operate: ['use', 'operate'],
  full: ['use', 'operate', 'admin'],
};

/** Websocket routes need an upgrade: their door is the ticket, which the route that mints it checks. */
const plain = API_ROUTE_LIST.filter((route) => route.kind !== 'websocket');

function filled(route: AnyApiRoute): string {
  return route.path.replace(/:[A-Za-z][A-Za-z0-9_]*/g, 'x');
}

describe('the scope of the routes against a paired device', () => {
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

  async function bootAndPair(
    scope: string | undefined,
  ): Promise<{ booted: Booted; headers: Record<string, string> }> {
    const booted = await rig.boot({ yaml: yamlOf(scope) });
    for (const route of API_ROUTE_LIST) {
      if (booted.api.handlers.has(route.id)) continue;
      const stub = (() =>
        new Response(JSON.stringify({ stub: true }), {
          headers: { 'content-type': 'application/json' },
        })) as unknown as ApiHandler<AnyApiRoute>;
      booted.api.handlers.register(route.id as keyof typeof API_ROUTES, stub, {
        command: false,
      });
    }
    const { code } = await rig.issueCode(booted.local);
    const proxy = booted.proxy ?? booted.local;
    const redeemed = await rawCall(`${proxy}/v1/pair/redeem`, {
      method: 'POST',
      headers: proxied(),
      body: { code, name: 'Phone' },
    });
    expect(redeemed.status).toBe(200);
    const { token } = redeemed.json() as { token: string };
    return { booted, headers: proxied(bearer(token)) };
  }

  const callRoute = (
    booted: Booted,
    headers: Record<string, string>,
    route: AnyApiRoute,
  ): Promise<{ status: number }> =>
    rawCall(`${booted.proxy ?? booted.local}${filled(route)}`, {
      method: route.method,
      headers,
      ...(route.method === 'GET' ? {} : { body: {} }),
    });

  it.each([undefined, ...API_REMOTE_DEVICE_SCOPES])(
    'with api.remote_device_scope %s: a route answers 403 to the device exactly when its scope is not reached',
    async (scope) => {
      const mode: ApiRemoteDeviceScope = scope ?? 'use';
      const { booted, headers } = await bootAndPair(scope);
      const wrong: string[] = [];
      let refused = 0;
      for (const route of plain) {
        const answer = await callRoute(booted, headers, route);
        const reaches = REACHES[mode].includes(route.scope);
        if (reaches === (answer.status === 403)) wrong.push(`${route.id} ${String(answer.status)}`);
        if (!reaches) refused += 1;
      }
      expect(wrong).toEqual([]);
      expect(refused).toBeGreaterThan(0);
      expect(rig.situations.of('api.client_rejected')).toContainEqual({
        reason: 'scope',
        suppressed: 0,
      });
    },
  );

  it('never lets a device through on a route of the owner, in any mode', async () => {
    for (const scope of API_REMOTE_DEVICE_SCOPES) {
      const { booted, headers } = await bootAndPair(scope);
      for (const route of plain.filter((item) => item.scope === 'owner')) {
        expect((await callRoute(booted, headers, route)).status, `${scope} ${route.id}`).toBe(403);
      }
      await rig.stop(booted.api);
    }
  });

  it('answers putConfig with 403 and the scope for the default device, and lets it in with full', async () => {
    const use = await bootAndPair(undefined);
    const denied = await rawCall(`${use.booted.proxy ?? use.booted.local}/v1/config`, {
      method: 'PUT',
      headers: use.headers,
      body: {},
    });
    expect(denied.status).toBe(403);
    expect(denied.json()).toMatchObject({
      error: { code: 'forbidden', details: { scope: 'admin' } },
    });
    await rig.stop(use.booted.api);

    const full = await bootAndPair('full');
    const allowed = await rawCall(`${full.booted.proxy ?? full.booted.local}/v1/config`, {
      method: 'PUT',
      headers: full.headers,
      body: {},
    });
    expect(allowed.status).not.toBe(403);
    expect(allowed.status).not.toBe(401);
  });

  it('keeps /metrics and the schedule fire route for the owner token', async () => {
    const { booted, headers } = await bootAndPair('full');
    booted.api.setMetrics(() => Promise.resolve('# metrics\n'));
    booted.api.setScheduleFire(() => Promise.resolve(0));
    const target = booted.proxy ?? booted.local;
    expect((await rawCall(`${target}/metrics`, { headers })).status).toBe(403);
    expect(
      (await rawCall(`${target}/v1/schedules/fire`, { method: 'POST', headers, body: {} })).status,
    ).toBe(403);
    // The owner token on the loopback still scrapes and fires, as `ot run` does.
    expect((await rawCall(`${booted.local}/metrics`, { headers: bearer(rig.token) })).status).toBe(
      200,
    );
    expect(
      (
        await rawCall(`${booted.local}/v1/schedules/fire`, {
          method: 'POST',
          headers: bearer(rig.token),
          body: {},
        })
      ).status,
    ).toBe(200);
  });
});
