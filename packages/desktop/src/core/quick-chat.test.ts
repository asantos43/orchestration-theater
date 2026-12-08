// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it, vi } from 'vitest';
import { DesktopApp, HIDDEN_FLAG, TRAY_QUICK } from './app.js';
import { harness, WEB_ORIGIN, type Harness } from './app.test-support.js';
import { clampQuickChatHeight } from './quick-chat.js';

const build = (options: ConstructorParameters<typeof DesktopApp>[0]): DesktopApp =>
  new DesktopApp(options);

function events(h: Harness, type: string): unknown[] {
  return h.api.events.filter((event) => event.type === type);
}

/** An app that has started; the quick chat is set up once the configuration is read. */
async function started(
  options: Parameters<typeof harness>[1] = {},
  overrides: Parameters<Harness['make']>[0] = {},
) {
  const h = await harness(build, options);
  const app = h.make(overrides);
  await app.run();
  return { h, app };
}

/** Presses the shortcut and waits for the window to be on screen. */
async function press(h: Harness) {
  const shortcut = h.shell.shortcuts.find((entry) => entry.combo === 'Ctrl+Alt+K');
  if (shortcut === undefined) throw new Error('the quick chat shortcut was not registered');
  shortcut.onPress();
  await vi.waitFor(() => {
    expect(h.shell.quickWindow?.visible).toBe(true);
  });
  const window = h.shell.quickWindow;
  if (window?.bridge === undefined) throw new Error('the bridge is not listening');
  return { window, bridge: window.bridge };
}

describe('clampQuickChatHeight', () => {
  it('keeps the height inside 200 and 360, as a whole number', () => {
    expect(clampQuickChatHeight(10)).toBe(200);
    expect(clampQuickChatHeight(200)).toBe(200);
    expect(clampQuickChatHeight(250.4)).toBe(250);
    expect(clampQuickChatHeight(360)).toBe(360);
    expect(clampQuickChatHeight(9999)).toBe(360);
    expect(clampQuickChatHeight(-5)).toBe(200);
  });

  it('takes a value that is not a finite number as the smallest height', () => {
    expect(clampQuickChatHeight(Number.NaN)).toBe(200);
    expect(clampQuickChatHeight(Number.POSITIVE_INFINITY)).toBe(200);
  });
});

describe('the shortcut of the quick chat (P6c)', () => {
  it('registers Ctrl+Alt+K by default, once', async () => {
    const { h } = await started();
    expect(h.shell.shortcuts.map((entry) => entry.combo)).toEqual(['Ctrl+Alt+K']);
    expect(h.shell.notices).toEqual([]);
    expect(events(h, 'desktop.shortcut_unavailable')).toEqual([]);
  });

  it('registers the combination of app.quick_chat.shortcut, written in the canonical form', async () => {
    const { h } = await started({ quickChat: { shortcut: 'shift+ctrl+space' } });
    expect(h.shell.shortcuts.map((entry) => entry.combo)).toEqual(['Ctrl+Shift+Space']);
  });

  it('registers nothing when the shortcut is off', async () => {
    const { h } = await started({ quickChat: { shortcut: 'off' } });
    expect(h.shell.shortcuts).toEqual([]);
    expect(h.shell.notices).toEqual([]);
    // The tray item still opens the window.
    h.shell.tray?.options.onSelect(TRAY_QUICK);
    await vi.waitFor(() => {
      expect(h.shell.quickWindow?.visible).toBe(true);
    });
  });

  it('falls back to the default shortcut when the value is not a combination', async () => {
    const { h } = await started({ quickChat: { shortcut: 'Ctrl+Nonsense+Nope' } });
    expect(h.shell.shortcuts.map((entry) => entry.combo)).toEqual(['Ctrl+Alt+K']);
  });

  it('when the system refuses it, writes the event and gives one notice only', async () => {
    const h = await harness(build);
    h.shell.shortcutAccepts = false;
    await h.make().run();
    await vi.waitFor(() => {
      expect(events(h, 'desktop.shortcut_unavailable')).toEqual([
        {
          type: 'desktop.shortcut_unavailable',
          data: { kind: 'global', action: 'quick_chat', combo: 'Ctrl+Alt+K' },
        },
      ]);
    });
    expect(h.shell.notices).toHaveLength(1);
    expect(h.shell.notices[0]?.title).toBe('The quick chat shortcut is not available');
    expect(h.shell.notices[0]?.message).toContain('Ctrl+Alt+K');
    expect(h.shell.notices[0]?.message).toContain('tray');
    // The tray item works all the same.
    h.shell.tray?.options.onSelect(TRAY_QUICK);
    await vi.waitFor(() => {
      expect(h.shell.quickWindow?.visible).toBe(true);
    });
    expect(h.shell.notices).toHaveLength(1);
  });

  it('works with the app only in the tray', async () => {
    const h = await harness(build);
    const app = h.make({ argv: [HIDDEN_FLAG] });
    await app.run();
    expect(h.shell.window.visible).toBe(false);
    expect(h.shell.shortcuts.map((entry) => entry.combo)).toEqual(['Ctrl+Alt+K']);
    await press(h);
    expect(h.shell.window.visible).toBe(false);
  });

  it('toggles the window: shows it, hides it, shows it again, always the same one', async () => {
    const { h } = await started();
    const { window } = await press(h);
    expect(window.loaded).toEqual([`${WEB_ORIGIN}/#/quick`]);
    expect(window.options).toEqual({ width: 640, height: 200, minHeight: 200, maxHeight: 360 });
    h.shell.shortcuts[0]?.onPress();
    expect(window.visible).toBe(false);
    h.shell.shortcuts[0]?.onPress();
    await vi.waitFor(() => {
      expect(window.visible).toBe(true);
    });
    expect(h.shell.quickWindows).toHaveLength(1);
    expect(window.loaded).toHaveLength(1);
    expect(window.destroyed).toBe(false);
  });

  it('a second press while the page loads does not make a second window', async () => {
    const { h } = await started();
    h.shell.shortcuts[0]?.onPress();
    h.shell.shortcuts[0]?.onPress();
    await vi.waitFor(() => {
      expect(h.shell.quickWindow?.visible).toBe(true);
    });
    expect(h.shell.quickWindows).toHaveLength(1);
  });

  it('tries again on the next press when the page did not load', async () => {
    const h = await harness(build);
    await h.make().run();
    h.shell.quickLoadError = new Error('refused');
    h.shell.shortcuts[0]?.onPress();
    await vi.waitFor(() => {
      expect(h.logs.some((log) => log.message.includes('the quick chat did not load'))).toBe(true);
    });
    expect(h.shell.quickWindows[0]?.destroyed).toBe(true);
    expect(h.shell.quickWindows[0]?.visible).toBe(false);
    h.shell.quickLoadError = undefined;
    h.shell.shortcuts[0]?.onPress();
    await vi.waitFor(() => {
      expect(h.shell.quickWindows[1]?.visible).toBe(true);
    });
    expect(h.shell.quickWindows).toHaveLength(2);
  });
});

describe('the tray item of the quick chat (P6c)', () => {
  it('always opens the window and gives it the focus, even when it is on screen', async () => {
    const { h } = await started();
    const tray = h.shell.tray;
    tray?.options.onSelect(TRAY_QUICK);
    await vi.waitFor(() => {
      expect(h.shell.quickWindow?.visible).toBe(true);
    });
    const shows = () => h.shell.quickWindow?.calls.filter((call) => call === 'show').length;
    expect(shows()).toBe(1);
    tray?.options.onSelect(TRAY_QUICK);
    await vi.waitFor(() => {
      expect(shows()).toBe(2);
    });
    expect(h.shell.quickWindow?.visible).toBe(true);
    expect(h.shell.quickWindows).toHaveLength(1);
  });

  it('is in the menu of the tray, in Portuguese when the language is', async () => {
    const h = await harness(build);
    h.api.config = { ui: { locale: 'pt-BR' } };
    await h.make().run();
    const items = h.shell.tray?.menus.at(-1);
    expect(items?.find((item) => item.id === TRAY_QUICK)?.label).toBe('Chat rápido');
  });
});

describe('the bridge of the quick chat (P6c)', () => {
  it('sent: writes the event with no text and no name, hides the window and says where it went', async () => {
    const { h } = await started();
    const { window, bridge } = await press(h);
    bridge.onDraft(true);
    bridge.onSent({ mode: 'new_chat', target: 'new_chat', label: 'Loja da API' });
    expect(window.visible).toBe(false);
    expect(window.destroyed).toBe(false);
    await vi.waitFor(() => {
      expect(events(h, 'desktop.quick_chat.sent')).toEqual([
        { type: 'desktop.quick_chat.sent', data: { mode: 'new_chat', target: 'new_chat' } },
      ]);
    });
    expect(h.shell.notices).toEqual([
      { title: 'Sent to Loja da API', message: 'Click to open it.' },
    ]);
    // The name goes to the notice and nowhere else.
    expect(JSON.stringify([h.api.events, h.logs])).not.toContain('Loja da API');
  });

  it('sent: the event of a scenario carries its id', async () => {
    const { h } = await started();
    const { bridge } = await press(h);
    bridge.onSent({
      mode: 'last_scenario',
      target: 'scenario',
      scenarioId: 'loja-api',
      label: 'x',
    });
    await vi.waitFor(() => {
      expect(events(h, 'desktop.quick_chat.sent')).toEqual([
        {
          type: 'desktop.quick_chat.sent',
          data: { mode: 'last_scenario', target: 'scenario', scenarioId: 'loja-api' },
        },
      ]);
    });
  });

  it('sent: the click on the notice brings the main window to the front, at the scenario', async () => {
    const { h } = await started();
    const { bridge } = await press(h);
    bridge.onSent({ mode: 'ask', target: 'scenario', scenarioId: 'loja-api', label: 'Loja' });
    h.shell.window.hide();
    h.shell.window.calls.length = 0;
    h.shell.noticeClicks[0]?.();
    expect(h.shell.window.visible).toBe(true);
    expect(h.shell.window.calls).toContain('focus');
    await vi.waitFor(() => {
      expect(h.shell.window.routes).toEqual(['#/s/loja-api']);
    });
  });

  it('sent: the click only shows the window when there is no scenario or its id is not one the app takes', async () => {
    const { h } = await started();
    const { bridge } = await press(h);
    bridge.onSent({ mode: 'new_chat', target: 'new_chat', label: 'New' });
    bridge.onSent({ mode: 'ask', target: 'scenario', scenarioId: 'a b/../c', label: 'Odd' });
    h.shell.window.hide();
    h.shell.noticeClicks[0]?.();
    h.shell.noticeClicks[1]?.();
    expect(h.shell.window.visible).toBe(true);
    expect(h.shell.window.routes).toEqual([]);
  });

  it('close: hides the window and does not destroy it', async () => {
    const { h } = await started();
    const { window, bridge } = await press(h);
    bridge.onClose();
    expect(window.visible).toBe(false);
    expect(window.destroyed).toBe(false);
    expect(h.api.events.filter((event) => event.type.startsWith('desktop.quick_chat'))).toEqual([]);
  });

  it('setHeight: keeps the height from 200 to 360', async () => {
    const { h } = await started();
    const { window, bridge } = await press(h);
    bridge.onHeight(50);
    bridge.onHeight(280.6);
    bridge.onHeight(5000);
    bridge.onHeight(Number.NaN);
    expect(window.heights).toEqual([200, 281, 360, 200]);
  });

  it('a message the shell dropped goes to the log and to desktop.quick_chat.rejected, without its content', async () => {
    const { h } = await started();
    const { bridge } = await press(h);
    bridge.onRejected('sender', 'otheater:quick-chat:sent');
    bridge.onRejected('payload', 'otheater:quick-chat:draft');
    bridge.onRejected('payload', 'otheater:quick-chat:height');
    bridge.onRejected('sender', 'otheater:quick-chat:close');
    expect(
      h.logs.filter((log) => log.level === 'warn' && log.message.includes('dropped')),
    ).toHaveLength(4);
    await vi.waitFor(() => {
      expect(events(h, 'desktop.quick_chat.rejected')).toEqual([
        { type: 'desktop.quick_chat.rejected', data: { reason: 'sender', channel: 'sent' } },
        { type: 'desktop.quick_chat.rejected', data: { reason: 'payload', channel: 'draft' } },
        { type: 'desktop.quick_chat.rejected', data: { reason: 'payload', channel: 'setHeight' } },
        { type: 'desktop.quick_chat.rejected', data: { reason: 'sender', channel: 'close' } },
      ]);
    });
    expect(h.shell.notices).toEqual([]);
    // The payload is never in the event nor in the log: only the reason and the name of the channel.
    for (const event of events(h, 'desktop.quick_chat.rejected')) {
      expect(Object.keys((event as { data: object }).data).sort()).toEqual(['channel', 'reason']);
    }
  });

  it('writes at most one rejected event per reason and channel in a minute', async () => {
    let now = 1_000_000;
    const { h } = await started({}, { now: () => now });
    const { bridge } = await press(h);
    const count = (): number => events(h, 'desktop.quick_chat.rejected').length;
    for (let i = 0; i < 20; i++) bridge.onRejected('payload', 'otheater:quick-chat:sent');
    // Another reason, and another channel, have their own turn.
    bridge.onRejected('sender', 'otheater:quick-chat:sent');
    bridge.onRejected('payload', 'otheater:quick-chat:draft');
    await vi.waitFor(() => {
      expect(count()).toBe(3);
    });
    now += 59_999;
    bridge.onRejected('payload', 'otheater:quick-chat:sent');
    now += 1;
    bridge.onRejected('payload', 'otheater:quick-chat:sent');
    await vi.waitFor(() => {
      expect(count()).toBe(4);
    });
    // The log keeps every one of them.
    expect(
      h.logs.filter((log) => log.level === 'warn' && log.message.includes('dropped')),
    ).toHaveLength(24);
  });

  it('a channel the app does not know goes to the log only', async () => {
    const { h } = await started();
    const { bridge } = await press(h);
    bridge.onRejected('sender', 'otheater:quick-chat:other');
    expect(
      h.logs.filter((log) => log.level === 'warn' && log.message.includes('dropped')),
    ).toHaveLength(1);
    expect(events(h, 'desktop.quick_chat.rejected')).toEqual([]);
  });

  it('filters the navigations of the quick window like those of the main one', async () => {
    const { h } = await started();
    const { window } = await press(h);
    expect(window.onNav?.(`${WEB_ORIGIN}/#/quick`)).toBe('allow');
    expect(window.onNav?.('https://example.com/')).toBe('deny');
    expect(window.onNav?.('file:///etc/passwd')).toBe('deny');
  });
});

describe('the end of the quick chat (P6c)', () => {
  it('frees the window when the app quits', async () => {
    const { h } = await started();
    const { window } = await press(h);
    h.shell.quitRequested?.('user');
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    expect(window.destroyed).toBe(true);
  });

  it('does not open the window once the app is quitting', async () => {
    const { h } = await started();
    const press1 = h.shell.shortcuts[0]?.onPress;
    h.shell.quitRequested?.('user');
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    press1?.();
    await Promise.resolve();
    expect(h.shell.quickWindows).toHaveLength(0);
  });
});
