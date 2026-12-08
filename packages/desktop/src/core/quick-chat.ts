// SPDX-License-Identifier: MPL-2.0
import {
  DESKTOP_DEEP_LINK_ID_PATTERN,
  DESKTOP_QUICK_CHAT_MAX_HEIGHT,
  DESKTOP_QUICK_CHAT_MIN_HEIGHT,
  DESKTOP_QUICK_CHAT_WIDTH,
  type ClientEvent,
  type DesktopQuickChatBridgeChannel,
} from '@otheater/protocol';
import type {
  NavigationDecision,
  QuickChatRejection,
  QuickChatSent,
  Shell,
  ShellQuickWindow,
} from '../shell/contract.js';
import { QUICK_CHAT_CHANNELS } from '../shell/quick-chat-channels.js';
import type { LogFn } from './events.js';
import { QUICK_CHAT_SHORTCUT_OFF, type QuickChatSettings } from './settings.js';
import type { DesktopTranslate } from './texts.js';

/**
 * The quick chat of the desktop app (Phase 13, P6c; N459): a small window, always on top, that a
 * global shortcut or the tray shows and hides, where the person types a message and sends it to
 * the daemon without opening the main window. The page is the web's (`#/quick`) and talks to the
 * app only through the bridge; this class is the app's side of it: the shortcut, the window, the
 * events and the notice. It knows no framework (everything goes through the {@link Shell}), so the
 * tests drive it with fakes.
 *
 * What never leaves the page: the text of the message and the name of the destination. The event
 * `desktop.quick_chat.sent` says only the mode, the kind of destination and the id of the scenario;
 * the name goes to the notice of the system and nowhere else.
 */

/** The action of the registry the shortcut and its events are filed under (`desktop.shortcut_unavailable`). */
export const QUICK_CHAT_ACTION = 'quick_chat';

/** The hash route of the web that is the quick chat. [proposta] The web (P6c) answers it. */
export const QUICK_CHAT_HASH = '#/quick';

/**
 * [proposta] (N460) The app writes `desktop.quick_chat.rejected` at most once per reason and
 * channel in this many milliseconds, so a page that keeps sending garbage does not flood the log
 * of the daemon. A constant, not a key.
 */
export const QUICK_CHAT_REJECTED_EVENT_INTERVAL_MS = 60_000;

/** The name of each channel of the shell in the event: the method of the bridge that sends on it. */
const REJECTED_CHANNEL_NAMES: Readonly<Record<string, DesktopQuickChatBridgeChannel>> = {
  [QUICK_CHAT_CHANNELS.sent]: 'sent',
  [QUICK_CHAT_CHANNELS.close]: 'close',
  [QUICK_CHAT_CHANNELS.draft]: 'draft',
  [QUICK_CHAT_CHANNELS.height]: 'setHeight',
};

export interface QuickChatDeps {
  readonly shell: Shell;
  readonly log: LogFn;
  /** Writes an event of the app (`POST /v1/client-events`, queued while there is no session). */
  readonly emit: (event: ClientEvent) => void;
  /** The translator in force; asked at each use, because the language comes with the configuration. */
  readonly translate: () => DesktopTranslate;
  /** The clock, in epoch milliseconds; the limit of the `rejected` event reads it. */
  readonly now: () => number;
  /** The origin of the daemon the main window loaded, or `undefined` while there is no page. */
  readonly origin: () => string | undefined;
  /** Registers the global shortcut and tells the daemon when the system refuses it; `true` when it took it. */
  readonly registerShortcut: (combo: string, onPress: () => void) => boolean;
  /** Brings the main window to the front. */
  readonly showMain: () => void;
  /** Takes the main window to a route of the web (`#/s/<id>`). */
  readonly openMainRoute: (hash: string) => Promise<void>;
  /** The filter of the navigations of the windows of the app (the same one of the main window). */
  readonly onNavigation: (url: string) => NavigationDecision;
}

/** Keeps `px` inside the limits of the window, as a whole number of pixels. A value that is not a finite number is the smallest. */
export function clampQuickChatHeight(px: number): number {
  if (!Number.isFinite(px)) return DESKTOP_QUICK_CHAT_MIN_HEIGHT;
  return Math.min(
    DESKTOP_QUICK_CHAT_MAX_HEIGHT,
    Math.max(DESKTOP_QUICK_CHAT_MIN_HEIGHT, Math.round(px)),
  );
}

export class QuickChat {
  readonly #deps: QuickChatDeps;
  #settings: QuickChatSettings | undefined;
  #window: ShellQuickWindow | undefined;
  /** The page of the window is loading: a second press must not make a second window. */
  #loading: Promise<boolean> | undefined;
  /** The box of the quick chat has text (the page says so). */
  #hasText = false;
  #destroyed = false;
  /** When `desktop.quick_chat.rejected` was last written, by reason and channel. */
  readonly #rejectedAt = new Map<string, number>();

  constructor(deps: QuickChatDeps) {
    this.#deps = deps;
  }

  /** Whether the person has text typed in the quick chat: the app is not idle (P8b, N458). */
  get hasText(): boolean {
    return this.#hasText;
  }

  /** The settings in force; `undefined` before {@link setup}. */
  get settings(): QuickChatSettings | undefined {
    return this.#settings;
  }

  get windowVisible(): boolean {
    return this.#window?.isVisible() === true;
  }

  /**
   * Puts the shortcut in place (once per app opening). `off` registers nothing. A shortcut the
   * system refuses gives the event (`desktop.shortcut_unavailable`, by the registration) and one
   * notice; the tray item keeps opening the window.
   */
  setup(settings: QuickChatSettings): void {
    if (this.#settings !== undefined || this.#destroyed) return;
    this.#settings = settings;
    if (settings.shortcut === QUICK_CHAT_SHORTCUT_OFF) return;
    const took = this.#deps.registerShortcut(settings.shortcut, () => {
      this.toggle();
    });
    if (took) return;
    const t = this.#deps.translate();
    this.#deps.shell.notify(
      t('quickChat.shortcutRefused.title'),
      t('quickChat.shortcutRefused.message', { combo: settings.shortcut }),
    );
  }

  /** The shortcut: shows the window, or hides it when it is on screen. */
  toggle(): void {
    if (this.#destroyed) return;
    if (this.#window?.isVisible() === true) {
      this.#window.hide();
      return;
    }
    void this.open();
  }

  /** The tray item: always shows the window (and gives it the focus), even when it is already on screen. */
  async open(): Promise<void> {
    if (this.#destroyed) return;
    const window = await this.#ensureWindow();
    if (window === undefined || this.#isGone()) return;
    window.show();
  }

  /** Read again after an await: the app may have quit while the page was loading. */
  #isGone(): boolean {
    return this.#destroyed;
  }

  /** Frees the window (the app is quitting). */
  destroy(): void {
    this.#destroyed = true;
    this.#window?.destroy();
    this.#window = undefined;
    this.#loading = undefined;
    this.#rejectedAt.clear();
  }

  // ---- The window -------------------------------------------------------------------------------

  /** The window with its page loaded: created on the first use and kept; `undefined` when it cannot be had. */
  async #ensureWindow(): Promise<ShellQuickWindow | undefined> {
    if (this.#window !== undefined && this.#loading === undefined) return this.#window;
    if (this.#loading !== undefined) {
      const loaded = await this.#loading;
      return loaded ? this.#window : undefined;
    }
    const origin = this.#deps.origin();
    if (origin === undefined) {
      this.#deps.log('warn', 'the quick chat has no page to open: the main window did not load');
      return undefined;
    }
    const window = this.#deps.shell.createQuickWindow({
      width: DESKTOP_QUICK_CHAT_WIDTH,
      height: DESKTOP_QUICK_CHAT_MIN_HEIGHT,
      minHeight: DESKTOP_QUICK_CHAT_MIN_HEIGHT,
      maxHeight: DESKTOP_QUICK_CHAT_MAX_HEIGHT,
    });
    window.onNavigation((url) => this.#deps.onNavigation(url));
    window.onBridge({
      onSent: (info) => {
        this.#onSent(info);
      },
      onClose: () => {
        this.#window?.hide();
      },
      onDraft: (hasText) => {
        this.#hasText = hasText;
      },
      onHeight: (px) => {
        this.#window?.setHeight(clampQuickChatHeight(px));
      },
      onRejected: (reason, channel) => {
        this.#onRejected(reason, channel);
      },
    });
    this.#window = window;
    this.#loading = this.#load(window, new URL(`/${QUICK_CHAT_HASH}`, origin).href);
    const loaded = await this.#loading;
    this.#loading = undefined;
    return loaded ? window : undefined;
  }

  async #load(window: ShellQuickWindow, url: string): Promise<boolean> {
    try {
      await window.loadUrl(url);
      return true;
    } catch (error) {
      this.#deps.log('warn', `the quick chat did not load: ${(error as Error).message}`);
      // A window with no page is no use: free it, so the next press tries again.
      window.destroy();
      if (this.#window === window) this.#window = undefined;
      return false;
    }
  }

  // ---- The bridge -------------------------------------------------------------------------------

  /**
   * A message went: writes the event (without the text and without the name), hides the window
   * and tells the person where it went. The click on the notice opens the scenario in the main
   * window, when the system sends the click.
   */
  #onSent(info: QuickChatSent): void {
    const { shell, emit } = this.#deps;
    this.#hasText = false;
    emit({
      type: 'desktop.quick_chat.sent',
      data: {
        mode: info.mode,
        target: info.target,
        ...(info.scenarioId === undefined ? {} : { scenarioId: info.scenarioId }),
      },
    });
    this.#window?.hide();
    const t = this.#deps.translate();
    const scenarioId = info.scenarioId;
    shell.notify(
      t('quickChat.sent.title', { label: info.label }),
      t('quickChat.sent.message'),
      () => {
        this.#openScenario(scenarioId);
      },
    );
  }

  /** The notice was clicked: the main window comes to the front, at the scenario when the id is one the app takes. */
  #openScenario(scenarioId: string | undefined): void {
    this.#deps.showMain();
    if (scenarioId === undefined || !DESKTOP_DEEP_LINK_ID_PATTERN.test(scenarioId)) return;
    this.#deps.openMainRoute(`#/s/${scenarioId}`).catch((error: unknown) => {
      this.#deps.log(
        'warn',
        `the page did not take the route of a notice: ${(error as Error).message}`,
      );
    });
  }

  /**
   * The shell dropped a message of the page: it came from another sender, or its payload was not
   * what the bridge sends. It goes to the log and, at most once a minute per reason and channel,
   * to `desktop.quick_chat.rejected` (N460). Neither carries the payload: it can hold text of the
   * person.
   */
  #onRejected(reason: QuickChatRejection, channel: string): void {
    this.#deps.log('warn', `the quick chat dropped a message (${reason}) on ${channel}`);
    const name = REJECTED_CHANNEL_NAMES[channel];
    if (name === undefined) return;
    const key = `${reason}:${name}`;
    const now = this.#deps.now();
    const last = this.#rejectedAt.get(key);
    if (last !== undefined && now >= last && now - last < QUICK_CHAT_REJECTED_EVENT_INTERVAL_MS) {
      return;
    }
    this.#rejectedAt.set(key, now);
    this.#deps.emit({ type: 'desktop.quick_chat.rejected', data: { reason, channel: name } });
  }
}
