// SPDX-License-Identifier: MPL-2.0
import {
  DESKTOP_ABOUT_HASH,
  DESKTOP_ABOUT_HEIGHT,
  DESKTOP_ABOUT_SPLASH_HASH,
  DESKTOP_ABOUT_SPLASH_HEIGHT,
  DESKTOP_ABOUT_SPLASH_WIDTH,
  DESKTOP_ABOUT_WIDTH,
  type ClientEvent,
  type DesktopAboutWindowKind,
} from '@otheater/protocol';
import type {
  AboutRejection,
  NavigationDecision,
  Shell,
  ShellAboutWindow,
} from '../shell/contract.js';
import { ABOUT_CHANNELS } from '../shell/about-channels.js';
import type { LogFn } from './events.js';
import type { DesktopTranslate } from './texts.js';

/**
 * The "About OTheater" screen of the desktop app (Phase 13, P12): a small window of its own that
 * the Help menu (on macOS, the app menu) and the tray open, and the splash of the first opening.
 * The page is the web's (`#/about`, `#/about/splash`) and talks to the app only through the bridge
 * (`close`); this class is the app's side: the windows, the events and the log. It knows no
 * framework (everything goes through the {@link Shell}), so the tests drive it with fakes.
 *
 * The window is unique: a second call focuses the one that is open. The splash is a window of its
 * own, apart from it, and opening the window closes the splash.
 */

/**
 * [proposta] The app writes `desktop.about.rejected` at most once per reason and channel in this many
 * milliseconds (the same limit of the quick chat), so a page that keeps sending garbage does not
 * flood the log of the daemon. A constant, not a key.
 */
export const ABOUT_REJECTED_EVENT_INTERVAL_MS = 60_000;

/**
 * The splash stays on screen at least this long, even when the main window finishes loading
 * sooner, so the curtain is seen (N463, owner's decision: the key `app.desktop.about.splash_min`
 * sets it, and this is only its default, 2.5s). Esc, a click, or the close of the app still close it
 * at once; with `0` it closes as soon as the main window loads.
 */
export const ABOUT_SPLASH_MIN_MS = 2_500;

/** The name of the channel of the shell in the event: the method of the bridge that sends on it. */
const REJECTED_CHANNEL_NAMES: Readonly<Record<string, 'close'>> = {
  [ABOUT_CHANNELS.close]: 'close',
};

export interface AboutDeps {
  readonly shell: Shell;
  readonly log: LogFn;
  /** Writes an event of the app (`POST /v1/client-events`, queued while there is no session). */
  readonly emit: (event: ClientEvent) => void;
  /** The translator in force; asked at each use, because the language comes with the configuration. */
  readonly translate: () => DesktopTranslate;
  /** The clock, in epoch milliseconds; the limit of the `rejected` event and the time of the splash read it. */
  readonly now: () => number;
  /**
   * The least time the splash stays on screen, in milliseconds (`app.desktop.about.splash_min`,
   * N463); asked at each close. Missing, it is {@link ABOUT_SPLASH_MIN_MS}.
   */
  readonly splashMinMs?: () => number;
  /** The origin of the daemon the main window loads (or loaded), or `undefined` while there is none. */
  readonly origin: () => string | undefined;
  /** The filter of the navigations of the windows of the app (the same one of the main window). */
  readonly onNavigation: (url: string) => NavigationDecision;
}

/** One window of the screen, with the page it is loading. */
interface Slot {
  readonly window: ShellAboutWindow;
  /** The page is loading: a second call must not make a second window. */
  loading: Promise<boolean> | undefined;
  /** When it was shown, in epoch milliseconds (the splash waits its minimum time from here). */
  shownAt: number | undefined;
}

export class About {
  readonly #deps: AboutDeps;
  readonly #slots: Partial<Record<DesktopAboutWindowKind, Slot>> = {};
  #closeTimer: ReturnType<typeof setTimeout> | undefined;
  #destroyed = false;
  /** When `desktop.about.rejected` was last written, by reason and channel. */
  readonly #rejectedAt = new Map<string, number>();

  constructor(deps: AboutDeps) {
    this.#deps = deps;
  }

  get windowOpen(): boolean {
    return this.#slots.window !== undefined;
  }

  get splashOpen(): boolean {
    return this.#slots.splash !== undefined;
  }

  /**
   * The menu or the tray item: shows the window, or brings the one that is open to the front. A
   * second call while the page loads waits for the same window. The splash, if it is open, closes.
   */
  async open(): Promise<void> {
    if (this.#destroyed) return;
    this.closeSplash({ immediate: true });
    const existing = this.#slots.window;
    if (existing !== undefined) {
      if (existing.loading !== undefined) {
        await existing.loading;
        return;
      }
      existing.window.focus();
      return;
    }
    await this.#show('window');
  }

  /** The splash of the first opening. Does nothing when it is already open. */
  async openSplash(): Promise<void> {
    if (this.#destroyed || this.#slots.splash !== undefined) return;
    await this.#show('splash');
  }

  /**
   * Closes the splash: now, or (the main window finished loading) once it has been on screen for
   * the time of `app.desktop.about.splash_min` (N463). Does nothing when it is not open.
   */
  closeSplash(options: { readonly immediate?: boolean } = {}): void {
    const slot = this.#slots.splash;
    if (slot === undefined) return;
    if (options.immediate !== true && slot.shownAt !== undefined) {
      const min = this.#deps.splashMinMs?.() ?? ABOUT_SPLASH_MIN_MS;
      const left = min - (this.#deps.now() - slot.shownAt);
      if (left > 0) {
        if (this.#closeTimer === undefined) {
          this.#closeTimer = setTimeout(() => {
            this.#closeTimer = undefined;
            this.#close('splash');
          }, left);
        }
        return;
      }
    }
    this.#close('splash');
  }

  /** Frees the windows (the app is quitting). */
  destroy(): void {
    this.#destroyed = true;
    this.#close('splash');
    this.#close('window');
    this.#rejectedAt.clear();
  }

  // ---- The windows ------------------------------------------------------------------------------

  async #show(kind: DesktopAboutWindowKind): Promise<void> {
    const origin = this.#deps.origin();
    if (origin === undefined) {
      this.#deps.log('warn', `the About screen has no page to open (${kind}): no web address yet`);
      return;
    }
    const splash = kind === 'splash';
    const window = this.#deps.shell.createAboutWindow({
      kind,
      width: splash ? DESKTOP_ABOUT_SPLASH_WIDTH : DESKTOP_ABOUT_WIDTH,
      height: splash ? DESKTOP_ABOUT_SPLASH_HEIGHT : DESKTOP_ABOUT_HEIGHT,
      title: this.#deps.translate()('about.windowTitle'),
    });
    window.onNavigation((url) => this.#deps.onNavigation(url));
    window.onBridge({
      onClose: () => {
        this.#close(kind);
      },
      onRejected: (reason, channel) => {
        this.#onRejected(reason, channel);
      },
    });
    window.onClosed(() => {
      // Closed by the system: the window is already gone, only the slot is forgotten.
      if (this.#slots[kind]?.window === window) this.#forget(kind);
    });
    const slot: Slot = { window, loading: undefined, shownAt: undefined };
    this.#slots[kind] = slot;
    const hash = splash ? DESKTOP_ABOUT_SPLASH_HASH : DESKTOP_ABOUT_HASH;
    slot.loading = this.#load(kind, slot, new URL(`/${hash}`, origin).href);
    const loaded = await slot.loading;
    slot.loading = undefined;
    if (!loaded || this.#slots[kind] !== slot || this.#destroyed) return;
    slot.shownAt = this.#deps.now();
    window.show();
  }

  async #load(kind: DesktopAboutWindowKind, slot: Slot, url: string): Promise<boolean> {
    try {
      await slot.window.loadUrl(url);
      return true;
    } catch (error) {
      this.#deps.log(
        'warn',
        `the About screen did not load (${kind}): ${(error as Error).message}`,
      );
      this.#deps.emit({ type: 'desktop.about.load_failed', data: { kind } });
      // A window with no page is no use: free it, so the next call tries again.
      if (this.#slots[kind] === slot) this.#close(kind);
      return false;
    }
  }

  /** Frees the window of a kind (if there is one). */
  #close(kind: DesktopAboutWindowKind): void {
    const slot = this.#slots[kind];
    if (slot === undefined) return;
    this.#forget(kind);
    slot.window.destroy();
  }

  #forget(kind: DesktopAboutWindowKind): void {
    Reflect.deleteProperty(this.#slots, kind);
    if (kind === 'splash' && this.#closeTimer !== undefined) {
      clearTimeout(this.#closeTimer);
      this.#closeTimer = undefined;
    }
  }

  // ---- The bridge -------------------------------------------------------------------------------

  /**
   * The shell dropped a message of the page: it came from another sender, or it carried a payload
   * where the bridge sends none. It goes to the log and, at most once a minute per reason and
   * channel, to `desktop.about.rejected`. Neither carries the payload.
   */
  #onRejected(reason: AboutRejection, channel: string): void {
    this.#deps.log('warn', `the About screen dropped a message (${reason}) on ${channel}`);
    const name = REJECTED_CHANNEL_NAMES[channel];
    if (name === undefined) return;
    const key = `${reason}:${name}`;
    const now = this.#deps.now();
    const last = this.#rejectedAt.get(key);
    if (last !== undefined && now >= last && now - last < ABOUT_REJECTED_EVENT_INTERVAL_MS) return;
    this.#rejectedAt.set(key, now);
    this.#deps.emit({ type: 'desktop.about.rejected', data: { reason, channel: name } });
  }
}
