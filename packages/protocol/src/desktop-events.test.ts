// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { API_ROUTES } from './api/registry.js';
import { ClientEventSchema } from './api/client-events.js';
import { DESKTOP_EVENT_TYPES, DesktopQuickChatSentPayloadSchema } from './desktop-events.js';
import { DAEMON_EVENT_DEFINITIONS } from './events.js';

describe('the events of the desktop app (Phase 13, P2)', () => {
  it('has one event of the daemon for each name the app may write, at schemaVersion 1', () => {
    for (const type of DESKTOP_EVENT_TYPES) {
      const definition = DAEMON_EVENT_DEFINITIONS.find((item) => item.type === type);
      expect(definition, type).toBeDefined();
      expect(definition?.schemaVersion).toBe(1);
    }
  });

  it('keeps the text of the quick chat out of the payload', () => {
    expect(Object.keys(DesktopQuickChatSentPayloadSchema.shape).sort()).toEqual([
      'scenarioId',
      'target',
    ]);
    expect(
      DesktopQuickChatSentPayloadSchema.safeParse({ target: 'ask', text: 'secret' }).success,
    ).toBe(false);
  });
});

describe('POST /v1/client-events (Phase 13, P2)', () => {
  it('is in the registry, with a body of the fourteen desktop.* names only', () => {
    expect(API_ROUTES.postClientEvent).toMatchObject({
      method: 'POST',
      path: '/v1/client-events',
    });
    expect(DESKTOP_EVENT_TYPES).toHaveLength(14);
    for (const type of DESKTOP_EVENT_TYPES) expect(type.startsWith('desktop.')).toBe(true);
    expect(ClientEventSchema.safeParse({ type: 'daemon.notice', data: {} }).success).toBe(false);
    expect(ClientEventSchema.safeParse({ type: 'desktop.closed_to_tray', data: {} }).success).toBe(
      true,
    );
  });
});
