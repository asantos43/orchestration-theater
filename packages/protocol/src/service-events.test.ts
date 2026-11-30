// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { DAEMON_NOTICE_KINDS } from './notice-events.js';
import { ELEVATION_FAILURE_REASONS, ELEVATION_METHODS } from './service-events.js';
import { validateEventPayload } from './events.js';

describe('the events of the service without a login (Phase 10b, P2)', () => {
  const requested = { platform: 'linux', method: 'pkexec', purpose: 'linger' } as const;
  const failed = { ...requested, reason: 'denied', detail: 'Request dismissed' } as const;

  it('accepts service.elevation_requested for every method', () => {
    expect(validateEventPayload('service.elevation_requested', 1, requested)).toEqual(requested);
    for (const method of ELEVATION_METHODS) {
      const payload = { ...requested, method };
      expect(validateEventPayload('service.elevation_requested', 1, payload)).toEqual(payload);
    }
  });

  it('refuses a request with an unknown system, method or purpose, or an extra field', () => {
    for (const bad of [
      { ...requested, platform: 'freebsd' },
      { ...requested, method: 'doas' },
      { ...requested, purpose: 'anything' },
      { ...requested, command: 'sudo ot service install' },
    ]) {
      expect(() => validateEventPayload('service.elevation_requested', 1, bad)).toThrow();
    }
  });

  it('accepts service.elevation_failed for every reason, with or without the detail', () => {
    expect(validateEventPayload('service.elevation_failed', 1, failed)).toEqual(failed);
    for (const reason of ELEVATION_FAILURE_REASONS) {
      const payload = { ...requested, reason };
      expect(validateEventPayload('service.elevation_failed', 1, payload)).toEqual(payload);
    }
  });

  it('refuses a failure with no reason, an empty or long detail, or an unknown reason', () => {
    expect(() => validateEventPayload('service.elevation_failed', 1, requested)).toThrow();
    expect(() =>
      validateEventPayload('service.elevation_failed', 1, { ...failed, detail: '' }),
    ).toThrow();
    expect(() =>
      validateEventPayload('service.elevation_failed', 1, { ...failed, detail: 'x'.repeat(513) }),
    ).toThrow();
    expect(() =>
      validateEventPayload('service.elevation_failed', 1, { ...failed, reason: 'nope' }),
    ).toThrow();
  });

  it('daemon.notice: no_session is a kind', () => {
    expect(DAEMON_NOTICE_KINDS).toContain('no_session');
    const notice = { kind: 'no_session', subject: 'linux', detail: 'no XDG_SESSION_ID' };
    expect(validateEventPayload('daemon.notice', 1, notice)).toEqual(notice);
  });
});
