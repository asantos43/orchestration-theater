// SPDX-License-Identifier: MPL-2.0
import {
  EXTENSION_FAILURE_CODES,
  EXTENSION_LINK_VERSION,
  EXTENSION_TAB_MODES,
  ExtensionClientMessageSchema,
  ExtensionServerMessageSchema,
} from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import {
  LINK_VERSION,
  STOP_SOURCES,
  clip,
  parseServerFrame,
  type ClientFrame,
  type FailureCode,
  type TabsMode,
} from './frames.js';

const SERVER_FRAMES: Record<string, unknown> = {
  ensure_tab: { type: 'ensure_tab', id: 1, scenarioId: 's1', tabs: 'group', guard: true },
  cdp: { type: 'cdp', id: 2, scenarioId: 's1', method: 'Page.navigate', params: { url: 'x' } },
  tab_info: { type: 'tab_info', id: 3, scenarioId: 's1' },
  close_tab: { type: 'close_tab', id: 4, scenarioId: 's1' },
};

describe('parseServerFrame', () => {
  it('reads the frames of the daemon', () => {
    expect(parseServerFrame(JSON.stringify({ type: 'ready', stopped: true }))).toEqual({
      type: 'ready',
      stopped: true,
    });
    for (const frame of Object.values(SERVER_FRAMES)) {
      expect(parseServerFrame(JSON.stringify(frame)), JSON.stringify(frame)).toEqual(frame);
    }
  });

  it('ignores what it does not understand', () => {
    const bad: unknown[] = [
      'not json',
      '[]',
      '"text"',
      'null',
      {},
      { type: 'unknown' },
      { type: 'ready' },
      { type: 'ready', stopped: 'no' },
      { type: 'ensure_tab', id: 0, scenarioId: 's1', tabs: 'group', guard: true },
      { type: 'ensure_tab', id: 1.5, scenarioId: 's1', tabs: 'group', guard: true },
      { type: 'ensure_tab', id: 1, scenarioId: '', tabs: 'group', guard: true },
      { type: 'ensure_tab', id: 1, scenarioId: 'x'.repeat(257), tabs: 'group', guard: true },
      { type: 'ensure_tab', id: 1, scenarioId: 's1', tabs: 'all', guard: true },
      { type: 'ensure_tab', id: 1, scenarioId: 's1', tabs: 'group', guard: 'yes' },
      { type: 'cdp', id: 1, scenarioId: 's1', method: 'navigate', params: {} },
      { type: 'cdp', id: 1, scenarioId: 's1', method: 'Page.navigate', params: [] },
      { type: 'cdp', id: 1, scenarioId: 's1', method: 'Page.navigate' },
      { type: 'tab_info', id: 2_147_483_648, scenarioId: 's1' },
      { type: 'close_tab', scenarioId: 's1' },
    ];
    for (const frame of bad) {
      const text = typeof frame === 'string' ? frame : JSON.stringify(frame);
      expect(parseServerFrame(text), text).toBeUndefined();
    }
  });
});

describe('the frames agree with the contract of @otheater/protocol', () => {
  it('has the same version, tab modes, failure codes and stop sources', () => {
    expect(LINK_VERSION).toBe(EXTENSION_LINK_VERSION);
    const modes: TabsMode[] = ['group', 'any'];
    expect(modes).toEqual([...EXTENSION_TAB_MODES]);
    const codes: FailureCode[] = [
      'no_tab',
      'stopped',
      'detached',
      'cdp_error',
      'tab_lost',
      'denied',
    ];
    expect(codes).toEqual([...EXTENSION_FAILURE_CODES]);
    expect([...STOP_SOURCES]).toEqual(['button', 'shortcut']);
  });

  it('reads as valid every server frame the schema takes', () => {
    const ready = { type: 'ready', version: 1, daemonId: 'dm', stopped: false };
    expect(ExtensionServerMessageSchema.safeParse(ready).success).toBe(true);
    expect(parseServerFrame(JSON.stringify(ready))).toEqual({ type: 'ready', stopped: false });
    const limited = { ...ready, maxFrameChars: 500_000 };
    expect(ExtensionServerMessageSchema.safeParse(limited).success).toBe(true);
    expect(parseServerFrame(JSON.stringify(limited))).toEqual({
      type: 'ready',
      stopped: false,
      maxFrameChars: 500_000,
    });
    for (const frame of Object.values(SERVER_FRAMES)) {
      expect(ExtensionServerMessageSchema.safeParse(frame).success).toBe(true);
      expect(parseServerFrame(JSON.stringify(frame))).toEqual(frame);
    }
  });

  it('writes only client frames the schema takes', () => {
    const frames: ClientFrame[] = [
      {
        type: 'hello',
        version: LINK_VERSION,
        browser: 'Opera',
        extensionVersion: '0.1.0',
        stopped: false,
      },
      { type: 'result', id: 1, result: { url: 'u', title: 't' } },
      { type: 'part', id: 1, index: 0, count: 2, data: 'abc' },
      { type: 'failure', id: 1, code: 'cdp_error', message: 'boom' },
      { type: 'event', scenarioId: 's1', method: 'Fetch.requestPaused', params: {} },
      { type: 'stop', source: 'button' },
      { type: 'stop', source: 'shortcut' },
      { type: 'resume' },
      { type: 'touch', scenarioId: 's1' },
      { type: 'detached', scenarioId: 's1', reason: 'canceled_by_user' },
      { type: 'tab_closed', scenarioId: 's1' },
    ];
    for (const frame of frames) {
      const parsed = ExtensionClientMessageSchema.safeParse(JSON.parse(JSON.stringify(frame)));
      expect(parsed.success, JSON.stringify(frame)).toBe(true);
    }
  });
});

describe('clip', () => {
  it('cuts a long text and leaves a short one', () => {
    expect(clip('abcdef', 3)).toBe('abc');
    expect(clip('abc', 3)).toBe('abc');
    expect(clip('', 3)).toBe('');
  });
});
