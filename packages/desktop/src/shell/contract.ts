// SPDX-License-Identifier: MPL-2.0
import type { DesktopAccelerator, DesktopMenuGroup, DesktopMenuItem } from '@otheater/client';
import type { DesktopAboutWindowKind, DesktopQuickChatBridge } from '@otheater/protocol';

/**
 * The contract of the shell (Phase 13, P5; N455): what the app needs from the framework that holds
 * its window, written so the Electron shell (`src/electron`) and the Tauri one (P11) implement the
 * same thing and the core (`src/core`) never imports a framework. [proposta] The names and the
 * shape. The shell does the mechanics (a window, a tray, a menu, a key, a lock); the core decides
 * (what to load, when to close, what to tell the person, which event to write).
 */

/** The systems the app runs on, by the name `process.platform` gives. */
export type ShellPlatform = 'linux' | 'darwin' | 'win32';

/** The framework behind the shell; the events of the app name it (`desktop.started`). */
export type ShellFramework = 'electron' | 'tauri';

/** What a close request of the window does: `allow` closes it, `prevent` keeps it (the core hides it instead). */
export type CloseDecision = 'allow' | 'prevent';

/** What the core says about an address the window is about to open. */
export type NavigationDecision = 'allow' | 'deny';

/** The window of the app. */
export interface ShellWindow {
  /** Loads `url` in the window; it resolves when the page finished loading and rejects when it failed. */
  loadUrl(url: string): Promise<void>;
  show(): void;
  hide(): void;
  /** Brings the window to the front and gives it the focus (it shows it first when it is hidden). */
  focus(): void;
  isVisible(): boolean;
  /** The zoom as a factor (`1` is 100%). */
  getZoom(): number;
  setZoom(factor: number): void;
  /** Called when the person zoomed (a key, the menu or the wheel), with the new factor. */
  onZoomChanged(handler: (factor: number) => void): void;
  /** Asks the core what to do when the person closes the window (the X, Alt+F4, Ctrl+W). */
  onCloseRequested(handler: () => CloseDecision): void;
  /**
   * Asks the core about every navigation of the window and every new window the page asks for
   * (`window.open`, `target=_blank`). A `deny` stops it; the shell never opens a window the page
   * asks for. (The only second window of the app is the quick chat, which the core asks for with
   * {@link Shell.createQuickWindow}.)
   */
  onNavigation(handler: (url: string) => NavigationDecision): void;
  /** The value of the cookie `name` the page holds for `url`, or `undefined` (the session of the web interface). */
  readCookie(url: string, name: string): Promise<string | undefined>;
  /** Sends a key to the page, as if the person typed it (the menu items the web answers by key). */
  sendKey(accelerator: DesktopAccelerator): void;
  /**
   * Takes the page already loaded to a route of the web (`hash` is `#/...`, the hash the web
   * reads), without loading the page again (P6b). [proposta] The shell refuses anything that is
   * not a hash route, so a link can never take the window to another address.
   */
  openRoute(hash: string): Promise<void>;
  /** Closes and frees the window. */
  destroy(): void;
}

/** What the page of the quick chat tells the app when a message went (the argument of `sent` of the bridge). */
export type QuickChatSent = Parameters<DesktopQuickChatBridge['sent']>[0];

/** Why the shell dropped a message of the page of the quick chat: it came from another sender, or its payload is not what the bridge sends. */
export type QuickChatRejection = 'sender' | 'payload';

/**
 * What the page of the quick chat tells the app through the bridge (`window.otheaterDesktop.quickChat`;
 * P6c, [proposta]). The shell accepts a message only from the quick window itself and only with a
 * payload that is checked (the schemas of `@otheater/protocol`): what reaches these handlers is
 * already valid. A message it dropped goes to `onRejected` (with the full name of the channel), so the core logs it and writes the event.
 */
export interface ShellQuickChatHandlers {
  onSent(info: QuickChatSent): void;
  onClose(): void;
  onDraft(hasText: boolean): void;
  /** The page asked for a window of `px` high; the core clamps it and calls {@link ShellQuickWindow.setHeight}. */
  onHeight(px: number): void;
  onRejected(reason: QuickChatRejection, channel: string): void;
}

/** The size of the quick window in pixels; the core gives it, the shell holds no default (P6c, [proposta]). */
export interface ShellQuickWindowOptions {
  readonly width: number;
  /** The height the window starts with. */
  readonly height: number;
  readonly minHeight: number;
  readonly maxHeight: number;
}

/**
 * The window of the quick chat (P6c, N459): frameless, always on top and kept out of the task bar.
 * It loads the same page of the web as the main window, at `#/quick`, in the same session, and the
 * page talks to the app only through the bridge. Closing it by the system hides it: only
 * {@link ShellQuickWindow.destroy} frees it, so the draft stays in the memory of the page.
 */
export interface ShellQuickWindow {
  /** Loads `url` (the address of the web with `#/quick`); resolves when the page finished loading. */
  loadUrl(url: string): Promise<void>;
  /** Centers the window on the monitor the pointer is on, shows it and gives it the focus. */
  show(): void;
  hide(): void;
  isVisible(): boolean;
  /** Gives the window `px` of height, keeping its width and its place on the screen. The shell keeps it inside the limits it was created with. */
  setHeight(px: number): void;
  /** The same question as {@link ShellWindow.onNavigation}; the quick window never opens another window either. */
  onNavigation(handler: (url: string) => NavigationDecision): void;
  /** Starts listening to the bridge; the handlers get only what the shell checked. */
  onBridge(handlers: ShellQuickChatHandlers): void;
  /** Closes and frees the window. */
  destroy(): void;
}

/** Why the shell dropped a message of the page of the About screen: it came from another sender, or it carried a payload where there is none. */
export type AboutRejection = 'sender' | 'payload';

/**
 * What the page of the About screen tells the app through the bridge (`window.otheaterDesktop.about`;
 * P12, [proposta]): only `close`. The shell accepts it only from the window itself, and a message it
 * dropped goes to `onRejected` (with the full name of the channel), so the core logs it and writes the event.
 */
export interface ShellAboutHandlers {
  onClose(): void;
  onRejected(reason: AboutRejection, channel: string): void;
}

/**
 * The windows of the About screen (P12, [proposta]): the small one the menu opens (`window`: with the
 * frame of the system, not resizable) and the splash of the first opening (`splash`: no frame, no
 * entry in the task bar, always on top). The size and the title come from the core.
 */
export interface ShellAboutWindowOptions {
  readonly kind: DesktopAboutWindowKind;
  readonly width: number;
  readonly height: number;
  readonly title: string;
}

/**
 * A window of the About screen. It loads the page of the web (`#/about` or `#/about/splash`) in the
 * same session as the main window and talks to the app only through the bridge. Unlike the quick
 * window it is not kept: closing it by the system frees it and calls the handler of
 * {@link ShellAboutWindow.onClosed}, so the core forgets it.
 */
export interface ShellAboutWindow {
  /** Loads `url`; resolves when the page finished loading. */
  loadUrl(url: string): Promise<void>;
  /** Centers the window on the monitor the pointer is on, shows it and gives it the focus. */
  show(): void;
  /** Brings a window that is already open to the front (it may be behind another one, or minimized). */
  focus(): void;
  isVisible(): boolean;
  /** The same question as {@link ShellWindow.onNavigation}; the window never opens another one either. */
  onNavigation(handler: (url: string) => NavigationDecision): void;
  /** Starts listening to the bridge; the handlers get only what the shell checked. */
  onBridge(handlers: ShellAboutHandlers): void;
  /** The window was closed by the system (the button of the frame, Alt+F4): it is gone. Not called after {@link destroy}. */
  onClosed(handler: () => void): void;
  /** Closes and frees the window. */
  destroy(): void;
}

/** One entry of the menu of the tray. */
export interface ShellTrayItem {
  readonly id: string;
  readonly label: string;
}

/** The tray (the notification area): an icon, a tooltip, a menu and the click. */
export interface ShellTray {
  setMenu(items: readonly ShellTrayItem[]): void;
  setToolTip(text: string): void;
  destroy(): void;
}

export interface ShellTrayOptions {
  readonly tooltip: string;
  readonly items: readonly ShellTrayItem[];
  /** A click on the icon (not every system sends it; Linux often only shows the menu). */
  readonly onClick: () => void;
  readonly onSelect: (id: string) => void;
}

/** What `setApplicationMenu` reports: the items whose key the framework refused. */
export interface MenuResult {
  /** The ids (of the registry) of the items the framework refused the accelerator of; the item stays, without the key. */
  readonly refusedAccelerators: readonly { readonly id: string; readonly combo: string }[];
}

export interface ShellMenuOptions {
  /** Called when the person picks an item (`id` is the id of the registry). */
  readonly onSelect: (item: DesktopMenuItem) => void;
}

/** The answer to the dialog that says there is no daemon. */
export type NoServiceChoice = 'configure' | 'retry' | 'quit';

export interface NoServicePrompt {
  readonly title: string;
  readonly message: string;
  /** The buttons, in order; `configure` is left out in the `message` mode. */
  readonly choices: readonly { readonly id: NoServiceChoice; readonly label: string }[];
}

/** The question "restart now to update?" the app asks when the daemon wants to update itself (P8b). */
export interface ConfirmPrompt {
  readonly title: string;
  readonly message: string;
  readonly yes: string;
  readonly no: string;
  /** After this long without an answer the dialog closes and the answer is "no". */
  readonly timeoutMs: number;
}

/** What the core asks the shell to do before it starts (the framework settings that only work early). */
export interface ShellPrepareOptions {
  /** `app.desktop.gpu: off`: turn the hardware acceleration off. */
  readonly disableGpu: boolean;
}

/** A problem of the graphics process the framework reports after the start. */
export type GpuProblem = 'init_failed' | 'crash';

/** The shell: the framework side of the app. One per process. */
export interface Shell {
  readonly framework: ShellFramework;
  readonly platform: ShellPlatform;
  /** The version of the app (the one of `package.json`). */
  readonly version: string;
  /** The locale of the system (`pt-BR`, `en-US`), for when the settings say `auto`. */
  readonly systemLocale: string;
  /** Applies what only works before the framework is ready. Called once, first. */
  prepare(options: ShellPrepareOptions): void;
  /** Resolves when the framework is ready to open windows. */
  whenReady(): Promise<void>;
  /**
   * Takes the lock of the single instance. `false` means another app already runs and the shell
   * is quitting; `true` means this is the one. `onSecond` is called in the first app when a second
   * one starts, with the command line of the second.
   */
  requestSingleInstance(onSecond: (argv: readonly string[]) => void): boolean;
  createWindow(): ShellWindow;
  /**
   * The window of the quick chat (P6c). [proposta] Created hidden, on the first use; the core keeps
   * it for the life of the app. There is only one.
   */
  createQuickWindow(options: ShellQuickWindowOptions): ShellQuickWindow;
  /**
   * A window of the About screen (P12). [proposta] Created hidden; the core keeps at most one of
   * each kind and frees it when it closes.
   */
  createAboutWindow(options: ShellAboutWindowOptions): ShellAboutWindow;
  /** The tray, or `undefined` when the system has none (a Linux without the notification area). */
  createTray(options: ShellTrayOptions): ShellTray | undefined;
  setApplicationMenu(groups: readonly DesktopMenuGroup[], options: ShellMenuOptions): MenuResult;
  /** Registers a global shortcut (`combo` in the grammar of the keymap, e.g. `Ctrl+Alt+K`); `false` when the system refused it. */
  registerGlobalShortcut(combo: string, onPress: () => void): boolean;
  unregisterGlobalShortcuts(): void;
  /**
   * The link `otheater://...` the system gave the app (P6b). [proposta] The Electron shell calls
   * the handler when the framework delivers one (the command line of the first and of a second
   * instance, `open-url` on macOS), including the ones that came before the handler was set. The
   * core reads and checks the link; nothing registers the scheme in the system here (the
   * installer does, P7).
   */
  onDeepLink(handler: (link: string) => void): void;
  /** Opens `url` in the browser of the system. The shell refuses anything that is not `http:` or `https:`. */
  openExternal(url: string): Promise<boolean>;
  /** Shows the dialog of the daemon that is missing and answers the choice. */
  promptNoService(prompt: NoServicePrompt): Promise<NoServiceChoice>;
  /**
   * Asks a yes or no question and answers `true` only for the yes button. Closing the dialog and
   * the end of `timeoutMs` are a "no". [proposta] P8b.
   */
  confirm(prompt: ConfirmPrompt): Promise<boolean>;
  /** Shows a plain message (an error the person should read). */
  showMessage(title: string, message: string): Promise<void>;
  /**
   * Shows a discreet notice of the system (P6b: a link the app refused; P6c: "Sent to X"). A
   * system with no notices does nothing: the event of the app says the same. `onClick`, when
   * given, is called if the person clicks the notice (P6c, [proposta]; a system that sends no click
   * never calls it, so nothing may depend on it).
   */
  notify(title: string, message: string, onClick?: () => void): void;
  /** Called when something asks the app to quit (Ctrl+Q, the tray, the system shutting down). */
  onQuitRequested(handler: (reason: 'user' | 'system') => void): void;
  /** Called when the framework reports the graphics process failing. */
  onGpuProblem(handler: (problem: GpuProblem) => void): void;
  /** Quits the app now, with no more question. */
  quit(): void;
  /**
   * Registers or removes the app at the logon of the system (`app.desktop.start: login`).
   * [proposta] Optional on purpose: in P5 no shell implements it and nothing is installed; the
   * installer (P7) does it.
   */
  setStartAtLogin?(enabled: boolean): void;
}
