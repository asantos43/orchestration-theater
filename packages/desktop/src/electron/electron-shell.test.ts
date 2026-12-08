// SPDX-License-Identifier: MPL-2.0
import type { DesktopMenuGroup, DesktopMenuItem } from '@otheater/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ABOUT_CHANNELS } from '../shell/about-channels.js';
import { QUICK_CHAT_CHANNELS } from '../shell/quick-chat-channels.js';
import type { Shell, ShellAboutWindow, ShellQuickWindow, ShellWindow } from '../shell/contract.js';
import {
  app,
  BrowserWindow,
  fake,
  fakeEvent,
  resetFake,
  sendIpc,
} from './electron-fake.test-support.js';
import { createElectronShell, DEEP_LINK_SCHEME, ZOOM_POLL_MS } from './electron-shell.js';

vi.mock('electron', async () => await import('./electron-fake.test-support.js'));

const ORIGIN = 'http://127.0.0.1:41500';

function makeShell(): Shell {
  return createElectronShell({ version: '1.2.3', iconPath: '/app/assets/icon.png' });
}

function last<T>(items: readonly T[]): T {
  const item = items[items.length - 1];
  if (item === undefined) throw new Error('nothing was created');
  return item;
}

function item(overrides: Partial<DesktopMenuItem> & { id: string }): DesktopMenuItem {
  return { label: overrides.id, alternates: [], separatorBefore: false, ...overrides };
}

const ctrl = (key: string, extra: { shift?: boolean; alt?: boolean; meta?: boolean } = {}) => ({
  key,
  ctrl: true,
  shift: extra.shift ?? false,
  alt: extra.alt ?? false,
  meta: extra.meta ?? false,
});

beforeEach(() => {
  resetFake();
  vi.useFakeTimers();
});

afterEach(() => {
  for (const window of fake.windows) if (!window.destroyed) window.destroy();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the window', () => {
  function open(): { window: ShellWindow; native: BrowserWindow } {
    const window = makeShell().createWindow();
    return { window, native: last(fake.windows) };
  }

  it('is isolated and sandboxed, with no node integration and no preload, and starts hidden', () => {
    const { native } = open();
    expect(native.options).toMatchObject({
      show: false,
      icon: '/app/assets/icon.png',
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    const preferences = native.options.webPreferences as Record<string, unknown>;
    expect(preferences.preload).toBeUndefined();
  });

  it('loads a url, and rejects when the page fails', async () => {
    const { window, native } = open();
    await window.loadUrl(`${ORIGIN}/?code=x`);
    expect(native.loaded).toEqual([`${ORIGIN}/?code=x`]);
    fake.loadError = new Error('ERR_CONNECTION_REFUSED');
    await expect(window.loadUrl(ORIGIN)).rejects.toThrow('ERR_CONNECTION_REFUSED');
  });

  it('shows, restoring a minimized window, hides and focuses', () => {
    const { window, native } = open();
    native.minimized = true;
    window.show();
    expect(native.calls).toEqual(['restore', 'show']);
    expect(window.isVisible()).toBe(true);
    window.hide();
    expect(window.isVisible()).toBe(false);
    native.calls = [];
    window.focus();
    expect(native.calls).toEqual(['show', 'focus']);
  });

  it('does nothing to a window that was destroyed', () => {
    const { window, native } = open();
    window.destroy();
    native.calls = [];
    window.show();
    window.hide();
    window.focus();
    window.setZoom(2);
    window.sendKey(ctrl('K'));
    expect(native.calls).toEqual([]);
    expect(window.isVisible()).toBe(false);
    expect(window.getZoom()).toBe(1);
  });

  it('answers a close request by the decision of the core', () => {
    const { window, native } = open();
    let decision: 'allow' | 'prevent' = 'prevent';
    window.onCloseRequested(() => decision);
    const kept = fakeEvent();
    native.emit('close', kept);
    expect(kept.prevented).toBe(true);
    decision = 'allow';
    const closed = fakeEvent();
    native.emit('close', closed);
    expect(closed.prevented).toBe(false);
  });

  describe('permissions', () => {
    it('allows the microphone, the clipboard and notifications to the page of the daemon only', async () => {
      const { window, native } = open();
      await window.loadUrl(`${ORIGIN}/`);
      const contents = native.webContents;
      const ask = (permission: string, url: string): boolean | undefined => {
        let answer: boolean | undefined;
        contents.permissionRequest?.(undefined, permission, (allowed) => (answer = allowed), {
          requestingUrl: url,
        });
        return answer;
      };
      expect(ask('media', `${ORIGIN}/chat`)).toBe(true);
      expect(ask('clipboard-sanitized-write', ORIGIN)).toBe(true);
      expect(ask('notifications', ORIGIN)).toBe(true);
      expect(ask('geolocation', ORIGIN)).toBe(false);
      expect(ask('openExternal', ORIGIN)).toBe(false);
      expect(ask('media', 'https://example.com/')).toBe(false);
      expect(ask('media', 'not a url')).toBe(false);
      expect(contents.permissionCheck?.(undefined, 'media', ORIGIN)).toBe(true);
      expect(contents.permissionCheck?.(undefined, 'media', 'https://example.com')).toBe(false);
      expect(contents.permissionCheck?.(undefined, 'hid', ORIGIN)).toBe(false);
    });

    it('allows nothing before a page was loaded', () => {
      const { native } = open();
      expect(native.webContents.permissionCheck?.(undefined, 'media', ORIGIN)).toBe(false);
    });
  });

  describe('zoom', () => {
    it('reports a zoom the person changed, once', () => {
      const { window, native } = open();
      const seen: number[] = [];
      window.onZoomChanged((factor) => seen.push(factor));
      vi.advanceTimersByTime(ZOOM_POLL_MS * 3);
      expect(seen).toEqual([]);
      native.webContents.zoomFactor = 1.5;
      vi.advanceTimersByTime(ZOOM_POLL_MS);
      vi.advanceTimersByTime(ZOOM_POLL_MS * 3);
      expect(seen).toEqual([1.5]);
      expect(window.getZoom()).toBe(1.5);
    });

    it('does not report a zoom the app itself set', () => {
      const { window } = open();
      const seen: number[] = [];
      window.onZoomChanged((factor) => seen.push(factor));
      window.setZoom(1.25);
      vi.advanceTimersByTime(ZOOM_POLL_MS * 3);
      expect(seen).toEqual([]);
      expect(window.getZoom()).toBe(1.25);
    });

    it('stops looking when the window is closed', () => {
      const { window, native } = open();
      const seen: number[] = [];
      window.onZoomChanged((factor) => seen.push(factor));
      native.emit('closed');
      native.webContents.zoomFactor = 2;
      vi.advanceTimersByTime(ZOOM_POLL_MS * 3);
      expect(seen).toEqual([]);
    });
  });

  describe('navigation', () => {
    it('stops a navigation or a redirect the core denies, and lets the others pass', () => {
      const { window, native } = open();
      const asked: string[] = [];
      window.onNavigation((url) => {
        asked.push(url);
        return url.startsWith(ORIGIN) ? 'allow' : 'deny';
      });
      const contents = native.webContents;
      const ok = fakeEvent({ url: `${ORIGIN}/a` });
      const away = fakeEvent({ url: 'https://example.com/' });
      const redirect = fakeEvent({ url: 'file:///etc/passwd' });
      contents.emit('will-frame-navigate', ok);
      contents.emit('will-frame-navigate', away);
      contents.emit('will-redirect', redirect);
      expect([ok.prevented, away.prevented, redirect.prevented]).toEqual([false, true, true]);
      expect(asked).toEqual([`${ORIGIN}/a`, 'https://example.com/', 'file:///etc/passwd']);
    });

    it('never opens a second window, and tells the core about the address', () => {
      const { window, native } = open();
      const asked: string[] = [];
      window.onNavigation((url) => {
        asked.push(url);
        return 'deny';
      });
      expect(native.webContents.windowOpenHandler?.({ url: 'https://example.com/' })).toEqual({
        action: 'deny',
      });
      expect(asked).toEqual(['https://example.com/']);
      // Even an address the core allows does not get a new window.
      window.onNavigation(() => 'allow');
      expect(native.webContents.windowOpenHandler?.({ url: `${ORIGIN}/` })).toEqual({
        action: 'deny',
      });
      expect(fake.windows).toHaveLength(1);
    });
  });

  it('reads the cookie of the session by url and name', async () => {
    const { window } = open();
    fake.cookies = [
      { url: ORIGIN, name: 'ot_session', value: 'secret' },
      { url: ORIGIN, name: 'other', value: 'x' },
    ];
    await expect(window.readCookie(ORIGIN, 'ot_session')).resolves.toBe('secret');
    await expect(window.readCookie(ORIGIN, 'nope')).resolves.toBeUndefined();
  });

  it('sends a key as a press and a release, with the modifiers', () => {
    const { window, native } = open();
    window.sendKey(ctrl('B', { shift: true }));
    window.sendKey({ key: 'Esc', ctrl: false, shift: false, alt: false, meta: false });
    expect(native.webContents.inputs).toEqual([
      { type: 'keyDown', keyCode: 'B', modifiers: ['control', 'shift'] },
      { type: 'keyUp', keyCode: 'B', modifiers: ['control', 'shift'] },
      { type: 'keyDown', keyCode: 'Escape', modifiers: [] },
      { type: 'keyUp', keyCode: 'Escape', modifiers: [] },
    ]);
  });

  it('is destroyed once', () => {
    const { window, native } = open();
    window.destroy();
    window.destroy();
    expect(native.calls.filter((call) => call === 'destroy')).toHaveLength(1);
  });
});

describe('the quick chat window (P6c)', () => {
  const OPTIONS = { width: 640, height: 200, minHeight: 200, maxHeight: 360 };

  interface Seen {
    sent: unknown[];
    closed: number;
    drafts: boolean[];
    heights: number[];
    rejected: { reason: string; channel: string }[];
  }

  function open(preload: string | null = '/app/quick-preload.cjs'): {
    window: ShellQuickWindow;
    native: BrowserWindow;
    seen: Seen;
  } {
    const shell = createElectronShell({
      version: '1.2.3',
      iconPath: '/app/assets/icon.png',
      quickPreloadPath: preload ?? undefined,
    });
    const window = shell.createQuickWindow(OPTIONS);
    const seen: Seen = { sent: [], closed: 0, drafts: [], heights: [], rejected: [] };
    window.onBridge({
      onSent: (info) => seen.sent.push(info),
      onClose: () => {
        seen.closed += 1;
      },
      onDraft: (hasText) => seen.drafts.push(hasText),
      onHeight: (px) => seen.heights.push(px),
      onRejected: (reason, channel) => seen.rejected.push({ reason, channel }),
    });
    return { window, native: last(fake.windows), seen };
  }

  const SENT = {
    mode: 'last_scenario',
    target: 'scenario',
    scenarioId: 'abc123',
    label: 'My scenario',
  };

  it('is a frameless window that stays on top, isolated and sandboxed, with the preload only for it', () => {
    const { native } = open();
    expect(native.options).toMatchObject({
      show: false,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      width: 640,
      height: 200,
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        preload: '/app/quick-preload.cjs',
      },
    });
  });

  it('has no preload when the app has none to give', () => {
    const { native } = open(null);
    const preferences = native.options.webPreferences as Record<string, unknown>;
    expect(preferences.preload).toBeUndefined();
  });

  it('is shown in the middle of the monitor the pointer is on, and focused', () => {
    fake.displays = [
      { workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
      { workArea: { x: 1920, y: 100, width: 1000, height: 800 } },
    ];
    fake.cursor = { x: 2000, y: 300 };
    const { window, native } = open();
    window.show();
    expect(native.bounds).toEqual({ x: 1920 + 180, y: 100 + 300, width: 640, height: 200 });
    expect(native.visible).toBe(true);
    expect(native.calls.slice(-2)).toEqual(['show', 'focus']);
    expect(window.isVisible()).toBe(true);
  });

  it('hides on a close request instead of closing', () => {
    const { window, native } = open();
    window.show();
    const request = fakeEvent();
    native.emit('close', request);
    expect(request.prevented).toBe(true);
    expect(native.destroyed).toBe(false);
    expect(window.isVisible()).toBe(false);
  });

  it('loads a url', async () => {
    const { window, native } = open();
    await window.loadUrl(`${ORIGIN}/#/quick`);
    expect(native.loaded).toEqual([`${ORIGIN}/#/quick`]);
  });

  it('is destroyed for good, taking the listeners with it', () => {
    const { window, native, seen } = open();
    window.destroy();
    expect(native.destroyed).toBe(true);
    for (const channel of Object.values(QUICK_CHAT_CHANNELS)) {
      expect(fake.ipcListeners.get(channel)?.size ?? 0).toBe(0);
    }
    sendIpc(QUICK_CHAT_CHANNELS.close, native.webContents);
    expect(seen.closed).toBe(0);
    // A second call, and a call on a destroyed window, are harmless.
    expect(() => {
      window.destroy();
      window.show();
      window.hide();
      window.setHeight(300);
    }).not.toThrow();
  });

  describe('the bridge', () => {
    beforeEach(() => {
      fake.displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }];
    });

    async function loaded(): Promise<ReturnType<typeof open>> {
      const opened = open();
      await opened.window.loadUrl(`${ORIGIN}/#/quick`);
      return opened;
    }

    it('hands over what the page sent, and nothing else of it', async () => {
      const { native, seen } = await loaded();
      sendIpc(QUICK_CHAT_CHANNELS.sent, native.webContents, SENT);
      sendIpc(QUICK_CHAT_CHANNELS.sent, native.webContents, {
        mode: 'new_chat',
        target: 'new_chat',
        label: 'New chat',
      });
      sendIpc(QUICK_CHAT_CHANNELS.close, native.webContents);
      sendIpc(QUICK_CHAT_CHANNELS.draft, native.webContents, { hasText: true });
      sendIpc(QUICK_CHAT_CHANNELS.height, native.webContents, { px: 250 });
      expect(seen.sent).toEqual([
        SENT,
        { mode: 'new_chat', target: 'new_chat', label: 'New chat' },
      ]);
      expect(seen.closed).toBe(1);
      expect(seen.drafts).toEqual([true]);
      expect(seen.heights).toEqual([250]);
      expect(seen.rejected).toEqual([]);
    });

    it('drops a payload that does not fit the schema, and says so without the payload', async () => {
      const { native, seen } = await loaded();
      const secret = 'a text the person typed';
      sendIpc(QUICK_CHAT_CHANNELS.sent, native.webContents, { ...SENT, mode: 'other' });
      sendIpc(QUICK_CHAT_CHANNELS.sent, native.webContents, { ...SENT, text: secret, extra: 1 });
      sendIpc(QUICK_CHAT_CHANNELS.sent, native.webContents, 'text');
      sendIpc(QUICK_CHAT_CHANNELS.draft, native.webContents, { hasText: 'yes' });
      sendIpc(QUICK_CHAT_CHANNELS.height, native.webContents, { px: -1 });
      sendIpc(QUICK_CHAT_CHANNELS.height, native.webContents, { px: Number.NaN });
      expect(seen.sent).toEqual([]);
      expect(seen.drafts).toEqual([]);
      expect(seen.heights).toEqual([]);
      expect(seen.rejected.map((entry) => entry.reason)).toEqual(Array(6).fill('payload'));
      expect(JSON.stringify(seen.rejected)).not.toContain(secret);
    });

    it('drops a message from another window, from another frame or from another origin', async () => {
      const { native, seen } = await loaded();
      const other = new BrowserWindow({});
      // Another window's contents.
      sendIpc(QUICK_CHAT_CHANNELS.close, native.webContents, undefined, {
        sender: other.webContents,
      });
      // Not the main frame of this window.
      sendIpc(QUICK_CHAT_CHANNELS.close, native.webContents, undefined, {
        senderFrame: { url: `${ORIGIN}/#/quick` },
      });
      sendIpc(QUICK_CHAT_CHANNELS.close, native.webContents, undefined, { senderFrame: null });
      // The page went somewhere else.
      native.webContents.mainFrame.url = 'https://example.com/';
      sendIpc(QUICK_CHAT_CHANNELS.close, native.webContents);
      expect(seen.closed).toBe(0);
      expect(seen.rejected).toEqual(
        Array(4).fill({ reason: 'sender', channel: QUICK_CHAT_CHANNELS.close }),
      );
    });

    it('drops every message before the page loaded, as its origin is not known yet', () => {
      const { native, seen } = open();
      native.webContents.mainFrame.url = `${ORIGIN}/#/quick`;
      sendIpc(QUICK_CHAT_CHANNELS.close, native.webContents);
      expect(seen.closed).toBe(0);
      expect(seen.rejected).toEqual([{ reason: 'sender', channel: QUICK_CHAT_CHANNELS.close }]);
    });
  });

  describe('the height', () => {
    it('is kept between the minimum and the maximum, and changed only when it differs', () => {
      const { window, native } = open();
      window.setHeight(1000);
      expect(native.bounds.height).toBe(360);
      window.setHeight(10);
      expect(native.bounds.height).toBe(200);
      window.setHeight(280.4);
      expect(native.bounds.height).toBe(280);
      native.calls = [];
      window.setHeight(280);
      expect(native.calls).toEqual([]);
    });

    it('is made resizable only for the call, as Linux may ignore the size of a fixed window', () => {
      const { window, native } = open();
      window.setHeight(300);
      expect(native.resizable).toEqual([true, false]);
      expect(native.bounds.width).toBe(640);
    });
  });

  it('stops a navigation the core denies, like the main window', () => {
    const { window, native } = open();
    const asked: string[] = [];
    window.onNavigation((url) => {
      asked.push(url);
      return url.startsWith(ORIGIN) ? 'allow' : 'deny';
    });
    const ok = fakeEvent({ url: `${ORIGIN}/#/quick` });
    const away = fakeEvent({ url: 'https://example.com/' });
    native.webContents.emit('will-frame-navigate', ok);
    native.webContents.emit('will-frame-navigate', away);
    expect([ok.prevented, away.prevented]).toEqual([false, true]);
    expect(native.webContents.windowOpenHandler?.({ url: `${ORIGIN}/` })).toEqual({
      action: 'deny',
    });
    expect(asked).toEqual([`${ORIGIN}/#/quick`, 'https://example.com/', `${ORIGIN}/`]);
  });
});

describe('the About window (P12)', () => {
  interface Seen {
    closed: number;
    rejected: { reason: string; channel: string }[];
    closedBySystem: number;
  }

  function open(
    kind: 'window' | 'splash' = 'window',
    preload: string | null = '/app/about-preload.cjs',
  ): { window: ShellAboutWindow; native: BrowserWindow; seen: Seen } {
    const shell = createElectronShell({
      version: '1.2.3',
      iconPath: '/app/assets/icon.png',
      aboutPreloadPath: preload ?? undefined,
    });
    const window = shell.createAboutWindow({
      kind,
      width: 560,
      height: kind === 'window' ? 640 : 360,
      title: 'About OTheater',
    });
    const seen: Seen = { closed: 0, rejected: [], closedBySystem: 0 };
    window.onBridge({
      onClose: () => {
        seen.closed += 1;
      },
      onRejected: (reason, channel) => seen.rejected.push({ reason, channel }),
    });
    window.onClosed(() => {
      seen.closedBySystem += 1;
    });
    return { window, native: last(fake.windows), seen };
  }

  beforeEach(() => {
    fake.displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }];
  });

  it('is a small window with a frame, isolated and sandboxed, with the preload only for it', () => {
    const { native } = open();
    expect(native.options).toMatchObject({
      show: false,
      frame: true,
      alwaysOnTop: false,
      skipTaskbar: false,
      resizable: false,
      maximizable: false,
      title: 'About OTheater',
      width: 560,
      height: 640,
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        preload: '/app/about-preload.cjs',
      },
    });
  });

  it('the splash has no frame, stays on top and out of the taskbar', () => {
    const { native } = open('splash');
    expect(native.options).toMatchObject({
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      minimizable: false,
      height: 360,
    });
  });

  it('has no preload when the app has none to give', () => {
    const { native } = open('window', null);
    const preferences = native.options.webPreferences as Record<string, unknown>;
    expect(preferences.preload).toBeUndefined();
  });

  it('is shown in the middle of the monitor the pointer is on, and focused', () => {
    fake.displays = [
      { workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
      { workArea: { x: 1920, y: 100, width: 1000, height: 800 } },
    ];
    fake.cursor = { x: 2000, y: 300 };
    const { window, native } = open();
    window.show();
    expect(native.bounds).toEqual({ x: 1920 + 220, y: 100 + 80, width: 560, height: 640 });
    expect(native.calls.slice(-2)).toEqual(['show', 'focus']);
    expect(window.isVisible()).toBe(true);
  });

  it('focus brings a minimized window back', () => {
    const { window, native } = open();
    window.show();
    native.minimized = true;
    window.focus();
    expect(native.calls.slice(-3)).toEqual(['restore', 'show', 'focus']);
  });

  it('loads a url', async () => {
    const { window, native } = open();
    await window.loadUrl(`${ORIGIN}/#/about`);
    expect(native.loaded).toEqual([`${ORIGIN}/#/about`]);
  });

  it('tells the core when the system closed it, but not when the core destroyed it', () => {
    const closedByUser = open();
    closedByUser.native.emit('closed');
    expect(closedByUser.seen.closedBySystem).toBe(1);
    const destroyed = open();
    destroyed.window.destroy();
    expect(destroyed.native.destroyed).toBe(true);
    expect(destroyed.seen.closedBySystem).toBe(0);
  });

  it('is destroyed for good, taking the listener with it', async () => {
    const { window, native, seen } = open();
    await window.loadUrl(`${ORIGIN}/#/about`);
    window.destroy();
    expect(fake.ipcListeners.get(ABOUT_CHANNELS.close)?.size ?? 0).toBe(0);
    sendIpc(ABOUT_CHANNELS.close, native.webContents);
    expect(seen.closed).toBe(0);
    expect(() => {
      window.destroy();
      window.show();
      window.focus();
    }).not.toThrow();
    expect(window.isVisible()).toBe(false);
  });

  describe('the bridge', () => {
    async function loaded(): Promise<ReturnType<typeof open>> {
      const opened = open();
      await opened.window.loadUrl(`${ORIGIN}/#/about`);
      return opened;
    }

    it('hands over the close of the page', async () => {
      const { native, seen } = await loaded();
      sendIpc(ABOUT_CHANNELS.close, native.webContents);
      expect(seen.closed).toBe(1);
      expect(seen.rejected).toEqual([]);
    });

    it('drops a payload, where the bridge sends none, and says so', async () => {
      const { native, seen } = await loaded();
      sendIpc(ABOUT_CHANNELS.close, native.webContents, { x: 1 });
      expect(seen.closed).toBe(0);
      expect(seen.rejected).toEqual([{ reason: 'payload', channel: ABOUT_CHANNELS.close }]);
    });

    it('drops a message from another window, from another frame or from another origin', async () => {
      const { native, seen } = await loaded();
      const other = new BrowserWindow({});
      sendIpc(ABOUT_CHANNELS.close, native.webContents, undefined, { sender: other.webContents });
      sendIpc(ABOUT_CHANNELS.close, native.webContents, undefined, {
        senderFrame: { url: `${ORIGIN}/#/about` },
      });
      sendIpc(ABOUT_CHANNELS.close, native.webContents, undefined, { senderFrame: null });
      native.webContents.mainFrame.url = 'https://example.com/';
      sendIpc(ABOUT_CHANNELS.close, native.webContents);
      expect(seen.closed).toBe(0);
      expect(seen.rejected).toEqual(
        Array(4).fill({ reason: 'sender', channel: ABOUT_CHANNELS.close }),
      );
    });

    it('drops every message before the page loaded, as its origin is not known yet', () => {
      const { native, seen } = open();
      native.webContents.mainFrame.url = `${ORIGIN}/#/about`;
      sendIpc(ABOUT_CHANNELS.close, native.webContents);
      expect(seen.closed).toBe(0);
      expect(seen.rejected).toEqual([{ reason: 'sender', channel: ABOUT_CHANNELS.close }]);
    });
  });

  it('stops a navigation the core denies, like the main window', () => {
    const { window, native } = open();
    window.onNavigation((url) => (url.startsWith(ORIGIN) ? 'allow' : 'deny'));
    const ok = fakeEvent({ url: `${ORIGIN}/#/about` });
    const away = fakeEvent({ url: 'https://example.com/' });
    native.webContents.emit('will-frame-navigate', ok);
    native.webContents.emit('will-frame-navigate', away);
    expect([ok.prevented, away.prevented]).toEqual([false, true]);
    expect(native.webContents.windowOpenHandler?.({ url: 'https://example.com/' })).toEqual({
      action: 'deny',
    });
  });
});

describe('the tray', () => {
  it('has the icon, the tooltip and the menu, and reports a click and a choice', () => {
    const clicks: number[] = [];
    const choices: string[] = [];
    const tray = makeShell().createTray({
      tooltip: 'OTheater',
      items: [
        { id: 'show', label: 'Open' },
        { id: 'quit', label: 'Quit' },
      ],
      onClick: () => clicks.push(1),
      onSelect: (id) => choices.push(id),
    });
    const native = last(fake.trays);
    expect(native.image).toEqual({ path: '/app/assets/icon.png' });
    expect(native.tooltip).toBe('OTheater');
    expect(native.menu?.map((entry) => entry.label)).toEqual(['Open', 'Quit']);
    native.emit('click');
    native.menu?.[1]?.click?.();
    expect(clicks).toEqual([1]);
    expect(choices).toEqual(['quit']);
    tray?.setMenu([{ id: 'show', label: 'Show' }]);
    tray?.setToolTip('Other');
    expect(native.menu?.map((entry) => entry.label)).toEqual(['Show']);
    expect(native.tooltip).toBe('Other');
    tray?.destroy();
    tray?.destroy();
    expect(native.destroyed).toBe(true);
  });

  it('is undefined when the system has no tray', () => {
    fake.trayFails = true;
    expect(
      makeShell().createTray({
        tooltip: '',
        items: [],
        onClick: () => undefined,
        onSelect: () => undefined,
      }),
    ).toBeUndefined();
  });
});

describe('the application menu', () => {
  // The menu depends on the system the shell runs on: these tests are on Linux unless one says
  // otherwise, so they give the same result on the macOS and Windows runners of the CI.
  let realPlatform: PropertyDescriptor | undefined;
  beforeEach(() => {
    realPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
  });
  afterEach(() => {
    if (realPlatform !== undefined) Object.defineProperty(process, 'platform', realPlatform);
  });

  const groups: DesktopMenuGroup[] = [
    {
      id: 'file',
      label: 'File',
      items: [
        item({ id: 'chat.new', accelerator: ctrl('N') }),
        item({ id: 'app.quit', role: 'quit', accelerator: ctrl('Q'), separatorBefore: true }),
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        item({ id: 'layout.toggleSidebar', accelerator: ctrl('B') }),
        item({ id: 'help.about' }),
      ],
    },
  ];

  function build(shell: Shell, onSelect: (picked: DesktopMenuItem) => void = () => undefined) {
    const result = shell.setApplicationMenu(groups, { onSelect });
    return { result, menu: fake.applicationMenu ?? [] };
  }

  it('builds a menu per group, with a line before an item that asks for one', () => {
    const { result, menu } = build(makeShell());
    expect(result.refusedAccelerators).toEqual([]);
    expect(menu.map((entry) => entry.label)).toEqual(['File', 'View']);
    const file = menu[0]?.submenu ?? [];
    expect(file.map((entry) => entry.type ?? entry.label)).toEqual([
      'chat.new',
      'separator',
      'app.quit',
    ]);
  });

  it('gives the item with a role to the system and sends the others to the core', () => {
    const picked: string[] = [];
    const { menu } = build(makeShell(), (entry) => picked.push(entry.id));
    const file = menu[0]?.submenu ?? [];
    const quit = file[2];
    expect(quit?.role).toBe('quit');
    expect(quit?.click).toBeUndefined();
    const created = file[0];
    expect(created?.role).toBeUndefined();
    expect(created?.accelerator).toBe('Ctrl+N');
    // The key goes to the page; the menu only shows it.
    expect(created?.registerAccelerator).toBe(false);
    created?.click?.();
    expect(picked).toEqual(['chat.new']);
  });

  it('leaves an item with no key without one', () => {
    const { menu } = build(makeShell());
    expect(menu[1]?.submenu?.[1]?.accelerator).toBeUndefined();
  });

  it('keeps an item whose key the framework refuses, without the key, and reports it', () => {
    const refused: DesktopMenuGroup[] = [
      {
        id: 'file',
        label: 'File',
        items: [item({ id: 'chat.new', accelerator: { ...ctrl('N'), key: 'BAD' } })],
      },
    ];
    const result = makeShell().setApplicationMenu(refused, { onSelect: () => undefined });
    expect(result.refusedAccelerators).toEqual([{ id: 'chat.new', combo: 'Ctrl+BAD' }]);
    const entry = fake.applicationMenu?.[0]?.submenu?.[0];
    expect(entry?.label).toBe('chat.new');
    expect(entry?.accelerator).toBeUndefined();
  });

  it('puts the menu of the application first on macOS, and writes the meta key as Command', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    try {
      const shell = makeShell();
      const meta: DesktopMenuGroup[] = [
        {
          id: 'file',
          label: 'File',
          items: [item({ id: 'chat.new', accelerator: { ...ctrl('N'), ctrl: false, meta: true } })],
        },
      ];
      shell.setApplicationMenu(meta, { onSelect: () => undefined });
      const menu = fake.applicationMenu ?? [];
      expect(menu[0]).toEqual({ role: 'appMenu' });
      expect(menu[1]?.submenu?.[0]?.accelerator).toBe('Command+N');
      expect(shell.platform).toBe('darwin');
    } finally {
      if (platform !== undefined) Object.defineProperty(process, 'platform', platform);
    }
  });

  it('on macOS takes the About item to the menu of the application, as a plain item for the core (P12)', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    try {
      const shell = makeShell();
      const picked: string[] = [];
      const withAbout: DesktopMenuGroup[] = [
        { id: 'file', label: 'File', items: [item({ id: 'chat.new', accelerator: ctrl('N') })] },
        {
          id: 'help',
          label: 'Help',
          items: [item({ id: 'help.about', role: 'about', separatorBefore: true })],
        },
      ];
      shell.setApplicationMenu(withAbout, { onSelect: (entry) => picked.push(entry.id) });
      const menu = fake.applicationMenu ?? [];
      // The application menu, then File; the Help menu has nothing left, so it is not made.
      expect(menu.map((entry) => entry.label ?? entry.role)).toEqual(['OTheater', 'File']);
      const submenu = menu[0]?.submenu ?? [];
      expect(submenu[0]?.label).toBe('help.about');
      expect(submenu[0]?.role).toBeUndefined();
      submenu[0]?.click?.();
      expect(picked).toEqual(['help.about']);
      expect(submenu.at(-1)).toEqual({ role: 'quit' });
    } finally {
      if (platform !== undefined) Object.defineProperty(process, 'platform', platform);
    }
  });

  it('elsewhere the About item stays in the Help menu, and goes to the core, not to the system (P12)', () => {
    const picked: string[] = [];
    const withAbout: DesktopMenuGroup[] = [
      {
        id: 'help',
        label: 'Help',
        items: [item({ id: 'help.keys' }), item({ id: 'help.about', role: 'about' })],
      },
    ];
    makeShell().setApplicationMenu(withAbout, { onSelect: (entry) => picked.push(entry.id) });
    const help = fake.applicationMenu?.[0]?.submenu ?? [];
    expect(help.map((entry) => entry.label)).toEqual(['help.keys', 'help.about']);
    expect(help[1]?.role).toBeUndefined();
    help[1]?.click?.();
    expect(picked).toEqual(['help.about']);
  });

  it('has no menu of the application elsewhere', () => {
    const { menu } = build(makeShell());
    expect(menu.some((entry) => entry.role === 'appMenu')).toBe(false);
  });
});

describe('the shell', () => {
  it('names itself and takes the locale from the system once the framework is ready', () => {
    const shell = makeShell();
    expect(shell.framework).toBe('electron');
    expect(shell.version).toBe('1.2.3');
    expect(shell.systemLocale).toBe('pt-BR');
    fake.ready = false;
    expect(typeof shell.systemLocale).toBe('string');
  });

  it('turns the hardware acceleration off only when asked', () => {
    const shell = makeShell();
    shell.prepare({ disableGpu: false });
    expect(fake.gpuDisabled).toBe(0);
    shell.prepare({ disableGpu: true });
    expect(fake.gpuDisabled).toBe(1);
  });

  it('keeps the app alive when the last window is closed', () => {
    makeShell();
    expect(app.listenerCount('window-all-closed')).toBe(1);
    expect(() => app.emit('window-all-closed')).not.toThrow();
    expect(fake.quits).toBe(0);
  });

  describe('single instance', () => {
    it('exits at once when another app holds the lock', () => {
      fake.lock = false;
      const first = makeShell().requestSingleInstance(() => undefined);
      expect(first).toBe(false);
      expect(fake.exits).toEqual([0]);
    });

    it('calls the first app when a second one starts', () => {
      const seen: (readonly string[])[] = [];
      expect(makeShell().requestSingleInstance((argv) => seen.push(argv))).toBe(true);
      app.emit('second-instance', {}, ['app', '--flag']);
      expect(seen).toEqual([['app', '--flag']]);
      expect(fake.exits).toEqual([]);
    });

    it('hands the link a second instance was started with to the deep link handler', () => {
      const shell = makeShell();
      const links: string[] = [];
      shell.onDeepLink((link) => links.push(link));
      shell.requestSingleInstance(() => undefined);
      app.emit('second-instance', {}, ['app', 'otheater://open/x', '--flag']);
      expect(links).toEqual(['otheater://open/x']);
    });
  });

  describe('deep links', () => {
    it('takes the link macOS delivers as an event, and stops the system from handling it', () => {
      const links: string[] = [];
      makeShell().onDeepLink((link) => links.push(link));
      const event = fakeEvent();
      app.emit('open-url', event, 'otheater://open/y');
      expect(links).toEqual(['otheater://open/y']);
      expect(event.prevented).toBe(true);
    });

    it('takes the link in the command line of this process', () => {
      const argv = process.argv;
      process.argv = ['app', `${DEEP_LINK_SCHEME}//open/z`, '--other'];
      try {
        const links: string[] = [];
        makeShell().onDeepLink((link) => links.push(link));
        expect(links).toEqual(['otheater://open/z']);
      } finally {
        process.argv = argv;
      }
    });
  });

  describe('the route of a link (P6b)', () => {
    function open(): { window: ShellWindow; native: BrowserWindow } {
      const window = makeShell().createWindow();
      return { window, native: last(fake.windows) };
    }

    it('takes the page to a route of the web by its hash, without loading it again', async () => {
      const { window, native } = open();
      await window.openRoute('#/s/loja-api');
      expect(native.webContents.scripts).toEqual([`window.location.hash = "#/s/loja-api"`]);
      expect(native.loaded).toEqual([]);
    });

    it.each([
      'https://evil.example/',
      '#/s/a"; alert(1); "',
      '/s/a',
      '#',
      '',
      '#/' + 'x'.repeat(400),
    ])('refuses what is not a route of the web: %j', async (hash) => {
      const { window, native } = open();
      await expect(window.openRoute(hash)).rejects.toThrow('not a route of the web');
      expect(native.webContents.scripts).toEqual([]);
    });

    it('lets the page failure come out, for the core to log', async () => {
      const { window } = open();
      fake.scriptError = new Error('page is gone');
      await expect(window.openRoute('#/s/a')).rejects.toThrow('page is gone');
    });

    it('does nothing for a window that is gone', async () => {
      const { window, native } = open();
      native.destroy();
      await expect(window.openRoute('#/s/a')).resolves.toBeUndefined();
      expect(native.webContents.scripts).toEqual([]);
    });
  });

  describe('the notice (P6b)', () => {
    it('shows a quiet notice of the system', () => {
      makeShell().notify('Title', 'Body');
      expect(fake.notifications).toEqual([{ title: 'Title', body: 'Body', silent: true }]);
    });

    it('does nothing where the system has no notices, and never throws', () => {
      fake.notificationsSupported = false;
      makeShell().notify('Title', 'Body');
      expect(fake.notifications).toEqual([]);
      fake.notificationsSupported = true;
      fake.notificationThrows = true;
      expect(() => {
        makeShell().notify('Title', 'Body');
      }).not.toThrow();
    });
  });

  describe('global shortcuts', () => {
    it('says whether the system took the shortcut, and never throws', () => {
      const shell = makeShell();
      const presses: number[] = [];
      expect(shell.registerGlobalShortcut('Ctrl+Alt+K', () => presses.push(1))).toBe(true);
      fake.shortcuts.get('Ctrl+Alt+K')?.();
      expect(presses).toEqual([1]);
      fake.shortcutAccepts = false;
      expect(shell.registerGlobalShortcut('Ctrl+Alt+J', () => undefined)).toBe(false);
      fake.shortcutThrows = true;
      expect(shell.registerGlobalShortcut('nonsense', () => undefined)).toBe(false);
    });

    it('lets go of all of them', () => {
      const shell = makeShell();
      shell.registerGlobalShortcut('Ctrl+Alt+K', () => undefined);
      shell.unregisterGlobalShortcuts();
      expect(fake.shortcuts.size).toBe(0);
      expect(fake.unregisteredAll).toBe(1);
    });

    it('writes the combo of the keymap as the framework reads it, and refuses what is not a combo (P6c)', () => {
      const shell = makeShell();
      expect(shell.registerGlobalShortcut('Ctrl+Shift+Space', () => undefined)).toBe(true);
      expect([...fake.shortcuts.keys()]).toEqual(['Ctrl+Shift+Space']);
      expect(shell.registerGlobalShortcut('off', () => undefined)).toBe(false);
      expect(shell.registerGlobalShortcut('', () => undefined)).toBe(false);
      expect(fake.shortcuts.size).toBe(1);
    });

    it('writes the meta key as Command on macOS (P6c)', () => {
      const platform = Object.getOwnPropertyDescriptor(process, 'platform');
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      try {
        expect(makeShell().registerGlobalShortcut('Cmd+Shift+K', () => undefined)).toBe(true);
        expect([...fake.shortcuts.keys()]).toEqual(['Shift+Command+K']);
      } finally {
        if (platform !== undefined) Object.defineProperty(process, 'platform', platform);
      }
    });
  });

  describe('the notice with a click (P6c)', () => {
    it('calls the handler when the notice is clicked, and lets it go afterwards', () => {
      const clicks: number[] = [];
      makeShell().notify('Title', 'Body', () => clicks.push(1));
      const notice = last(fake.noticeObjects);
      notice.emit('click');
      expect(clicks).toEqual([1]);
      notice.emit('click');
      expect(clicks).toEqual([1, 1]);
    });

    it('does not listen to a click when it has no handler', () => {
      makeShell().notify('Title', 'Body');
      expect(last(fake.noticeObjects).listenerCount('click')).toBe(0);
    });
  });

  describe('openExternal', () => {
    it('opens http and https addresses', async () => {
      const shell = makeShell();
      await expect(shell.openExternal('https://example.com/a')).resolves.toBe(true);
      await expect(shell.openExternal('http://127.0.0.1:1/')).resolves.toBe(true);
      expect(fake.external).toEqual(['https://example.com/a', 'http://127.0.0.1:1/']);
    });

    it('refuses everything else, and a browser that fails', async () => {
      const shell = makeShell();
      for (const url of [
        'file:///etc/passwd',
        'javascript:alert(1)',
        'otheater://open',
        'smb://x/y',
        'nope',
      ]) {
        await expect(shell.openExternal(url)).resolves.toBe(false);
      }
      expect(fake.external).toEqual([]);
      fake.externalFails = true;
      await expect(shell.openExternal('https://example.com')).resolves.toBe(false);
    });
  });

  describe('dialogs', () => {
    const choices = [
      { id: 'configure', label: 'Set up' },
      { id: 'retry', label: 'Try again' },
      { id: 'quit', label: 'Quit' },
    ] as const;

    it('shows the choices as buttons and answers the one the person pressed', async () => {
      const shell = makeShell();
      fake.dialogResponse = 1;
      await expect(shell.promptNoService({ title: 'T', message: 'M', choices })).resolves.toBe(
        'retry',
      );
      expect(fake.dialogs[0]).toMatchObject({
        title: 'T',
        detail: 'M',
        buttons: ['Set up', 'Try again', 'Quit'],
        defaultId: 0,
        cancelId: 2,
      });
    });

    it('closing the dialog is the quit button', async () => {
      const shell = makeShell();
      const two = [choices[1], choices[2]];
      await makeShell().promptNoService({ title: 'T', message: 'M', choices: two });
      expect(fake.dialogs[0]).toMatchObject({ cancelId: 1 });
      fake.dialogResponse = 9;
      await expect(shell.promptNoService({ title: 'T', message: 'M', choices })).resolves.toBe(
        'quit',
      );
    });

    describe('the question of the update (P8b)', () => {
      const prompt = { title: 'T', message: 'M', yes: 'Restart', no: 'Later', timeoutMs: 5000 };

      it('answers yes only for the first button', async () => {
        const shell = makeShell();
        fake.dialogResponse = 0;
        await expect(shell.confirm(prompt)).resolves.toBe(true);
        expect(fake.dialogs[0]).toMatchObject({
          type: 'question',
          title: 'T',
          detail: 'M',
          buttons: ['Restart', 'Later'],
          defaultId: 1,
          cancelId: 1,
        });
        fake.dialogResponse = 1;
        await expect(shell.confirm(prompt)).resolves.toBe(false);
      });

      it('takes no answer after the time as "no" and closes the dialog', async () => {
        vi.useFakeTimers();
        try {
          fake.dialogHangs = true;
          const answer = makeShell().confirm(prompt);
          await vi.advanceTimersByTimeAsync(4999);
          const signal = fake.dialogs[0]?.signal as AbortSignal;
          expect(signal.aborted).toBe(false);
          await vi.advanceTimersByTimeAsync(1);
          expect(signal.aborted).toBe(true);
          await expect(answer).resolves.toBe(false);
        } finally {
          vi.useRealTimers();
        }
      });
    });

    it('shows a plain message', async () => {
      await makeShell().showMessage('Title', 'Body');
      expect(fake.dialogs[0]).toMatchObject({ type: 'error', title: 'Title', detail: 'Body' });
    });
  });

  describe('quitting', () => {
    it('holds a quit for the core, which calls quit() when it is done', () => {
      const shell = makeShell();
      const reasons: string[] = [];
      shell.onQuitRequested((reason) => reasons.push(reason));
      const first = fakeEvent();
      app.emit('before-quit', first);
      expect(first.prevented).toBe(true);
      expect(reasons).toEqual(['user']);
      shell.quit();
      expect(fake.quits).toBe(1);
      const second = fakeEvent();
      app.emit('before-quit', second);
      expect(second.prevented).toBe(false);
      expect(reasons).toEqual(['user']);
    });

    it('takes SIGTERM and SIGINT as a quit by the system', () => {
      const handlers = new Map<string, () => void>();
      vi.spyOn(process, 'on').mockImplementation(((event: string, handler: () => void) => {
        handlers.set(event, handler);
        return process;
      }) as unknown as typeof process.on);
      const reasons: string[] = [];
      makeShell().onQuitRequested((reason) => reasons.push(reason));
      handlers.get('SIGTERM')?.();
      handlers.get('SIGINT')?.();
      expect(reasons).toEqual(['system', 'system']);
    });
  });

  describe('graphics problems', () => {
    it('tells a GPU process that failed to start or crashed, and nothing else', () => {
      const problems: string[] = [];
      makeShell().onGpuProblem((problem) => problems.push(problem));
      app.emit('child-process-gone', {}, { type: 'GPU', reason: 'launch-failed' });
      app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed' });
      app.emit('child-process-gone', {}, { type: 'GPU', reason: 'clean-exit' });
      app.emit('child-process-gone', {}, { type: 'Utility', reason: 'crashed' });
      expect(problems).toEqual(['init_failed', 'crash']);
    });
  });
});
