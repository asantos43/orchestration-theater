// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { DaemonDirectory, MemoryDaemonListStore } from '../directory.js';
import type { FetchLike } from '../http.js';
import { PairingError, pairDaemon, redeemPairCode } from './pair.js';

/**
 * The device side of the pairing against a fake `fetch` (Phase 12, P18a). The pinned exchange against a
 * real TLS listener is in `packages/daemon/src/api/remote/vpn.e2e.test.ts`.
 */

const DAEMON = '3f2b8a52-6a9a-4a0e-9c7e-7d3e0f6a1b11';
const TOKEN = 'a'.repeat(64);

interface Seen {
  url: string;
  method: string | undefined;
  headers: Record<string, string>;
  body: unknown;
}

function answering(status: number, body: unknown): { fetch: FetchLike; seen: Seen[] } {
  const seen: Seen[] = [];
  const doFetch: FetchLike = (url, init) => {
    const sent = init as unknown as {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
    };
    seen.push({
      url,
      method: sent.method,
      headers: sent.headers ?? {},
      body: sent.body === undefined ? undefined : (JSON.parse(sent.body) as unknown),
    });
    return Promise.resolve(
      new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
    );
  };
  return { fetch: doFetch, seen };
}

const GOOD = { deviceId: 'dev-1', token: TOKEN, daemonId: DAEMON };

describe('redeemPairCode', () => {
  it('posts the code and the name with no Authorization, and returns what the daemon answered', async () => {
    const { fetch, seen } = answering(200, GOOD);
    const got = await redeemPairCode({
      url: 'https://ot.example.com/',
      code: '123456',
      deviceName: 'Phone',
      fetch,
    });
    expect(got).toEqual(GOOD);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe('https://ot.example.com/v1/pair/redeem');
    expect(seen[0]?.method).toBe('POST');
    expect(seen[0]?.body).toEqual({ code: '123456', name: 'Phone' });
    expect(Object.keys(seen[0]?.headers ?? {}).map((name) => name.toLowerCase())).not.toContain(
      'authorization',
    );
  });

  it.each([
    [401, 'wrong_code'],
    [401, 'expired'],
    [401, 'used'],
    [401, 'too_many_attempts'],
    [409, 'devices_full'],
  ])('says what the daemon refused with (%i %s)', async (status, reason) => {
    const { fetch } = answering(status, {
      error: {
        code: status === 409 ? 'conflict' : 'unauthorized',
        message: 'no',
        details: { reason },
      },
    });
    const failure = await redeemPairCode({
      url: 'https://ot.example.com',
      code: '000000',
      deviceName: 'Phone',
      fetch,
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PairingError);
    expect(failure).toMatchObject({ status, reason });
  });

  it('keeps the status when the refusal has no reason, or is not JSON', async () => {
    const failure = await redeemPairCode({
      url: 'https://ot.example.com',
      code: '000000',
      deviceName: 'Phone',
      fetch: answering(502, '<html>bad gateway</html>').fetch,
    }).catch((error: unknown) => error);
    expect(failure).toMatchObject({ name: 'PairingError', status: 502, reason: undefined });
  });

  it('refuses an answer that is not a pairing, and never hands out a half token', async () => {
    const failure = await redeemPairCode({
      url: 'https://ot.example.com',
      code: '123456',
      deviceName: 'Phone',
      fetch: answering(200, { token: 'short' }).fetch,
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PairingError);
  });

  it('says it was not reached, keeping the cause, when the call fails', async () => {
    const cause = new Error('connection refused');
    const failure = await redeemPairCode({
      url: 'https://ot.example.com',
      code: '123456',
      deviceName: 'Phone',
      fetch: () => Promise.reject(cause),
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PairingError);
    expect((failure as PairingError).status).toBeUndefined();
    expect((failure as PairingError).cause).toBe(cause);
  });

  it('does not put the code or the token in the message of an error', async () => {
    const failure = (await redeemPairCode({
      url: 'https://ot.example.com',
      code: '654321',
      deviceName: 'Phone',
      fetch: answering(401, { error: { details: { reason: 'wrong_code' } } }).fetch,
    }).catch((error: unknown) => error)) as PairingError;
    expect(failure.message).not.toContain('654321');
  });
});

describe('pairDaemon', () => {
  it('saves the daemon in the list with the token of the device', async () => {
    const store = new MemoryDaemonListStore();
    const directory = new DaemonDirectory({ store });
    const entry = await pairDaemon(directory, {
      url: 'https://ot.example.com',
      code: '123456',
      deviceName: 'Phone',
      name: 'Home',
      fetch: answering(200, GOOD).fetch,
    });
    expect(entry).toMatchObject({
      name: 'Home',
      url: 'https://ot.example.com',
      token: TOKEN,
      daemonId: DAEMON,
    });
    expect(entry.fingerprint).toBeUndefined();
    expect(await store.load()).toHaveLength(1);
  });

  it('saves nothing when the pairing fails', async () => {
    const store = new MemoryDaemonListStore();
    const directory = new DaemonDirectory({ store });
    await expect(
      pairDaemon(directory, {
        url: 'https://ot.example.com',
        code: '123456',
        deviceName: 'Phone',
        name: 'Home',
        fetch: answering(401, { error: { details: { reason: 'expired' } } }).fetch,
      }),
    ).rejects.toMatchObject({ reason: 'expired' });
    expect(await store.load()).toEqual([]);
  });
});
