// SPDX-License-Identifier: MPL-2.0
import { fileURLToPath } from 'node:url';
import type { DesktopAccelerator, DesktopMenuGroup } from '@otheater/client';
import { loadUiCatalogs } from '@otheater/client/node';
import type { ClientEvent, DesktopPresence } from '@otheater/protocol';
import type {
  CloseDecision,
  ConfirmPrompt,
  GpuProblem,
  MenuResult,
  NavigationDecision,
  NoServiceChoice,
  NoServicePrompt,
  Shell,
  ShellAboutHandlers,
  ShellAboutWindow,
  ShellAboutWindowOptions,
  ShellMenuOptions,
  ShellPlatform,
  ShellPrepareOptions,
  ShellQuickChatHandlers,
  ShellQuickWindow,
  ShellQuickWindowOptions,
  ShellTray,
  ShellTrayItem,
  ShellTrayOptions,
  ShellWindow,
} from '../shell/contract.js';
import type { DesktopApp, DesktopAppOptions, DesktopResources } from './app.js';
import type { DaemonApi, QuitWatchHandlers } from './daemon-api.js';
import type { OtRun, OtRunner } from './ot-process.js';
import type { PresenceStore } from './presence.js';
import {
  DEFAULT_DESKTOP_SETTINGS,
  type DesktopSettings,
  type QuickChatSettings,
} from './settings.js';
import type { DesktopState, StateStore } from './state-store.js';
import { loadDesktopTexts } from './texts.js';

/** The `locales/` folder of the repository, for the tests that read the real catalogs. */
export const LOCALES_DIR = fileURLToPath(new URL('../../../../locales/', import.meta.url));

export async function loadResources(): Promise<DesktopResources> {
  const [texts, catalogs] = await Promise.all([
    loadDesktopTexts(LOCALES_DIR),
    loadUiCatalogs(LOCALES_DIR),
  ]);
  return { texts, catalogs };
}

export class FakeWindow implements ShellWindow {
  loaded: string[] = [];
  loadError: Error | undefined;
  visible = false;
  zoom = 1;
  cookie: string | undefined = 'cookie-value';
  cookieReads = 0;
  keys: DesktopAccelerator[] = [];
  /** The routes of the web the app took the page to (P6b), in order. */
  routes: string[] = [];
  routeError: Error | undefined;
  destroyed = false;
  calls: string[] = [];
  onClose: (() => CloseDecision) | undefined;
  onNav: ((url: string) => NavigationDecision) | undefined;
  onZoom: ((factor: number) => void) | undefined;

  loadUrl(url: string): Promise<void> {
    this.calls.push('loadUrl');
    if (this.loadError !== undefined) return Promise.reject(this.loadError);
    this.loaded.push(url);
    return Promise.resolve();
  }
  show(): void {
    this.calls.push('show');
    this.visible = true;
  }
  hide(): void {
    this.calls.push('hide');
    this.visible = false;
  }
  focus(): void {
    this.calls.push('focus');
  }
  isVisible(): boolean {
    return this.visible;
  }
  getZoom(): number {
    return this.zoom;
  }
  setZoom(factor: number): void {
    this.calls.push(`setZoom:${String(factor)}`);
    this.zoom = factor;
  }
  onZoomChanged(handler: (factor: number) => void): void {
    this.onZoom = handler;
  }
  onCloseRequested(handler: () => CloseDecision): void {
    this.onClose = handler;
  }
  onNavigation(handler: (url: string) => NavigationDecision): void {
    this.onNav = handler;
  }
  readCookie(): Promise<string | undefined> {
    this.cookieReads += 1;
    return Promise.resolve(this.cookie);
  }
  sendKey(accelerator: DesktopAccelerator): void {
    this.keys.push(accelerator);
  }
  openRoute(hash: string): Promise<void> {
    this.calls.push('openRoute');
    if (this.routeError !== undefined) return Promise.reject(this.routeError);
    this.routes.push(hash);
    return Promise.resolve();
  }
  destroy(): void {
    this.destroyed = true;
  }
}

/** The window of the quick chat: records what the app asked of it; the test fires the bridge by `bridge`. */
export class FakeQuickWindow implements ShellQuickWindow {
  loaded: string[] = [];
  loadError: Error | undefined;
  visible = false;
  focused = 0;
  /** The heights the app asked for, in order (already clamped by the core). */
  heights: number[] = [];
  destroyed = false;
  calls: string[] = [];
  onNav: ((url: string) => NavigationDecision) | undefined;
  /** The handlers of the bridge, once the app listens; the test calls them as the shell would. */
  bridge: ShellQuickChatHandlers | undefined;
  constructor(readonly options: ShellQuickWindowOptions) {}
  loadUrl(url: string): Promise<void> {
    this.calls.push('loadUrl');
    if (this.loadError !== undefined) return Promise.reject(this.loadError);
    this.loaded.push(url);
    return Promise.resolve();
  }
  show(): void {
    this.calls.push('show');
    this.visible = true;
    this.focused += 1;
  }
  hide(): void {
    this.calls.push('hide');
    this.visible = false;
  }
  isVisible(): boolean {
    return this.visible;
  }
  setHeight(px: number): void {
    this.heights.push(px);
  }
  onNavigation(handler: (url: string) => NavigationDecision): void {
    this.onNav = handler;
  }
  onBridge(handlers: ShellQuickChatHandlers): void {
    this.bridge = handlers;
  }
  destroy(): void {
    this.calls.push('destroy');
    this.destroyed = true;
    this.visible = false;
  }
}

/**
 * The window of the About screen: records what the app asked of it; the test fires the bridge by
 * `bridge` and the close by the system by `closeBySystem`.
 */
export class FakeAboutWindow implements ShellAboutWindow {
  loaded: string[] = [];
  loadError: Error | undefined;
  visible = false;
  focused = 0;
  destroyed = false;
  calls: string[] = [];
  onNav: ((url: string) => NavigationDecision) | undefined;
  /** The handlers of the bridge, once the app listens; the test calls them as the shell would. */
  bridge: ShellAboutHandlers | undefined;
  closedHandler: (() => void) | undefined;
  constructor(readonly options: ShellAboutWindowOptions) {}
  loadUrl(url: string): Promise<void> {
    this.calls.push('loadUrl');
    if (this.loadError !== undefined) return Promise.reject(this.loadError);
    this.loaded.push(url);
    return Promise.resolve();
  }
  show(): void {
    this.calls.push('show');
    this.visible = true;
  }
  focus(): void {
    this.calls.push('focus');
    this.focused += 1;
  }
  isVisible(): boolean {
    return this.visible;
  }
  onNavigation(handler: (url: string) => NavigationDecision): void {
    this.onNav = handler;
  }
  onBridge(handlers: ShellAboutHandlers): void {
    this.bridge = handlers;
  }
  onClosed(handler: () => void): void {
    this.closedHandler = handler;
  }
  destroy(): void {
    this.calls.push('destroy');
    this.destroyed = true;
    this.visible = false;
  }
  /** The user (or the system) closed the window: the shell tells the app, the window is already gone. */
  closeBySystem(): void {
    this.destroyed = true;
    this.visible = false;
    this.closedHandler?.();
  }
}

export class FakeTray implements ShellTray {
  menus: (readonly ShellTrayItem[])[] = [];
  tooltips: string[] = [];
  destroyed = false;
  constructor(readonly options: ShellTrayOptions) {}
  setMenu(items: readonly ShellTrayItem[]): void {
    this.menus.push(items);
  }
  setToolTip(text: string): void {
    this.tooltips.push(text);
  }
  destroy(): void {
    this.destroyed = true;
  }
}

export class FakeShell implements Shell {
  readonly framework = 'electron' as const;
  platform: ShellPlatform = 'linux';
  version = '9.9.9';
  systemLocale = 'en-US';
  window = new FakeWindow();
  /** The quick windows the app created, in order (it creates one and keeps it; a failed load frees it and the next press makes another). */
  quickWindows: FakeQuickWindow[] = [];
  /** What the next quick window answers to `loadUrl` (a failure, for the test of the retry). */
  quickLoadError: Error | undefined;
  /** The About windows (the window and the splash) the app created, in order. */
  aboutWindows: FakeAboutWindow[] = [];
  /** What the next About window answers to `loadUrl`. */
  aboutLoadError: Error | undefined;
  tray: FakeTray | undefined;
  trayAvailable = true;
  prepared: ShellPrepareOptions | undefined;
  /** What the lock of the single instance answers. */
  lock = true;
  lockRequested = 0;
  onSecond: ((argv: readonly string[]) => void) | undefined;
  menus: { groups: readonly DesktopMenuGroup[]; options: ShellMenuOptions }[] = [];
  refusedAccelerators: MenuResult['refusedAccelerators'] = [];
  shortcuts: { combo: string; onPress: () => void }[] = [];
  shortcutAccepts = true;
  unregistered = 0;
  external: string[] = [];
  externalAccepts = true;
  prompts: NoServicePrompt[] = [];
  /** The answers to the dialog of the missing daemon, one per prompt; `quit` when it runs out. */
  answers: NoServiceChoice[] = [];
  messages: { title: string; message: string }[] = [];
  /** The quiet notices (P6b), in order. */
  notices: { title: string; message: string }[] = [];
  /** The click handler each notice was given (a no-op when it had none), in the same order as `notices`. */
  noticeClicks: (() => void)[] = [];
  /** The questions "restart to update?", and the answers, one per question (`false` when it runs out). */
  confirms: ConfirmPrompt[] = [];
  confirmAnswers: (boolean | Promise<boolean>)[] = [];
  quitRequested: ((reason: 'user' | 'system') => void) | undefined;
  gpuProblem: ((problem: GpuProblem) => void) | undefined;
  deepLink: ((link: string) => void) | undefined;
  quits = 0;
  startAtLogin: boolean[] = [];

  prepare(options: ShellPrepareOptions): void {
    this.prepared = options;
  }
  whenReady(): Promise<void> {
    return Promise.resolve();
  }
  requestSingleInstance(onSecond: (argv: readonly string[]) => void): boolean {
    this.lockRequested += 1;
    this.onSecond = onSecond;
    return this.lock;
  }
  createWindow(): ShellWindow {
    return this.window;
  }
  /** The last quick window the app created. */
  get quickWindow(): FakeQuickWindow | undefined {
    return this.quickWindows.at(-1);
  }
  createQuickWindow(options: ShellQuickWindowOptions): ShellQuickWindow {
    const window = new FakeQuickWindow(options);
    window.loadError = this.quickLoadError;
    this.quickWindows.push(window);
    return window;
  }
  /** The last About window the app created. */
  get aboutWindow(): FakeAboutWindow | undefined {
    return this.aboutWindows.at(-1);
  }
  createAboutWindow(options: ShellAboutWindowOptions): ShellAboutWindow {
    const window = new FakeAboutWindow(options);
    window.loadError = this.aboutLoadError;
    this.aboutWindows.push(window);
    return window;
  }
  createTray(options: ShellTrayOptions): ShellTray | undefined {
    if (!this.trayAvailable) return undefined;
    this.tray = new FakeTray(options);
    return this.tray;
  }
  setApplicationMenu(groups: readonly DesktopMenuGroup[], options: ShellMenuOptions): MenuResult {
    this.menus.push({ groups, options });
    return { refusedAccelerators: this.refusedAccelerators };
  }
  registerGlobalShortcut(combo: string, onPress: () => void): boolean {
    this.shortcuts.push({ combo, onPress });
    return this.shortcutAccepts;
  }
  unregisterGlobalShortcuts(): void {
    this.unregistered += 1;
  }
  onDeepLink(handler: (link: string) => void): void {
    this.deepLink = handler;
  }
  openExternal(url: string): Promise<boolean> {
    this.external.push(url);
    return Promise.resolve(this.externalAccepts);
  }
  promptNoService(prompt: NoServicePrompt): Promise<NoServiceChoice> {
    this.prompts.push(prompt);
    return Promise.resolve(this.answers.shift() ?? 'quit');
  }
  confirm(prompt: ConfirmPrompt): Promise<boolean> {
    this.confirms.push(prompt);
    return Promise.resolve(this.confirmAnswers.shift() ?? false);
  }
  showMessage(title: string, message: string): Promise<void> {
    this.messages.push({ title, message });
    return Promise.resolve();
  }
  notify(title: string, message: string, onClick?: () => void): void {
    this.notices.push({ title, message });
    this.noticeClicks.push(onClick ?? (() => undefined));
  }
  onQuitRequested(handler: (reason: 'user' | 'system') => void): void {
    this.quitRequested = handler;
  }
  onGpuProblem(handler: (problem: GpuProblem) => void): void {
    this.gpuProblem = handler;
  }
  quit(): void {
    this.quits += 1;
  }
  setStartAtLogin(enabled: boolean): void {
    this.startAtLogin.push(enabled);
  }
}

export class MemoryState implements StateStore {
  state: DesktopState = {};
  writes: DesktopState[] = [];
  read(): Promise<DesktopState> {
    return Promise.resolve(this.state);
  }
  write(state: DesktopState): Promise<void> {
    this.writes.push(state);
    this.state = state;
    return Promise.resolve();
  }
}

/** The `GET /v1/config` tree that says what `settings` say, so the config in force is the one the test built. */
export function configFor(
  settings: DesktopSettings,
  quickChat?: Partial<QuickChatSettings>,
): Record<string, unknown> {
  return {
    app: {
      ...(quickChat === undefined ? {} : { quick_chat: quickChat }),
      desktop: {
        close: settings.close,
        start: settings.start,
        instance: settings.instance,
        no_service: settings.noService,
        zoom: settings.zoom,
        gpu: settings.gpu,
        update_restart: settings.updateRestart,
        about: { splash: settings.aboutSplash, splash_min: settings.aboutSplashMinMs },
      },
    },
  };
}

/** The presence file in memory: what was written, in order, and what is there now. */
export class FakePresence implements PresenceStore {
  /** The file of each data folder, as the app left it. */
  files = new Map<string, DesktopPresence>();
  writes: { dataDir: string; presence: DesktopPresence }[] = [];
  removes: { dataDir: string; pid: number }[] = [];
  writeError: Error | undefined;
  removeError: Error | undefined;
  write(dataDir: string, presence: DesktopPresence): Promise<void> {
    if (this.writeError !== undefined) return Promise.reject(this.writeError);
    this.writes.push({ dataDir, presence });
    this.files.set(dataDir, presence);
    return Promise.resolve();
  }
  remove(dataDir: string, pid: number): Promise<void> {
    this.removes.push({ dataDir, pid });
    if (this.removeError !== undefined) return Promise.reject(this.removeError);
    // The same rule as the real store: the file of another pid stays.
    if (this.files.get(dataDir)?.pid === pid) this.files.delete(dataDir);
    return Promise.resolve();
  }
}

export class FakeApi implements DaemonApi {
  events: ClientEvent[] = [];
  /** The handlers of the stream of quit requests, once the app listens; the test fires them. */
  watcher: QuitWatchHandlers | undefined;
  watches = 0;
  stops = 0;
  watchQuitRequests(handlers: QuitWatchHandlers): () => void {
    this.watches += 1;
    this.watcher = handlers;
    return () => {
      this.stops += 1;
    };
  }
  config: Readonly<Record<string, unknown>> = {};
  configError: Error | undefined;
  sendError: Error | undefined;
  getConfig(): Promise<Readonly<Record<string, unknown>>> {
    return this.configError === undefined
      ? Promise.resolve(this.config)
      : Promise.reject(this.configError);
  }
  sendEvent(event: ClientEvent): Promise<void> {
    if (this.sendError !== undefined) return Promise.reject(this.sendError);
    this.events.push(event);
    return Promise.resolve();
  }
}

export const WEB_URL = 'http://127.0.0.1:41500/?code=abc';
export const WEB_ORIGIN = 'http://127.0.0.1:41500';

export const DATA_DIR = '/data/otheater';

export function webOk(url = WEB_URL, dataDir: string | null = DATA_DIR): OtRun {
  return {
    exitCode: 0,
    stdout: `${JSON.stringify({ url, expiresAt: '2026-12-07T12:00:00.000Z', ...(dataDir === null ? {} : { dataDir }) })}\n`,
    stderr: '',
  };
}

export function webError(code: string, exitCode = 1): OtRun {
  return {
    exitCode,
    stdout: `${JSON.stringify({ error: { code, message: `m-${code}` } })}\n`,
    stderr: '',
  };
}

/** An `ot` that answers each call with the next run of `runs` (the last one repeats). */
export function scriptedOt(runs: readonly OtRun[]): {
  run: OtRunner;
  calls: (readonly string[])[];
} {
  const calls: (readonly string[])[] = [];
  let index = 0;
  const run: OtRunner = (args) => {
    calls.push(args);
    const next = runs[Math.min(index, runs.length - 1)];
    index += 1;
    return Promise.resolve(
      next ?? { exitCode: undefined, stdout: '', stderr: '', spawnError: 'none' },
    );
  };
  return { run, calls };
}

export interface Harness {
  readonly shell: FakeShell;
  readonly api: FakeApi;
  readonly presence: FakePresence;
  readonly state: MemoryState;
  readonly logs: { level: string; message: string }[];
  readonly options: DesktopAppOptions;
  make(overrides?: Partial<DesktopAppOptions>): DesktopApp;
}

/** The pieces of an app with every seam faked; `build` is `new DesktopApp`, given so this file imports no class. */
export async function harness(
  build: (options: DesktopAppOptions) => DesktopApp,
  options: {
    settings?: Partial<DesktopSettings>;
    /** `app.quick_chat` in the config the fake daemon answers (the default of the daemon when left out). */
    quickChat?: Partial<QuickChatSettings>;
    ot?: OtRunner | undefined;
  } = {},
): Promise<Harness> {
  const shell = new FakeShell();
  const api = new FakeApi();
  const presence = new FakePresence();
  const state = new MemoryState();
  const logs: { level: string; message: string }[] = [];
  const resources = await loadResources();
  // The splash of the first opening is off by default here, so the tests that are not about it
  // do not see a second window; the ones that are say `aboutSplash` in `settings`.
  const settings: DesktopSettings = {
    ...DEFAULT_DESKTOP_SETTINGS,
    aboutSplash: 'off',
    ...options.settings,
  };
  api.config = configFor(settings, options.quickChat);
  const base: DesktopAppOptions = {
    shell,
    settings,
    ot: 'ot' in options ? options.ot : scriptedOt([webOk()]).run,
    resources: () => Promise.resolve(resources),
    state,
    log: (level, message) => logs.push({ level, message }),
    createApi: () => api,
    cookieWait: { attempts: 2, delayMs: 0, sleep: () => Promise.resolve() },
    quitFlushMs: 20,
    presence,
    pid: 4242,
    exe: '/opt/otheater/desktop/otheater-desktop',
  };
  return {
    shell,
    api,
    presence,
    state,
    logs,
    options: base,
    make: (overrides = {}) => build({ ...base, ...overrides }),
  };
}
