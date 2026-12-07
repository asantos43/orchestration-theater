// SPDX-License-Identifier: MPL-2.0
import { fileURLToPath } from 'node:url';
import type { DesktopAccelerator, DesktopMenuGroup } from '@otheater/client';
import { loadUiCatalogs } from '@otheater/client/node';
import type { ClientEvent } from '@otheater/protocol';
import type {
  CloseDecision,
  GpuProblem,
  MenuResult,
  NavigationDecision,
  NoServiceChoice,
  NoServicePrompt,
  Shell,
  ShellMenuOptions,
  ShellPlatform,
  ShellPrepareOptions,
  ShellTray,
  ShellTrayItem,
  ShellTrayOptions,
  ShellWindow,
} from '../shell/contract.js';
import type { DesktopApp, DesktopAppOptions, DesktopResources } from './app.js';
import type { DaemonApi } from './daemon-api.js';
import type { OtRun, OtRunner } from './ot-process.js';
import { DEFAULT_DESKTOP_SETTINGS, type DesktopSettings } from './settings.js';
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
  destroy(): void {
    this.destroyed = true;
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
  showMessage(title: string, message: string): Promise<void> {
    this.messages.push({ title, message });
    return Promise.resolve();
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
export function configFor(settings: DesktopSettings): Record<string, unknown> {
  return {
    app: {
      desktop: {
        close: settings.close,
        start: settings.start,
        instance: settings.instance,
        no_service: settings.noService,
        zoom: settings.zoom,
        gpu: settings.gpu,
        update_restart: settings.updateRestart,
      },
    },
  };
}

export class FakeApi implements DaemonApi {
  events: ClientEvent[] = [];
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

export function webOk(url = WEB_URL): OtRun {
  return {
    exitCode: 0,
    stdout: `${JSON.stringify({ url, expiresAt: '2026-12-07T12:00:00.000Z' })}\n`,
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
    ot?: OtRunner | undefined;
  } = {},
): Promise<Harness> {
  const shell = new FakeShell();
  const api = new FakeApi();
  const state = new MemoryState();
  const logs: { level: string; message: string }[] = [];
  const resources = await loadResources();
  const settings: DesktopSettings = { ...DEFAULT_DESKTOP_SETTINGS, ...options.settings };
  api.config = configFor(settings);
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
  };
  return {
    shell,
    api,
    state,
    logs,
    options: base,
    make: (overrides = {}) => build({ ...base, ...overrides }),
  };
}
