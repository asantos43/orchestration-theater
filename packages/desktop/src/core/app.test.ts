// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it, vi } from 'vitest';
import { DesktopApp, HIDDEN_FLAG, TRAY_QUIT, TRAY_SHOW } from './app.js';
import {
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

  it('passes an otheater:// link to the handler', async () => {
    const h = await harness(build);
    const links: string[] = [];
    await h.make({ onDeepLink: (link) => links.push(link) }).run();
    h.shell.deepLink?.('otheater://open/x');
    expect(links).toEqual(['otheater://open/x']);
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
    expect(tray?.options.items.map((item) => item.id)).toEqual([TRAY_SHOW, TRAY_QUIT]);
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
