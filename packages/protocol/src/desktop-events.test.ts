// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { API_ROUTES } from './api/registry.js';
import { ClientEventSchema } from './api/client-events.js';
import {
  DESKTOP_ABOUT_SPLASH_MODES,
  DESKTOP_DEEP_LINK_REJECT_REASONS,
  DesktopAboutLoadFailedPayloadSchema,
  DesktopAboutRejectedPayloadSchema,
  DesktopAboutStateFailedPayloadSchema,
  DESKTOP_EVENT_TYPES,
  DesktopDeepLinkRejectedPayloadSchema,
  DesktopQuickChatBridgeDraftSchema,
  DesktopQuickChatBridgeHeightSchema,
  DesktopQuickChatBridgeSentSchema,
  DesktopQuickChatRejectedPayloadSchema,
  DesktopQuickChatSentPayloadSchema,
  desktopScenarioLink,
} from './desktop-events.js';
import { DAEMON_EVENT_DEFINITIONS } from './events.js';

describe('the events of the desktop app (Phase 13, P2)', () => {
  it('has one event of the daemon for each name the app may write, at schemaVersion 1', () => {
    for (const type of DESKTOP_EVENT_TYPES) {
      const definition = DAEMON_EVENT_DEFINITIONS.find((item) => item.type === type);
      expect(definition, type).toBeDefined();
      expect(definition?.schemaVersion).toBe(1);
    }
  });

  it('keeps the text and the name of the quick chat out of the payload', () => {
    expect(Object.keys(DesktopQuickChatSentPayloadSchema.shape).sort()).toEqual([
      'mode',
      'scenarioId',
      'target',
    ]);
    const ok = { mode: 'ask', target: 'scenario', scenarioId: 'S1' };
    expect(DesktopQuickChatSentPayloadSchema.safeParse(ok).success).toBe(true);
    expect(
      DesktopQuickChatSentPayloadSchema.safeParse({ mode: 'new_chat', target: 'new_chat' }).success,
    ).toBe(true);
    for (const extra of [{ text: 'secret' }, { label: 'My scenario' }]) {
      expect(DesktopQuickChatSentPayloadSchema.safeParse({ ...ok, ...extra }).success).toBe(false);
    }
    expect(DesktopQuickChatSentPayloadSchema.safeParse({ target: 'new_chat' }).success).toBe(false);
    expect(
      DesktopQuickChatSentPayloadSchema.safeParse({ mode: 'ask', target: 'ask' }).success,
    ).toBe(false);
  });

  it('says only why and on which channel a message of the quick chat was dropped (N460)', () => {
    expect(Object.keys(DesktopQuickChatRejectedPayloadSchema.shape).sort()).toEqual([
      'channel',
      'reason',
    ]);
    for (const reason of ['sender', 'payload']) {
      for (const channel of ['sent', 'close', 'draft', 'setHeight']) {
        expect(DesktopQuickChatRejectedPayloadSchema.safeParse({ reason, channel }).success).toBe(
          true,
        );
      }
    }
    const ok = { reason: 'payload', channel: 'sent' };
    for (const extra of [{ text: 'secret' }, { payload: {} }, { size: 12 }]) {
      expect(DesktopQuickChatRejectedPayloadSchema.safeParse({ ...ok, ...extra }).success).toBe(
        false,
      );
    }
    expect(DesktopQuickChatRejectedPayloadSchema.safeParse({ reason: 'payload' }).success).toBe(
      false,
    );
    expect(
      DesktopQuickChatRejectedPayloadSchema.safeParse({ ...ok, reason: 'other' }).success,
    ).toBe(false);
    expect(
      DesktopQuickChatRejectedPayloadSchema.safeParse({
        ...ok,
        channel: 'otheater:quick-chat:sent',
      }).success,
    ).toBe(false);
    expect(
      ClientEventSchema.safeParse({ type: 'desktop.quick_chat.rejected', data: ok }).success,
    ).toBe(true);
  });

  it('has the three events of the window "Sobre o OTheater", with no content (P12, [proposta])', () => {
    expect([...DESKTOP_ABOUT_SPLASH_MODES]).toEqual(['first_run', 'off', 'always']);
    const rejected = { reason: 'payload', channel: 'close' };
    expect(DesktopAboutRejectedPayloadSchema.safeParse(rejected).success).toBe(true);
    expect(DesktopAboutRejectedPayloadSchema.safeParse({ ...rejected, text: 'x' }).success).toBe(
      false,
    );
    expect(DesktopAboutRejectedPayloadSchema.safeParse({ ...rejected, channel: 'open' }).success).toBe(
      false,
    );
    expect(DesktopAboutLoadFailedPayloadSchema.safeParse({ kind: 'window' }).success).toBe(true);
    expect(DesktopAboutLoadFailedPayloadSchema.safeParse({ kind: 'splash' }).success).toBe(true);
    expect(DesktopAboutLoadFailedPayloadSchema.safeParse({ kind: 'other' }).success).toBe(false);
    expect(DesktopAboutLoadFailedPayloadSchema.safeParse({ kind: 'window', url: 'x' }).success).toBe(
      false,
    );
    expect(DesktopAboutStateFailedPayloadSchema.safeParse({ reason: 'read' }).success).toBe(true);
    expect(DesktopAboutStateFailedPayloadSchema.safeParse({ reason: 'write' }).success).toBe(true);
    expect(DesktopAboutStateFailedPayloadSchema.safeParse({ reason: 'path' }).success).toBe(false);
    for (const [type, data] of [
      ['desktop.about.rejected', rejected],
      ['desktop.about.load_failed', { kind: 'splash' }],
      ['desktop.about.state_failed', { reason: 'write' }],
    ] as const) {
      expect(ClientEventSchema.safeParse({ type, data }).success, type).toBe(true);
    }
  });

  it('takes the message of the bridge with the label, which is not in the event', () => {
    const sent = { mode: 'new_chat', target: 'new_chat', scenarioId: 'S1', label: 'New chat' };
    expect(DesktopQuickChatBridgeSentSchema.safeParse(sent).success).toBe(true);
    expect(DesktopQuickChatBridgeSentSchema.safeParse({ ...sent, label: '' }).success).toBe(false);
    expect(
      DesktopQuickChatBridgeSentSchema.safeParse({ ...sent, label: 'x'.repeat(121) }).success,
    ).toBe(false);
    expect(DesktopQuickChatBridgeSentSchema.safeParse({ ...sent, text: 'hi' }).success).toBe(false);
    expect(DesktopQuickChatBridgeDraftSchema.safeParse({ hasText: true }).success).toBe(true);
    expect(DesktopQuickChatBridgeDraftSchema.safeParse({ hasText: 'yes' }).success).toBe(false);
    expect(DesktopQuickChatBridgeHeightSchema.safeParse({ px: 240 }).success).toBe(true);
    expect(DesktopQuickChatBridgeHeightSchema.safeParse({ px: Number.NaN }).success).toBe(false);
    expect(DesktopQuickChatBridgeHeightSchema.safeParse({ px: '240' }).success).toBe(false);
  });
});

describe('the link of a scenario (Phase 13, P6b, [proposta])', () => {
  it('writes otheater://scenario/<id> for an id the app takes, and for no other', () => {
    expect(desktopScenarioLink('loja-api')).toBe('otheater://scenario/loja-api');
    expect(desktopScenarioLink('S3')).toBe('otheater://scenario/S3');
    for (const id of ['', 'a b', 'a/b', 'a?b', '-a', 'ação', 'x'.repeat(65)]) {
      expect(desktopScenarioLink(id), id).toBeUndefined();
    }
  });

  it('names five reasons to refuse a link, `disabled` among them', () => {
    expect(DESKTOP_DEEP_LINK_REJECT_REASONS).toEqual([
      'scheme',
      'route',
      'id',
      'length',
      'disabled',
    ]);
    expect(DesktopDeepLinkRejectedPayloadSchema.safeParse({ reason: 'disabled' }).success).toBe(
      true,
    );
  });
});

describe('POST /v1/client-events (Phase 13, P2)', () => {
  it('is in the registry, with a body of the eighteen desktop.* names only', () => {
    expect(API_ROUTES.postClientEvent).toMatchObject({
      method: 'POST',
      path: '/v1/client-events',
    });
    expect(DESKTOP_EVENT_TYPES).toHaveLength(18);
    for (const type of DESKTOP_EVENT_TYPES) expect(type.startsWith('desktop.')).toBe(true);
    expect(ClientEventSchema.safeParse({ type: 'daemon.notice', data: {} }).success).toBe(false);
    expect(ClientEventSchema.safeParse({ type: 'desktop.closed_to_tray', data: {} }).success).toBe(
      true,
    );
  });
});
