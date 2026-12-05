// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  BROWSER_EXTENSION_CLOSE_REASONS,
  BROWSER_EXTENSION_DEGRADED_REASONS,
  BROWSER_EXTENSION_FALLBACK_OUTCOMES,
  BROWSER_EXTENSION_REFUSAL_REASONS,
  BROWSER_EXTENSION_STOP_SOURCES,
  BrowserExtensionConnectedPayloadSchema,
  BrowserExtensionDegradedPayloadSchema,
  BrowserExtensionDisconnectedPayloadSchema,
  BrowserExtensionFallbackPayloadSchema,
  BrowserExtensionPairedPayloadSchema,
  BrowserExtensionRefusedPayloadSchema,
  BrowserExtensionStoppedPayloadSchema,
  BrowserExtensionWaitTimeoutPayloadSchema,
} from './browser-extension-events.js';
import { buildDaemonEvent } from './events.js';

describe('the browser.extension.* events (P17 part a)', () => {
  it('are registered and build with their payloads', () => {
    const cases = [
      ['browser.extension.paired', { deviceId: 'd1', label: 'Opera extension', devices: 1 }],
      ['browser.extension.connected', { deviceId: 'd1', label: 'Opera extension', connected: 1 }],
      ['browser.extension.disconnected', { deviceId: 'd1', reason: 'client_closed', connected: 0 }],
      ['browser.extension.stopped', { deviceId: 'd1', source: 'button', aborted: 2 }],
      ['browser.extension.wait_timeout', { scenarioId: 's1', waitedMs: 60_000 }],
      [
        'browser.extension.fallback',
        { scenarioId: 's1', mode: 'shared', outcome: 'shared', waitedMs: 0 },
      ],
      ['browser.extension.refused', { reason: 'bad_token', step: 'connect' }],
      ['browser.extension.refused', { reason: 'bad_challenge', step: 'challenge' }],
      ['browser.extension.degraded', { deviceId: 'd1', reason: 'tab_lost', command: 'click' }],
    ] as const;
    for (const [type, payload] of cases) {
      const event = buildDaemonEvent(type, payload);
      expect(event.type).toBe(type);
      expect(event.payload).toEqual(payload);
    }
  });

  it('refuse a payload outside the contract', () => {
    expect(
      BrowserExtensionPairedPayloadSchema.safeParse({ deviceId: 'd1', label: 'x', devices: 0 })
        .success,
    ).toBe(false);
    expect(
      BrowserExtensionConnectedPayloadSchema.safeParse({ deviceId: 'd1', label: 'x', connected: 0 })
        .success,
    ).toBe(false);
    expect(
      BrowserExtensionDisconnectedPayloadSchema.safeParse({
        deviceId: 'd1',
        reason: 'unknown',
        connected: 0,
      }).success,
    ).toBe(false);
    expect(
      BrowserExtensionStoppedPayloadSchema.safeParse({
        deviceId: 'd1',
        source: 'api',
        aborted: 0,
      }).success,
    ).toBe(false);
    expect(
      BrowserExtensionWaitTimeoutPayloadSchema.safeParse({ scenarioId: 's1', waitedMs: -1 })
        .success,
    ).toBe(false);
    expect(
      BrowserExtensionFallbackPayloadSchema.safeParse({
        scenarioId: 's1',
        mode: 'wait',
        outcome: 'gave_up',
        waitedMs: 0,
      }).success,
    ).toBe(false);
    expect(
      BrowserExtensionRefusedPayloadSchema.safeParse({ reason: 'bad_code', step: 'other' }).success,
    ).toBe(false);
    expect(
      BrowserExtensionDegradedPayloadSchema.safeParse({ deviceId: 'd1', reason: 'other' }).success,
    ).toBe(false);
  });

  it('have no place for a token, a code, a full URL or the content of a page', () => {
    const extras = [
      { token: 't' },
      { code: '123456' },
      { url: 'http://a.test/x?y=1' },
      { html: '<b>' },
    ];
    for (const extra of extras) {
      expect(
        BrowserExtensionPairedPayloadSchema.safeParse({
          deviceId: 'd1',
          label: 'x',
          devices: 1,
          ...extra,
        }).success,
      ).toBe(false);
      expect(
        BrowserExtensionDegradedPayloadSchema.safeParse({
          deviceId: 'd1',
          reason: 'tab_lost',
          ...extra,
        }).success,
      ).toBe(false);
      expect(
        BrowserExtensionFallbackPayloadSchema.safeParse({
          scenarioId: 's1',
          mode: 'fail',
          outcome: 'refused',
          waitedMs: 0,
          ...extra,
        }).success,
      ).toBe(false);
    }
  });

  it('name the reasons', () => {
    expect([...BROWSER_EXTENSION_STOP_SOURCES]).toEqual(['button', 'shortcut']);
    expect([...BROWSER_EXTENSION_CLOSE_REASONS]).toContain('revoked');
    expect([...BROWSER_EXTENSION_REFUSAL_REASONS]).toEqual(
      expect.arrayContaining(['bad_origin', 'no_challenge', 'bad_challenge', 'bad_id']),
    );
    expect([...BROWSER_EXTENSION_DEGRADED_REASONS]).toContain('invalid_response');
    expect([...BROWSER_EXTENSION_FALLBACK_OUTCOMES]).toEqual(['shared', 'refused', 'waited']);
  });
});
