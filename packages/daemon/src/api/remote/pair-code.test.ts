// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { PairCodes } from './pair-code.js';

function make(overrides: { ttlMs?: number; maxAttempts?: number; random?: () => number } = {}) {
  const clock = { at: 1_000_000 };
  const codes = new PairCodes({
    ttlMs: overrides.ttlMs ?? 120_000,
    maxAttempts: overrides.maxAttempts ?? 5,
    now: () => clock.at,
    ...(overrides.random === undefined ? {} : { random: overrides.random }),
  });
  return { clock, codes };
}

describe('PairCodes', () => {
  it('issues six digits, padded', () => {
    expect(make({ random: () => 42 }).codes.issue()).toBe('000042');
    expect(make().codes.issue()).toMatch(/^\d{6}$/);
  });

  it('takes the right code once', () => {
    const { codes } = make();
    const code = codes.issue();
    expect(codes.redeem(code)).toEqual({ ok: true });
    expect(codes.redeem(code)).toEqual({ ok: false, reason: 'used' });
  });

  it('says wrong_code when nothing was issued, and for other digits after the code is used', () => {
    const { codes } = make({ random: () => 123456 });
    expect(codes.redeem('123456')).toEqual({ ok: false, reason: 'wrong_code' });
    codes.issue();
    codes.redeem('123456');
    expect(codes.redeem('000000')).toEqual({ ok: false, reason: 'wrong_code' });
  });

  it('expires: the right digits after the life say expired, other digits wrong_code', () => {
    const { clock, codes } = make({ ttlMs: 60_000 });
    const code = codes.issue();
    clock.at += 60_000;
    expect(codes.redeem(code)).toEqual({ ok: false, reason: 'expired' });
    expect(codes.redeem('999999')).toEqual({ ok: false, reason: 'wrong_code' });
  });

  it('a code is still good one millisecond before the end of its life', () => {
    const { clock, codes } = make({ ttlMs: 60_000 });
    const code = codes.issue();
    clock.at += 59_999;
    expect(codes.redeem(code)).toEqual({ ok: true });
  });

  it('burns the code at the Nth wrong try, and the right digits no longer work', () => {
    const { codes } = make({ maxAttempts: 3, random: () => 111111 });
    const code = codes.issue();
    expect(codes.redeem('000001')).toEqual({ ok: false, reason: 'wrong_code' });
    expect(codes.redeem('000002')).toEqual({ ok: false, reason: 'wrong_code' });
    expect(codes.redeem('000003')).toEqual({ ok: false, reason: 'too_many_attempts' });
    expect(codes.redeem(code)).toEqual({ ok: false, reason: 'wrong_code' });
  });

  it('a new code replaces the open one and resets the count', () => {
    let next = 100000;
    const { codes } = make({ maxAttempts: 2, random: () => next++ });
    const first = codes.issue();
    codes.redeem('000000');
    const second = codes.issue();
    expect(codes.redeem(first)).toEqual({ ok: false, reason: 'wrong_code' });
    expect(codes.redeem(second)).toEqual({ ok: true });
  });

  it('canComplete can refuse a right code without spending it', () => {
    const { codes } = make();
    const code = codes.issue();
    expect(codes.redeem(code, () => 'devices_full')).toEqual({ ok: false, reason: 'devices_full' });
    expect(codes.redeem(code)).toEqual({ ok: true });
  });

  it('exposes the life', () => {
    expect(make({ ttlMs: 5000 }).codes.ttlMs).toBe(5000);
  });
});
