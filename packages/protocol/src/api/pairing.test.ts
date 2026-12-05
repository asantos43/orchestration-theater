// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  DEVICE_NAME_MAX,
  DeviceListSchema,
  DeviceNameSchema,
  PairCodeSchema,
  PairRedeemRequestSchema,
  PairRedeemedSchema,
  cleanPairName,
} from './pairing.js';
import { API_ROUTES } from './registry.js';

describe('the pairing routes (Phase 12, P18a)', () => {
  it('are in the registry, under /v1/pair and /v1/devices', () => {
    expect(API_ROUTES.createPairCode).toMatchObject({ method: 'POST', path: '/v1/pair/codes' });
    expect(API_ROUTES.redeemPairCode).toMatchObject({ method: 'POST', path: '/v1/pair/redeem' });
    expect(API_ROUTES.listDevices).toMatchObject({ method: 'GET', path: '/v1/devices' });
    expect(API_ROUTES.revokeDevice).toMatchObject({ method: 'DELETE', path: '/v1/devices/:id' });
  });

  it('take a code of exactly six digits and a name to clean (P21c)', () => {
    expect(PairRedeemRequestSchema.safeParse({ code: '012345', name: 'Phone' }).success).toBe(true);
    for (const code of ['12345', '1234567', 'abcdef', '12 345', '']) {
      expect(PairRedeemRequestSchema.safeParse({ code, name: 'Phone' }).success, code).toBe(false);
    }
    expect(PairRedeemRequestSchema.safeParse({ code: '123456', name: '' }).success).toBe(false);
    // The body is loose (up to 256 units): `cleanPairName` makes the name, the schema of a
    // stored or answered name stays strict.
    expect(PairRedeemRequestSchema.safeParse({ code: '123456', name: 'a\nb' }).success).toBe(true);
    expect(
      PairRedeemRequestSchema.safeParse({ code: '123456', name: 'x'.repeat(257) }).success,
    ).toBe(false);
    expect(DeviceNameSchema.safeParse('a\nb').success).toBe(false);
    expect(DeviceNameSchema.safeParse('x'.repeat(65)).success).toBe(false);
    expect(
      PairRedeemRequestSchema.safeParse({ code: '123456', name: 'Phone', extra: 1 }).success,
    ).toBe(false);
  });

  it('answer the code with the address and the fingerprint the device pins', () => {
    const answer = {
      code: '123456',
      expiresInMs: 120_000,
      mode: 'vpn',
      url: 'https://100.64.0.7:7443',
      fingerprint: 'ab'.repeat(32),
      daemonId: '11111111-1111-4111-8111-111111111111',
    };
    expect(PairCodeSchema.parse(answer)).toEqual(answer);
    expect(PairCodeSchema.safeParse({ ...answer, fingerprint: null, mode: 'proxy' }).success).toBe(
      true,
    );
    expect(PairCodeSchema.safeParse({ ...answer, mode: 'off' }).success).toBe(false);
  });

  it('keep the token to the answer of the redeem and out of the list', () => {
    expect(Object.keys(PairRedeemedSchema.shape)).toEqual(['deviceId', 'token', 'daemonId']);
    const device = { id: 'd1', name: 'Phone', createdAt: 1, lastSeenAt: null };
    expect(DeviceListSchema.parse({ devices: [device] }).devices).toEqual([device]);
    expect(DeviceListSchema.safeParse({ devices: [{ ...device, token: 'secret' }] }).success).toBe(
      false,
    );
  });
});

describe('cleanPairName (Phase 12, P21c, A9)', () => {
  it('keeps an honest name, and trims and folds the spaces', () => {
    expect(cleanPairName('Phone')).toBe('Phone');
    expect(cleanPairName('  My   phone  ')).toBe('My phone');
    expect(cleanPairName('Telefone da Ana (casa)')).toBe('Telefone da Ana (casa)');
    expect(cleanPairName('Celular \u{1f4f1}')).toBe('Celular \u{1f4f1}');
    expect(cleanPairName('a\tb\nc')).toBe('a b c');
  });

  it('strips the escape sequences of a terminal', () => {
    expect(cleanPairName('\u001b[31mred\u001b[0m')).toBe('red');
    expect(cleanPairName('x\u001b[2J\u001b[Hy')).toBe('xy');
    expect(cleanPairName('\u001b]0;evil title\u0007Phone')).toBe('Phone');
    expect(cleanPairName('\u001b]8;;https://evil.example\u001b\\link\u001b]8;;\u001b\\')).toBe(
      'link',
    );
    expect(cleanPairName('\u009b31mred\u009b0m')).toBe('red');
    // An unterminated OSC takes the rest of the text.
    expect(cleanPairName('ok\u001b]0;never ends')).toBe('ok');
  });

  it('strips the control, bidi and zero-width characters', () => {
    expect(cleanPairName('a\u0000b\u0007c\u007fd\u0085e')).toBe('abcde');
    expect(cleanPairName('safe\u202egnp.exe')).toBe('safegnp.exe');
    expect(cleanPairName('\u2066x\u2069\u200e\u200f\u061c')).toBe('x');
    expect(cleanPairName('a\u200bb\u200cc\u200dd\u2060e\ufefff')).toBe('abcdef');
    expect(cleanPairName('a\u2028b\u2029c')).toBe('a b c');
  });

  it('refuses a name with nothing left', () => {
    for (const raw of ['', '   ', '\u001b[31m', '\u202e\u200b', '\u0000\u0001']) {
      expect(cleanPairName(raw), JSON.stringify(raw)).toBeUndefined();
    }
  });

  it('cuts to the limit without splitting a surrogate pair', () => {
    const long = 'x'.repeat(200);
    expect(cleanPairName(long)).toHaveLength(DEVICE_NAME_MAX);
    // 63 units, then a pair that would end at 65: the pair is dropped whole.
    const edge = 'x'.repeat(DEVICE_NAME_MAX - 1) + '\u{1f4f1}';
    expect(cleanPairName(edge)).toBe('x'.repeat(DEVICE_NAME_MAX - 1));
    expect(DeviceNameSchema.safeParse(cleanPairName(edge)).success).toBe(true);
  });

  it('always makes a name the strict schema accepts', () => {
    const hostile = [
      '\u001b[31m\u202eevil\u001b]0;t\u0007\u0000',
      'a'.repeat(300),
      '\u{1f4f1}'.repeat(100),
      ' \u200b ',
      'ok\r\nInjected-Line: 1',
    ];
    for (const raw of hostile) {
      const cleaned = cleanPairName(raw);
      if (cleaned !== undefined) {
        expect(DeviceNameSchema.safeParse(cleaned).success, JSON.stringify(raw)).toBe(true);
        expect(cleaned).toBe(cleaned.trim());
      }
    }
    expect(cleanPairName('ok\r\nInjected-Line: 1')).toBe('ok Injected-Line: 1');
  });
});
