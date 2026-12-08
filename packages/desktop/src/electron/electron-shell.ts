// SPDX-License-Identifier: MPL-2.0
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  screen,
  shell as electronShell,
  Tray,
  type IpcMainEvent,
  type MenuItemConstructorOptions,
} from 'electron';
import {
  toDesktopAccelerator,
  toElectronAccelerator,
  type DesktopMenuGroup,
  type DesktopMenuItem,
} from '@otheater/client';
import {
  DesktopQuickChatBridgeDraftSchema,
  DesktopQuickChatBridgeHeightSchema,
  DesktopQuickChatBridgeSentSchema,
} from '@otheater/protocol';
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
import type { DesktopAccelerator } from '@otheater/client';
import { ABOUT_CHANNELS } from '../shell/about-channels.js';
import { QUICK_CHAT_CHANNELS } from '../shell/quick-chat-channels.js';

/**
 * The Electron shell (Phase 13, P5; N455): the {@link Shell} contract written over `electron`.
 * It does the mechanics and decides nothing: what to load, when to close and what to tell the
 * person stay in `src/core`. The main window has `contextIsolation` and `sandbox` on, no
 * `nodeIntegration` and no preload (the page is the web interface and needs nothing from the
 * system), and the page never opens a window of its own. The only second window is the quick chat
 * (P6c): the same switches, plus a preload of its own that puts four functions in the page (the
 * bridge) and nothing else; the shell takes a message of it only from that window and only with a
 * payload the schemas of `@otheater/protocol` accept.
 */

export interface ElectronShellOptions {
  /** The version of the app (the `package.json` of the package). */
  readonly version: string;
  /** The icon of the window and of the tray (a PNG file). */
  readonly iconPath: string;
  /** The preload of the quick window (CommonJS, built by `scripts/package.mjs` or `scripts/dev.mjs`). */
  readonly quickPreloadPath?: string | undefined;
  /** The preload of the windows of the About screen (CommonJS, built the same way). */
  readonly aboutPreloadPath?: string | undefined;
}

/** How many notices the shell keeps alive at once (Electron frees a notice nothing holds, and with it the click). [proposta] */
export const MAX_LIVE_NOTICES = 20;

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

/** The filter of the navigations of a window: the same one for the main window and for the quick chat. */
function guardNavigation(
  contents: BrowserWindow['webContents'],
  handler: (url: string) => NavigationDecision,
): void {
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
    guardNavigation(this.#window.webContents, handler);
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

/**
 * The window of the quick chat (P6c; N459). [proposta] Frameless, always on top, out of the task
 * bar and created hidden. It uses the default session, like the main window, so it holds the same
 * cookie of the web interface; it does not touch the permission handlers of that session (the main
 * window sets them). A close by the system hides it; only `destroy` frees it.
 */
class ElectronQuickWindow implements ShellQuickWindow {
  readonly #window: BrowserWindow;
  readonly #options: ShellQuickWindowOptions;
  #origin: string | undefined;
  #destroying = false;
  #listeners: { channel: string; listener: (event: IpcMainEvent, ...args: unknown[]) => void }[] =
    [];

  constructor(options: ShellQuickWindowOptions, iconPath: string, preloadPath: string | undefined) {
    this.#options = options;
    this.#window = new BrowserWindow({
      width: options.width,
      height: options.height,
      show: false,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      title: 'OTheater',
      icon: iconPath,
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        ...(preloadPath === undefined ? {} : { preload: preloadPath }),
      },
    });
    this.#window.on('close', (event) => {
      if (!this.#destroying) {
        event.preventDefault();
        this.#window.hide();
      }
    });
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
    const bounds = this.#window.getBounds();
    // The monitor the pointer is on, so the window comes up where the person is looking.
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    this.#window.setBounds({
      x: Math.round(area.x + (area.width - bounds.width) / 2),
      y: Math.round(area.y + (area.height - bounds.height) / 2),
      width: bounds.width,
      height: bounds.height,
    });
    this.#window.show();
    this.#window.focus();
  }

  hide(): void {
    if (!this.#window.isDestroyed()) this.#window.hide();
  }

  isVisible(): boolean {
    return !this.#window.isDestroyed() && this.#window.isVisible();
  }

  setHeight(px: number): void {
    if (this.#window.isDestroyed()) return;
    const { minHeight, maxHeight } = this.#options;
    const height = Math.min(maxHeight, Math.max(minHeight, Math.round(px)));
    const bounds = this.#window.getBounds();
    if (bounds.height === height) return;
    // [N] On Linux a window that is not resizable may ignore the size: it is made resizable for the call.
    this.#window.setResizable(true);
    this.#window.setBounds({ ...bounds, height });
    this.#window.setResizable(false);
  }

  onNavigation(handler: (url: string) => NavigationDecision): void {
    guardNavigation(this.#window.webContents, handler);
  }

  onBridge(handlers: ShellQuickChatHandlers): void {
    const listen = (channel: string, accept: (payload: unknown) => boolean): void => {
      const listener = (event: IpcMainEvent, ...args: unknown[]): void => {
        if (!this.#fromThisWindow(event)) {
          handlers.onRejected('sender', channel);
          return;
        }
        if (!accept(args[0])) handlers.onRejected('payload', channel);
      };
      this.#listeners.push({ channel, listener });
      ipcMain.on(channel, listener);
    };
    listen(QUICK_CHAT_CHANNELS.sent, (payload) => {
      const parsed = DesktopQuickChatBridgeSentSchema.safeParse(payload);
      if (!parsed.success) return false;
      const { label, mode, target, scenarioId } = parsed.data;
      handlers.onSent({
        label,
        mode,
        target,
        ...(scenarioId === undefined ? {} : { scenarioId }),
      });
      return true;
    });
    listen(QUICK_CHAT_CHANNELS.close, () => {
      handlers.onClose();
      return true;
    });
    listen(QUICK_CHAT_CHANNELS.draft, (payload) => {
      const parsed = DesktopQuickChatBridgeDraftSchema.safeParse(payload);
      if (!parsed.success) return false;
      handlers.onDraft(parsed.data.hasText);
      return true;
    });
    listen(QUICK_CHAT_CHANNELS.height, (payload) => {
      const parsed = DesktopQuickChatBridgeHeightSchema.safeParse(payload);
      if (!parsed.success) return false;
      handlers.onHeight(parsed.data.px);
      return true;
    });
  }

  /** The message came from the main frame of this window, on the origin it loaded, and from nowhere else. */
  #fromThisWindow(event: IpcMainEvent): boolean {
    if (this.#window.isDestroyed()) return false;
    const contents = this.#window.webContents;
    if (event.sender.id !== contents.id) return false;
    const frame = event.senderFrame;
    if (frame === null || frame !== contents.mainFrame) return false;
    return sameOrigin(frame.url, this.#origin);
  }

  #removeListeners(): void {
    for (const { channel, listener } of this.#listeners) ipcMain.removeListener(channel, listener);
    this.#listeners = [];
  }

  destroy(): void {
    this.#destroying = true;
    this.#removeListeners();
    if (!this.#window.isDestroyed()) this.#window.destroy();
  }
}

/**
 * A window of the About screen (P12). [proposta] The small one has the frame of the system, no
 * menu bar and a fixed size; the splash has no frame, stays on top and is out of the task bar. Both
 * are created hidden, centered, with the same switches as the quick chat and the preload of their
 * own (one function, `close`). Unlike the quick window, the system closing it frees it: the core is
 * told by `onClosed` and forgets it; `destroy` frees it silently.
 */
class ElectronAboutWindow implements ShellAboutWindow {
  readonly #window: BrowserWindow;
  #origin: string | undefined;
  #destroying = false;
  #closed: (() => void) | undefined;
  #listener: ((event: IpcMainEvent, ...args: unknown[]) => void) | undefined;

  constructor(options: ShellAboutWindowOptions, iconPath: string, preloadPath: string | undefined) {
    const splash = options.kind === 'splash';
    this.#window = new BrowserWindow({
      width: options.width,
      height: options.height,
      show: false,
      center: true,
      frame: !splash,
      alwaysOnTop: splash,
      skipTaskbar: splash,
      autoHideMenuBar: true,
      resizable: false,
      minimizable: !splash,
      maximizable: false,
      fullscreenable: false,
      title: options.title,
      icon: iconPath,
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        ...(preloadPath === undefined ? {} : { preload: preloadPath }),
      },
    });
    this.#window.on('closed', () => {
      this.#removeListener();
      if (!this.#destroying) this.#closed?.();
    });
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
    // The monitor the pointer is on, so the window comes up where the person is looking.
    const bounds = this.#window.getBounds();
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    this.#window.setBounds({
      x: Math.round(area.x + (area.width - bounds.width) / 2),
      y: Math.round(area.y + (area.height - bounds.height) / 2),
      width: bounds.width,
      height: bounds.height,
    });
    this.#window.show();
    this.#window.focus();
  }

  focus(): void {
    if (this.#window.isDestroyed()) return;
    if (this.#window.isMinimized()) this.#window.restore();
    this.#window.show();
    this.#window.focus();
  }

  isVisible(): boolean {
    return !this.#window.isDestroyed() && this.#window.isVisible();
  }

  onNavigation(handler: (url: string) => NavigationDecision): void {
    guardNavigation(this.#window.webContents, handler);
  }

  onBridge(handlers: ShellAboutHandlers): void {
    const channel = ABOUT_CHANNELS.close;
    const listener = (event: IpcMainEvent, ...args: unknown[]): void => {
      if (!this.#fromThisWindow(event)) {
        handlers.onRejected('sender', channel);
        return;
      }
      // `close` carries nothing: a payload is not what the bridge sends.
      if (args.length > 0) {
        handlers.onRejected('payload', channel);
        return;
      }
      handlers.onClose();
    };
    this.#listener = listener;
    ipcMain.on(channel, listener);
  }

  onClosed(handler: () => void): void {
    this.#closed = handler;
  }

  /** The message came from the main frame of this window, on the origin it loaded, and from nowhere else. */
  #fromThisWindow(event: IpcMainEvent): boolean {
    if (this.#window.isDestroyed()) return false;
    const contents = this.#window.webContents;
    if (event.sender.id !== contents.id) return false;
    const frame = event.senderFrame;
    if (frame === null || frame !== contents.mainFrame) return false;
    return sameOrigin(frame.url, this.#origin);
  }

  destroy(): void {
    this.#destroying = true;
    this.#removeListener();
    if (!this.#window.isDestroyed()) this.#window.destroy();
  }

  #removeListener(): void {
    if (this.#listener === undefined) return;
    ipcMain.removeListener(ABOUT_CHANNELS.close, this.#listener);
    this.#listener = undefined;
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
  readonly #quickPreloadPath: string | undefined;
  readonly #aboutPreloadPath: string | undefined;
  /** The notices on screen: Electron frees a notice nothing holds, and with it the click. */
  readonly #notices = new Set<Notification>();
  #allowQuit = false;
  #deepLinkHandler: ((link: string) => void) | undefined;

  constructor(options: ElectronShellOptions) {
    this.version = options.version;
    this.#iconPath = options.iconPath;
    this.#quickPreloadPath = options.quickPreloadPath;
    this.#aboutPreloadPath = options.aboutPreloadPath;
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

  createQuickWindow(options: ShellQuickWindowOptions): ShellQuickWindow {
    return new ElectronQuickWindow(options, this.#iconPath, this.#quickPreloadPath);
  }

  createAboutWindow(options: ShellAboutWindowOptions): ShellAboutWindow {
    return new ElectronAboutWindow(options, this.#iconPath, this.#aboutPreloadPath);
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
    // On macOS the first menu of the bar is the one of the application, and the item "About" (the
    // role `about` of the registry, P12) is the first of it, not of the Help menu: it opens the
    // own window of the app, so it is a plain item that goes to the core, not the role of the system.
    const aboutItem =
      this.platform === 'darwin'
        ? groups.flatMap((group) => group.items).find((item) => item.role === 'about')
        : undefined;
    if (this.platform === 'darwin') {
      template.push(
        aboutItem === undefined
          ? { role: 'appMenu' }
          : {
              label: app.name,
              submenu: [
                this.#menuItem(aboutItem, accelerators, options, refused),
                { type: 'separator' },
                { role: 'services' },
                { type: 'separator' },
                { role: 'hide' },
                { role: 'hideOthers' },
                { role: 'unhide' },
                { type: 'separator' },
                { role: 'quit' },
              ],
            },
      );
    }
    for (const group of groups) {
      const submenu: MenuItemConstructorOptions[] = [];
      for (const item of group.items) {
        // Taken to the menu of the application, with the line before it.
        if (item === aboutItem) continue;
        if (item.separatorBefore) submenu.push({ type: 'separator' });
        submenu.push(this.#menuItem(item, accelerators, options, refused));
      }
      if (submenu.length > 0) template.push({ label: group.label, submenu });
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
    // `about` is not the panel of the system: the app opens its own window (P12), so it is sent to the core.
    if (item.role !== undefined && item.role !== 'about') base.role = item.role;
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
    // The grammar of the keymap (`Ctrl+Alt+K`, `Cmd+Shift+Space`) is written as Electron reads it.
    const accelerator = toDesktopAccelerator(combo);
    if (accelerator === undefined) return false;
    try {
      return globalShortcut.register(
        toElectronAccelerator(accelerator, this.platform === 'darwin' ? 'mac' : 'other'),
        onPress,
      );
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

  notify(title: string, message: string, onClick?: () => void): void {
    try {
      if (!Notification.isSupported()) return;
      const notice = new Notification({ title, body: message, silent: true });
      if (onClick !== undefined) {
        // Held until it is clicked or closed, so the click still arrives (a notice nothing holds is freed).
        this.#notices.add(notice);
        if (this.#notices.size > MAX_LIVE_NOTICES) {
          const oldest = this.#notices.values().next().value;
          if (oldest !== undefined) this.#notices.delete(oldest);
        }
        const forget = (): void => {
          this.#notices.delete(notice);
        };
        notice.on('click', () => {
          forget();
          onClick();
        });
        notice.on('close', forget);
      }
      notice.show();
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
