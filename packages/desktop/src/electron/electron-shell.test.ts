// SPDX-License-Identifier: MPL-2.0
import type { DesktopMenuGroup, DesktopMenuItem } from '@otheater/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Shell, ShellWindow } from '../shell/contract.js';
import {
  app,
  fake,
  fakeEvent,
  resetFake,
  type BrowserWindow,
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
