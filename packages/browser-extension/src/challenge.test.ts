// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { checkProof, makeNonce } from './challenge.js';

const KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
const DAEMON_ID = 'daemon-1';

function hexOf(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function hmacOf(keyHex: string, data: string): Promise<string> {
  const raw = new Uint8Array(keyHex.length / 2);
  for (let index = 0; index < raw.length; index += 1) {
    raw[index] = Number.parseInt(keyHex.slice(index * 2, index * 2 + 2), 16);
  }
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return hexOf(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
}

describe('makeNonce', () => {
  it('is 43 characters of base64url, and new every time', () => {
    const first = makeNonce();
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(makeNonce()).not.toBe(first);
  });
});

describe('checkProof', () => {
  it('accepts the id and the HMAC of the key over nonce then id', async () => {
    const nonce = makeNonce();
    const hmac = await hmacOf(KEY, `${nonce}${DAEMON_ID}`);
    await expect(checkProof(KEY, DAEMON_ID, nonce, { daemonId: DAEMON_ID, hmac })).resolves.toBe(
      true,
    );
  });

  it('refuses an HMAC made with another key, for another nonce, or for another id', async () => {
    const nonce = makeNonce();
    const good = await hmacOf(KEY, `${nonce}${DAEMON_ID}`);
    const wrongKey = await hmacOf('ff'.repeat(32), `${nonce}${DAEMON_ID}`);
    const wrongNonce = await hmacOf(KEY, `${makeNonce()}${DAEMON_ID}`);
    const wrongId = await hmacOf(KEY, `${nonce}daemon-2`);
    for (const hmac of [wrongKey, wrongNonce, wrongId]) {
      expect(hmac).not.toBe(good);
      await expect(checkProof(KEY, DAEMON_ID, nonce, { daemonId: DAEMON_ID, hmac })).resolves.toBe(
        false,
      );
    }
  });

  it('refuses a daemon id that is not the one kept, even with the HMAC made for it', async () => {
    const nonce = makeNonce();
    const hmac = await hmacOf(KEY, `${nonce}daemon-2`);
    await expect(checkProof(KEY, DAEMON_ID, nonce, { daemonId: 'daemon-2', hmac })).resolves.toBe(
      false,
    );
  });

  it('refuses an answer that is not a proof, and a key that is not a key', async () => {
    const nonce = makeNonce();
    const hmac = await hmacOf(KEY, `${nonce}${DAEMON_ID}`);
    const answers: unknown[] = [
      undefined,
      null,
      'text',
      42,
      {},
      { daemonId: DAEMON_ID },
      { daemonId: DAEMON_ID, hmac: 42 },
      { daemonId: DAEMON_ID, hmac: 'zz' },
      { daemonId: DAEMON_ID, hmac: hmac.slice(2) },
      { daemonId: DAEMON_ID, hmac: hmac.toUpperCase() },
      { daemonId: DAEMON_ID, hmac: `${hmac}00` },
    ];
    for (const answer of answers) {
      await expect(checkProof(KEY, DAEMON_ID, nonce, answer), JSON.stringify(answer)).resolves.toBe(
        false,
      );
    }
    for (const badKey of ['', 'zz', KEY.slice(2), `${KEY}00`]) {
      await expect(
        checkProof(badKey, DAEMON_ID, nonce, { daemonId: DAEMON_ID, hmac }),
      ).resolves.toBe(false);
    }
  });
});
