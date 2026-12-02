// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  DeviceListSchema,
  PairCodeSchema,
  PairRedeemRequestSchema,
  PairRedeemedSchema,
} from './pairing.js';
import { API_ROUTES } from './registry.js';

describe('the pairing routes (Phase 12, P18a)', () => {
  it('are in the registry, under /v1/pair and /v1/devices', () => {
    expect(API_ROUTES.createPairCode).toMatchObject({ method: 'POST', path: '/v1/pair/codes' });
    expect(API_ROUTES.redeemPairCode).toMatchObject({ method: 'POST', path: '/v1/pair/redeem' });
    expect(API_ROUTES.listDevices).toMatchObject({ method: 'GET', path: '/v1/devices' });
    expect(API_ROUTES.revokeDevice).toMatchObject({ method: 'DELETE', path: '/v1/devices/:id' });
  });

  it('take a code of exactly six digits and a name with no control characters', () => {
    expect(PairRedeemRequestSchema.safeParse({ code: '012345', name: 'Phone' }).success).toBe(true);
    for (const code of ['12345', '1234567', 'abcdef', '12 345', '']) {
      expect(PairRedeemRequestSchema.safeParse({ code, name: 'Phone' }).success, code).toBe(false);
    }
    expect(PairRedeemRequestSchema.safeParse({ code: '123456', name: '' }).success).toBe(false);
    expect(PairRedeemRequestSchema.safeParse({ code: '123456', name: 'a\nb' }).success).toBe(false);
    expect(
      PairRedeemRequestSchema.safeParse({ code: '123456', name: 'x'.repeat(65) }).success,
    ).toBe(false);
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
