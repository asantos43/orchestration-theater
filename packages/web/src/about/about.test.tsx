// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiContext } from '../api-context.js';
import { createWebI18n } from '../i18n.js';
import type { ApiSession } from '../session.js';
import type { WebSurface } from '../surface.js';
import {
  click,
  createTestSession,
  FakeDaemon,
  keydown,
  mountApp,
  query,
  settle,
  type MountedApp,
} from '../test-support.js';
import { AboutOverlay } from './AboutOverlay.js';
import { AboutPage, AboutSplash } from './AboutPage.js';
import { AboutScreen } from './AboutScreen.js';
import { signRuns, SIGN_WORD } from './AboutStage.js';
import { aboutInfo, CREDITS, creditsFor, shortCredits } from './about-info.js';
import { ABOUT_HASH, ABOUT_SPLASH_HASH, aboutRouteOf } from './about-route.js';
import {
  curtainModeFromConfig,
  curtainPlayedBefore,
  curtainPlays,
  markCurtainPlayed,
  type CurtainStorage,
} from './curtain.js';
import { readAboutBridge, type DesktopAboutBridge } from './desktop-bridge.js';
import { NoDaemonContext } from './use-daemon-info.js';

/**
 * The About screen (Phase 13, P12): the pure parts (the route, the sign, the curtain rules, the
 * credits against the `package.json` files), the screen over a fake daemon (connected, still
 * starting, offline, in `sample`), the keys, the three modes of `web.about.curtain`, the two pages of
 * the route with and without the bridge of the app, and the overlay of the web (palette and Help).
 */

const WEB_PACKAGE = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8'),
) as { dependencies: Record<string, string> };
const DESKTOP_PACKAGE = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../../../desktop/package.json'), 'utf8'),
) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };

describe('the route of the screen', () => {
  it('knows the window and the splash, with or without the closing slash', () => {
    expect(ABOUT_HASH).toBe('#/about');
    expect(ABOUT_SPLASH_HASH).toBe('#/about/splash');
    expect(aboutRouteOf('#/about')).toBe('window');
    expect(aboutRouteOf('#/about/')).toBe('window');
    expect(aboutRouteOf('#/about/splash')).toBe('splash');
    expect(aboutRouteOf('#/about/splash/')).toBe('splash');
  });

  it('leaves the other hashes to the rest of the page', () => {
    for (const hash of ['', '#/', '#/quick', '#/s/abc', '#/about/other', '#/aboutx']) {
      expect(aboutRouteOf(hash)).toBeUndefined();
    }
  });
});

describe('the sign', () => {
  it('draws the letters in runs of lit pixels inside the 62 x 8 box', () => {
    const runs = signRuns();
    expect(SIGN_WORD).toBe('OTHEATER');
    expect(runs.length).toBeGreaterThan(40);
    for (const run of runs) {
      expect(run.y).toBeGreaterThanOrEqual(0);
      expect(run.y).toBeLessThan(8);
      expect(run.x).toBeGreaterThanOrEqual(0);
      expect(run.x + run.width).toBeLessThanOrEqual(62);
    }
  });

  it('reads one letter row by row', () => {
    const rows = signRuns('H');
    // `##..##` on the first row, `######` on the fourth.
    expect(rows.filter((run) => run.y === 0)).toEqual([
      { x: 0, y: 0, width: 2 },
      { x: 4, y: 0, width: 2 },
    ]);
    expect(rows.filter((run) => run.y === 3)).toEqual([{ x: 0, y: 3, width: 6 }]);
  });

  it('puts two empty pixels between letters', () => {
    // `H` then `H`: the second starts 8 pixels after the first.
    const xs = signRuns('HH')
      .filter((run) => run.y === 3)
      .map((run) => run.x);
    expect(xs).toEqual([0, 8]);
  });

  it('ignores a letter it has no drawing for', () => {
    expect(signRuns('?')).toEqual([]);
  });
});

describe('the rules of the curtain', () => {
  it('plays each time in `auto`, the first time only in `once`, never in `off`', () => {
    const base = { reducedMotion: false, playedBefore: false } as const;
    expect(curtainPlays({ ...base, mode: 'auto' })).toBe(true);
    expect(curtainPlays({ ...base, mode: 'auto', playedBefore: true })).toBe(true);
    expect(curtainPlays({ ...base, mode: 'once' })).toBe(true);
    expect(curtainPlays({ ...base, mode: 'once', playedBefore: true })).toBe(false);
    expect(curtainPlays({ ...base, mode: 'off' })).toBe(false);
  });

  it('shows the curtain open with reduced motion, in every mode', () => {
    for (const mode of ['auto', 'once', 'off'] as const) {
      expect(curtainPlays({ mode, reducedMotion: true, playedBefore: false })).toBe(false);
    }
  });

  it('reads `web.about.curtain` and falls back to `auto` for anything else', () => {
    expect(curtainModeFromConfig({ web: { about: { curtain: 'once' } } })).toBe('once');
    expect(curtainModeFromConfig({ web: { about: { curtain: 'off' } } })).toBe('off');
    expect(curtainModeFromConfig({})).toBe('auto');
    expect(curtainModeFromConfig({ web: null })).toBe('auto');
    expect(curtainModeFromConfig({ web: { about: { curtain: 'sparkle' } } })).toBe('auto');
    expect(curtainModeFromConfig({ web: { about: [] } })).toBe('auto');
  });

  it('remembers the first time in the session, and survives a storage that throws', () => {
    const data = new Map<string, string>();
    const storage: CurtainStorage = {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => {
        data.set(key, value);
      },
    };
    expect(curtainPlayedBefore(storage)).toBe(false);
    markCurtainPlayed(storage);
    expect(curtainPlayedBefore(storage)).toBe(true);
    const broken: CurtainStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(curtainPlayedBefore(broken)).toBe(false);
    expect(() => {
      markCurtainPlayed(broken);
    }).not.toThrow();
  });
});

describe('the credits', () => {
  it('match the versions pinned in the package.json of the web and of the shell', () => {
    for (const credit of CREDITS) {
      const pinned =
        credit.runs === 'shell'
          ? (DESKTOP_PACKAGE.devDependencies?.[credit.pkg] ??
            DESKTOP_PACKAGE.dependencies?.[credit.pkg])
          : WEB_PACKAGE.dependencies[credit.pkg];
      expect(pinned, credit.pkg).toBe(credit.version);
    }
  });

  it('list every direct dependency of the web that is not one of ours', () => {
    const listed = new Set(CREDITS.map((credit) => credit.pkg));
    const external = Object.keys(WEB_PACKAGE.dependencies).filter(
      (name) => !name.startsWith('@otheater/'),
    );
    expect(external.filter((name) => !listed.has(name))).toEqual([]);
  });

  it('put the shell only in the list of the app', () => {
    expect(creditsFor('web').some((credit) => credit.pkg === 'electron')).toBe(false);
    expect(creditsFor('desktop').some((credit) => credit.pkg === 'electron')).toBe(true);
    expect(shortCredits('desktop').some((credit) => credit.pkg === 'electron')).toBe(true);
    expect(shortCredits('web').some((credit) => credit.pkg === 'electron')).toBe(false);
  });

  it('point the full list at THIRD_PARTY_NOTICES', () => {
    expect(aboutInfo().noticesUrl.endsWith('/THIRD_PARTY_NOTICES.md')).toBe(true);
    expect(aboutInfo().license).toBe('MPL-2.0');
  });
});

describe('the bridge of the app', () => {
  it('reads `window.otheaterDesktop.about` only when it has `close`', () => {
    const bridge: DesktopAboutBridge = { close: vi.fn() };
    expect(readAboutBridge({ otheaterDesktop: { about: bridge } })).toBe(bridge);
    expect(readAboutBridge({})).toBeUndefined();
    expect(readAboutBridge({ otheaterDesktop: {} })).toBeUndefined();
    expect(readAboutBridge({ otheaterDesktop: { about: {} } })).toBeUndefined();
    expect(readAboutBridge({ otheaterDesktop: { about: { close: 1 } } })).toBeUndefined();
  });
});

interface Rendered {
  readonly container: HTMLElement;
  unmount(): void;
}

let rendered: Rendered | undefined;
let app: MountedApp | undefined;
let reducedMotion = false;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  reducedMotion = false;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reducedMotion && query.includes('reduce'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  app?.unmount();
  app = undefined;
  delete (window as { otheaterDesktop?: unknown }).otheaterDesktop;
  vi.unstubAllGlobals();
});

async function render(
  node: (session: ApiSession | undefined) => ReactNode,
  options: { readonly session?: ApiSession | undefined } = {},
): Promise<HTMLElement> {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const i18n = await createWebI18n('en');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(
      <I18nextProvider i18n={i18n}>
        <ApiContext.Provider value={options.session}>{node(options.session)}</ApiContext.Provider>
      </I18nextProvider>,
    );
  });
  rendered = {
    container,
    unmount() {
      act(() => {
        root.unmount();
      });
      options.session?.stores.close();
      container.remove();
    },
  };
  return container;
}

function daemonWith(config: Record<string, unknown> = {}, state = 'running'): FakeDaemon {
  const daemon = new FakeDaemon();
  daemon.head = 1;
  daemon.config = config;
  daemon.routes.push((call) =>
    call.url.pathname === '/v1/status'
      ? Response.json({
          pid: 1,
          startedAt: 0,
          version: '9.8.7',
          dataDir: '/tmp/test-daemon',
          state,
          daemonId: '3f0c9b52-6d5e-4b8e-9d57-0a1b2c3d4e5f',
          apiVersion: 1,
        })
      : undefined,
  );
  return daemon;
}

function screen(
  surface: WebSurface = 'web',
  onClose: () => void = () => undefined,
  layout: 'overlay' | 'page' = 'overlay',
): ReactNode {
  return <AboutScreen layout={layout} surface={surface} onClose={onClose} />;
}

function root(container: HTMLElement): HTMLElement {
  return query(container, '.sob');
}

function daemonLine(container: HTMLElement): string {
  return query(container, '[data-testid="about-daemon"]').textContent;
}

describe('the screen', () => {
  it('shows the version, the licence, the credits and the links', async () => {
    const container = await render(() => screen());
    const text = container.textContent;
    expect(text).toContain('Version and build');
    expect(text).toContain('MPL-2.0');
    expect(text).toContain('React');
    expect(text).toContain('Credits');
    const anchors = [...container.querySelectorAll('a')].map((anchor) =>
      anchor.getAttribute('href'),
    );
    expect(anchors).toContain(aboutInfo().repoUrl);
    expect(anchors).toContain(aboutInfo().docsUrl);
    expect(anchors).toContain(aboutInfo().noticesUrl);
    for (const anchor of container.querySelectorAll('a')) {
      expect(anchor.getAttribute('target')).toBe('_blank');
      expect(anchor.getAttribute('rel')).toContain('noopener');
    }
    expect(query(container, '.sob').getAttribute('role')).toBe('dialog');
  });

  it('says where it opens from, by surface', async () => {
    const web = await render(() => screen('web'));
    expect(query(web, '.sob-opens').textContent).toContain('palette');
    rendered?.unmount();
    const desktop = await render(() => screen('desktop'));
    expect(query(desktop, '.sob-opens').textContent).toContain('Help menu');
  });

  it('reads the daemon as connected in the `sample` data mode, with the version of the page', async () => {
    const container = await render(() => screen());
    expect(daemonLine(container)).toContain(aboutInfo().version);
    expect(daemonLine(container)).toContain('127.0.0.1:7420');
    expect(daemonLine(container)).toContain('connected');
  });

  it('reads the version and the state of the daemon from `GET /v1/status`', async () => {
    const daemon = daemonWith();
    const session = createTestSession(daemon.fetch.bind(daemon));
    const container = await render(() => screen(), { session });
    await settle(() => daemonLine(container).includes('9.8.7'), 'the version of the daemon');
    expect(daemonLine(container)).toContain('127.0.0.1:7777');
    expect(daemonLine(container)).toContain('● connected');
    expect(container.querySelector('.sob-hint')?.textContent ?? '').not.toContain('No answer');
  });

  it('reads the daemon as connecting while it is not running, and says its state', async () => {
    const daemon = daemonWith({}, 'starting');
    const session = createTestSession(daemon.fetch.bind(daemon));
    const container = await render(() => screen(), { session });
    await settle(() => daemonLine(container).includes('9.8.7'), 'the version of the daemon');
    expect(daemonLine(container)).toContain('◌ connecting');
    expect(container.textContent).toContain('The daemon is starting.');
  });

  it('opens with no daemon: it reads offline and says the address', async () => {
    const session = createTestSession(() => Promise.reject(new Error('refused')));
    const container = await render(() => screen(), { session });
    await settle(() => daemonLine(container).includes('no daemon'), 'the offline reading');
    expect(daemonLine(container)).toContain('unknown');
    expect(container.textContent).toContain('No answer from 127.0.0.1:7777');
  });

  it('reads offline with the address of the page when the page could not open a session', async () => {
    const container = await render(() => (
      <NoDaemonContext.Provider value={{ address: 'localhost:9999' }}>
        {screen()}
      </NoDaemonContext.Provider>
    ));
    expect(daemonLine(container)).toContain('○ no daemon');
    expect(container.textContent).toContain('No answer from localhost:9999');
  });

  it('lists the credits and goes back with Esc, which closes only from the main view', async () => {
    const onClose = vi.fn();
    const container = await render(() => screen('web', onClose));
    const open = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'All dependencies',
    );
    if (open === undefined) throw new Error('no button for the full list');
    click(open);
    const table = query(container, 'table.sob-tbl');
    expect(table.textContent).toContain('react-dom');
    expect(table.textContent).toContain('Apache-2.0');
    expect(table.textContent).not.toContain('electron');
    keydown({ key: 'Escape' });
    expect(container.querySelector('table.sob-tbl')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    keydown({ key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('adds the shell to the credits of the app', async () => {
    const container = await render(() => screen('desktop'));
    const open = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'All dependencies',
    );
    if (open === undefined) throw new Error('no button for the full list');
    click(open);
    expect(query(container, 'table.sob-tbl').textContent).toContain('electron');
  });

  it('closes with the close button and the foot button', async () => {
    const onClose = vi.fn();
    const container = await render(() => screen('web', onClose));
    click(query(container, '.sob-x'));
    click(query(container, '.sob-foot .btn.pri'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('the curtain of the screen', () => {
  it('plays in `auto` (the default, with no configuration)', async () => {
    const daemon = daemonWith();
    const session = createTestSession(daemon.fetch.bind(daemon));
    const container = await render(() => screen(), { session });
    await settle(() => root(container).classList.contains('play'), 'the curtain playing');
    expect(root(container).classList.contains('wait')).toBe(false);
  });

  it('shows open in `off`', async () => {
    const daemon = daemonWith({ web: { about: { curtain: 'off' } } });
    const session = createTestSession(daemon.fetch.bind(daemon));
    const container = await render(() => screen(), { session });
    await settle(() => !root(container).classList.contains('wait'), 'the mode being read');
    expect(root(container).classList.contains('play')).toBe(false);
  });

  it('plays only the first time of the session in `once`', async () => {
    const daemon = daemonWith({ web: { about: { curtain: 'once' } } });
    const session = createTestSession(daemon.fetch.bind(daemon));
    const first = await render(() => screen(), { session });
    await settle(() => root(first).classList.contains('play'), 'the first curtain');
    rendered?.unmount();
    const second = await render(() => screen(), {
      session: createTestSession(daemon.fetch.bind(daemon)),
    });
    await settle(() => !root(second).classList.contains('wait'), 'the mode being read');
    expect(root(second).classList.contains('play')).toBe(false);
  });

  it('shows open with reduced motion, even in `auto`', async () => {
    reducedMotion = true;
    const daemon = daemonWith();
    const session = createTestSession(daemon.fetch.bind(daemon));
    const container = await render(() => screen(), { session });
    await settle(() => !root(container).classList.contains('wait'), 'the mode being read');
    expect(root(container).classList.contains('play')).toBe(false);
  });

  it('plays at once in `sample` (no daemon to ask), and does not hide the content', async () => {
    const container = await render(() => screen());
    expect(root(container).classList.contains('play')).toBe(true);
    expect(root(container).classList.contains('wait')).toBe(false);
  });

  it('falls back to `auto` when the daemon does not answer', async () => {
    const session = createTestSession(() => Promise.reject(new Error('refused')));
    const container = await render(() => screen(), { session });
    await settle(() => root(container).classList.contains('play'), 'the default curtain', 4_000);
  });
});

describe('the pages of the route', () => {
  it('closes through the bridge of the app', async () => {
    const close = vi.fn();
    const bridge: DesktopAboutBridge = { close };
    (window as { otheaterDesktop?: unknown }).otheaterDesktop = { about: bridge };
    const container = await render(() => <AboutPage />);
    // With the bridge the page is the window of the app: the credits include the shell.
    expect(query(container, '.sob-page .sob.page')).toBeTruthy();
    keydown({ key: 'Escape' });
    expect(close).toHaveBeenCalledTimes(1);
    click(query(container, '.sob-x'));
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('goes back to the app (`#/`) in a tab, where there is no bridge', async () => {
    window.location.hash = '#/about';
    await render(() => <AboutPage />);
    keydown({ key: 'Escape' });
    expect(window.location.hash).toBe('#/');
  });

  it('asks the app to close the splash with Esc and with a click', async () => {
    const close = vi.fn();
    const bridge: DesktopAboutBridge = { close };
    (window as { otheaterDesktop?: unknown }).otheaterDesktop = { about: bridge };
    const container = await render(() => <AboutSplash />);
    expect(container.textContent).toContain('OTheater');
    expect(query(container, '.sob.splash').classList.contains('play')).toBe(true);
    keydown({ key: 'Escape' });
    expect(close).toHaveBeenCalledTimes(1);
    click(query(container, '.sob.splash'));
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('shows the splash open with reduced motion', async () => {
    reducedMotion = true;
    const container = await render(() => <AboutSplash />);
    expect(query(container, '.sob.splash').classList.contains('play')).toBe(false);
  });
});

describe('the overlay of the web', () => {
  it('closes with a click on the scrim, and not with one on the screen', async () => {
    const onClose = vi.fn();
    const container = await render(() => <AboutOverlay onClose={onClose} />);
    click(query(container, '.sob'));
    expect(onClose).not.toHaveBeenCalled();
    click(query(container, '.sob-ovl'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opens from the palette (help.about) and closes with Esc', async () => {
    app = await mountApp({ locale: 'en' });
    const { container } = app;
    expect(container.querySelector('.sob-ovl')).toBeNull();
    keydown({ key: 'k', code: 'KeyK', ctrlKey: true });
    const row = query(container, '#pal-l .pal-i[data-id="help.about"]');
    click(row);
    expect(container.querySelector('.sob-ovl')).not.toBeNull();
    // The palette is closed behind the screen.
    expect(query(container, '#ovl').classList.contains('on')).toBe(false);
    keydown({ key: 'Escape' });
    expect(container.querySelector('.sob-ovl')).toBeNull();
  });

  it('opens from the link in the footer of the Help', async () => {
    app = await mountApp({ locale: 'en' });
    const { container } = app;
    keydown({ key: '/', code: 'Slash', ctrlKey: true });
    const link = query(container, '.sob-hf .lnk');
    expect(query(container, '.sob-hf').textContent).toContain('OTheater');
    click(link);
    expect(query(container, '.sob-ovl .sob').getAttribute('aria-label')).toBe('About OTheater');
  });

  it('reads the surface of the page: `?surface=desktop` adds the shell to the credits', async () => {
    window.history.replaceState(null, '', '/?surface=desktop');
    const container = await render(() => <AboutOverlay onClose={() => undefined} />);
    expect(query(container, '.sob-opens').textContent).toContain('Help menu');
  });
});
