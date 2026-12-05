// SPDX-License-Identifier: MPL-2.0
import { EXTENSION_TICKET_TTL_MS } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import { ChallengePasses, challengeProof } from './challenge.js';

const KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
const NONCE = 'A'.repeat(43);

describe('challengeProof', () => {
  it('is the HMAC-SHA256 of the key over nonce then daemon id, in 64 hex characters', () => {
    const proof = challengeProof(KEY, NONCE, 'daemon-1');
    expect(proof).toMatch(/^[0-9a-f]{64}$/);
    expect(challengeProof(KEY, NONCE, 'daemon-1')).toBe(proof);
  });

  it('changes with the key, the nonce and the daemon id', () => {
    const proof = challengeProof(KEY, NONCE, 'daemon-1');
    expect(challengeProof('ff'.repeat(32), NONCE, 'daemon-1')).not.toBe(proof);
    expect(challengeProof(KEY, 'B'.repeat(43), 'daemon-1')).not.toBe(proof);
    expect(challengeProof(KEY, NONCE, 'daemon-2')).not.toBe(proof);
  });
});

describe('ChallengePasses', () => {
  const clock = { at: 1_000 };
  const passes = () => new ChallengePasses(() => clock.at);

  it('lets a device through once after its proof', () => {
    const list = passes();
    list.mark('dev-1');
    expect(list.take('dev-1')).toBe(true);
    expect(list.take('dev-1')).toBe(false);
    expect(list.take('dev-2')).toBe(false);
  });

  it('forgets a proof after the life of a ticket', () => {
    const list = passes();
    list.mark('dev-1');
    clock.at += EXTENSION_TICKET_TTL_MS;
    expect(list.take('dev-1')).toBe(false);
    clock.at -= EXTENSION_TICKET_TTL_MS;
  });

  it('drops the expired ones when a new proof arrives, and clear drops them all', () => {
    const list = passes();
    list.mark('dev-1');
    clock.at += EXTENSION_TICKET_TTL_MS + 1;
    list.mark('dev-2');
    expect(list.size).toBe(1);
    list.clear();
    expect(list.size).toBe(0);
    clock.at -= EXTENSION_TICKET_TTL_MS + 1;
  });
});
