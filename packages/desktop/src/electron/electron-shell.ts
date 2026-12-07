// SPDX-License-Identifier: MPL-2.0
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  Menu,
  nativeImage,
  Notification,
  shell as electronShell,
  Tray,
  type MenuItemConstructorOptions,
} from 'electron';
import {
  toElectronAccelerator,
  type DesktopMenuGroup,
  type DesktopMenuItem,
} from '@otheater/client';
import type {
  CloseDecision,
  ConfirmPrompt,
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
import type { DesktopAccelerator } from '@otheater/client';

/**
 * The Electron shell (Phase 13, P5; N455): the {@link Shell} contract written over `electron`.
 * It does the mechanics and decides nothing: what to load, when to close and what to tell the
 * person stay in `src/core`. The window has `contextIsolation` and `sandbox` on, no
 * `nodeIntegration` and no preload (the page is the web interface and needs nothing from the
 * system), and it never opens a second window.
 */

export interface ElectronShellOptions {
  /** The version of the app (the `package.json` of the package). */
  readonly version: string;
  /** The icon of the window and of the tray (a PNG file). */
  readonly iconPath: string;
}

/** The scheme of the deep link (P6b). [proposta] */
export const DEEP_LINK_SCHEME = 'otheater:';

/** How often the window looks for a zoom the person changed. [proposta] Electron has no event for the keys and the menu. */
export const ZOOM_POLL_MS = 1000;

/** What the page may ask of the system. [proposta] The dictation uses the microphone; nothing else is allowed. */
const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set([
  'media',
  'clipboard-sanitized-write',
  'notifications',
]);

function shellPlatform(): ShellPlatform {
  if (process.platform === 'darwin' || process.platform === 'win32') return process.platform;
  return 'linux';
}

function sameOrigin(url: string, origin: string | undefined): boolean {
  if (origin === undefined) return false;
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

/** A route of the web the shell takes the page to (P6b): `#/` and the characters of a path, nothing else. */
const HASH_ROUTE = /^#\/[A-Za-z0-9._~/-]{1,300}$/;

function isDeepLink(value: string): boolean {
  return value.toLowerCase().startsWith(`${DEEP_LINK_SCHEME}//`);
}

class ElectronWindow implements ShellWindow {
  readonly #window: BrowserWindow;
  #origin: string | undefined;
  #zoomHandler: ((factor: number) => void) | undefined;
  #lastZoom = 1;
  readonly #timer: ReturnType<typeof setInterval>;

  constructor(iconPath: string) {
    this.#window = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 640,
      minHeight: 480,
      show: false,
      title: 'OTheater',
      icon: iconPath,
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    const contents = this.#window.webContents;
    const permissionAllowed = (permission: string, url: string): boolean =>
      ALLOWED_PERMISSIONS.has(permission) && sameOrigin(url, this.#origin);
    contents.session.setPermissionRequestHandler((_contents, permission, callback, details) => {
      callback(permissionAllowed(permission, details.requestingUrl));
    });
    contents.session.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
      permissionAllowed(permission, requestingOrigin),
    );
    this.#timer = setInterval(() => {
      this.#pollZoom();
    }, ZOOM_POLL_MS);
    this.#window.on('closed', () => {
      clearInterval(this.#timer);
    });
  }

  #pollZoom(): void {
    if (this.#window.isDestroyed()) return;
    const factor = this.#window.webContents.getZoomFactor();
    if (Math.abs(factor - this.#lastZoom) < 0.001) return;
    this.#lastZoom = factor;
    this.#zoomHandler?.(factor);
  }

  async loadUrl(url: string): Promise<void> {
    try {
      this.#origin = new URL(url).origin;
    } catch {
      this.#origin = undefined;
    }
    await this.#window.loadURL(url);
  }

  show(): void {
    if (this.#window.isDestroyed()) return;
    if (this.#window.isMinimized()) this.#window.restore();
    this.#window.show();
  }

  hide(): void {
    if (!this.#window.isDestroyed()) this.#window.hide();
  }

  focus(): void {
    if (this.#window.isDestroyed()) return;
    this.show();
    this.#window.focus();
  }

  isVisible(): boolean {
    return !this.#window.isDestroyed() && this.#window.isVisible();
  }

  getZoom(): number {
    return this.#window.isDestroyed() ? 1 : this.#window.webContents.getZoomFactor();
  }

  setZoom(factor: number): void {
    if (this.#window.isDestroyed()) return;
    this.#window.webContents.setZoomFactor(factor);
    this.#lastZoom = this.#window.webContents.getZoomFactor();
  }

  onZoomChanged(handler: (factor: number) => void): void {
    this.#zoomHandler = handler;
  }

  onCloseRequested(handler: () => CloseDecision): void {
    this.#window.on('close', (event) => {
      if (handler() === 'prevent') event.preventDefault();
    });
  }

  onNavigation(handler: (url: string) => NavigationDecision): void {
    const contents = this.#window.webContents;
    const guard = (event: { preventDefault(): void }, url: string): void => {
      if (handler(url) === 'deny') event.preventDefault();
    };
    // `will-frame-navigate` covers the main frame and the frames inside it.
    contents.on('will-frame-navigate', (event) => {
      guard(event, event.url);
    });
    contents.on('will-redirect', (event) => {
      guard(event, event.url);
    });
    // A new window is never opened: the core is asked (it sends an external address to the
    // browser of the system) and the answer is always no.
    contents.setWindowOpenHandler(({ url }) => {
      handler(url);
      return { action: 'deny' };
    });
  }

  async readCookie(url: string, name: string): Promise<string | undefined> {
    const cookies = await this.#window.webContents.session.cookies.get({ url, name });
    return cookies[0]?.value;
  }

  sendKey(accelerator: DesktopAccelerator): void {
    if (this.#window.isDestroyed()) return;
    const modifiers: ('shift' | 'control' | 'alt' | 'meta')[] = [];
    if (accelerator.ctrl) modifiers.push('control');
    if (accelerator.shift) modifiers.push('shift');
    if (accelerator.alt) modifiers.push('alt');
    if (accelerator.meta) modifiers.push('meta');
    const keyCode = accelerator.key === 'Esc' ? 'Escape' : accelerator.key;
    const contents = this.#window.webContents;
    contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  }

  async openRoute(hash: string): Promise<void> {
    if (this.#window.isDestroyed()) return;
    // Only a route of the web: the page keeps its address and its session, and a link can never
    // take the window to another place. The hash is written as a JSON string, so no character of
    // it can leave the string.
    if (!HASH_ROUTE.test(hash)) throw new Error('not a route of the web');
    await this.#window.webContents.executeJavaScript(
      `window.location.hash = ${JSON.stringify(hash)}`,
    );
  }

  destroy(): void {
    clearInterval(this.#timer);
    if (!this.#window.isDestroyed()) this.#window.destroy();
  }
}

class ElectronTray implements ShellTray {
  readonly #tray: Tray;
  readonly #onSelect: (id: string) => void;

  constructor(tray: Tray, onSelect: (id: string) => void) {
    this.#tray = tray;
    this.#onSelect = onSelect;
  }

  setMenu(items: readonly ShellTrayItem[]): void {
    this.#tray.setContextMenu(
      Menu.buildFromTemplate(
        items.map((item) => ({
          label: item.label,
          click: () => {
            this.#onSelect(item.id);
          },
        })),
      ),
    );
  }

  setToolTip(text: string): void {
    this.#tray.setToolTip(text);
  }

  destroy(): void {
    if (!this.#tray.isDestroyed()) this.#tray.destroy();
  }
}

class ElectronShell implements Shell {
  readonly framework = 'electron';
  readonly platform = shellPlatform();
  readonly version: string;
  readonly #iconPath: string;
  #allowQuit = false;
  #deepLinkHandler: ((link: string) => void) | undefined;

  constructor(options: ElectronShellOptions) {
    this.version = options.version;
    this.#iconPath = options.iconPath;
    // The app lives on in the tray after the last window is hidden or closed: no default quit.
    app.on('window-all-closed', () => {
      /* the core decides when to quit */
    });
  }

  get systemLocale(): string {
    // `app.getLocale()` is only valid after the ready event.
    return app.isReady() ? app.getLocale() : Intl.DateTimeFormat().resolvedOptions().locale;
  }

  prepare(options: ShellPrepareOptions): void {
    if (options.disableGpu) app.disableHardwareAcceleration();
  }

  async whenReady(): Promise<void> {
    await app.whenReady();
  }

  requestSingleInstance(onSecond: (argv: readonly string[]) => void): boolean {
    if (!app.requestSingleInstanceLock()) {
      app.exit(0);
      return false;
    }
    app.on('second-instance', (_event, argv) => {
      for (const arg of argv) {
        if (isDeepLink(arg)) this.#deepLinkHandler?.(arg);
      }
      onSecond(argv);
    });
    return true;
  }

  createWindow(): ShellWindow {
    return new ElectronWindow(this.#iconPath);
  }

  createTray(options: ShellTrayOptions): ShellTray | undefined {
    try {
      const tray = new Tray(nativeImage.createFromPath(this.#iconPath));
      const wrapped = new ElectronTray(tray, options.onSelect);
      tray.on('click', options.onClick);
      wrapped.setToolTip(options.tooltip);
      wrapped.setMenu(options.items);
      return wrapped;
    } catch {
      return undefined;
    }
  }

  setApplicationMenu(groups: readonly DesktopMenuGroup[], options: ShellMenuOptions): MenuResult {
    const refused: { id: string; combo: string }[] = [];
    const accelerators = this.platform === 'darwin' ? 'mac' : 'other';
    const template: MenuItemConstructorOptions[] = [];
    // On macOS the first menu of the bar is the one of the application.
    if (this.platform === 'darwin') template.push({ role: 'appMenu' });
    for (const group of groups) {
      const submenu: MenuItemConstructorOptions[] = [];
      for (const item of group.items) {
        if (item.separatorBefore) submenu.push({ type: 'separator' });
        submenu.push(this.#menuItem(item, accelerators, options, refused));
      }
      template.push({ label: group.label, submenu });
    }
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
    return { refusedAccelerators: refused };
  }

  /** One item; an accelerator the framework refuses is left out and reported, and the item stays. */
  #menuItem(
    item: DesktopMenuItem,
    platform: 'mac' | 'other',
    options: ShellMenuOptions,
    refused: { id: string; combo: string }[],
  ): MenuItemConstructorOptions {
    const base: MenuItemConstructorOptions = { label: item.label };
    if (item.role !== undefined) base.role = item.role;
    else {
      base.click = () => {
        options.onSelect(item);
      };
      // The key goes to the page, which answers it; the menu only shows it (Linux and Windows).
      base.registerAccelerator = false;
    }
    if (item.accelerator === undefined) return base;
    const combo = toElectronAccelerator(item.accelerator, platform);
    try {
      // Building a menu is the test: Electron throws on an accelerator it cannot parse.
      Menu.buildFromTemplate([{ ...base, accelerator: combo }]);
      return { ...base, accelerator: combo };
    } catch {
      refused.push({ id: item.id, combo });
      return base;
    }
  }

  registerGlobalShortcut(combo: string, onPress: () => void): boolean {
    try {
      return globalShortcut.register(combo, onPress);
    } catch {
      return false;
    }
  }

  unregisterGlobalShortcuts(): void {
    globalShortcut.unregisterAll();
  }

  onDeepLink(handler: (link: string) => void): void {
    this.#deepLinkHandler = handler;
    // macOS delivers the link as an event; Windows and Linux put it in the command line.
    app.on('open-url', (event, url) => {
      event.preventDefault();
      handler(url);
    });
    for (const arg of process.argv) {
      if (isDeepLink(arg)) handler(arg);
    }
  }

  async openExternal(url: string): Promise<boolean> {
    let protocol: string;
    try {
      protocol = new URL(url).protocol;
    } catch {
      return false;
    }
    if (protocol !== 'http:' && protocol !== 'https:') return false;
    try {
      await electronShell.openExternal(url);
      return true;
    } catch {
      return false;
    }
  }

  async promptNoService(prompt: NoServicePrompt): Promise<NoServiceChoice> {
    const quit = prompt.choices.findIndex((choice) => choice.id === 'quit');
    const result = await dialog.showMessageBox({
      type: 'info',
      title: prompt.title,
      message: prompt.title,
      detail: prompt.message,
      buttons: prompt.choices.map((choice) => choice.label),
      defaultId: 0,
      cancelId: quit >= 0 ? quit : prompt.choices.length - 1,
      noLink: true,
    });
    return prompt.choices[result.response]?.id ?? 'quit';
  }

  async confirm(prompt: ConfirmPrompt): Promise<boolean> {
    // The signal closes the dialog when the time is over, so no dialog stays open with nobody to answer it.
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, prompt.timeoutMs);
    try {
      const result = await dialog.showMessageBox({
        type: 'question',
        title: prompt.title,
        message: prompt.title,
        detail: prompt.message,
        buttons: [prompt.yes, prompt.no],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        signal: controller.signal,
      });
      return result.response === 0 && !controller.signal.aborted;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async showMessage(title: string, message: string): Promise<void> {
    await dialog.showMessageBox({ type: 'error', title, message: title, detail: message });
  }

  notify(title: string, message: string): void {
    try {
      if (!Notification.isSupported()) return;
      new Notification({ title, body: message, silent: true }).show();
    } catch {
      // A notice is a courtesy: the event of the app says the same.
    }
  }

  onQuitRequested(handler: (reason: 'user' | 'system') => void): void {
    app.on('before-quit', (event) => {
      if (this.#allowQuit) return;
      // The core flushes the events and calls `quit()` when it is done.
      event.preventDefault();
      handler('user');
    });
    // [N] A SIGTERM or SIGINT (a shutdown of the session on Linux and macOS) is a quit by the system.
    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
      process.on(signal, () => {
        handler('system');
      });
    }
  }

  onGpuProblem(handler: (problem: GpuProblem) => void): void {
    app.on('child-process-gone', (_event, details) => {
      if (details.type !== 'GPU' || details.reason === 'clean-exit') return;
      handler(details.reason === 'launch-failed' ? 'init_failed' : 'crash');
    });
  }

  quit(): void {
    this.#allowQuit = true;
    app.quit();
  }
}

/** The Electron shell. Call it once, in the main process, before the ready event. */
export function createElectronShell(options: ElectronShellOptions): Shell {
  return new ElectronShell(options);
}
