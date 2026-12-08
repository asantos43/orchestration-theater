// SPDX-License-Identifier: MPL-2.0
import {
  DEFAULT_UI_REGISTRY,
  desktopMenu,
  resolveDesktopKeymap,
  type DesktopMenuItem,
  type UiCatalogResources,
} from '@otheater/client';
import type {
  CloseDecision,
  NavigationDecision,
  NoServiceChoice,
  Shell,
  ShellTray,
  ShellWindow,
} from '../shell/contract.js';
import { About } from './about.js';
import {
  createDaemonApi,
  SESSION_COOKIE,
  waitForCookie,
  type DaemonApi,
  type QuitRequest,
  type WaitForCookieOptions,
} from './daemon-api.js';
import { parseDeepLink } from './deep-link.js';
import { actionSlug, comboField, DesktopEvents, type LogFn } from './events.js';
import { decideNavigation, isWebUrl, navigationKind, originOf } from './navigation.js';
import {
  OT_INIT_ARGS,
  OT_INIT_COMMAND,
  requestWebUrl,
  type NoServiceReason,
  type OtRunner,
} from './ot-process.js';
import { presenceOf, type PresenceStore } from './presence.js';
import { QUICK_CHAT_ACTION, QuickChat } from './quick-chat.js';
import {
  DEFAULT_RUNTIME_SETTINGS,
  effectiveLocale,
  runtimeSettingsFromConfig,
  type DesktopSettings,
  type RuntimeSettings,
} from './settings.js';
import { clampZoom, type DesktopState, type StateStore } from './state-store.js';
import { translatorFor, type DesktopTexts, type DesktopTranslate } from './texts.js';

/**
 * The core of the desktop app (Phase 13, P5; docs/33): the machine of the start and of the close.
 * It knows no framework: everything it does to the system goes through the {@link Shell}
 * contract, and what it asks of `ot` goes through an {@link OtRunner}, so the tests drive it with
 * fakes and no window, no process and no daemon.
 *
 * The start: read the settings that only work early (done by the caller, before the framework is
 * ready), take the lock of the single instance, wait for the framework, ask `ot web --json
 * --surface desktop` for the address, load it in the window and, with the page up, read the
 * effective configuration by the API to build the menu with the keys of the person. With no daemon
 * it follows `app.desktop.no_service`. The close follows `app.desktop.close`.
 */

/** The id of the entries of the menu of the tray. */
export const TRAY_SHOW = 'show';
export const TRAY_QUICK = 'quick';
/** [proposta] (P12) The entry "About OTheater" of the tray, between the quick chat and quit. */
export const TRAY_ABOUT = 'about';
export const TRAY_QUIT = 'quit';

/** The id of the action of the registry the item "About OTheater" of the menu carries (P12). */
export const ABOUT_ACTION = 'help.about';

/** [proposta] The flag the entry of the logon (P7) passes so the app starts in the tray, with no window. */
export const HIDDEN_FLAG = '--hidden';

/** How many links the app keeps while the page is not up; the oldest goes first when it is full. [proposta] */
export const DEEP_LINK_QUEUE_LIMIT = 5;

/** How long the close waits for the last events to be sent. [proposta] */
export const DEFAULT_QUIT_FLUSH_MS = 1500;

export interface DesktopAppOptions {
  readonly shell: Shell;
  /** The settings read before the framework was ready (`ot config get app.desktop`). */
  readonly settings: DesktopSettings;
  /** The `ot` of the app, or `undefined` when none was found. */
  readonly ot: OtRunner | undefined;
  /**
   * Loads the texts of the app and the catalogs of the registry of the keys (`tui.json`, the labels
   * of the menu). Called once, after the framework is ready: the settings that only work before
   * the ready event must not wait for a file.
   */
  readonly resources: () => Promise<DesktopResources>;
  readonly state: StateStore;
  readonly log: LogFn;
  /** The command line of this process, for `--hidden`. */
  readonly argv?: readonly string[] | undefined;
  readonly now?: (() => number) | undefined;
  /** The API of the daemon once the window has a session; a test gives its own. */
  readonly createApi?:
    ((origin: string, readCookie: () => Promise<string | undefined>) => DaemonApi) | undefined;
  readonly cookieWait?: WaitForCookieOptions | undefined;
  readonly quitFlushMs?: number | undefined;
  /**
   * The presence file in the data folder of the daemon (P8b). Without it the app leaves no file and the
   * update of the daemon does not know it is open.
   */
  readonly presence?: PresenceStore | undefined;
  /** The pid and the executable of this process, which the presence file says (`process.pid`, `process.execPath`). */
  readonly pid?: number | undefined;
  readonly exe?: string | undefined;
  /**
   * Whether the app has nothing else the person is in the middle of, so an update may restart it
   * with no question (`app.desktop.update_restart: idle`). The app adds its own check: text typed
   * in the quick chat (P6c, N458) is never idle. Without the hook the answer is "yes".
   */
  readonly isIdle?: (() => boolean) | undefined;
}

/** What the app reads from `locales/`. */
export interface DesktopResources {
  readonly texts: DesktopTexts;
  readonly catalogs: UiCatalogResources;
}

type LoadOutcome = 'loaded' | 'quit';

export class DesktopApp {
  readonly #shell: Shell;
  readonly #ot: OtRunner | undefined;
  readonly #resources: () => Promise<DesktopResources>;
  readonly #state: StateStore;
  readonly #log: LogFn;
  readonly #argv: readonly string[];
  readonly #now: () => number;
  readonly #createApi: NonNullable<DesktopAppOptions['createApi']>;
  readonly #cookieWait: WaitForCookieOptions;
  readonly #quitFlushMs: number;
  readonly #presence: PresenceStore | undefined;
  readonly #pid: number;
  readonly #exe: string;
  readonly #isIdle: () => boolean;
  readonly #quickChat: QuickChat;
  readonly #about: About;
  readonly #events: DesktopEvents;
  readonly #startedAt: number;
  readonly #refused = new Set<string>();

  #loaded: DesktopResources | undefined;
  #settings: DesktopSettings;
  #runtime: RuntimeSettings;
  #window: ShellWindow | undefined;
  #tray: ShellTray | undefined;
  /** The origin of the daemon the window loaded: the only one it may show. */
  #origin: string | undefined;
  #quitting = false;
  #zoom = 1;
  /** The data folder where this app wrote its presence file, once it did. */
  #presenceDir: string | undefined;
  /** The data folder of the daemon, from `ot web --json`. */
  #dataDir: string | undefined;
  /** Stops listening to the quit requests of the daemon. */
  #stopWatching: (() => void) | undefined;
  /** A dialog "restart to update?" is open. */
  #asking = false;
  /** The links that arrived before the page was ready for them (the page, then the configuration). */
  readonly #pendingLinks: string[] = [];
  /** The page is up and the configuration was read: a link is read at once from now on. */
  #linksReady = false;
  /** The splash of the About screen was decided for this opening (shown or not): it is decided once. */
  #splashDecided = false;
  /** The main window finished loading its page (a splash that was still deciding must not open after that). */
  #pageLoaded = false;
  /** The writes of the state of the app, one after the other: each reads the file again and keeps what the others wrote. */
  #stateQueue: Promise<void> = Promise.resolve();

  constructor(options: DesktopAppOptions) {
    this.#shell = options.shell;
    this.#ot = options.ot;
    this.#resources = options.resources;
    this.#state = options.state;
    this.#log = options.log;
    this.#argv = options.argv ?? [];
    this.#now = options.now ?? Date.now;
    this.#createApi =
      options.createApi ?? ((origin, readCookie) => createDaemonApi({ origin, readCookie }));
    this.#cookieWait = options.cookieWait ?? {};
    this.#quitFlushMs = options.quitFlushMs ?? DEFAULT_QUIT_FLUSH_MS;
    this.#presence = options.presence;
    this.#pid = options.pid ?? process.pid;
    this.#exe = options.exe ?? process.execPath;
    const outsideIdle = options.isIdle ?? (() => true);
    this.#isIdle = () => !this.#quickChat.hasText && outsideIdle();
    this.#settings = options.settings;
    this.#runtime = { ...DEFAULT_RUNTIME_SETTINGS, desktop: options.settings };
    this.#events = new DesktopEvents(options.log);
    this.#startedAt = this.#now();
    this.#quickChat = new QuickChat({
      shell: this.#shell,
      log: this.#log,
      emit: (event) => {
        this.#events.emit(event);
      },
      translate: () => this.#t(),
      now: () => this.#now(),
      origin: () => this.#origin,
      registerShortcut: (combo, onPress) =>
        this.registerGlobalShortcut(QUICK_CHAT_ACTION, combo, onPress),
      showMain: () => {
        this.#showWindow();
      },
      openMainRoute: (hash) => this.#window?.openRoute(hash) ?? Promise.resolve(),
      onNavigation: (url) => this.#onNavigation(url),
    });
    this.#about = new About({
      shell: this.#shell,
      log: this.#log,
      emit: (event) => {
        this.#events.emit(event);
      },
      translate: () => this.#t(),
      now: () => this.#now(),
      // N463: read at each close, from the settings in force (the early ones, then the daemon's).
      splashMinMs: () => this.#settings.aboutSplashMinMs,
      origin: () => this.#origin,
      onNavigation: (url) => this.#onNavigation(url),
    });
  }

  /** The settings in force (the early ones, then the ones the daemon sent). */
  get settings(): DesktopSettings {
    return this.#settings;
  }

  /** The origin the window is locked to, once it loaded the page. */
  get origin(): string | undefined {
    return this.#origin;
  }

  get quitting(): boolean {
    return this.#quitting;
  }

  /**
   * Starts the app: resolves when the page is on screen, or when the app decided to quit (a
   * second instance, no `ot`, the person chose to leave).
   */
  async run(): Promise<void> {
    const shell = this.#shell;
    shell.prepare({ disableGpu: this.#settings.gpu === 'off' });
    shell.onGpuProblem((problem) => {
      this.#log('warn', `graphics problem: ${problem}`);
      this.#events.emit({ type: 'desktop.gpu_fallback', data: { reason: problem } });
    });
    shell.onQuitRequested((reason) => {
      void this.#quit(reason);
    });
    shell.onDeepLink((link) => {
      this.#onDeepLinkArrived(link);
    });
    if (this.#settings.instance === 'single') {
      const first = shell.requestSingleInstance(() => {
        this.#showWindow();
      });
      if (!first) {
        this.#log('info', 'another app is running; this one leaves');
        return;
      }
    }
    await shell.whenReady();
    try {
      this.#loaded = await this.#resources();
    } catch (error) {
      // No catalog, no text to say it with: the one message that is not translated.
      this.#log('error', `cannot read the catalogs: ${(error as Error).message}`);
      await shell.showMessage(
        'OTheater',
        `Cannot read the texts of the app: ${(error as Error).message}`,
      );
      await this.#quit('user');
      return;
    }
    if (this.#settings.start === 'login') {
      // Nothing is installed here (P7); the value only tells the shell, if it can, what to do.
      shell.setStartAtLogin?.(true);
    }
    const window = shell.createWindow();
    this.#window = window;
    window.onCloseRequested(() => this.#onCloseRequested());
    window.onNavigation((url) => this.#onNavigation(url));
    window.onZoomChanged((factor) => {
      this.#onZoomChanged(factor);
    });
    this.#tray = this.#settings.close === 'tray' ? this.#createTray() : undefined;
    if (this.#settings.close === 'tray' && this.#tray === undefined) {
      this.#log('warn', 'the system has no tray: closing the window quits the app');
      this.#events.emit({ type: 'desktop.tray_unavailable', data: {} });
    }
    this.#applyMenu();
    const outcome = await this.#loadPage();
    if (outcome === 'quit') return;
    await this.#afterLoad();
    this.#openPendingLinks();
  }

  /**
   * Registers a global shortcut for `action` (an id of the registry) and tells the daemon when the
   * system refused it. [proposta] The quick chat (P6c) is the one that registers one.
   */
  registerGlobalShortcut(action: string, combo: string, onPress: () => void): boolean {
    const ok = this.#shell.registerGlobalShortcut(combo, onPress);
    if (!ok) {
      this.#log('warn', `the system refused the global shortcut of ${action}`);
      this.#events.emit({
        type: 'desktop.shortcut_unavailable',
        data: { kind: 'global', action: actionSlug(action), combo: comboField(combo) },
      });
    }
    return ok;
  }

  // ---- The start --------------------------------------------------------------------------------

  #t(): DesktopTranslate {
    const texts = this.#loaded?.texts;
    const language = effectiveLocale(this.#runtime.locale, this.#shell.systemLocale);
    return texts === undefined ? (key) => key : translatorFor(texts, language);
  }

  /** Asks `ot` for the address and loads it; with no daemon, follows `app.desktop.no_service`. The data folder of the daemon is kept for the presence file. */
  async #loadPage(): Promise<LoadOutcome> {
    const window = this.#window;
    if (window === undefined) return 'quit';
    while (!this.#quitting) {
      const ot = this.#ot;
      if (ot === undefined) {
        const t = this.#t();
        this.#log('error', 'no `ot` found next to the app');
        await this.#shell.showMessage(t('otMissing.title'), t('otMissing.message'));
        await this.#quit('user');
        return 'quit';
      }
      const result = await requestWebUrl(ot);
      let reason: NoServiceReason;
      if (result.ok) {
        const origin = originOf(result.url);
        if (origin === undefined) {
          this.#log('error', 'ot web gave an address that is not http(s)');
          reason = 'unreachable';
        } else {
          this.#origin = origin;
          // The splash covers the wait of the first load; it needs the address, which is known now.
          void this.#openSplash();
          try {
            await window.loadUrl(result.url);
            this.#dataDir = result.dataDir;
            return 'loaded';
          } catch (error) {
            this.#log('warn', `the page did not load: ${(error as Error).message}`);
            this.#origin = undefined;
            this.#about.closeSplash({ immediate: true });
            reason = 'unreachable';
          }
        }
      } else if (result.reason === 'ot_missing') {
        const t = this.#t();
        this.#log('error', `ot did not start: ${result.detail}`);
        await this.#shell.showMessage(t('otMissing.title'), t('otMissing.message'));
        await this.#quit('user');
        return 'quit';
      } else {
        this.#log('warn', `no web interface: ${result.reason} (${result.detail})`);
        reason = result.reason;
      }
      const choice = await this.#handleNoService(reason);
      if (choice === 'quit') {
        await this.#quit('user');
        return 'quit';
      }
    }
    return 'quit';
  }

  /** The dialog of the missing daemon, by `app.desktop.no_service`; what the person chose. */
  async #handleNoService(reason: NoServiceReason): Promise<NoServiceChoice> {
    const mode = this.#settings.noService;
    this.#events.emit({ type: 'desktop.no_service', data: { action: mode, reason } });
    for (;;) {
      const t = this.#t();
      const choices: { id: NoServiceChoice; label: string }[] = [];
      if (mode === 'assistant') choices.push({ id: 'configure', label: t('noService.configure') });
      choices.push({ id: 'retry', label: t('noService.retry') });
      choices.push({ id: 'quit', label: t('noService.quit') });
      const choice = await this.#shell.promptNoService({
        title: t('noService.title'),
        message: `${t(`noService.reason.${reason}`)}\n\n${t(`noService.hint.${mode}`, { command: OT_INIT_COMMAND })}`,
        choices,
      });
      if (choice !== 'configure') return choice;
      const failure = await this.#runInit();
      if (failure === undefined) return 'retry';
      await this.#shell.showMessage(
        t('noService.initFailed.title'),
        t('noService.initFailed.message', { detail: failure }),
      );
    }
  }

  /**
   * The assistant of the daemon (docs/04 §5.7): `ot init --no-tui` installs the service of the logon
   * and starts the daemon (the screen of the assistant needs a terminal, which the app has not).
   * `undefined` when it worked; the reason when it did not.
   */
  async #runInit(): Promise<string | undefined> {
    const ot = this.#ot;
    if (ot === undefined) return 'ot not found';
    const result = await ot(OT_INIT_ARGS, { timeoutMs: 180_000 });
    if (result.exitCode === 0) return undefined;
    const detail = (result.spawnError ?? result.stderr.trim()) || `exit ${String(result.exitCode)}`;
    this.#log('warn', `ot init failed: ${detail}`);
    return detail.slice(0, 400);
  }

  /** The page is up: show it, give the daemon the session and read what the person set. */
  async #afterLoad(): Promise<void> {
    const window = this.#window;
    const origin = this.#origin;
    if (window === undefined || origin === undefined) return;
    this.#pageLoaded = true;
    // The main window is up: the splash has done its job (it keeps its minimum time on screen).
    this.#about.closeSplash();
    if (!this.#startsHidden()) this.#showWindow();
    await this.#applyStoredZoom();
    await this.#writePresence();
    const api = this.#createApi(origin, () => window.readCookie(origin, SESSION_COOKIE));
    // The page trades its code for the cookie after it loads; the API works once it has it.
    const cookie = await waitForCookie(
      () => window.readCookie(origin, SESSION_COOKIE),
      this.#cookieWait,
    );
    if (cookie === undefined) {
      this.#log('warn', 'the page got no session cookie: the app cannot call the API');
      this.#setupQuickChat();
      return;
    }
    this.#events.attach(api);
    this.#watchQuitRequests(api);
    try {
      this.#runtime = runtimeSettingsFromConfig(await api.getConfig());
      this.#settings = this.#runtime.desktop;
      this.#applyMenu();
      this.#tray?.setMenu(this.#trayItems());
    } catch (error) {
      this.#log('warn', `cannot read the configuration: ${(error as Error).message}`);
      this.#events.emit({ type: 'desktop.config_unreadable', data: {} });
    }
    this.#setupQuickChat();
    this.#events.emit({
      type: 'desktop.started',
      data: {
        version: this.#shell.version,
        platform: this.#shell.platform,
        framework: this.#shell.framework,
      },
    });
  }

  /** `--hidden` with a tray: the app starts with no window, so nothing shows up by itself either. */
  #startsHidden(): boolean {
    return this.#argv.includes(HIDDEN_FLAG) && this.#tray !== undefined;
  }

  // ---- The About screen (P12) -------------------------------------------------------------------

  /**
   * The splash of the first opening, by `app.desktop.about.splash` [proposta]: `off` never, `always`
   * at every opening, `first_run` only while the state of the app has not seen it (then it is marked
   * as seen). Decided once per opening of the app, and never when the app starts hidden. A state
   * that cannot be read counts as seen (better no splash than one at every opening); one that cannot
   * be written is told, and the splash opens anyway. Both go to `desktop.about.state_failed`.
   */
  async #openSplash(): Promise<void> {
    if (this.#splashDecided || this.#quitting) return;
    this.#splashDecided = true;
    const mode = this.#settings.aboutSplash;
    if (mode === 'off' || this.#startsHidden()) return;
    if (mode === 'first_run') {
      let seen: boolean;
      try {
        seen = (await this.#state.read()).aboutSeen === true;
      } catch (error) {
        this.#log('warn', `cannot read the state of the app: ${(error as Error).message}`);
        this.#events.emit({ type: 'desktop.about.state_failed', data: { reason: 'read' } });
        return;
      }
      if (seen) return;
    }
    // The main window may have loaded while the state was read: then there is nothing to cover.
    if (this.#pageLoaded || this.quitting) return;
    if (mode === 'first_run') {
      this.#updateState({ aboutSeen: true }).catch((error: unknown) => {
        this.#log(
          'warn',
          `cannot keep that the About screen was seen: ${(error as Error).message}`,
        );
        this.#events.emit({ type: 'desktop.about.state_failed', data: { reason: 'write' } });
      });
    }
    await this.#about.openSplash();
  }

  // ---- The quick chat (P6c) ---------------------------------------------------------------------

  /**
   * Puts the shortcut of the quick chat in place, with the settings in force (the defaults when the
   * configuration could not be read). The window of the quick chat is created on the first use, so
   * the shortcut works with the app only in the tray, with the main window never shown.
   */
  #setupQuickChat(): void {
    this.#quickChat.setup(this.#runtime.quickChat);
  }

  // ---- The links otheater:// (P6b) -------------------------------------------------------------

  /**
   * A link arrived (the command line, a second instance, macOS). Before the page is up and the
   * configuration read (`app.deep_link` is only known then) it waits; after, it is read at once.
   */
  #onDeepLinkArrived(link: string): void {
    if (this.#quitting) return;
    if (this.#linksReady) {
      this.#openLink(link);
      return;
    }
    this.#pendingLinks.push(link);
    if (this.#pendingLinks.length > DEEP_LINK_QUEUE_LIMIT) this.#pendingLinks.shift();
    this.#log('info', 'an otheater:// link arrived and waits for the page');
  }

  /** The page is up and the configuration was read (or could not be): the links that waited go now, in order. */
  #openPendingLinks(): void {
    this.#linksReady = true;
    for (const link of this.#pendingLinks.splice(0)) this.#openLink(link);
  }

  /**
   * Reads one link and does what it says: refuses it (`app.deep_link: off`, a scheme, a route, an
   * id or a length the app does not take) with the event and a plain notice, or brings the window
   * to the front and takes the web to the scenario. The link itself is never logged or sent.
   */
  #openLink(link: string): void {
    const window = this.#window;
    const parsed = parseDeepLink(link);
    if (this.#runtime.deepLink === 'off') {
      this.#refuseLink('disabled');
      return;
    }
    if (!parsed.ok) {
      this.#refuseLink(parsed.reason);
      return;
    }
    if (window === undefined) return;
    this.#showWindow();
    window.openRoute(parsed.hash).then(
      () => {
        this.#events.emit({ type: 'desktop.deep_link.opened', data: { route: parsed.route } });
      },
      (error: unknown) => {
        this.#log('warn', `the page did not take the route of a link: ${(error as Error).message}`);
      },
    );
  }

  #refuseLink(reason: 'scheme' | 'route' | 'id' | 'length' | 'disabled'): void {
    this.#log('warn', `an otheater:// link was refused: ${reason}`);
    this.#events.emit({ type: 'desktop.deep_link.rejected', data: { reason } });
    const t = this.#t();
    this.#shell.notify(t('deepLink.rejected.title'), t(`deepLink.rejected.reason.${reason}`));
  }

  // ---- The update of the daemon (P8b) -----------------------------------------------------------

  /** Leaves `desktop-presence.json` in the data folder of the daemon, so the update knows the app is open. */
  async #writePresence(): Promise<void> {
    const store = this.#presence;
    if (store === undefined) return;
    const dataDir = this.#dataDir;
    if (dataDir === undefined) {
      this.#log('warn', 'ot web did not say the data folder: no presence file');
      this.#events.emit({ type: 'desktop.presence_unavailable', data: { reason: 'no_data_dir' } });
      return;
    }
    try {
      await store.write(
        dataDir,
        presenceOf({
          pid: this.#pid,
          version: this.#shell.version,
          exe: this.#exe,
          startedAt: this.#startedAt,
        }),
      );
      this.#presenceDir = dataDir;
    } catch (error) {
      this.#log('warn', `cannot write the presence file: ${(error as Error).message}`);
      this.#events.emit({ type: 'desktop.presence_unavailable', data: { reason: 'write_failed' } });
    }
  }

  /** Deletes the presence file when it is ours (the store checks the pid). Never throws. */
  async #removePresence(): Promise<void> {
    const dir = this.#presenceDir;
    if (dir === undefined || this.#presence === undefined) return;
    this.#presenceDir = undefined;
    try {
      await this.#presence.remove(dir, this.#pid);
    } catch (error) {
      this.#log('warn', `cannot remove the presence file: ${(error as Error).message}`);
    }
  }

  /** Listens to the daemon asking the app to quit for an update. A failure of the stream is told once per outage. */
  #watchQuitRequests(api: DaemonApi): void {
    this.#stopWatching?.();
    this.#stopWatching = api.watchQuitRequests({
      onRequest: (request) => {
        this.#onQuitRequest(request);
      },
      onProblem: (reason) => {
        this.#log('warn', `the event stream of the daemon failed: ${reason}`);
        this.#events.emit({ type: 'desktop.event_stream_failed', data: { reason } });
      },
    });
  }

  #onQuitRequest(request: QuitRequest): void {
    if (this.#quitting || this.#asking) return;
    // The stream resumes from the last event after a reconnection: a request the daemon already gave up on is no request.
    const age = Math.max(0, this.#now() - request.at);
    if (age > request.timeoutMs) {
      this.#log('info', 'ignored a quit request that is past its time');
      return;
    }
    if (request.mode === 'idle') {
      if (!this.#isIdle()) {
        this.#log('info', 'the app is busy: the quit for the update waits');
        return;
      }
      void this.#quit('update');
      return;
    }
    void this.#askRestart(request, request.timeoutMs - age);
  }

  /** "Restart now to update to X?": only a yes quits; no answer within the time is a no. */
  async #askRestart(request: QuitRequest, timeoutMs: number): Promise<void> {
    const t = this.#t();
    this.#asking = true;
    let yes = false;
    try {
      yes = await this.#shell.confirm({
        title: t('update.ask.title'),
        message: t('update.ask.message', { version: request.version }),
        yes: t('update.ask.yes'),
        no: t('update.ask.no'),
        timeoutMs: Math.max(1, Math.round(timeoutMs)),
      });
    } catch (error) {
      this.#log('warn', `the question of the update failed: ${(error as Error).message}`);
    } finally {
      this.#asking = false;
    }
    if (yes) await this.#quit('update');
  }

  async #applyStoredZoom(): Promise<void> {
    const window = this.#window;
    if (window === undefined) return;
    let factor = 1;
    if (this.#settings.zoom === 'remember') {
      factor = clampZoom((await this.#state.read()).zoom) ?? 1;
    }
    this.#zoom = factor;
    window.setZoom(factor);
  }

  // ---- The window -------------------------------------------------------------------------------

  #showWindow(): void {
    const window = this.#window;
    if (window === undefined) return;
    window.show();
    window.focus();
  }

  #onCloseRequested(): CloseDecision {
    const window = this.#window;
    if (this.#quitting) return 'allow';
    if (this.#settings.close === 'tray' && this.#tray !== undefined) {
      window?.hide();
      this.#events.emit({ type: 'desktop.closed_to_tray', data: {} });
      return 'prevent';
    }
    window?.hide();
    void this.#quit('user');
    return 'prevent';
  }

  #onNavigation(url: string): NavigationDecision {
    const action = decideNavigation(this.#origin, url);
    if (action === 'allow') return 'allow';
    if (action === 'external' && isWebUrl(url)) {
      void this.#shell.openExternal(url).then((opened) => {
        if (!opened) this.#log('warn', 'the system browser did not open a link');
      });
    } else {
      this.#log('warn', 'a navigation to a non-web address was blocked');
      this.#events.emit({
        type: 'desktop.navigation_blocked',
        data: { kind: navigationKind(url) },
      });
    }
    return 'deny';
  }

  #onZoomChanged(factor: number): void {
    const zoom = clampZoom(factor) ?? 1;
    this.#zoom = zoom;
    if (this.#settings.zoom !== 'remember') return;
    this.#updateState({ zoom }).catch((error: unknown) => {
      this.#log('warn', `cannot keep the zoom: ${(error as Error).message}`);
    });
  }

  /**
   * Changes part of the state of the app, keeping the rest: the file has more than one writer (the
   * zoom, the About screen), so each write reads it again first, and the writes go one at a time.
   */
  #updateState(patch: Partial<DesktopState>): Promise<void> {
    const run = this.#stateQueue.then(async () => {
      const current = await this.#state.read();
      await this.#state.write({ ...current, ...patch });
    });
    this.#stateQueue = run.catch(() => undefined);
    return run;
  }

  // ---- The tray and the menu --------------------------------------------------------------------

  #trayItems(): { id: string; label: string }[] {
    const t = this.#t();
    return [
      { id: TRAY_SHOW, label: t('tray.show') },
      { id: TRAY_QUICK, label: t('tray.quick') },
      { id: TRAY_ABOUT, label: t('tray.about') },
      { id: TRAY_QUIT, label: t('tray.quit') },
    ];
  }

  #createTray(): ShellTray | undefined {
    const t = this.#t();
    return this.#shell.createTray({
      tooltip: t('tray.tooltip'),
      items: this.#trayItems(),
      onClick: () => {
        this.#showWindow();
      },
      onSelect: (id) => {
        if (id === TRAY_SHOW) this.#showWindow();
        else if (id === TRAY_QUICK) void this.#quickChat.open();
        else if (id === TRAY_ABOUT) void this.#about.open();
        else if (id === TRAY_QUIT) void this.#quit('user');
      },
    });
  }

  /** Builds the native menu from the registry with the keys of the preset and the overrides in force. */
  #applyMenu(): void {
    const { keymapPreset, keymapOverrides } = this.#runtime;
    const platform = this.#shell.platform === 'darwin' ? 'mac' : 'other';
    const locale = effectiveLocale(this.#runtime.locale, this.#shell.systemLocale);
    const { keymap } = resolveDesktopKeymap(keymapPreset, platform, { overrides: keymapOverrides });
    const catalogs = this.#loaded?.catalogs;
    if (catalogs === undefined) return;
    const groups = desktopMenu(DEFAULT_UI_REGISTRY, keymapPreset, platform, locale, catalogs, {
      keymap,
    });
    const result = this.#shell.setApplicationMenu(groups, {
      onSelect: (item) => {
        this.#onMenuItem(item);
      },
    });
    for (const refused of result.refusedAccelerators) {
      if (this.#refused.has(refused.id)) continue;
      this.#refused.add(refused.id);
      this.#log('warn', `the system refused the key of ${refused.id}`);
      this.#events.emit({
        type: 'desktop.shortcut_unavailable',
        data: {
          kind: 'accelerator',
          action: actionSlug(refused.id),
          combo: comboField(refused.combo),
        },
      });
    }
  }

  /**
   * An item of the menu with no role of the system: the web answers it by key, so the app sends
   * the key of the item to the page. [N] Whether the page takes a key sent this way is checked
   * with the real window; [proposta] an action channel of the web would be sturdier.
   */
  #onMenuItem(item: DesktopMenuItem): void {
    // "About OTheater" is the app's own window, not an action of the page (P12): the app opens it.
    if (item.id === ABOUT_ACTION) {
      void this.#about.open();
      return;
    }
    if (item.accelerator === undefined) {
      this.#log('info', `the menu item ${item.id} has no key to send`);
      return;
    }
    this.#window?.sendKey(item.accelerator);
  }

  // ---- The close --------------------------------------------------------------------------------

  /** Quits once: tells the daemon, waits a moment for the event to go, releases what the app holds and quits. */
  async #quit(reason: 'user' | 'system' | 'update'): Promise<void> {
    if (this.#quitting) return;
    this.#quitting = true;
    this.#stopWatching?.();
    this.#stopWatching = undefined;
    this.#events.emit({
      type: 'desktop.quit',
      data: { reason, uptimeMs: Math.max(0, Math.round(this.#now() - this.#startedAt)) },
    });
    if (
      this.#settings.zoom === 'remember' &&
      this.#window !== undefined &&
      this.#origin !== undefined
    ) {
      try {
        // The menu and the keys of the system change the zoom with no event: ask the window.
        await this.#updateState({ zoom: clampZoom(this.#window.getZoom()) ?? this.#zoom });
      } catch (error) {
        this.#log('warn', `cannot keep the zoom: ${(error as Error).message}`);
      }
    }
    await this.#removePresence();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.#events.flush(),
      new Promise<void>((done) => {
        timer = setTimeout(done, this.#quitFlushMs);
      }),
    ]);
    clearTimeout(timer);
    this.#shell.unregisterGlobalShortcuts();
    this.#quickChat.destroy();
    this.#about.destroy();
    this.#tray?.destroy();
    this.#tray = undefined;
    this.#shell.quit();
  }
}
