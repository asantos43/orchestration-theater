// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  FINGERPRINT_MISMATCH,
  PIN_NOT_APPLICABLE,
  normalizePin,
  pinnedFetch,
} from './pinned-fetch.js';

/**
 * The pure parts of the pinned `fetch` (Phase 12, P18a). The part that needs a TLS server (the
 * handshake, the match, the mismatch that sends nothing) runs against the real daemon listener in
 * `packages/daemon/src/api/remote/vpn.e2e.test.ts`: the client cannot make a certificate by itself.
 */

const HEX = 'ab'.repeat(32);

describe('normalizePin', () => {
  it('takes the forms a person copies a fingerprint in', () => {
    const colons = HEX.toUpperCase().replace(/(..)(?=.)/g, '$1:');
    expect(normalizePin(HEX)).toBe(HEX);
    expect(normalizePin(colons)).toBe(HEX);
    expect(normalizePin(`sha256:${HEX}`)).toBe(HEX);
    expect(normalizePin(`SHA-256 ${colons}`)).toBe(HEX);
    expect(normalizePin(`  ${HEX}\n`)).toBe(HEX);
  });

  it.each([
    ['empty', ''],
    ['too short', 'ab'.repeat(31)],
    ['too long', 'ab'.repeat(33)],
    ['not hex', 'zz'.repeat(32)],
    ['a SHA-1', 'ab'.repeat(20)],
  ])('is undefined for %s', (_name, text) => {
    expect(normalizePin(text)).toBeUndefined();
  });
});

describe('pinnedFetch', () => {
  it('refuses an address that is not https, before any connection', async () => {
    const doFetch = pinnedFetch(HEX);
    await expect(doFetch('http://127.0.0.1:9/v1/status', {})).rejects.toMatchObject({
      name: 'PinnedFetchError',
      code: PIN_NOT_APPLICABLE,
    });
  });

  it('refuses a pin that is not a SHA-256, so it never falls back to trusting anything', async () => {
    const doFetch = pinnedFetch('not-a-fingerprint');
    await expect(doFetch('https://127.0.0.1:9/v1/status', {})).rejects.toMatchObject({
      code: PIN_NOT_APPLICABLE,
    });
  });

  it('refuses a body it cannot send as bytes', async () => {
    const doFetch = pinnedFetch(HEX);
    await expect(
      doFetch('https://127.0.0.1:9/x', { method: 'POST', body: new FormData() }),
    ).rejects.toBeInstanceOf(TypeError);
  });

  it('has the mismatch code the callers test for', () => {
    expect(FINGERPRINT_MISMATCH).toBe('OT_TLS_FINGERPRINT_MISMATCH');
  });
});
