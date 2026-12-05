// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  EXTENSION_CLIENT_MESSAGE_TYPES,
  EXTENSION_FAILURE_CODES,
  EXTENSION_PART_MAX_CHARS,
  EXTENSION_SERVER_MESSAGE_TYPES,
  ExtensionChallengeAnswerSchema,
  ExtensionChallengeRequestSchema,
  ExtensionClientMessageSchema,
  ExtensionClosedTabSchema,
  ExtensionDeviceListSchema,
  ExtensionPairCodeSchema,
  ExtensionPairRequestSchema,
  ExtensionPairedSchema,
  ExtensionServerMessageSchema,
  ExtensionTabInfoResultSchema,
  ExtensionTabInfoSchema,
} from './extension.js';
import { API_ROUTES } from './registry.js';

describe('the browser extension routes (Phase 12, P17 part a)', () => {
  it('are in the registry, under /v1/extension', () => {
    expect(API_ROUTES.pairExtension).toMatchObject({ method: 'POST', path: '/v1/extension/pair' });
    expect(API_ROUTES.createExtensionTicket).toMatchObject({
      method: 'POST',
      path: '/v1/extension/tickets',
    });
    expect(API_ROUTES.openExtensionSocket).toMatchObject({
      method: 'GET',
      path: '/v1/extension/socket',
      kind: 'websocket',
    });
    expect(API_ROUTES.createExtensionPairCode).toMatchObject({
      method: 'POST',
      path: '/v1/extension/pair-codes',
    });
    expect(API_ROUTES.listExtensionDevices).toMatchObject({
      method: 'GET',
      path: '/v1/extension/devices',
    });
    expect(API_ROUTES.revokeExtensionDevice).toMatchObject({
      method: 'DELETE',
      path: '/v1/extension/devices/:id',
    });
  });

  it('take a code of six digits and a name to clean (P21c) to pair', () => {
    expect(ExtensionPairRequestSchema.safeParse({ code: '012345', name: 'Opera' }).success).toBe(
      true,
    );
    for (const code of ['12345', '1234567', 'abcdef', '']) {
      expect(ExtensionPairRequestSchema.safeParse({ code, name: 'Opera' }).success, code).toBe(
        false,
      );
    }
    // The name is cleaned by `cleanPairName`, not refused by the body (P21c, A9).
    expect(ExtensionPairRequestSchema.safeParse({ code: '123456', name: 'a\nb' }).success).toBe(
      true,
    );
    expect(ExtensionPairRequestSchema.safeParse({ code: '123456', name: '' }).success).toBe(false);
    expect(
      ExtensionPairRequestSchema.safeParse({ code: '123456', name: 'x'.repeat(257) }).success,
    ).toBe(false);
    expect(
      ExtensionPairRequestSchema.safeParse({ code: '123456', name: 'Opera', extra: 1 }).success,
    ).toBe(false);
  });

  it('answer the pairing with a token and a challenge key the extension keeps (P21b)', () => {
    const key = 'ab'.repeat(32);
    expect(
      ExtensionPairedSchema.safeParse({
        deviceId: 'd1',
        token: 'x'.repeat(32),
        daemonId: 'dm',
        key,
      }).success,
    ).toBe(true);
    expect(
      ExtensionPairedSchema.safeParse({ deviceId: 'd1', token: 'short', daemonId: 'dm', key })
        .success,
    ).toBe(false);
    for (const bad of ['', 'ab'.repeat(31), 'AB'.repeat(32), 'zz'.repeat(32)]) {
      expect(
        ExtensionPairedSchema.safeParse({
          deviceId: 'd1',
          token: 'x'.repeat(32),
          daemonId: 'dm',
          key: bad,
        }).success,
        bad,
      ).toBe(false);
    }
  });

  it('ask the challenge with a device and a nonce of a fixed size, and answer with an HMAC (P21b)', () => {
    expect(API_ROUTES.challengeExtension).toMatchObject({
      method: 'POST',
      path: '/v1/extension/challenge',
    });
    const nonce = 'A'.repeat(43);
    expect(ExtensionChallengeRequestSchema.safeParse({ deviceId: 'd1', nonce }).success).toBe(true);
    for (const bad of ['', 'A'.repeat(42), 'A'.repeat(44), `${'A'.repeat(42)}=`]) {
      expect(
        ExtensionChallengeRequestSchema.safeParse({ deviceId: 'd1', nonce: bad }).success,
      ).toBe(false);
    }
    expect(
      ExtensionChallengeRequestSchema.safeParse({ deviceId: 'd1', nonce, token: 'x' }).success,
    ).toBe(false);
    expect(
      ExtensionChallengeAnswerSchema.safeParse({ daemonId: 'dm', hmac: 'cd'.repeat(32) }).success,
    ).toBe(true);
    expect(
      ExtensionChallengeAnswerSchema.safeParse({ daemonId: 'dm', hmac: 'cd'.repeat(31) }).success,
    ).toBe(false);
  });

  it('answer the pair code with the loopback address for the popup', () => {
    expect(
      ExtensionPairCodeSchema.safeParse({
        code: '123456',
        expiresInMs: 120_000,
        url: 'http://127.0.0.1:7777',
      }).success,
    ).toBe(true);
    expect(
      ExtensionPairCodeSchema.safeParse({ code: '1', expiresInMs: 120_000, url: 'u' }).success,
    ).toBe(false);
  });

  it('list the devices with how many are connected', () => {
    const device = {
      id: 'd1',
      name: 'Opera extension',
      createdAt: 1,
      lastSeenAt: null,
      connected: true,
      stopped: false,
    };
    expect(ExtensionDeviceListSchema.safeParse({ devices: [device], connected: 1 }).success).toBe(
      true,
    );
    expect(ExtensionDeviceListSchema.safeParse({ devices: [device], connected: -1 }).success).toBe(
      false,
    );
  });
});

describe('the frames of the extension link (Phase 12, P17 part a)', () => {
  it('name every frame of both directions, as the schemas do', () => {
    expect(EXTENSION_SERVER_MESSAGE_TYPES).toEqual(
      ExtensionServerMessageSchema.options.map((option) => option.shape.type.value),
    );
    expect(EXTENSION_CLIENT_MESSAGE_TYPES).toEqual(
      ExtensionClientMessageSchema.options.map((option) => option.shape.type.value),
    );
    expect(EXTENSION_SERVER_MESSAGE_TYPES).toEqual([
      'ready',
      'ensure_tab',
      'cdp',
      'tab_info',
      'close_tab',
    ]);
    expect(EXTENSION_CLIENT_MESSAGE_TYPES).toEqual([
      'hello',
      'result',
      'part',
      'failure',
      'event',
      'stop',
      'resume',
      'touch',
      'detached',
      'tab_closed',
    ]);
  });

  it('accept the frames of the daemon', () => {
    const frames: unknown[] = [
      { type: 'ready', version: 1, daemonId: 'dm', stopped: false },
      { type: 'ready', version: 1, daemonId: 'dm', stopped: false, maxFrameChars: 700_000 },
      { type: 'ensure_tab', id: 1, scenarioId: 's1', tabs: 'group', guard: true },
      { type: 'cdp', id: 2, scenarioId: 's1', method: 'Page.navigate', params: { url: 'x' } },
      { type: 'tab_info', id: 3, scenarioId: 's1' },
      { type: 'close_tab', id: 4, scenarioId: 's1' },
    ];
    for (const frame of frames) {
      expect(ExtensionServerMessageSchema.safeParse(frame).success, JSON.stringify(frame)).toBe(
        true,
      );
    }
  });

  it('refuse a frame of the daemon that is malformed', () => {
    const frames: unknown[] = [
      { type: 'ready', version: 2, daemonId: 'dm', stopped: false },
      { type: 'ready', version: 1, daemonId: 'dm', stopped: false, maxFrameChars: 1023 },
      { type: 'ready', version: 1, daemonId: 'dm', stopped: false, maxFrameChars: 1_000_001 },
      { type: 'ready', version: 1, daemonId: 'dm', stopped: false, maxFrameChars: 1.5 },
      { type: 'ensure_tab', id: 0, scenarioId: 's1', tabs: 'group', guard: true },
      { type: 'ensure_tab', id: 1, scenarioId: 's1', tabs: 'all', guard: true },
      { type: 'cdp', id: 2, scenarioId: 's1', method: 'navigate', params: {} },
      { type: 'cdp', id: 2, scenarioId: '', method: 'Page.navigate', params: {} },
      { type: 'tab_info', id: 3, scenarioId: 's1', extra: true },
      { type: 'unknown' },
    ];
    for (const frame of frames) {
      expect(ExtensionServerMessageSchema.safeParse(frame).success, JSON.stringify(frame)).toBe(
        false,
      );
    }
  });

  it('accept the frames of the extension', () => {
    const frames: unknown[] = [
      { type: 'hello', version: 1, browser: 'Opera', extensionVersion: '0.1.0', stopped: false },
      { type: 'result', id: 1, result: { anything: [1, 2] } },
      { type: 'part', id: 1, index: 0, count: 2, data: 'abc' },
      { type: 'failure', id: 1, code: 'stopped', message: 'The Producer stopped the agent' },
      { type: 'event', scenarioId: 's1', method: 'Fetch.requestPaused', params: {} },
      { type: 'stop', source: 'button' },
      { type: 'stop', source: 'shortcut' },
      { type: 'resume' },
      { type: 'touch', scenarioId: 's1' },
      { type: 'detached', scenarioId: 's1', reason: 'canceled_by_user' },
      { type: 'tab_closed', scenarioId: 's1' },
    ];
    for (const frame of frames) {
      expect(ExtensionClientMessageSchema.safeParse(frame).success, JSON.stringify(frame)).toBe(
        true,
      );
    }
  });

  it('refuse a frame of the extension that is malformed', () => {
    const frames: unknown[] = [
      { type: 'hello', version: 9, browser: 'Opera', extensionVersion: '0.1.0', stopped: false },
      { type: 'part', id: 1, index: 0, count: 1, data: 'abc' },
      { type: 'part', id: 1, index: 0, count: 2, data: 'x'.repeat(EXTENSION_PART_MAX_CHARS + 1) },
      { type: 'failure', id: 1, code: 'boom', message: 'x' },
      { type: 'failure', id: 1, code: 'stopped', message: 'x'.repeat(501) },
      { type: 'stop', source: 'api' },
      { type: 'resume', extra: 1 },
      { type: 'event', scenarioId: 's1', method: 'bad', params: {} },
    ];
    for (const frame of frames) {
      expect(ExtensionClientMessageSchema.safeParse(frame).success, JSON.stringify(frame)).toBe(
        false,
      );
    }
  });

  it('have the six failure codes', () => {
    expect([...EXTENSION_FAILURE_CODES]).toEqual([
      'no_tab',
      'stopped',
      'detached',
      'cdp_error',
      'tab_lost',
      'denied',
    ]);
  });

  it('check the answers to the commands that carry no page content', () => {
    expect(ExtensionTabInfoSchema.safeParse({ url: 'http://a.test/', title: 'A' }).success).toBe(
      true,
    );
    expect(ExtensionTabInfoSchema.safeParse({ url: 'u', title: 't', html: '<b>' }).success).toBe(
      false,
    );
    expect(ExtensionTabInfoResultSchema.safeParse(null).success).toBe(true);
    expect(ExtensionClosedTabSchema.safeParse({ closed: true }).success).toBe(true);
    expect(ExtensionClosedTabSchema.safeParse({ closed: 'yes' }).success).toBe(false);
  });
});
