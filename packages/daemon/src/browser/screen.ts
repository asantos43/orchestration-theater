// SPDX-License-Identifier: MPL-2.0
import {
  AdapterUnavailable,
  Conflict,
  InvalidInput,
  NotFound,
  PermissionDenied,
  type BrowserElementInfo,
  type BrowserInspect,
  type BrowserScreen,
  type BrowserScreenFrame,
  type BrowserScreenInput,
  type BrowserScreencast,
  type BrowserScreenOptions,
} from '@otheater/core';
import type {
  BrowserElement,
  BrowserScreenDenialReason,
  BrowserScreenMode,
  BrowserScreenPage,
  BrowserServerMessage,
} from '@otheater/protocol';
import type { BrowserConfig } from '../config.js';
import type { Logger } from '../logger.js';
import type { SituationSink } from '../situations.js';
import type { BrowserControlChange } from './control.js';
import type { BrowserTools } from './handlers.js';

/**
 * The browser on the screen of the Producer (plan of Phase 12, P16): what is shared between the
 * sockets that watch one scenario. [proposta] Everything here is a proposal of the plan.
 *
 * There is one screencast per scenario, however many sockets watch it: the first `watch` starts it,
 * the last `unwatch` (or the last socket going away) stops it. A frame that no watching socket can
 * take (each still holds the last ones) is dropped, never queued. The page's address and title are
 * looked at about once a `browser.screen.page_poll_ms` while a socket is there; the same tick starts
 * the screencast when a page appears after a socket asked for it and keeps the page from being
 * closed as idle.
 *
 * The control is one per scenario (`BrowserControl`), and one socket holds it for the Producer: the
 * one that took it last. The input of any other socket is refused (`not_in_control`).
 */

/** One JPEG frame, encoded once for every socket that takes it. */
export interface ScreenFrameShare {
  readonly width: number;
  readonly height: number;
  readonly base64: string;
  readonly bytes: number;
}

/** A socket, as the service sees it. */
export interface ScreenViewer {
  /** Asked for frames (`watch`) and not yet `unwatch`ed. */
  watching: boolean;
  send(message: BrowserServerMessage): void;
  /** Offers a frame: `busy` when the socket still holds earlier ones (the frame is not queued). */
  offer(frame: ScreenFrameShare): 'sent' | 'busy';
}

/** What the service needs of the browser tools: a narrow door, so a test can stand in for them. */
export type BrowserScreenHost = Pick<
  BrowserTools,
  'control' | 'screenSettings' | 'screenPage' | 'keepAlive' | 'producerOpen'
>;

export interface BrowserScreenServiceOptions {
  readonly tools: BrowserScreenHost;
  readonly screen: BrowserScreen;
  /** The adapter's way to indicate an element (P16 part 2); without it `inspect` is `unsupported`. */
  readonly inspect?: BrowserInspect | undefined;
  /** The global `browser` block: `control.idle_release_ms` is read from it. */
  readonly browser: BrowserConfig;
  readonly situations: SituationSink;
  readonly clock: { now(): number };
  readonly logger: Logger;
  /** How often the Producer's idle time is checked, in milliseconds. Default 1000. */
  readonly idleSweepMs?: number;
}

interface CastStats {
  frames: number;
  bytes: number;
  dropped: number;
  startedAt: number;
  degradedSaid: boolean;
}

interface Feed {
  readonly scenarioId: string;
  readonly viewers: Set<ScreenViewer>;
  settings: BrowserConfig;
  /** The socket that holds the Producer's control. */
  controller?: ScreenViewer | undefined;
  cast?: BrowserScreencast | undefined;
  starting: boolean;
  stats: CastStats;
  /** The page last told to the sockets: `null` for none, `undefined` for not told yet. */
  page: BrowserScreenPage | null | undefined;
  timer?: ReturnType<typeof setInterval> | undefined;
  ticking: boolean;
  /** No new screencast before this time (a failed one is not retried every tick). */
  retryAt: number;
}

/** What the service refuses, as the core's errors (the socket maps them to the API's codes). */
const DENIAL_ERROR: Readonly<Record<BrowserScreenDenialReason, new (message: string) => Error>> = {
  screen_off: PermissionDenied,
  view_only: PermissionDenied,
  no_page: NotFound,
  unsupported: AdapterUnavailable,
  agent_busy: Conflict,
  not_in_control: PermissionDenied,
  too_many: AdapterUnavailable,
  bad_input: InvalidInput,
  blocked: PermissionDenied,
  indicate_off: PermissionDenied,
};

const DENIAL_TEXT: Readonly<Record<BrowserScreenDenialReason, string>> = {
  screen_off: 'The browser screen is off (browser.screen.mode).',
  view_only:
    'The browser screen is view only (browser.screen.mode): the page cannot be controlled.',
  no_page: 'The scenario has no page open yet.',
  unsupported: 'The browser adapter has no screen.',
  agent_busy: 'The agent is acting on the page right now. Try again in a moment.',
  not_in_control: 'Take the control of the page first.',
  too_many: 'Too many sockets are watching this page (browser.screen.max_viewers).',
  bad_input: 'The browser did not accept this input.',
  blocked: 'A rule of the browser (browser.*) refuses this address.',
  indicate_off: 'Indicating elements is off (browser.indicate.mode).',
};

/** What the screen says about a hover, to drop the ones that come too fast. */
interface HoverState {
  at: number;
  busy: boolean;
}

export class BrowserScreenService {
  readonly #o: BrowserScreenServiceOptions;
  readonly #feeds = new Map<string, Feed>();
  /** Denials already said for a socket, so a stream of refused inputs is one event, not hundreds. */
  readonly #said = new WeakMap<ScreenViewer, Set<string>>();
  readonly #hovers = new WeakMap<ScreenViewer, HoverState>();
  #unsubscribe: (() => void)[] = [];
  #idle: ReturnType<typeof setInterval> | undefined;
  #stopped = false;

  constructor(options: BrowserScreenServiceOptions) {
    this.#o = options;
  }

  /** Starts hearing the control and the end of pages, and the idle release of the control. */
  start(): void {
    const { control } = this.#o.tools;
    this.#unsubscribe.push(
      control.onChange((change) => {
        this.#controlChanged(change);
      }),
      control.onEnded((scenarioId) => {
        this.#ended(scenarioId);
      }),
    );
    const every = this.#o.idleSweepMs ?? 1000;
    this.#idle = setInterval(() => {
      this.sweepIdle();
    }, every);
    this.#idle.unref();
  }

  /** Gives back the control the Producer has left idle for `browser.control.idle_release_ms`. */
  sweepIdle(): string[] {
    return this.#o.tools.control.sweepIdle(this.#o.browser.control.idle_release_ms);
  }

  /** Stops every screencast and gives the controls back. Idempotent; never rejects. */
  async stop(): Promise<void> {
    this.#stopped = true;
    if (this.#idle !== undefined) clearInterval(this.#idle);
    this.#idle = undefined;
    for (const off of this.#unsubscribe) off();
    this.#unsubscribe = [];
    for (const feed of [...this.#feeds.values()]) {
      if (feed.timer !== undefined) clearInterval(feed.timer);
      feed.timer = undefined;
      this.#o.tools.control.release(feed.scenarioId, 'daemon_stop');
      await this.#stopCast(feed, 'daemon_stop');
    }
    this.#feeds.clear();
  }

  // ---- sockets come and go ----

  /**
   * Checks that a socket may come in: the screen is not `off` and the scenario has room
   * (`browser.screen.max_viewers`). Returns the settings of the scenario. Throws the core's errors.
   */
  async admit(scenarioId: string): Promise<BrowserConfig> {
    const settings = await this.#o.tools.screenSettings(scenarioId);
    if (settings.screen.mode === 'off') this.#denyNow(scenarioId, 'screen_off', 'watch');
    const max = settings.screen.max_viewers;
    if (max > 0 && (this.#feeds.get(scenarioId)?.viewers.size ?? 0) >= max) {
      this.#denyNow(scenarioId, 'too_many', 'watch');
    }
    return settings;
  }

  /** A socket is open: it hears the page and the control from now on. */
  join(scenarioId: string, viewer: ScreenViewer, settings: BrowserConfig): void {
    let feed = this.#feeds.get(scenarioId);
    if (feed === undefined) {
      feed = {
        scenarioId,
        viewers: new Set(),
        settings,
        starting: false,
        stats: this.#freshStats(),
        page: undefined,
        ticking: false,
        retryAt: 0,
      };
      this.#feeds.set(scenarioId, feed);
    }
    feed.settings = settings;
    feed.viewers.add(viewer);
    if (feed.timer === undefined && !this.#stopped) {
      const created = feed;
      const timer = setInterval(() => {
        void this.#tick(created);
      }, settings.screen.page_poll_ms);
      timer.unref();
      feed.timer = timer;
    }
    this.#o.tools.keepAlive(scenarioId);
  }

  /** A socket is gone: it gives back the control it held, and the screencast ends with the last viewer. */
  async leave(scenarioId: string, viewer: ScreenViewer): Promise<void> {
    const feed = this.#feeds.get(scenarioId);
    if (feed === undefined) return;
    viewer.watching = false;
    feed.viewers.delete(viewer);
    if (feed.controller === viewer) {
      feed.controller = undefined;
      this.#o.tools.control.release(scenarioId, 'socket_closed');
    }
    if (feed.viewers.size === 0) {
      if (feed.timer !== undefined) clearInterval(feed.timer);
      feed.timer = undefined;
      this.#feeds.delete(scenarioId);
    }
    await this.#maybeStop(feed);
  }

  /** The page and the control, for the first message of a socket. */
  async snapshot(scenarioId: string): Promise<{
    mode: BrowserScreenMode;
    control: 'agent' | 'producer';
    page: BrowserScreenPage | null;
  }> {
    const feed = this.#feeds.get(scenarioId);
    const mode =
      feed?.settings.screen.mode ?? (await this.#o.tools.screenSettings(scenarioId)).screen.mode;
    const page = (await this.#o.tools.screenPage(scenarioId)) ?? null;
    if (feed !== undefined) feed.page = page;
    return { mode, control: this.#o.tools.control.holder(scenarioId), page };
  }

  // ---- frames ----

  /** `watch`: the socket wants frames. The screencast starts if it is not running and there is a page. */
  async watch(scenarioId: string, viewer: ScreenViewer): Promise<void> {
    const feed = this.#feedOf(scenarioId, viewer);
    viewer.watching = true;
    this.#o.tools.keepAlive(scenarioId);
    if (feed.cast !== undefined) {
      this.#sendStarted(viewer, feed.settings.screen);
      return;
    }
    await this.#ensureCast(feed);
  }

  /** `unwatch`: the socket wants no more frames. */
  async unwatch(scenarioId: string, viewer: ScreenViewer): Promise<void> {
    const feed = this.#feeds.get(scenarioId);
    viewer.watching = false;
    if (feed !== undefined) await this.#maybeStop(feed);
  }

  // ---- control and input ----

  /** `take`: the Producer asks for the mouse and the keyboard of the page. */
  async take(scenarioId: string, viewer: ScreenViewer): Promise<void> {
    const feed = this.#feedOf(scenarioId, viewer);
    if (feed.settings.screen.mode !== 'control')
      this.#deny(scenarioId, viewer, 'view_only', 'take');
    if ((await this.#o.tools.screenPage(scenarioId)) === undefined) {
      this.#deny(scenarioId, viewer, 'no_page', 'take');
    }
    const result = this.#o.tools.control.take(scenarioId);
    if (result === 'agent_busy') this.#deny(scenarioId, viewer, 'agent_busy', 'take');
    feed.controller = viewer;
    // `taken` is told to every socket by the change; `already` (another socket took over) only to this one.
    if (result === 'already') viewer.send({ type: 'control', holder: 'producer', reason: 'taken' });
    this.#o.tools.keepAlive(scenarioId);
  }

  /** `release`: the Producer gives the page back. */
  release(scenarioId: string, viewer: ScreenViewer): void {
    const feed = this.#feedOf(scenarioId, viewer);
    const { control } = this.#o.tools;
    if (control.holder(scenarioId) === 'agent') {
      viewer.send({ type: 'control', holder: 'agent', reason: 'released' });
      return;
    }
    if (feed.controller !== viewer) this.#deny(scenarioId, viewer, 'not_in_control', 'release');
    feed.controller = undefined;
    control.release(scenarioId, 'released');
  }

  /** `mouse`, `key` and `text`: an input of the Producer, sent to the page. */
  async input(
    scenarioId: string,
    viewer: ScreenViewer,
    request: 'mouse' | 'key' | 'text',
    input: BrowserScreenInput,
  ): Promise<void> {
    const feed = this.#feedOf(scenarioId, viewer);
    const { control } = this.#o.tools;
    if (feed.controller !== viewer || control.holder(scenarioId) !== 'producer') {
      this.#deny(scenarioId, viewer, 'not_in_control', request);
    }
    control.touch(scenarioId);
    this.#o.tools.keepAlive(scenarioId);
    try {
      await this.#o.screen.dispatchInput({ scenarioId }, input);
    } catch (error) {
      if (error instanceof NotFound) this.#deny(scenarioId, viewer, 'no_page', request);
      if (error instanceof InvalidInput)
        this.#deny(scenarioId, viewer, 'bad_input', request, error.message);
      throw error;
    }
    this.#said.get(viewer)?.clear();
  }

  /** `navigate`: the Producer typed an address. The new page is told to every socket. */
  async navigate(scenarioId: string, viewer: ScreenViewer, url: string): Promise<void> {
    const feed = this.#feedOf(scenarioId, viewer);
    const { control } = this.#o.tools;
    if (feed.controller !== viewer || control.holder(scenarioId) !== 'producer') {
      this.#deny(scenarioId, viewer, 'not_in_control', 'navigate');
    }
    control.touch(scenarioId);
    this.#o.tools.keepAlive(scenarioId);
    let page: BrowserScreenPage;
    try {
      page = await this.#o.tools.producerOpen(scenarioId, url);
    } catch (error) {
      if (error instanceof PermissionDenied) {
        this.#deny(scenarioId, viewer, 'blocked', 'navigate', error.message);
      }
      if (error instanceof InvalidInput) {
        this.#deny(scenarioId, viewer, 'bad_input', 'navigate', error.message);
      }
      throw error;
    }
    this.#setPage(feed, page);
    // A page that did not exist before may have given the screencast something to show.
    await this.#ensureCast(feed);
  }

  /**
   * `inspect`: which element is at a point, without clicking it (Phase 12, P16 part 2). It does not
   * need the control of the page: it is a read, and it goes on while the agent acts. `element`
   * answers the socket with the same `ref`; `pick` is the Producer's choice and makes a
   * `browser.annotation.added` event (never one for a hover). A hover that comes sooner than
   * `browser.indicate.hover_min_ms` after the last, or while the last is still being resolved, is
   * dropped without an answer; a pick is never dropped. What the page says is cut and checked here:
   * the page is not trusted.
   */
  async inspect(
    scenarioId: string,
    viewer: ScreenViewer,
    request: {
      readonly ref: number;
      readonly x: number;
      readonly y: number;
      readonly pick: boolean;
    },
  ): Promise<void> {
    const feed = this.#feedOf(scenarioId, viewer);
    const { indicate } = feed.settings;
    if (indicate.mode === 'off') this.#deny(scenarioId, viewer, 'indicate_off', 'inspect');
    const inspector = this.#o.inspect;
    if (inspector === undefined) this.#deny(scenarioId, viewer, 'unsupported', 'inspect');
    const now = this.#o.clock.now();
    let hover = this.#hovers.get(viewer);
    if (hover === undefined) {
      hover = { at: -Infinity, busy: false };
      this.#hovers.set(viewer, hover);
    }
    if (!request.pick) {
      if (hover.busy || now - hover.at < indicate.hover_min_ms) return;
      hover.at = now;
      hover.busy = true;
    }
    this.#o.tools.keepAlive(scenarioId);
    try {
      const page = await this.#o.tools.screenPage(scenarioId);
      if (page === undefined) this.#deny(scenarioId, viewer, 'no_page', 'inspect');
      let found: BrowserElementInfo | undefined;
      try {
        found = await inspector.elementAt(
          { scenarioId },
          { x: request.x, y: request.y },
          { maxTextChars: indicate.max_text_chars, maxHtmlChars: indicate.max_html_chars },
        );
      } catch (error) {
        if (error instanceof NotFound) this.#deny(scenarioId, viewer, 'no_page', 'inspect');
        if (error instanceof InvalidInput) {
          this.#deny(scenarioId, viewer, 'bad_input', 'inspect', error.message);
        }
        throw error;
      }
      const element = found === undefined ? null : checkedElement(found, indicate);
      viewer.send({ type: 'element', ref: request.ref, pick: request.pick, element, page });
      this.#said.get(viewer)?.clear();
      if (request.pick && element !== null) {
        this.#o.situations.record(
          'browser.annotation.added',
          {
            scenarioId,
            kind: 'web_element',
            host: hostOf(page.url),
            selectorKind: element.selectorKind,
            tag: element.tag,
            ...(element.role === undefined ? {} : { role: element.role }),
            textChars: element.text.length,
            sensitive: element.sensitive,
            ref: request.ref,
          },
          { scenarioId },
        );
      }
    } finally {
      hover.busy = false;
    }
  }

  /**
   * The Producer picked an element in the browser itself (the extension's indicate mode, P17b): the same
   * `browser.annotation.added` event as a pick on the screen. The page is not trusted: the element is
   * cut and checked like any other (`checkedElement`). With `browser.indicate.mode: off` nothing is
   * recorded and the refusal is an event (`browser.screen.denied`, `indicate_off`). Never throws.
   */
  async picked(scenarioId: string, found: BrowserElementInfo): Promise<void> {
    try {
      const settings = await this.#o.tools.screenSettings(scenarioId);
      if (settings.indicate.mode === 'off') {
        this.#o.situations.record(
          'browser.screen.denied',
          { scenarioId, reason: 'indicate_off', request: 'inspect' },
          { scenarioId },
        );
        return;
      }
      const element = checkedElement(found, settings.indicate);
      if (element === null) return;
      const page = await this.#o.tools.screenPage(scenarioId);
      this.#o.situations.record(
        'browser.annotation.added',
        {
          scenarioId,
          kind: 'web_element',
          host: hostOf(page?.url ?? ''),
          selectorKind: element.selectorKind,
          tag: element.tag,
          ...(element.role === undefined ? {} : { role: element.role }),
          textChars: element.text.length,
          sensitive: element.sensitive,
          ref: 0,
        },
        { scenarioId },
      );
    } catch (error) {
      this.#o.logger.warn({ err: error, scenarioId }, 'a pick in the browser was not recorded');
    }
  }

  // ---- inside ----

  #freshStats(): CastStats {
    return { frames: 0, bytes: 0, dropped: 0, startedAt: this.#o.clock.now(), degradedSaid: false };
  }

  /** A method, so a check after an `await` is not narrowed by the one before it. */
  #isStopped(): boolean {
    return this.#stopped;
  }

  #feedOf(scenarioId: string, viewer: ScreenViewer): Feed {
    const feed = this.#feeds.get(scenarioId);
    if (feed?.viewers.has(viewer) !== true) {
      throw new NotFound(`The socket is not on the screen of scenario "${scenarioId}".`);
    }
    return feed;
  }

  /** Says a refusal once (as an event) and throws it. */
  #deny(
    scenarioId: string,
    viewer: ScreenViewer,
    reason: BrowserScreenDenialReason,
    request: string,
    detail?: string,
  ): never {
    let said = this.#said.get(viewer);
    if (said === undefined) {
      said = new Set();
      this.#said.set(viewer, said);
    }
    const key = `${request}:${reason}`;
    if (!said.has(key)) {
      said.add(key);
      this.#o.situations.record(
        'browser.screen.denied',
        { scenarioId, reason, request },
        { scenarioId },
      );
    }
    throw new DENIAL_ERROR[reason](detail ?? DENIAL_TEXT[reason]);
  }

  /** A refusal before a socket exists: the event, and the error for the route. */
  #denyNow(scenarioId: string, reason: BrowserScreenDenialReason, request: string): never {
    this.#o.situations.record(
      'browser.screen.denied',
      { scenarioId, reason, request },
      { scenarioId },
    );
    throw new DENIAL_ERROR[reason](DENIAL_TEXT[reason]);
  }

  #watchers(feed: Feed): ScreenViewer[] {
    return [...feed.viewers].filter((viewer) => viewer.watching);
  }

  #sendStarted(viewer: ScreenViewer, screen: BrowserConfig['screen']): void {
    viewer.send({
      type: 'started',
      quality: screen.quality,
      everyNthFrame: screen.every_nth_frame,
      maxWidth: screen.max_width,
      maxHeight: screen.max_height,
    });
  }

  async #ensureCast(feed: Feed): Promise<void> {
    if (this.#stopped || feed.cast !== undefined || feed.starting) return;
    if (this.#watchers(feed).length === 0) return;
    if (this.#o.clock.now() < feed.retryAt) return;
    feed.starting = true;
    const { scenarioId } = feed;
    try {
      const page = await this.#o.tools.screenPage(scenarioId);
      if (page === undefined) return;
      this.#setPage(feed, page);
      feed.settings = await this.#o.tools.screenSettings(scenarioId);
      const screen = feed.settings.screen;
      const options: BrowserScreenOptions = {
        quality: screen.quality,
        everyNthFrame: screen.every_nth_frame,
        maxWidth: screen.max_width,
        maxHeight: screen.max_height,
      };
      let cast: BrowserScreencast;
      try {
        cast = await this.#o.screen.startScreencast({ scenarioId }, options, (frame) => {
          this.#fan(feed, frame);
        });
      } catch (error) {
        if (error instanceof NotFound) return;
        feed.retryAt = this.#o.clock.now() + 10_000;
        this.#o.logger.warn({ err: error, scenarioId }, 'the browser screencast did not start');
        this.#o.situations.record(
          'browser.screen.stopped',
          {
            scenarioId,
            reason: 'failed',
            frames: 0,
            bytes: 0,
            droppedFrames: 0,
            durationMs: 0,
          },
          { scenarioId },
        );
        for (const viewer of this.#watchers(feed)) {
          viewer.send({ type: 'stopped', reason: 'failed' });
        }
        return;
      }
      // Everyone who asked may have left while the browser was starting it.
      if (this.#isStopped() || this.#watchers(feed).length === 0) {
        await cast.stop().catch(() => undefined);
        return;
      }
      feed.cast = cast;
      feed.stats = this.#freshStats();
      // An adapter whose screencast can end on its own (the extension: its tab was closed, the Producer
      // pressed "Parar") says so; the next tick starts another one when there is a page again.
      void cast.ended?.then(() => {
        if (feed.cast === cast) void this.#stopCast(feed, 'failed');
      });
      this.#o.situations.record(
        'browser.screen.started',
        {
          scenarioId,
          quality: options.quality,
          everyNthFrame: options.everyNthFrame,
          maxWidth: options.maxWidth,
          maxHeight: options.maxHeight,
        },
        { scenarioId },
      );
      for (const viewer of this.#watchers(feed)) this.#sendStarted(viewer, screen);
    } catch (error) {
      this.#o.logger.warn({ err: error, scenarioId }, 'the browser screen could not start');
    } finally {
      feed.starting = false;
    }
  }

  /** A frame from the browser: offered to every watching socket, dropped when none can take it. */
  #fan(feed: Feed, frame: BrowserScreenFrame): void {
    const watchers = this.#watchers(feed);
    if (watchers.length === 0) return;
    let share: ScreenFrameShare | undefined;
    let sent = 0;
    for (const viewer of watchers) {
      share ??= {
        width: frame.width,
        height: frame.height,
        base64: Buffer.from(frame.data).toString('base64'),
        bytes: frame.data.byteLength,
      };
      if (viewer.offer(share) === 'sent') sent += 1;
    }
    const { stats } = feed;
    if (sent > 0) {
      stats.frames += 1;
      stats.bytes += frame.data.byteLength;
      return;
    }
    stats.dropped += 1;
    if (!stats.degradedSaid) {
      stats.degradedSaid = true;
      this.#o.situations.record(
        'browser.screen.degraded',
        { scenarioId: feed.scenarioId, reason: 'frames_dropped' },
        { scenarioId: feed.scenarioId },
      );
    }
  }

  async #maybeStop(feed: Feed): Promise<void> {
    if (feed.cast === undefined || this.#watchers(feed).length > 0) return;
    await this.#stopCast(feed, 'viewers_left');
  }

  async #stopCast(
    feed: Feed,
    reason: 'viewers_left' | 'scenario_ended' | 'no_page' | 'daemon_stop' | 'failed',
  ): Promise<void> {
    const cast = feed.cast;
    if (cast === undefined) return;
    feed.cast = undefined;
    await cast.stop().catch((error: unknown) => {
      this.#o.logger.warn(
        { err: error, scenarioId: feed.scenarioId },
        'the screencast did not stop',
      );
    });
    const { stats } = feed;
    this.#o.situations.record(
      'browser.screen.stopped',
      {
        scenarioId: feed.scenarioId,
        reason,
        frames: stats.frames,
        bytes: stats.bytes,
        droppedFrames: stats.dropped,
        durationMs: Math.max(0, Math.round(this.#o.clock.now() - stats.startedAt)),
      },
      { scenarioId: feed.scenarioId },
    );
    if (reason !== 'viewers_left') {
      for (const viewer of this.#watchers(feed)) viewer.send({ type: 'stopped', reason });
    }
  }

  #setPage(feed: Feed, page: BrowserScreenPage | null): void {
    const before = feed.page;
    feed.page = page;
    if (before !== undefined && JSON.stringify(before) === JSON.stringify(page)) return;
    for (const viewer of feed.viewers) viewer.send({ type: 'page', page });
  }

  /** Once per `page_poll_ms` for a scenario that has a socket: the page, the screencast, the keep-alive. */
  async #tick(feed: Feed): Promise<void> {
    if (feed.ticking || this.#stopped) return;
    feed.ticking = true;
    try {
      this.#o.tools.keepAlive(feed.scenarioId);
      const page = await this.#o.tools.screenPage(feed.scenarioId);
      if (this.#isStopped() || !this.#feeds.has(feed.scenarioId)) return;
      this.#setPage(feed, page ?? null);
      if (page === undefined && feed.cast !== undefined) {
        this.#o.situations.record(
          'browser.screen.degraded',
          { scenarioId: feed.scenarioId, reason: 'page_lost' },
          { scenarioId: feed.scenarioId },
        );
        await this.#stopCast(feed, 'no_page');
      } else if (page !== undefined) {
        await this.#ensureCast(feed);
      }
    } catch (error) {
      this.#o.logger.warn(
        { err: error, scenarioId: feed.scenarioId },
        'the browser screen tick failed',
      );
    } finally {
      feed.ticking = false;
    }
  }

  #controlChanged(change: BrowserControlChange): void {
    const { scenarioId } = change;
    this.#o.situations.record(
      'browser.control.changed',
      {
        scenarioId,
        holder: change.holder,
        previous: change.previous,
        reason: change.reason,
      },
      { scenarioId },
    );
    const feed = this.#feeds.get(scenarioId);
    if (feed === undefined) return;
    if (change.holder === 'agent') feed.controller = undefined;
    for (const viewer of feed.viewers) {
      viewer.send({ type: 'control', holder: change.holder, reason: change.reason });
    }
  }

  #ended(scenarioId: string): void {
    const feed = this.#feeds.get(scenarioId);
    if (feed === undefined) return;
    feed.controller = undefined;
    this.#setPage(feed, null);
    void this.#stopCast(feed, 'scenario_ended');
  }
}

/** The host name of a page's address (no port, like the approval domain in `handlers.ts`), or an empty string for one that has none (`file:`, `about:blank`). */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.slice(0, 512);
  } catch {
    return '';
  }
}

/** A finite number inside `[min, max]`; `min` for anything else. */
function clampNumber(value: unknown, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : min;
}

/**
 * What the page said about an element, as the Producer's socket may get it: every field of the wrong
 * type or size is cut or dropped, the text and the HTML are cut at the limits of `browser.indicate`,
 * and a `sensitive` element (a password field) has neither. `null` when there is no selector to
 * name the element by. The adapter is the one that must not read a value; this is the second lock.
 */
export function checkedElement(
  info: BrowserElementInfo,
  limits: { readonly max_text_chars: number; readonly max_html_chars: number },
): BrowserElement | null {
  const selector = typeof info.selector === 'string' ? info.selector.slice(0, 1024) : '';
  const tag = typeof info.tag === 'string' ? info.tag.toLowerCase().slice(0, 32) : '';
  if (selector === '' || tag === '') return null;
  const sensitive = info.sensitive || (tag === 'input' && /type="?password/i.test(info.html));
  const kind =
    info.selectorKind === 'role' || info.selectorKind === 'testid' ? info.selectorKind : 'css';
  const role =
    typeof info.role === 'string' && info.role !== '' ? info.role.slice(0, 64) : undefined;
  const name =
    typeof info.name === 'string' && info.name !== '' ? info.name.slice(0, 500) : undefined;
  const { box } = info;
  return {
    selector,
    selectorKind: kind,
    tag,
    ...(role === undefined ? {} : { role }),
    ...(name === undefined ? {} : { name }),
    text:
      sensitive || typeof info.text !== 'string' ? '' : info.text.slice(0, limits.max_text_chars),
    html:
      sensitive || typeof info.html !== 'string' ? '' : info.html.slice(0, limits.max_html_chars),
    box: {
      x: clampNumber(box.x, -100_000, 100_000),
      y: clampNumber(box.y, -100_000, 100_000),
      width: clampNumber(box.width, 0, 100_000),
      height: clampNumber(box.height, 0, 100_000),
    },
    sensitive,
  };
}
