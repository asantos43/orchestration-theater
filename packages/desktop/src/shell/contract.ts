// SPDX-License-Identifier: MPL-2.0
import type { DesktopAccelerator, DesktopMenuGroup, DesktopMenuItem } from '@otheater/client';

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
   * (`window.open`, `target=_blank`). A `deny` stops it; the shell never opens a second window.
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
   * Shows a discreet notice of the system that asks nothing (P6b: a link the app refused). A
   * system with no notices does nothing: the event of the app says the same.
   */
  notify(title: string, message: string): void;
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
