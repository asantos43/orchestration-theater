// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientEvent } from '@otheater/protocol';
import { ABOUT_CHANNELS } from '../shell/about-channels.js';
import {
  About,
  ABOUT_REJECTED_EVENT_INTERVAL_MS,
  ABOUT_SPLASH_MIN_MS,
  type AboutDeps,
} from './about.js';
import { FakeShell } from './app.test-support.js';

const ORIGIN = 'http://127.0.0.1:7420';

interface Rig {
  readonly shell: FakeShell;
  readonly about: About;
  readonly events: ClientEvent[];
  readonly logs: { level: string; message: string }[];
  readonly clock: { now: number };
}

function rig(overrides: Partial<AboutDeps> = {}): Rig {
  const shell = new FakeShell();
  const events: ClientEvent[] = [];
  const logs: { level: string; message: string }[] = [];
  const clock = { now: 1_000 };
  const about = new About({
    shell,
    log: (level, message) => logs.push({ level, message }),
    emit: (event) => events.push(event),
    translate: () => (key: string) => key,
    now: () => clock.now,
    origin: () => ORIGIN,
    onNavigation: () => 'deny',
    ...overrides,
  });
  return { shell, about, events, logs, clock };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('About: the window', () => {
  it('opens one small window with #/about on the address of the daemon', async () => {
    const r = rig();
    await r.about.open();
    expect(r.shell.aboutWindows).toHaveLength(1);
    const window = r.shell.aboutWindow;
    expect(window?.options).toEqual({
      kind: 'window',
      width: 560,
      height: 640,
      title: 'about.windowTitle',
    });
    expect(window?.loaded).toEqual([`${ORIGIN}/#/about`]);
    expect(window?.visible).toBe(true);
    expect(r.about.windowOpen).toBe(true);
  });

  it('is unique: a second call focuses the open window, even while it loads', async () => {
    const r = rig();
    const first = r.about.open();
    const second = r.about.open();
    await Promise.all([first, second]);
    expect(r.shell.aboutWindows).toHaveLength(1);
    await r.about.open();
    expect(r.shell.aboutWindows).toHaveLength(1);
    expect(r.shell.aboutWindow?.focused).toBe(1);
  });

  it('the page asks to close: the window is freed and the next call makes another', async () => {
    const r = rig();
    await r.about.open();
    r.shell.aboutWindow?.bridge?.onClose();
    expect(r.shell.aboutWindow?.destroyed).toBe(true);
    expect(r.about.windowOpen).toBe(false);
    await r.about.open();
    expect(r.shell.aboutWindows).toHaveLength(2);
  });

  it('a window the system closed is forgotten, with no second destroy', async () => {
    const r = rig();
    await r.about.open();
    const window = r.shell.aboutWindow;
    window?.closeBySystem();
    expect(r.about.windowOpen).toBe(false);
    expect(window?.calls).not.toContain('destroy');
    await r.about.open();
    expect(r.shell.aboutWindows).toHaveLength(2);
  });

  it('a page that does not load is a warning and the event, and the next call tries again', async () => {
    const r = rig();
    r.shell.aboutLoadError = new Error('refused');
    await r.about.open();
    expect(r.events).toEqual([{ type: 'desktop.about.load_failed', data: { kind: 'window' } }]);
    expect(r.logs.some((log) => log.level === 'warn' && log.message.includes('refused'))).toBe(
      true,
    );
    expect(r.shell.aboutWindow?.destroyed).toBe(true);
    expect(r.shell.aboutWindow?.visible).toBe(false);
    expect(r.about.windowOpen).toBe(false);
    r.shell.aboutLoadError = undefined;
    await r.about.open();
    expect(r.shell.aboutWindows).toHaveLength(2);
    expect(r.shell.aboutWindow?.visible).toBe(true);
  });

  it('with no web address yet it opens nothing and says so', async () => {
    const r = rig({ origin: () => undefined });
    await r.about.open();
    expect(r.shell.aboutWindows).toEqual([]);
    expect(r.logs.some((log) => log.level === 'warn')).toBe(true);
  });

  it('gives the navigation filter of the app to the window', async () => {
    const onNavigation = vi.fn(() => 'allow' as const);
    const r = rig({ onNavigation });
    await r.about.open();
    expect(r.shell.aboutWindow?.onNav?.('http://127.0.0.1:7420/#/x')).toBe('allow');
    expect(onNavigation).toHaveBeenCalledWith('http://127.0.0.1:7420/#/x');
  });

  it('destroy frees the windows and opens no more', async () => {
    const r = rig();
    await r.about.open();
    r.about.destroy();
    expect(r.shell.aboutWindow?.destroyed).toBe(true);
    await r.about.open();
    await r.about.openSplash();
    expect(r.shell.aboutWindows).toHaveLength(1);
  });
});

describe('About: the splash', () => {
  it('opens a small window with #/about/splash, only once', async () => {
    const r = rig();
    await r.about.openSplash();
    await r.about.openSplash();
    expect(r.shell.aboutWindows).toHaveLength(1);
    expect(r.shell.aboutWindow?.options).toMatchObject({ kind: 'splash', width: 560, height: 360 });
    expect(r.shell.aboutWindow?.loaded).toEqual([`${ORIGIN}/#/about/splash`]);
    expect(r.about.splashOpen).toBe(true);
  });

  it('stays its minimum time on screen when the main window finished sooner', async () => {
    vi.useFakeTimers();
    const r = rig();
    await r.about.openSplash();
    r.clock.now += 500;
    r.about.closeSplash();
    expect(r.about.splashOpen).toBe(true);
    // A second request does not set a second timer.
    r.about.closeSplash();
    await vi.advanceTimersByTimeAsync(ABOUT_SPLASH_MIN_MS - 500 - 1);
    expect(r.about.splashOpen).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.about.splashOpen).toBe(false);
    expect(r.shell.aboutWindow?.destroyed).toBe(true);
  });

  it('closes at once when the minimum time has passed, or when asked to', async () => {
    const r = rig();
    await r.about.openSplash();
    r.clock.now += ABOUT_SPLASH_MIN_MS;
    r.about.closeSplash();
    expect(r.about.splashOpen).toBe(false);
    await r.about.openSplash();
    r.about.closeSplash({ immediate: true });
    expect(r.about.splashOpen).toBe(false);
    r.about.closeSplash();
  });

  it('takes its minimum time from app.desktop.about.splash_min (N463)', async () => {
    vi.useFakeTimers();
    const r = rig({ splashMinMs: () => 4_000 });
    await r.about.openSplash();
    r.clock.now += 500;
    r.about.closeSplash();
    await vi.advanceTimersByTimeAsync(4_000 - 500 - 1);
    expect(r.about.splashOpen).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.about.splashOpen).toBe(false);
  });

  it('with splash_min 0 the splash closes as soon as the main window loads (N463)', async () => {
    const r = rig({ splashMinMs: () => 0 });
    await r.about.openSplash();
    r.about.closeSplash();
    expect(r.about.splashOpen).toBe(false);
    expect(r.shell.aboutWindow?.destroyed).toBe(true);
  });

  it('with splash_min at its limit of 10s it waits the whole time (N463)', async () => {
    vi.useFakeTimers();
    const r = rig({ splashMinMs: () => 10_000 });
    await r.about.openSplash();
    r.about.closeSplash();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(r.about.splashOpen).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.about.splashOpen).toBe(false);
  });

  it('the page closes it (Esc or a click)', async () => {
    const r = rig();
    await r.about.openSplash();
    r.shell.aboutWindow?.bridge?.onClose();
    expect(r.about.splashOpen).toBe(false);
  });

  it('opening the window closes the splash, and the timer does not close the new one', async () => {
    vi.useFakeTimers();
    const r = rig();
    await r.about.openSplash();
    r.about.closeSplash();
    await r.about.open();
    expect(r.about.splashOpen).toBe(false);
    expect(r.about.windowOpen).toBe(true);
    await vi.advanceTimersByTimeAsync(ABOUT_SPLASH_MIN_MS * 2);
    expect(r.about.windowOpen).toBe(true);
  });

  it('a splash that does not load is the event with kind splash', async () => {
    const r = rig();
    r.shell.aboutLoadError = new Error('refused');
    await r.about.openSplash();
    expect(r.events).toEqual([{ type: 'desktop.about.load_failed', data: { kind: 'splash' } }]);
    expect(r.about.splashOpen).toBe(false);
  });
});

describe('About: the messages of the page that the shell dropped', () => {
  it('goes to the log and, once a minute per reason, to desktop.about.rejected', async () => {
    const r = rig();
    await r.about.open();
    const bridge = r.shell.aboutWindow?.bridge;
    bridge?.onRejected('sender', ABOUT_CHANNELS.close);
    bridge?.onRejected('sender', ABOUT_CHANNELS.close);
    bridge?.onRejected('payload', ABOUT_CHANNELS.close);
    expect(r.events).toEqual([
      { type: 'desktop.about.rejected', data: { reason: 'sender', channel: 'close' } },
      { type: 'desktop.about.rejected', data: { reason: 'payload', channel: 'close' } },
    ]);
    expect(r.logs.filter((log) => log.message.includes('dropped a message'))).toHaveLength(3);
    r.clock.now += ABOUT_REJECTED_EVENT_INTERVAL_MS;
    bridge?.onRejected('sender', ABOUT_CHANNELS.close);
    expect(r.events).toHaveLength(3);
  });

  it('a channel the app does not know is logged and has no event', async () => {
    const r = rig();
    await r.about.open();
    r.shell.aboutWindow?.bridge?.onRejected('sender', 'otheater:about:other');
    expect(r.events).toEqual([]);
    expect(r.logs.some((log) => log.message.includes('otheater:about:other'))).toBe(true);
  });
});
