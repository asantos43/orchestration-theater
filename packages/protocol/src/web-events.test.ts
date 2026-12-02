// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { validateEventPayload } from './events.js';
import { WEB_SESSION_END_REASONS, WEB_SESSION_REJECT_REASONS } from './web-events.js';

describe('web.session.opened', () => {
  it('takes the life of the cookie and the sessions that are open', () => {
    const payload = { ttlMs: 28_800_000, active: 1 };
    expect(validateEventPayload('web.session.opened', 1, payload)).toEqual(payload);
  });

  it('refuses a payload that carries a cookie, a code or an extra field', () => {
    expect(() =>
      validateEventPayload('web.session.opened', 1, { ttlMs: 1, active: 1, cookie: 'x' }),
    ).toThrow();
    expect(() => validateEventPayload('web.session.opened', 1, { ttlMs: 0, active: 1 })).toThrow();
    expect(() => validateEventPayload('web.session.opened', 1, { ttlMs: 1, active: 0 })).toThrow();
  });
});

describe('web.session.closed', () => {
  it('accepts every reason', () => {
    for (const reason of WEB_SESSION_END_REASONS) {
      const payload = { reason, count: 2 };
      expect(validateEventPayload('web.session.closed', 1, payload)).toEqual(payload);
    }
  });

  it('refuses an unknown reason and a count of zero', () => {
    expect(() =>
      validateEventPayload('web.session.closed', 1, { reason: 'x', count: 1 }),
    ).toThrow();
    expect(() =>
      validateEventPayload('web.session.closed', 1, { reason: 'logout', count: 0 }),
    ).toThrow();
  });
});

describe('web.session.rejected', () => {
  it('accepts the reasons of the refusals, with the count of the ones not told', () => {
    for (const reason of WEB_SESSION_REJECT_REASONS) {
      const payload = { reason, suppressed: 0 };
      expect(validateEventPayload('web.session.rejected', 1, payload)).toEqual(payload);
    }
    expect([...WEB_SESSION_REJECT_REASONS]).toEqual(
      expect.arrayContaining(['code_expired', 'code_reused', 'bad_origin']),
    );
  });

  it('refuses an unknown reason and a negative count', () => {
    expect(() =>
      validateEventPayload('web.session.rejected', 1, { reason: 'x', suppressed: 0 }),
    ).toThrow();
    expect(() =>
      validateEventPayload('web.session.rejected', 1, { reason: 'bad_origin', suppressed: -1 }),
    ).toThrow();
  });
});

describe('daemon.notice: web_dist_missing', () => {
  it('is a kind of the notice (Phase 12, P4, [proposta])', () => {
    const notice = {
      kind: 'web_dist_missing',
      subject: 'web.dist_dir',
      detail: 'no index.html in the folder of the web interface',
    };
    expect(validateEventPayload('daemon.notice', 1, notice)).toEqual(notice);
  });
});
