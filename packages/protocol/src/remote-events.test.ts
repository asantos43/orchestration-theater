// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { validateEventPayload } from './events.js';
import {
  API_PAIR_REJECT_REASONS,
  API_PAIR_THROTTLE_SURFACES,
  API_REMOTE_DEGRADED_REASONS,
  API_TLS_GENERATED_REASONS,
} from './remote-events.js';

const FINGERPRINT = 'ab'.repeat(32);

describe('api.remote.started', () => {
  it('says the mode, the address and the fingerprint of a vpn start', () => {
    const payload = {
      mode: 'vpn',
      address: '100.64.0.7:7443',
      interface: 'tailscale0',
      fingerprint: FINGERPRINT,
    };
    expect(validateEventPayload('api.remote.started', 1, payload)).toEqual(payload);
  });

  it('takes null for the interface and the fingerprint of a proxy start', () => {
    const payload = {
      mode: 'proxy',
      address: 'ot.example.com',
      interface: null,
      fingerprint: null,
    };
    expect(validateEventPayload('api.remote.started', 1, payload)).toEqual(payload);
  });

  it('may carry the loopback port of the dedicated listener of the proxy (P21a)', () => {
    const payload = {
      mode: 'proxy',
      address: 'ot.example.com',
      interface: null,
      fingerprint: null,
      proxyPort: 7444,
    };
    expect(validateEventPayload('api.remote.started', 1, payload)).toEqual(payload);
    expect(() =>
      validateEventPayload('api.remote.started', 1, { ...payload, proxyPort: 0 }),
    ).toThrow();
  });

  it('refuses a mode that opens nothing, a fingerprint that is not hex and extra fields', () => {
    const base = { mode: 'vpn', address: 'a:1', interface: null, fingerprint: null };
    expect(() => validateEventPayload('api.remote.started', 1, { ...base, mode: 'off' })).toThrow();
    expect(() =>
      validateEventPayload('api.remote.started', 1, { ...base, fingerprint: 'AB:CD' }),
    ).toThrow();
    expect(() =>
      validateEventPayload('api.remote.started', 1, { ...base, token: 'secret' }),
    ).toThrow();
  });
});

describe('api.remote.degraded', () => {
  it('accepts every reason', () => {
    for (const reason of API_REMOTE_DEGRADED_REASONS) {
      const payload = { mode: 'vpn', reason };
      expect(validateEventPayload('api.remote.degraded', 1, payload)).toEqual(payload);
    }
  });

  it('refuses an unknown reason', () => {
    expect(() =>
      validateEventPayload('api.remote.degraded', 1, { mode: 'vpn', reason: 'x' }),
    ).toThrow();
  });
});

describe('api.tls.generated', () => {
  it('takes the reason, the fingerprint and the end of the validity', () => {
    for (const reason of API_TLS_GENERATED_REASONS) {
      const payload = { reason, fingerprint: FINGERPRINT, notAfter: 1_900_000_000_000 };
      expect(validateEventPayload('api.tls.generated', 1, payload)).toEqual(payload);
    }
  });

  it('refuses a payload that carries the key', () => {
    expect(() =>
      validateEventPayload('api.tls.generated', 1, {
        reason: 'first',
        fingerprint: FINGERPRINT,
        notAfter: 1,
        key: 'x',
      }),
    ).toThrow();
  });
});

describe('the pairing events', () => {
  it('api.pair.issued takes the life of the code and nothing else', () => {
    expect(validateEventPayload('api.pair.issued', 1, { ttlMs: 120_000 })).toEqual({
      ttlMs: 120_000,
    });
    expect(() =>
      validateEventPayload('api.pair.issued', 1, { ttlMs: 1, code: '123456' }),
    ).toThrow();
  });

  it('api.pair.completed takes the device and how many there are', () => {
    const payload = { deviceId: 'dev-1', devices: 1 };
    expect(validateEventPayload('api.pair.completed', 1, payload)).toEqual(payload);
    expect(() =>
      validateEventPayload('api.pair.completed', 1, { ...payload, token: 'x' }),
    ).toThrow();
    expect(() =>
      validateEventPayload('api.pair.completed', 1, { deviceId: 'd', devices: 0 }),
    ).toThrow();
  });

  it('api.pair.rejected accepts every reason, with the count of the ones not told', () => {
    for (const reason of API_PAIR_REJECT_REASONS) {
      const payload = { reason, suppressed: 0 };
      expect(validateEventPayload('api.pair.rejected', 1, payload)).toEqual(payload);
    }
    expect(() =>
      validateEventPayload('api.pair.rejected', 1, { reason: 'x', suppressed: 0 }),
    ).toThrow();
    expect(() =>
      validateEventPayload('api.pair.rejected', 1, {
        reason: 'wrong_code',
        suppressed: 0,
        code: '1',
      }),
    ).toThrow();
  });

  it('api.pair.throttled takes the surface, the wait and the count of the ones not told', () => {
    for (const surface of API_PAIR_THROTTLE_SURFACES) {
      const payload = { surface, retryAfterMs: 30_000, suppressed: 2 };
      expect(validateEventPayload('api.pair.throttled', 1, payload)).toEqual(payload);
    }
    const ok = { surface: 'device', retryAfterMs: 1, suppressed: 0 };
    expect(() => validateEventPayload('api.pair.throttled', 1, { ...ok, surface: 'x' })).toThrow();
    expect(() => validateEventPayload('api.pair.throttled', 1, { ...ok, code: '1' })).toThrow();
    expect(() =>
      validateEventPayload('api.pair.throttled', 1, { ...ok, retryAfterMs: -1 }),
    ).toThrow();
  });

  it('api.device.revoked takes the device and how many are left', () => {
    const payload = { deviceId: 'dev-1', devices: 0 };
    expect(validateEventPayload('api.device.revoked', 1, payload)).toEqual(payload);
  });

  it('api.device.revoked says idle when the daemon removed the device, and no other reason', () => {
    const payload = { deviceId: 'dev-1', devices: 0, reason: 'idle' };
    expect(validateEventPayload('api.device.revoked', 1, payload)).toEqual(payload);
    expect(() =>
      validateEventPayload('api.device.revoked', 1, { ...payload, reason: 'other' }),
    ).toThrow();
  });
});
