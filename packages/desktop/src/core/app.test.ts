// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it, vi } from 'vitest';
import {
  DEEP_LINK_QUEUE_LIMIT,
  DesktopApp,
  HIDDEN_FLAG,
  TRAY_ABOUT,
  TRAY_QUICK,
  TRAY_QUIT,
  TRAY_SHOW,
} from './app.js';
import {
  DATA_DIR,
  harness,
  scriptedOt,
  WEB_ORIGIN,
  WEB_URL,
  webError,
  webOk,
  type Harness,
} from './app.test-support.js';

const build = (options: ConstructorParameters<typeof DesktopApp>[0]): DesktopApp =>
  new DesktopApp(options);

function types(h: Harness): string[] {
  return h.api.events.map((event) => event.type);
}

describe('DesktopApp: the start', () => {
  it('asks ot for the address, loads it, shows the window and tells the daemon it started', async () => {
    const ot = scriptedOt([webOk()]);
    const h = await harness(build, { ot: ot.run });
    h.api.config = { app: { desktop: { zoom: 'reset' } }, ui: { locale: 'pt-BR' } };
    const app = h.make();
    await app.run();

    expect(ot.calls).toEqual([['web', '--json', '--surface', 'desktop']]);
    expect(h.shell.prepared).toEqual({ disableGpu: false });
    expect(h.shell.lockRequested).toBe(1);
    expect(h.shell.window.loaded).toEqual([WEB_URL]);
    expect(h.shell.window.visible).toBe(true);
    expect(h.shell.window.calls).toContain('focus');
    expect(app.origin).toBe(WEB_ORIGIN);
    expect(h.shell.tray).toBeDefined();
    expect(h.shell.menus.length).toBeGreaterThanOrEqual(2);
    await vi.waitFor(() => {
      expect(h.api.events).toContainEqual({
        type: 'desktop.started',
        data: { version: '9.9.9', platform: 'linux', framework: 'electron' },
      });
    });
    // The configuration of the daemon is the one in force after the load.
    expect(app.settings.zoom).toBe('reset');
  });

  it('turns the graphics acceleration off with gpu: off', async () => {
    const h = await harness(build, { settings: { gpu: 'off' } });
    await h.make().run();
    expect(h.shell.prepared).toEqual({ disableGpu: true });
  });

  it('with instance: single, leaves when another app holds the lock', async () => {
    const ot = scriptedOt([webOk()]);
    const h = await harness(build, { ot: ot.run });
    h.shell.lock = false;
    await h.make().run();
    expect(ot.calls).toEqual([]);
    expect(h.shell.window.loaded).toEqual([]);
  });

  it('with instance: single, a second app brings the window to the front', async () => {
    const h = await harness(build);
    await h.make().run();
    h.shell.window.hide();
    h.shell.onSecond?.(['otheater']);
    expect(h.shell.window.visible).toBe(true);
  });

  it('with instance: multi, never asks for the lock', async () => {
    const h = await harness(build, { settings: { instance: 'multi' } });
    await h.make().run();
    expect(h.shell.lockRequested).toBe(0);
    expect(h.shell.window.loaded).toEqual([WEB_URL]);
  });

  it('with start: login, tells the shell; with manual, does not', async () => {
    const login = await harness(build, { settings: { start: 'login' } });
    await login.make().run();
    expect(login.shell.startAtLogin).toEqual([true]);
    const manual = await harness(build);
    await manual.make().run();
    expect(manual.shell.startAtLogin).toEqual([]);
  });

  it('starts hidden in the tray with --hidden, and shows the window without a tray', async () => {
    const hidden = await harness(build);
    await hidden.make({ argv: ['app', HIDDEN_FLAG] }).run();
    expect(hidden.shell.window.visible).toBe(false);
    const noTray = await harness(build);
    noTray.shell.trayAvailable = false;
    await noTray.make({ argv: ['app', HIDDEN_FLAG] }).run();
    expect(noTray.shell.window.visible).toBe(true);
  });

  it('works without a session when the page never gets the cookie', async () => {
    const h = await harness(build);
    h.shell.window.cookie = undefined;
    await h.make().run();
    expect(h.api.events).toEqual([]);
    expect(
      h.logs.some((log) => log.level === 'warn' && log.message.includes('session cookie')),
    ).toBe(true);
  });

  it('keeps the settings it had when the configuration cannot be read', async () => {
    const h = await harness(build, { settings: { close: 'quit' } });
    h.api.configError = new Error('500');
    const app = h.make();
    await app.run();
    expect(app.settings.close).toBe('quit');
    await vi.waitFor(() => {
      expect(types(h)).toContain('desktop.started');
    });
  });
});

describe('DesktopApp: no daemon', () => {
  it('assistant mode offers configure, retry and quit, and quits on the answer', async () => {
    const h = await harness(build, { ot: scriptedOt([webError('no_daemon')]).run });
    h.shell.answers = ['quit'];
    await h.make().run();
    expect(h.shell.prompts).toHaveLength(1);
    const prompt = h.shell.prompts[0];
    expect(prompt?.choices.map((choice) => choice.id)).toEqual(['configure', 'retry', 'quit']);
    expect(prompt?.message).toContain('ot init');
    expect(h.shell.window.loaded).toEqual([]);
    expect(h.shell.quits).toBe(1);
  });

  it('message mode explains and shows the command, with no configure button', async () => {
    const h = await harness(build, {
      settings: { noService: 'message' },
      ot: scriptedOt([webError('serve_off')]).run,
    });
    await h.make().run();
    const prompt = h.shell.prompts[0];
    expect(prompt?.choices.map((choice) => choice.id)).toEqual(['retry', 'quit']);
    expect(prompt?.message).toContain('serve.enabled');
    expect(prompt?.message).toContain('ot init');
  });

  it('configure runs `ot init --no-tui` and then tries again', async () => {
    const ot = scriptedOt([
      webError('no_daemon'),
      { exitCode: 0, stdout: '', stderr: '' },
      webOk(),
    ]);
    const h = await harness(build, { ot: ot.run });
    h.shell.answers = ['configure'];
    await h.make().run();
    expect(ot.calls).toEqual([
      ['web', '--json', '--surface', 'desktop'],
      ['init', '--no-tui'],
      ['web', '--json', '--surface', 'desktop'],
    ]);
    expect(h.shell.window.loaded).toEqual([WEB_URL]);
    expect(h.shell.quits).toBe(0);
  });

  it('shows why the assistant failed and offers the dialog again', async () => {
    const ot = scriptedOt([webError('no_daemon'), { exitCode: 2, stdout: '', stderr: 'boom\n' }]);
    const h = await harness(build, { ot: ot.run });
    h.shell.answers = ['configure', 'quit'];
    await h.make().run();
    expect(h.shell.messages).toHaveLength(1);
    expect(h.shell.messages[0]?.message).toContain('boom');
    expect(h.shell.prompts).toHaveLength(2);
    expect(h.shell.quits).toBe(1);
  });

  it('retry asks ot again, and the events wait for the session', async () => {
    const h = await harness(build, {
      ot: scriptedOt([webError('unreachable'), webOk()]).run,
    });
    h.shell.answers = ['retry'];
    await h.make().run();
    expect(h.shell.window.loaded).toEqual([WEB_URL]);
    await vi.waitFor(() => {
      expect(types(h)).toEqual(['desktop.no_service', 'desktop.started']);
    });
    expect(h.api.events[0]).toEqual({
      type: 'desktop.no_service',
      data: { action: 'assistant', reason: 'unreachable' },
    });
  });

  it('treats a page that fails to load as an unreachable daemon', async () => {
    const h = await harness(build);
    h.shell.window.loadError = new Error('ERR_CONNECTION_REFUSED');
    h.shell.answers = ['quit'];
    const app = h.make();
    await app.run();
    expect(h.shell.prompts).toHaveLength(1);
    expect(app.origin).toBeUndefined();
  });

  it('refuses an address that is not http(s)', async () => {
    const h = await harness(build, { ot: scriptedOt([webOk('file:///etc/passwd')]).run });
    await h.make().run();
    expect(h.shell.window.loaded).toEqual([]);
    expect(h.shell.prompts).toHaveLength(1);
  });

  it('says so and quits when there is no ot', async () => {
    const h = await harness(build, { ot: undefined });
    await h.make().run();
    expect(h.shell.messages).toHaveLength(1);
    expect(h.shell.messages[0]?.title).toContain('ot');
    expect(h.shell.quits).toBe(1);
  });

  it('says so and quits when ot does not start', async () => {
    const h = await harness(build, {
      ot: scriptedOt([{ exitCode: undefined, stdout: '', stderr: '', spawnError: 'ENOENT' }]).run,
    });
    await h.make().run();
    expect(h.shell.messages).toHaveLength(1);
    expect(h.shell.prompts).toHaveLength(0);
    expect(h.shell.quits).toBe(1);
  });
});

describe('DesktopApp: closing', () => {
  it('close: tray hides the window, keeps the app and tells the daemon', async () => {
    const h = await harness(build);
    await h.make().run();
    expect(h.shell.window.onClose?.()).toBe('prevent');
    expect(h.shell.window.visible).toBe(false);
    expect(h.shell.quits).toBe(0);
    await vi.waitFor(() => {
      expect(types(h)).toContain('desktop.closed_to_tray');
    });
  });

  it('close: quit ends the app', async () => {
    const h = await harness(build, { settings: { close: 'quit' } });
    await h.make().run();
    expect(h.shell.tray).toBeUndefined();
    expect(h.shell.window.onClose?.()).toBe('prevent');
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    expect(h.api.events.find((event) => event.type === 'desktop.quit')?.data).toMatchObject({
      reason: 'user',
    });
  });

  it('close: tray with no tray in the system quits instead', async () => {
    const h = await harness(build);
    h.shell.trayAvailable = false;
    await h.make().run();
    expect(h.logs.some((log) => log.message.includes('no tray'))).toBe(true);
    h.shell.window.onClose?.();
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
  });

  it('the tray shows the window and quits', async () => {
    const h = await harness(build);
    await h.make().run();
    const tray = h.shell.tray;
    expect(tray?.options.items.map((item) => item.id)).toEqual([
      TRAY_SHOW,
      TRAY_QUICK,
      TRAY_ABOUT,
      TRAY_QUIT,
    ]);
    h.shell.window.hide();
    tray?.options.onClick();
    expect(h.shell.window.visible).toBe(true);
    h.shell.window.hide();
    tray?.options.onSelect(TRAY_SHOW);
    expect(h.shell.window.visible).toBe(true);
    tray?.options.onSelect(TRAY_QUIT);
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    expect(tray?.destroyed).toBe(true);
  });

  it('quits once: sends desktop.quit, keeps the zoom, releases the shortcuts', async () => {
    let now = 1000;
    const h = await harness(build);
    const app = h.make({ now: () => now });
    await app.run();
    h.shell.window.zoom = 1.25;
    now = 6000;
    h.shell.quitRequested?.('system');
    h.shell.quitRequested?.('user');
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    expect(app.quitting).toBe(true);
    expect(h.shell.unregistered).toBe(1);
    expect(h.state.writes.at(-1)).toEqual({ zoom: 1.25 });
    const quitEvents = h.api.events.filter((event) => event.type === 'desktop.quit');
    expect(quitEvents).toEqual([
      { type: 'desktop.quit', data: { reason: 'system', uptimeMs: 5000 } },
    ]);
    // While quitting, the window may close.
    expect(h.shell.window.onClose?.()).toBe('allow');
  });

  it('does not wait for a daemon that is gone', async () => {
    const h = await harness(build);
    await h.make().run();
    h.api.sendError = new Error('down');
    h.shell.quitRequested?.('user');
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
  });
});

describe('DesktopApp: navigation', () => {
  it('follows the daemon, sends sites to the system browser and blocks the rest', async () => {
    const h = await harness(build);
    await h.make().run();
    const nav = h.shell.window.onNav;
    expect(nav?.(`${WEB_ORIGIN}/chat`)).toBe('allow');
    expect(nav?.('https://example.com/docs')).toBe('deny');
    expect(nav?.('http://127.0.0.1:41501/')).toBe('deny');
    expect(nav?.('file:///etc/passwd')).toBe('deny');
    expect(nav?.('javascript:alert(1)')).toBe('deny');
    expect(nav?.('otheater://open')).toBe('deny');
    expect(h.shell.external).toEqual(['https://example.com/docs', 'http://127.0.0.1:41501/']);
  });

  it('allows nothing before it knows the origin of the daemon', async () => {
    const h = await harness(build, { ot: scriptedOt([webError('no_daemon')]).run });
    await h.make().run();
    expect(h.shell.window.onNav?.(WEB_URL)).toBe('deny');
  });
});

describe('DesktopApp: zoom', () => {
  it('remember opens at the zoom of the last run, within the limits', async () => {
    const h = await harness(build);
    h.state.state = { zoom: 1.5 };
    await h.make().run();
    expect(h.shell.window.zoom).toBe(1.5);
    const broken = await harness(build);
    broken.state.state = { zoom: 99 };
    await broken.make().run();
    expect(broken.shell.window.zoom).toBe(3);
  });

  it('reset opens at 100% and keeps nothing', async () => {
    const h = await harness(build, { settings: { zoom: 'reset' } });
    h.state.state = { zoom: 1.5 };
    await h.make().run();
    expect(h.shell.window.zoom).toBe(1);
    h.shell.window.onZoom?.(1.8);
    h.shell.quitRequested?.('user');
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    expect(h.state.writes).toEqual([]);
  });

  it('remember writes the zoom the person sets', async () => {
    const h = await harness(build);
    await h.make().run();
    h.shell.window.onZoom?.(1.2);
    await vi.waitFor(() => {
      expect(h.state.writes).toContainEqual({ zoom: 1.2 });
    });
  });
});

describe('DesktopApp: menu, shortcuts and events', () => {
  it('builds the menu from the registry with the keymap in force', async () => {
    const h = await harness(build);
    h.api.config = { app: { keymap: { preset: 'agents' } }, ui: { locale: 'pt-BR' } };
    await h.make().run();
    const last = h.shell.menus.at(-1);
    expect(last?.groups.length).toBeGreaterThan(0);
    expect(last?.groups.flatMap((group) => group.items).some((item) => item.role === 'quit')).toBe(
      true,
    );
    // The language of the config is the one of the menu.
    const first = h.shell.menus[0];
    expect(first?.groups.map((group) => group.label)).not.toEqual(
      last?.groups.map((group) => group.label),
    );
  });

  it('sends the key of a menu item the web answers by key', async () => {
    const h = await harness(build);
    await h.make().run();
    const last = h.shell.menus.at(-1);
    const item = last?.groups
      .flatMap((group) => group.items)
      .find((candidate) => candidate.role === undefined && candidate.accelerator !== undefined);
    expect(item).toBeDefined();
    if (item === undefined) return;
    last?.options.onSelect(item);
    expect(h.shell.window.keys).toEqual([item.accelerator]);
  });

  it('tells the daemon once about a key the system refused', async () => {
    const h = await harness(build);
    h.shell.refusedAccelerators = [{ id: 'layout.toggleSidebar', combo: 'Ctrl+B' }];
    await h.make().run();
    await vi.waitFor(() => {
      expect(types(h)).toContain('desktop.shortcut_unavailable');
    });
    const events = h.api.events.filter((event) => event.type === 'desktop.shortcut_unavailable');
    expect(events).toEqual([
      {
        type: 'desktop.shortcut_unavailable',
        data: { kind: 'accelerator', action: 'layout.toggle_sidebar', combo: 'Ctrl+B' },
      },
    ]);
  });

  it('registers a global shortcut and tells the daemon when the system refuses it', async () => {
    const h = await harness(build);
    const app = h.make();
    await app.run();
    expect(app.registerGlobalShortcut('app.quickChat', 'Ctrl+Alt+K', () => undefined)).toBe(true);
    h.shell.shortcutAccepts = false;
    expect(app.registerGlobalShortcut('app.quickChat', 'Ctrl+Alt+K', () => undefined)).toBe(false);
    await vi.waitFor(() => {
      expect(h.api.events).toContainEqual({
        type: 'desktop.shortcut_unavailable',
        data: { kind: 'global', action: 'app.quick_chat', combo: 'Ctrl+Alt+K' },
      });
    });
  });

  it('tells the daemon about a graphics problem', async () => {
    const h = await harness(build);
    await h.make().run();
    h.shell.gpuProblem?.('crash');
    await vi.waitFor(() => {
      expect(h.api.events).toContainEqual({
        type: 'desktop.gpu_fallback',
        data: { reason: 'crash' },
      });
    });
  });

  it('says so and quits when the catalogs cannot be read', async () => {
    const h = await harness(build);
    const app = h.make({ resources: () => Promise.reject(new Error('no catalog')) });
    await app.run();
    expect(h.shell.messages[0]?.message).toContain('no catalog');
    expect(h.shell.quits).toBe(1);
  });
});

describe('DesktopApp: the presence file (P8b)', () => {
  it('writes it after the page loads, with the pid, the version, the executable and the start', async () => {
    const h = await harness(build);
    await h.make({ now: () => 1_000_000 }).run();
    expect(h.presence.writes).toEqual([
      {
        dataDir: DATA_DIR,
        presence: {
          v: 1,
          pid: 4242,
          version: '9.9.9',
          exe: '/opt/otheater/desktop/otheater-desktop',
          startedAt: 1_000_000,
        },
      },
    ]);
  });

  it('removes it on quit, when the pid in it is its own', async () => {
    const h = await harness(build);
    await h.make().run();
    h.shell.quitRequested?.('user');
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    expect(h.presence.removes).toEqual([{ dataDir: DATA_DIR, pid: 4242 }]);
    expect(h.presence.files.size).toBe(0);
  });

  it('leaves the file of another app in place', async () => {
    const h = await harness(build);
    await h.make().run();
    const other = { v: 1 as const, pid: 7, version: '9', exe: '/x', startedAt: 1 };
    h.presence.files.set(DATA_DIR, other);
    h.shell.quitRequested?.('user');
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    expect(h.presence.files.get(DATA_DIR)).toEqual(other);
  });

  it('says so when `ot web` gave no data folder, and writes nothing', async () => {
    const h = await harness(build, { ot: scriptedOt([webOk(WEB_URL, null)]).run });
    await h.make().run();
    expect(h.presence.writes).toEqual([]);
    await vi.waitFor(() => {
      expect(h.api.events).toContainEqual({
        type: 'desktop.presence_unavailable',
        data: { reason: 'no_data_dir' },
      });
    });
    h.shell.quitRequested?.('user');
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    expect(h.presence.removes).toEqual([]);
  });

  it('says so when the file cannot be written, and does not try to remove it', async () => {
    const h = await harness(build);
    h.presence.writeError = new Error('read-only');
    await h.make().run();
    await vi.waitFor(() => {
      expect(h.api.events).toContainEqual({
        type: 'desktop.presence_unavailable',
        data: { reason: 'write_failed' },
      });
    });
    expect(h.logs.some((log) => log.level === 'warn' && log.message.includes('read-only'))).toBe(
      true,
    );
    h.shell.quitRequested?.('user');
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    expect(h.presence.removes).toEqual([]);
  });

  it('still quits when the file cannot be removed', async () => {
    const h = await harness(build);
    await h.make().run();
    h.presence.removeError = new Error('busy');
    h.shell.quitRequested?.('user');
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    expect(h.logs.some((log) => log.message.includes('busy'))).toBe(true);
  });
});

describe('DesktopApp: the quit the daemon asks for an update (P8b)', () => {
  const NOW = 5_000_000;
  const request = (extra: Record<string, unknown> = {}) => ({
    version: '1.2.3',
    mode: 'idle' as const,
    timeoutMs: 60_000,
    at: NOW,
    ...extra,
  });

  async function started(overrides: Parameters<Harness['make']>[0] = {}) {
    const h = await harness(build);
    const app = h.make({ now: () => NOW, ...overrides });
    await app.run();
    const watcher = h.api.watcher;
    if (watcher === undefined) throw new Error('the app did not listen to the stream');
    return { h, app, watcher };
  }

  it('listens once the page has a session, and stops when it quits', async () => {
    const { h } = await started();
    expect(h.api.watches).toBe(1);
    h.shell.quitRequested?.('user');
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    expect(h.api.stops).toBe(1);
  });

  it('does not listen without a session', async () => {
    const h = await harness(build);
    h.shell.window.cookie = undefined;
    await h.make().run();
    expect(h.api.watches).toBe(0);
  });

  it('in idle mode quits now, for the reason update, and takes the presence file away', async () => {
    const { h, watcher } = await started();
    watcher.onRequest(request());
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    expect(h.shell.confirms).toEqual([]);
    expect(h.api.events).toContainEqual({
      type: 'desktop.quit',
      data: { reason: 'update', uptimeMs: 0 },
    });
    expect(h.presence.files.size).toBe(0);
  });

  it('in idle mode waits while the hook says the app is busy', async () => {
    let busy = true;
    const { h, watcher } = await started({ isIdle: () => !busy });
    watcher.onRequest(request());
    await Promise.resolve();
    expect(h.shell.quits).toBe(0);
    busy = false;
    watcher.onRequest(request());
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
  });

  it('in idle mode waits while there is text typed in the quick chat (P6c)', async () => {
    const { h, watcher } = await started();
    h.shell.shortcuts[0]?.onPress();
    await vi.waitFor(() => {
      expect(h.shell.quickWindow?.visible).toBe(true);
    });
    h.shell.quickWindow?.bridge?.onDraft(true);
    watcher.onRequest(request());
    await Promise.resolve();
    expect(h.shell.quits).toBe(0);
    // The text goes away (the person sent it or cleared the box): the next request is taken.
    h.shell.quickWindow?.bridge?.onDraft(false);
    watcher.onRequest(request());
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
  });

  it('in ask mode asks, with the version, and quits on yes', async () => {
    const { h, watcher } = await started();
    h.shell.confirmAnswers = [true];
    watcher.onRequest(request({ mode: 'ask', timeoutMs: 300_000 }));
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    const prompt = h.shell.confirms[0];
    expect(prompt?.message).toContain('1.2.3');
    expect(prompt).toMatchObject({ yes: 'Restart now', no: 'Later', timeoutMs: 300_000 });
    expect(h.api.events).toContainEqual({
      type: 'desktop.quit',
      data: { reason: 'update', uptimeMs: 0 },
    });
  });

  it('in ask mode keeps running on no, and on no answer', async () => {
    const { h, watcher } = await started();
    h.shell.confirmAnswers = [false];
    watcher.onRequest(request({ mode: 'ask' }));
    await vi.waitFor(() => {
      expect(h.shell.confirms).toHaveLength(1);
    });
    await Promise.resolve();
    expect(h.shell.quits).toBe(0);
    expect(h.presence.files.size).toBe(1);
    // The shell answers "no" at the end of the time; the next request asks again.
    watcher.onRequest(request({ mode: 'ask' }));
    await vi.waitFor(() => {
      expect(h.shell.confirms).toHaveLength(2);
    });
    expect(h.shell.quits).toBe(0);
  });

  it('gives the dialog what is left of the time of the request', async () => {
    const { h, watcher } = await started();
    watcher.onRequest(request({ mode: 'ask', timeoutMs: 300_000, at: NOW - 100_000 }));
    await vi.waitFor(() => {
      expect(h.shell.confirms).toHaveLength(1);
    });
    expect(h.shell.confirms[0]?.timeoutMs).toBe(200_000);
  });

  it('asks once at a time', async () => {
    const { h, watcher } = await started();
    let answer: (yes: boolean) => void = () => undefined;
    h.shell.confirmAnswers = [
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
    ];
    watcher.onRequest(request({ mode: 'ask' }));
    watcher.onRequest(request({ mode: 'ask' }));
    await vi.waitFor(() => {
      expect(h.shell.confirms).toHaveLength(1);
    });
    answer(false);
    await Promise.resolve();
    expect(h.shell.confirms).toHaveLength(1);
    expect(h.shell.quits).toBe(0);
  });

  it('ignores a request that is past its time (a replay after a reconnection)', async () => {
    const { h, watcher } = await started();
    watcher.onRequest(request({ at: NOW - 60_001 }));
    watcher.onRequest(request({ mode: 'ask', at: NOW - 60_001 }));
    await Promise.resolve();
    expect(h.shell.quits).toBe(0);
    expect(h.shell.confirms).toEqual([]);
  });

  it('ignores a request while it is already quitting', async () => {
    const { h, watcher } = await started();
    h.shell.quitRequested?.('user');
    watcher.onRequest(request({ mode: 'ask' }));
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
    expect(h.shell.confirms).toEqual([]);
    expect(h.api.events.filter((event) => event.type === 'desktop.quit')).toHaveLength(1);
  });

  it('logs a failure of the stream and tells the daemon, with the reason', async () => {
    const { h, watcher } = await started();
    watcher.onProblem('unreachable');
    await vi.waitFor(() => {
      expect(h.api.events).toContainEqual({
        type: 'desktop.event_stream_failed',
        data: { reason: 'unreachable' },
      });
    });
    expect(h.logs.some((log) => log.level === 'warn' && log.message.includes('unreachable'))).toBe(
      true,
    );
  });

  it('survives a question that fails', async () => {
    const { h, watcher } = await started();
    h.shell.confirm = () => Promise.reject(new Error('no dialog'));
    watcher.onRequest(request({ mode: 'ask' }));
    await vi.waitFor(() => {
      expect(h.logs.some((log) => log.message.includes('no dialog'))).toBe(true);
    });
    expect(h.shell.quits).toBe(0);
  });
});

describe('DesktopApp: what only went to the log now is an event too (P8b)', () => {
  it('tells the daemon the system has no tray', async () => {
    const h = await harness(build);
    h.shell.trayAvailable = false;
    await h.make().run();
    await vi.waitFor(() => {
      expect(h.api.events).toContainEqual({ type: 'desktop.tray_unavailable', data: {} });
    });
  });

  it('tells the daemon the configuration could not be read', async () => {
    const h = await harness(build);
    h.api.configError = new Error('500');
    await h.make().run();
    await vi.waitFor(() => {
      expect(h.api.events).toContainEqual({ type: 'desktop.config_unreadable', data: {} });
    });
  });

  it('tells the daemon about a blocked navigation by kind, never by address', async () => {
    const h = await harness(build);
    await h.make().run();
    const nav = h.shell.window.onNav;
    nav?.('file:///etc/passwd');
    nav?.('data:text/html,x');
    nav?.('javascript:alert(1)');
    nav?.('otheater://open');
    nav?.('smb://host/share');
    nav?.('not a url');
    nav?.('https://example.com/docs');
    const blocked = (): unknown[] =>
      h.api.events.filter((event) => event.type === 'desktop.navigation_blocked');
    await vi.waitFor(() => {
      expect(blocked()).toHaveLength(6);
    });
    expect(blocked()).toEqual([
      { type: 'desktop.navigation_blocked', data: { kind: 'file' } },
      { type: 'desktop.navigation_blocked', data: { kind: 'data' } },
      { type: 'desktop.navigation_blocked', data: { kind: 'javascript' } },
      { type: 'desktop.navigation_blocked', data: { kind: 'otheater' } },
      { type: 'desktop.navigation_blocked', data: { kind: 'other' } },
      { type: 'desktop.navigation_blocked', data: { kind: 'other' } },
    ]);
  });
});

describe('DesktopApp: the otheater:// link (P6b)', () => {
  const link = 'otheater://scenario/loja-api';

  function events(h: Harness, type: string): unknown[] {
    return h.api.events.filter((event) => event.type === type);
  }

  it('takes the page to the scenario, brings the window to the front and tells the daemon', async () => {
    const h = await harness(build);
    await h.make().run();
    h.shell.window.hide();
    h.shell.window.calls.length = 0;
    h.shell.deepLink?.(link);
    expect(h.shell.window.visible).toBe(true);
    expect(h.shell.window.calls).toEqual(['show', 'focus', 'openRoute']);
    expect(h.shell.window.routes).toEqual(['#/s/loja-api']);
    expect(h.shell.notices).toEqual([]);
    await vi.waitFor(() => {
      expect(events(h, 'desktop.deep_link.opened')).toEqual([
        { type: 'desktop.deep_link.opened', data: { route: 'scenario' } },
      ]);
    });
    // The page is not loaded again: only its route changes.
    expect(h.shell.window.loaded).toEqual([WEB_URL]);
  });

  it('also opens the link that comes by a second instance (the shell hands it over the same way)', async () => {
    const h = await harness(build);
    await h.make().run();
    h.shell.deepLink?.('otheater://scenario/a');
    h.shell.deepLink?.('otheater://scenario/b');
    expect(h.shell.window.routes).toEqual(['#/s/a', '#/s/b']);
  });

  it.each([
    ['https://example.com/scenario/a', 'scheme'],
    ['otheater://play/a', 'route'],
    ['otheater://scenario/a/b', 'route'],
    ['otheater://scenario/a b', 'id'],
    ['otheater://scenario/..', 'id'],
    [`otheater://scenario/${'x'.repeat(300)}`, 'length'],
  ] as const)('refuses %#: says only the reason, with a notice', async (bad, reason) => {
    const h = await harness(build);
    await h.make().run();
    h.shell.deepLink?.(bad);
    expect(h.shell.window.routes).toEqual([]);
    expect(h.shell.notices).toHaveLength(1);
    expect(h.shell.notices[0]?.title).toBe('OTheater did not open the link');
    await vi.waitFor(() => {
      expect(events(h, 'desktop.deep_link.rejected')).toEqual([
        { type: 'desktop.deep_link.rejected', data: { reason } },
      ]);
    });
    // The link is never kept: not in the events, the notice or the log.
    const everything = JSON.stringify([h.api.events, h.shell.notices, h.logs]);
    expect(everything).not.toContain(bad.slice(0, 40));
    expect(everything).not.toContain('example.com');
  });

  it('with app.deep_link: off, refuses even a good link, with the reason disabled', async () => {
    const h = await harness(build);
    h.api.config = { app: { deep_link: 'off' } };
    await h.make().run();
    h.shell.deepLink?.(link);
    expect(h.shell.window.routes).toEqual([]);
    expect(h.shell.notices).toHaveLength(1);
    await vi.waitFor(() => {
      expect(events(h, 'desktop.deep_link.rejected')).toEqual([
        { type: 'desktop.deep_link.rejected', data: { reason: 'disabled' } },
      ]);
    });
  });

  it('with app.deep_link: on (or no key), opens it', async () => {
    const h = await harness(build);
    h.api.config = { app: { deep_link: 'on' } };
    await h.make().run();
    h.shell.deepLink?.(link);
    expect(h.shell.window.routes).toEqual(['#/s/loja-api']);
  });

  it('keeps the link that arrives before the page and opens it after the load, in order', async () => {
    const h = await harness(build);
    const app = h.make();
    const running = app.run();
    // The shell hands the link over while the app is still starting (no page yet).
    h.shell.deepLink?.('otheater://scenario/first');
    h.shell.deepLink?.('otheater://play/x');
    expect(h.shell.window.routes).toEqual([]);
    await running;
    expect(h.shell.window.routes).toEqual(['#/s/first']);
    expect(h.shell.notices).toHaveLength(1);
    // Every route came after the page was loaded.
    expect(h.shell.window.calls.indexOf('openRoute')).toBeGreaterThan(
      h.shell.window.calls.indexOf('loadUrl'),
    );
  });

  it('applies app.deep_link: off to the link that waited', async () => {
    const h = await harness(build);
    h.api.config = { app: { deep_link: 'off' } };
    const running = h.make().run();
    h.shell.deepLink?.(link);
    await running;
    expect(h.shell.window.routes).toEqual([]);
    await vi.waitFor(() => {
      expect(events(h, 'desktop.deep_link.rejected')).toHaveLength(1);
    });
  });

  it('waits for the daemon: a link that comes while the dialog of the missing daemon is open is opened after the retry', async () => {
    const ot = scriptedOt([webError('no_daemon'), webOk()]);
    const h = await harness(build, { ot: ot.run });
    let release: (() => void) | undefined;
    h.shell.promptNoService = (prompt) => {
      h.shell.prompts.push(prompt);
      return new Promise((resolve) => {
        release = () => {
          resolve('retry');
        };
      });
    };
    const running = h.make().run();
    await vi.waitFor(() => {
      expect(h.shell.prompts).toHaveLength(1);
    });
    h.shell.deepLink?.(link);
    expect(h.shell.window.routes).toEqual([]);
    release?.();
    await running;
    expect(h.shell.window.routes).toEqual(['#/s/loja-api']);
  });

  it('keeps only the last few links that wait', async () => {
    const h = await harness(build);
    const running = h.make().run();
    for (let n = 1; n <= DEEP_LINK_QUEUE_LIMIT + 3; n += 1) {
      h.shell.deepLink?.(`otheater://scenario/s${String(n)}`);
    }
    await running;
    expect(h.shell.window.routes).toHaveLength(DEEP_LINK_QUEUE_LIMIT);
    expect(h.shell.window.routes[0]).toBe('#/s/s4');
    expect(h.shell.window.routes.at(-1)).toBe(`#/s/s${String(DEEP_LINK_QUEUE_LIMIT + 3)}`);
  });

  it('opens a link that waited even when the page got no session', async () => {
    const h = await harness(build);
    h.shell.window.cookie = undefined;
    const running = h.make().run();
    h.shell.deepLink?.(link);
    await running;
    expect(h.shell.window.routes).toEqual(['#/s/loja-api']);
  });

  it('brings a window hidden in the tray back with the link', async () => {
    const h = await harness(build);
    await h.make({ argv: ['app', HIDDEN_FLAG] }).run();
    expect(h.shell.window.visible).toBe(false);
    h.shell.deepLink?.(link);
    expect(h.shell.window.visible).toBe(true);
    expect(h.shell.window.routes).toEqual(['#/s/loja-api']);
  });

  it('logs the page that did not take the route, and does not say it opened', async () => {
    const h = await harness(build);
    await h.make().run();
    h.shell.window.routeError = new Error('page is gone');
    h.shell.deepLink?.(link);
    await vi.waitFor(() => {
      expect(
        h.logs.some((log) => log.level === 'warn' && log.message.includes('page is gone')),
      ).toBe(true);
    });
    await vi.waitFor(() => {
      expect(types(h)).toContain('desktop.started');
    });
    expect(events(h, 'desktop.deep_link.opened')).toEqual([]);
  });

  it('ignores a link while the app is quitting', async () => {
    const h = await harness(build);
    const app = h.make();
    await app.run();
    h.shell.quitRequested?.('user');
    h.shell.deepLink?.(link);
    expect(h.shell.window.routes).toEqual([]);
  });
});

describe('DesktopApp: the About screen (P12)', () => {
  /** The main window waits for the test to finish loading, so the splash has the time to be decided. */
  function gateMainLoad(h: Harness): () => void {
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    vi.spyOn(h.shell.window, 'loadUrl').mockImplementation(() => gate);
    return open;
  }

  async function quit(h: Harness): Promise<void> {
    h.shell.quitRequested?.('user');
    await vi.waitFor(() => {
      expect(h.shell.quits).toBe(1);
    });
  }

  it('the menu item opens the window of the app with #/about, and a second one focuses it', async () => {
    const h = await harness(build);
    await h.make().run();
    const last = h.shell.menus.at(-1);
    const item = last?.groups.flatMap((group) => group.items).find((c) => c.id === 'help.about');
    expect(item?.role).toBe('about');
    if (item === undefined) return;
    last?.options.onSelect(item);
    await vi.waitFor(() => {
      expect(h.shell.aboutWindow?.visible).toBe(true);
    });
    expect(h.shell.aboutWindows).toHaveLength(1);
    expect(h.shell.aboutWindow?.loaded).toEqual([`${WEB_ORIGIN}/#/about`]);
    expect(h.shell.aboutWindow?.options).toMatchObject({ kind: 'window', title: 'About OTheater' });
    // The item is the app's, not a key sent to the page.
    expect(h.shell.window.keys).toEqual([]);
    last?.options.onSelect(item);
    await vi.waitFor(() => {
      expect(h.shell.aboutWindow?.focused).toBe(1);
    });
    expect(h.shell.aboutWindows).toHaveLength(1);
  });

  it('the tray item opens it, and the close of the page frees the window so the next call makes another', async () => {
    const h = await harness(build);
    await h.make().run();
    h.shell.tray?.options.onSelect(TRAY_ABOUT);
    await vi.waitFor(() => {
      expect(h.shell.aboutWindow?.visible).toBe(true);
    });
    h.shell.aboutWindow?.bridge?.onClose();
    expect(h.shell.aboutWindow?.destroyed).toBe(true);
    h.shell.tray?.options.onSelect(TRAY_ABOUT);
    await vi.waitFor(() => {
      expect(h.shell.aboutWindows).toHaveLength(2);
    });
  });

  it('first_run: opens the splash once, marks it seen and covers the wait of the main window', async () => {
    const h = await harness(build, { settings: { aboutSplash: 'first_run' } });
    h.state.state = { zoom: 1.5 };
    const open = gateMainLoad(h);
    const running = h.make().run();
    await vi.waitFor(() => {
      expect(h.shell.aboutWindow?.visible).toBe(true);
    });
    expect(h.shell.aboutWindow?.options).toMatchObject({ kind: 'splash' });
    expect(h.shell.aboutWindow?.loaded).toEqual([`${WEB_ORIGIN}/#/about/splash`]);
    await vi.waitFor(() => {
      expect(h.state.state.aboutSeen).toBe(true);
    });
    // The write keeps the rest of the state.
    expect(h.state.state.zoom).toBe(1.5);
    open();
    await running;
    // Esc or a click on the page closes it.
    h.shell.aboutWindow?.bridge?.onClose();
    expect(h.shell.aboutWindow?.destroyed).toBe(true);
    await quit(h);
  });

  it('splash_min 0 (N463): the splash closes as soon as the main window loads', async () => {
    const h = await harness(build, { settings: { aboutSplash: 'always', aboutSplashMinMs: 0 } });
    const open = gateMainLoad(h);
    const running = h.make().run();
    await vi.waitFor(() => {
      expect(h.shell.aboutWindow?.visible).toBe(true);
    });
    open();
    await running;
    expect(h.shell.aboutWindow?.destroyed).toBe(true);
    await quit(h);
  });

  it('first_run: does not open it again once seen', async () => {
    const h = await harness(build, { settings: { aboutSplash: 'first_run' } });
    h.state.state = { aboutSeen: true };
    const open = gateMainLoad(h);
    const running = h.make().run();
    await vi.waitFor(() => {
      expect(h.shell.lockRequested).toBe(1);
    });
    open();
    await running;
    expect(h.shell.aboutWindows).toEqual([]);
    expect(h.state.writes).toEqual([]);
    await quit(h);
  });

  it('always: opens it at every opening and keeps nothing', async () => {
    const h = await harness(build, { settings: { aboutSplash: 'always', zoom: 'reset' } });
    h.state.state = { aboutSeen: true };
    const open = gateMainLoad(h);
    const running = h.make().run();
    await vi.waitFor(() => {
      expect(h.shell.aboutWindow?.visible).toBe(true);
    });
    open();
    await running;
    expect(h.state.writes).toEqual([]);
    await quit(h);
  });

  it('off: no splash', async () => {
    const h = await harness(build, { settings: { aboutSplash: 'off' } });
    const open = gateMainLoad(h);
    const running = h.make().run();
    await vi.waitFor(() => {
      expect(h.shell.lockRequested).toBe(1);
    });
    open();
    await running;
    expect(h.shell.aboutWindows).toEqual([]);
    await quit(h);
  });

  it('started hidden in the tray: no splash, and the first run is not spent', async () => {
    const h = await harness(build, { settings: { aboutSplash: 'first_run' } });
    const open = gateMainLoad(h);
    const running = h.make({ argv: [HIDDEN_FLAG] }).run();
    await vi.waitFor(() => {
      expect(h.shell.lockRequested).toBe(1);
    });
    open();
    await running;
    expect(h.shell.aboutWindows).toEqual([]);
    expect(h.state.state.aboutSeen).toBeUndefined();
    await quit(h);
  });

  it('a state that cannot be read counts as seen and goes to desktop.about.state_failed', async () => {
    const h = await harness(build, { settings: { aboutSplash: 'first_run' } });
    vi.spyOn(h.state, 'read').mockRejectedValueOnce(new Error('disk'));
    const open = gateMainLoad(h);
    const running = h.make().run();
    await vi.waitFor(() => {
      expect(h.logs.some((log) => log.message.includes('cannot read the state'))).toBe(true);
    });
    open();
    await running;
    await vi.waitFor(() => {
      expect(types(h)).toContain('desktop.about.state_failed');
    });
    expect(h.api.events.find((event) => event.type === 'desktop.about.state_failed')?.data).toEqual(
      {
        reason: 'read',
      },
    );
    expect(h.shell.aboutWindows).toEqual([]);
    await quit(h);
  });

  it('a state that cannot be written is told, and the splash opens anyway', async () => {
    const h = await harness(build, { settings: { aboutSplash: 'first_run' } });
    vi.spyOn(h.state, 'write').mockRejectedValue(new Error('disk'));
    const open = gateMainLoad(h);
    const running = h.make().run();
    await vi.waitFor(() => {
      expect(h.shell.aboutWindow?.visible).toBe(true);
    });
    open();
    await running;
    await vi.waitFor(() => {
      expect(types(h)).toContain('desktop.about.state_failed');
    });
    expect(h.api.events.find((event) => event.type === 'desktop.about.state_failed')?.data).toEqual(
      {
        reason: 'write',
      },
    );
    await quit(h);
  });

  it('a page that does not load is an event and frees the window', async () => {
    const h = await harness(build);
    h.shell.aboutLoadError = new Error('refused');
    await h.make().run();
    h.shell.tray?.options.onSelect(TRAY_ABOUT);
    await vi.waitFor(() => {
      expect(types(h)).toContain('desktop.about.load_failed');
    });
    expect(h.shell.aboutWindow?.destroyed).toBe(true);
    expect(h.api.events.find((event) => event.type === 'desktop.about.load_failed')?.data).toEqual({
      kind: 'window',
    });
  });

  it('quitting frees the About windows', async () => {
    const h = await harness(build);
    await h.make().run();
    h.shell.tray?.options.onSelect(TRAY_ABOUT);
    await vi.waitFor(() => {
      expect(h.shell.aboutWindow?.visible).toBe(true);
    });
    await quit(h);
    expect(h.shell.aboutWindow?.destroyed).toBe(true);
  });
});
