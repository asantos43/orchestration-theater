// SPDX-License-Identifier: MPL-2.0
import type { ProfileRef } from '@otheater/core';
import { FakeClock } from '@otheater/core/testing';
import { describe, expect, it } from 'vitest';
import { createQuotaGate, OPEN_QUOTA_GATE, type QuotaGateSource } from './quota-gate.js';

const NOW = Date.parse('2026-05-10T12:00:00Z');
const HOUR = 3_600_000;

interface Fake {
  state: 'ok' | 'exhausted' | 'unknown';
  untilReset: number | null;
  resets?: (number | null)[];
  fails?: boolean;
}

function gateOf(profiles: Record<string, Fake>, listFails = false) {
  const refs = Object.keys(profiles).map((id) => ({ id }) as unknown as ProfileRef);
  const source: QuotaGateSource = {
    statusOf: (ref) => {
      const fake = profiles[(ref as unknown as { id: string }).id];
      if (fake === undefined || fake.fails === true) return Promise.reject(new Error('no source'));
      return Promise.resolve({
        state: fake.state,
        untilReset: fake.untilReset,
        windows: (fake.resets ?? []).map((resetsAt) => ({ resetsAt })),
      } as never);
    },
  };
  return createQuotaGate({
    profiles: () => (listFails ? Promise.reject(new Error('store')) : Promise.resolve(refs)),
    quota: source,
    clock: new FakeClock(NOW),
  });
}

describe('the quota gate', () => {
  it('the open gate never blocks', async () => {
    expect(await OPEN_QUOTA_GATE.status()).toEqual({ exhausted: false, resetsAt: null });
    expect(await OPEN_QUOTA_GATE.nextReset?.()).toBeNull();
  });

  it('is open with no tracked subscription', async () => {
    expect(await gateOf({}).status()).toEqual({ exhausted: false, resetsAt: null });
  });

  it('is open while any profile still has room', async () => {
    const gate = gateOf({
      a: { state: 'exhausted', untilReset: NOW + HOUR },
      b: { state: 'ok', untilReset: null },
    });
    expect(await gate.status()).toEqual({ exhausted: false, resetsAt: null });
  });

  it('is open on a profile with an unknown state', async () => {
    const gate = gateOf({ a: { state: 'unknown', untilReset: null } });
    expect((await gate.status()).exhausted).toBe(false);
  });

  it('holds when every profile is exhausted and gives the earliest reset', async () => {
    const gate = gateOf({
      a: { state: 'exhausted', untilReset: NOW + 3 * HOUR },
      b: { state: 'exhausted', untilReset: NOW + HOUR },
    });
    expect(await gate.status()).toEqual({ exhausted: true, resetsAt: NOW + HOUR });
  });

  it('holds with no date when no source says when the quota comes back', async () => {
    const gate = gateOf({ a: { state: 'exhausted', untilReset: null } });
    expect(await gate.status()).toEqual({ exhausted: true, resetsAt: null });
  });

  it('does not block on a source that fails or a list that cannot be read', async () => {
    const broken = gateOf({
      a: { state: 'exhausted', untilReset: NOW + HOUR },
      b: { state: 'exhausted', untilReset: null, fails: true },
    });
    expect((await broken.status()).exhausted).toBe(false);
    expect(await gateOf({}, true).status()).toEqual({ exhausted: false, resetsAt: null });
  });

  it('nextReset is the earliest window reset still ahead', async () => {
    const gate = gateOf({
      a: { state: 'ok', untilReset: null, resets: [NOW - HOUR, NOW + 5 * HOUR] },
      b: { state: 'ok', untilReset: null, resets: [NOW + 2 * HOUR, null] },
      c: { state: 'ok', untilReset: null, fails: true },
    });
    expect(await gate.nextReset?.()).toBe(NOW + 2 * HOUR);
  });

  it('nextReset is null when no window is ahead or the list cannot be read', async () => {
    const past = gateOf({ a: { state: 'ok', untilReset: null, resets: [NOW - 1] } });
    expect(await past.nextReset?.()).toBeNull();
    expect(await gateOf({}, true).nextReset?.()).toBeNull();
  });
});
