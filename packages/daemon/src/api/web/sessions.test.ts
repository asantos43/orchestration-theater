// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSessions } from './sessions.js';

function make(overrides: { ttlMs?: number; codeTtlMs?: number; max?: number } = {}) {
  let clock = 1_000_000;
  let counter = 0;
  const ended: { reason: string; count: number }[] = [];
  const sessions = new WebSessions({
    ttlMs: overrides.ttlMs ?? 60_000,
    codeTtlMs: overrides.codeTtlMs ?? 10_000,
    max: overrides.max ?? 8,
    now: () => clock,
    // A counter in place of the random source: every secret is different and the test can read them.
    random: () => {
      counter += 1;
      return Buffer.from(String(counter).padStart(32, 'x'));
    },
    onEnded: (reason, count) => ended.push({ reason, count }),
  });
  return {
    sessions,
    ended,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe('WebSessions: the one-use code', () => {
  it('is good once: the second try is `code_reused`', () => {
    const { sessions } = make();
    const code = sessions.issueCode();
    const first = sessions.redeem(code);
    expect(first.ok).toBe(true);
    expect(sessions.redeem(code)).toEqual({ ok: false, reason: 'code_reused' });
  });

  it('is `code_expired` after `code_ttl`, and spent by the try', () => {
    const { sessions, advance } = make({ codeTtlMs: 5000 });
    const code = sessions.issueCode();
    advance(5000);
    expect(sessions.redeem(code)).toEqual({ ok: false, reason: 'code_expired' });
    expect(sessions.redeem(code)).toEqual({ ok: false, reason: 'code_reused' });
  });

  it('is `code_unknown` when the daemon never issued it, and once it has forgotten it', () => {
    const { sessions, advance } = make({ codeTtlMs: 1000 });
    expect(sessions.redeem('never-issued-never-issued')).toEqual({
      ok: false,
      reason: 'code_unknown',
    });
    const code = sessions.issueCode();
    advance(1000 + 10 * 60_000);
    expect(sessions.redeem(code)).toEqual({ ok: false, reason: 'code_unknown' });
  });

  it('is never stored as it is: a session needs the cookie, not the code', () => {
    const { sessions } = make();
    const code = sessions.issueCode();
    sessions.redeem(code);
    expect(sessions.valid(code)).toBe(false);
  });
});

describe('WebSessions: the session', () => {
  it('is valid until `ttl`, then it ends as `expired` and says so once', () => {
    const { sessions, ended, advance } = make({ ttlMs: 30_000 });
    const result = sessions.redeem(sessions.issueCode());
    if (!result.ok) throw new Error('the code must be good');
    expect(result).toMatchObject({ ttlMs: 30_000, active: 1 });
    advance(29_999);
    expect(sessions.valid(result.cookie)).toBe(true);
    advance(1);
    expect(sessions.valid(result.cookie)).toBe(false);
    expect(sessions.valid(result.cookie)).toBe(false);
    expect(ended).toEqual([{ reason: 'expired', count: 1 }]);
    expect(sessions.active).toBe(0);
  });

  it('ends on `end`, once, and the cookie is no good afterwards', () => {
    const { sessions, ended } = make();
    const result = sessions.redeem(sessions.issueCode());
    if (!result.ok) throw new Error('the code must be good');
    expect(sessions.end(result.cookie)).toBe(true);
    expect(sessions.end(result.cookie)).toBe(false);
    expect(sessions.valid(result.cookie)).toBe(false);
    expect(ended).toEqual([{ reason: 'logout', count: 1 }]);
  });

  it('ends all of them, with the reason, and says nothing when there were none', () => {
    const { sessions, ended } = make();
    const cookies: string[] = [];
    for (let at = 0; at < 3; at += 1) {
      const result = sessions.redeem(sessions.issueCode());
      if (result.ok) cookies.push(result.cookie);
    }
    expect(sessions.endAll('rotated')).toBe(3);
    expect(cookies.some((cookie) => sessions.valid(cookie))).toBe(false);
    expect(sessions.endAll('rotated')).toBe(0);
    expect(ended).toEqual([{ reason: 'rotated', count: 3 }]);
  });

  it('lets the oldest go when `max` would be passed', () => {
    const { sessions, ended } = make({ max: 2 });
    const cookies: string[] = [];
    for (let at = 0; at < 3; at += 1) {
      const result = sessions.redeem(sessions.issueCode());
      if (result.ok) cookies.push(result.cookie);
    }
    expect(cookies.map((cookie) => sessions.valid(cookie))).toEqual([false, true, true]);
    expect(ended).toEqual([{ reason: 'replaced', count: 1 }]);
  });

  it('does not take a cookie that was never issued', () => {
    const { sessions } = make();
    expect(sessions.valid('nothing')).toBe(false);
    expect(sessions.end('nothing')).toBe(false);
  });
});

describe('WebSessions: the signal of the session', () => {
  const signalOf = (sessions: WebSessions, cookie: string): AbortSignal => {
    const signal = sessions.signalOf(cookie);
    if (signal === undefined) throw new Error('the session must be open');
    return signal;
  };
  const open = (sessions: WebSessions): string => {
    const result = sessions.redeem(sessions.issueCode());
    if (!result.ok) throw new Error('the code must be good');
    return result.cookie;
  };

  it('is open while the session lives and is the same signal at every look', () => {
    const { sessions } = make();
    const cookie = open(sessions);
    const signal = signalOf(sessions, cookie);
    expect(signal.aborted).toBe(false);
    expect(signalOf(sessions, cookie)).toBe(signal);
    expect(sessions.signalOf('nothing')).toBeUndefined();
  });

  it('aborts with `logout` when the session ends, and leaves the others alone', () => {
    const { sessions } = make();
    const mine = open(sessions);
    const other = open(sessions);
    const signal = signalOf(sessions, mine);
    sessions.end(mine);
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe('logout');
    expect(signalOf(sessions, other).aborted).toBe(false);
    expect(sessions.signalOf(mine)).toBeUndefined();
  });

  it('aborts with `expired` when the ttl passes', () => {
    const { sessions, advance } = make({ ttlMs: 1000 });
    const cookie = open(sessions);
    const signal = signalOf(sessions, cookie);
    advance(1000);
    expect(sessions.signalOf(cookie)).toBeUndefined();
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe('expired');
  });

  it('aborts with `replaced` for the oldest session when `max` is passed', () => {
    const { sessions } = make({ max: 1 });
    const first = open(sessions);
    const signal = signalOf(sessions, first);
    const second = open(sessions);
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe('replaced');
    expect(signalOf(sessions, second).aborted).toBe(false);
  });

  it('aborts every one with the reason of `endAll`', () => {
    const { sessions } = make();
    const signals = [open(sessions), open(sessions)].map((cookie) => signalOf(sessions, cookie));
    sessions.endAll('rotated');
    expect(signals.map((signal) => signal.reason as unknown)).toEqual(['rotated', 'rotated']);
  });
});

describe('WebSessions: the timer of the expiry', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function timed(ttlMs: number, max = 8) {
    vi.useFakeTimers();
    const ended: { reason: string; count: number }[] = [];
    const sessions = new WebSessions({
      ttlMs,
      codeTtlMs: 10_000,
      max,
      now: () => Date.now(),
      onEnded: (reason, count) => ended.push({ reason, count }),
    });
    const cookie = (): string => {
      const result = sessions.redeem(sessions.issueCode());
      if (!result.ok) throw new Error('the code must be good');
      return result.cookie;
    };
    return { sessions, ended, cookie };
  }

  it('ends the session at the time, with nobody looking, and says so', () => {
    const { sessions, ended, cookie } = timed(1000);
    const signal = sessions.signalOf(cookie());
    if (signal === undefined) throw new Error('the session must be open');
    vi.advanceTimersByTime(999);
    expect(signal.aborted).toBe(false);
    vi.advanceTimersByTime(2);
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe('expired');
    expect(ended).toEqual([{ reason: 'expired', count: 1 }]);
  });

  it('arms the next session after the first one, and stops when none is left', () => {
    const { sessions, ended, cookie } = timed(1000);
    cookie();
    vi.advanceTimersByTime(600);
    const later = sessions.signalOf(cookie());
    vi.advanceTimersByTime(500);
    expect(ended).toEqual([{ reason: 'expired', count: 1 }]);
    expect(later?.aborted).toBe(false);
    vi.advanceTimersByTime(600);
    expect(later?.aborted).toBe(true);
    expect(ended).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves no timer behind after a logout or a replacement', () => {
    const { sessions, cookie } = timed(60_000, 1);
    const first = cookie();
    expect(vi.getTimerCount()).toBe(1);
    const second = cookie();
    expect(vi.getTimerCount()).toBe(1);
    expect(sessions.signalOf(first)).toBeUndefined();
    sessions.end(second);
    expect(vi.getTimerCount()).toBe(0);
  });
});
