// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { DAEMON_NOTICE_KINDS } from './notice-events.js';
import {
  ELEVATION_FAILURE_REASONS,
  ELEVATION_METHODS,
  ELEVATION_PURPOSES,
  SCM_ACTIONS,
  SCM_FAILURE_REASONS,
  SCM_FALLBACK_REASONS,
  SCM_HOST_EVENT_KINDS,
  SCM_START_MODES,
  SCM_WARNING_WHAT,
} from './service-events.js';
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

  it('daemon.notice: every scm_* is a kind', () => {
    for (const kind of [
      'scm_password_changed',
      'scm_fallback',
      'scm_warning',
      'scm_failed',
      'scm_daemon_exited',
      'scm_stop_forced',
      'scm_stop_request_failed',
      'scm_spawn_failed',
    ]) {
      expect(DAEMON_NOTICE_KINDS).toContain(kind);
    }
  });
});

describe('the events of the real Windows service (Phase 12, P23c)', () => {
  it('has the purpose that changes the password the SCM keeps', () => {
    expect(ELEVATION_PURPOSES).toContain('service_password');
    const payload = { platform: 'windows', method: 'uac', purpose: 'service_password' };
    expect(validateEventPayload('service.elevation_requested', 1, payload)).toEqual(payload);
  });

  it('accepts service.scm_installed for every start mode and restart mode', () => {
    for (const start of SCM_START_MODES) {
      for (const restart of ['on_failure', 'always', 'never']) {
        const payload = { restart, start };
        expect(validateEventPayload('service.scm_installed', 1, payload)).toEqual(payload);
      }
    }
    expect(() =>
      validateEventPayload('service.scm_installed', 1, { restart: 'sometimes', start: 'delayed' }),
    ).toThrow();
    expect(() => validateEventPayload('service.scm_installed', 1, { restart: 'never' })).toThrow();
  });

  it('accepts service.scm_uninstalled with a flag only', () => {
    expect(validateEventPayload('service.scm_uninstalled', 1, { wasInstalled: false })).toEqual({
      wasInstalled: false,
    });
    expect(() => validateEventPayload('service.scm_uninstalled', 1, {})).toThrow();
  });

  it('service.scm_password_changed carries nothing (no password, no account)', () => {
    expect(validateEventPayload('service.scm_password_changed', 1, {})).toEqual({});
    for (const extra of [{ password: 'x' }, { account: 'someone' }, { source: 'env' }]) {
      expect(() => validateEventPayload('service.scm_password_changed', 1, extra)).toThrow();
    }
  });

  it('accepts service.scm_fallback for every reason and only to the task', () => {
    for (const reason of SCM_FALLBACK_REASONS) {
      const payload = { reason, to: 'task' };
      expect(validateEventPayload('service.scm_fallback', 1, payload)).toEqual(payload);
    }
    expect(() =>
      validateEventPayload('service.scm_fallback', 1, { reason: 'no_host', to: 'scm' }),
    ).toThrow();
  });

  it('accepts service.scm_warning for every part, with or without the Windows code', () => {
    for (const what of SCM_WARNING_WHAT) {
      expect(validateEventPayload('service.scm_warning', 1, { what })).toEqual({ what });
      expect(validateEventPayload('service.scm_warning', 1, { what, win32: 5 })).toEqual({
        what,
        win32: 5,
      });
    }
    expect(() =>
      validateEventPayload('service.scm_warning', 1, { what: 'logon_right', win32: -1 }),
    ).toThrow();
    expect(() => validateEventPayload('service.scm_warning', 1, { what: 'other' })).toThrow();
  });

  it('accepts service.scm_failed for every verb and reason', () => {
    for (const action of SCM_ACTIONS) {
      for (const reason of SCM_FAILURE_REASONS) {
        const payload = { action, reason };
        expect(validateEventPayload('service.scm_failed', 1, payload)).toEqual(payload);
      }
    }
    const withCode = { action: 'install', reason: 'logon_failed', win32: 1069 };
    expect(validateEventPayload('service.scm_failed', 1, withCode)).toEqual(withCode);
    expect(() =>
      validateEventPayload('service.scm_failed', 1, { action: 'install', reason: 'denied' }),
    ).toThrow();
    expect(() =>
      validateEventPayload('service.scm_failed', 1, {
        action: 'install',
        reason: 'host_failed',
        detail: 'x',
      }),
    ).toThrow();
  });

  it('accepts service.scm_host_event for every kind; the detail is optional and bounded', () => {
    for (const kind of SCM_HOST_EVENT_KINDS) {
      const payload = { kind, atMs: 1_700_000_000_000 };
      expect(validateEventPayload('service.scm_host_event', 1, payload)).toEqual(payload);
    }
    const base = { kind: 'daemon_exited', atMs: 1 };
    expect(validateEventPayload('service.scm_host_event', 1, { ...base, detail: 'ended' })).toEqual(
      { ...base, detail: 'ended' },
    );
    for (const bad of [
      { ...base, detail: '' },
      { ...base, detail: 'x'.repeat(513) },
      { ...base, atMs: -1 },
      { kind: 'other', atMs: 1 },
    ]) {
      expect(() => validateEventPayload('service.scm_host_event', 1, bad)).toThrow();
    }
  });
});
