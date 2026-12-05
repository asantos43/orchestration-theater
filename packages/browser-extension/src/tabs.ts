// SPDX-License-Identifier: MPL-2.0
import { clip, type ClientFrame, type FailureCode, type TabsMode } from './frames.js';
import type { SavedTab, Settings } from './settings.js';

/**
 * The tabs the agent drives (Phase 12, P17 part a). [proposta]
 *
 * - One tab per scenario, in a tab group named after it (`browser.tabs: group`), or a tab the
 *   Producer shared with the agent from the popup (`any`). The agent never gets a tab it was not
 *   given: a command names a scenario, never a tab id.
 * - The debugger is attached per tab, lazily: after "Parar", a lost link or a sleeping service worker
 *   the next command attaches again, so the tabs come back without a new `ensure_tab`.
 * - Fail closed: only the methods of {@link ALLOWED_METHODS} go through, `Page.navigate` takes only
 *   `http` and `https`, and what the extension forwards of the page (the paused requests) carries no
 *   body. What a page's browser says is cut to what the contract takes.
 * - The mirror of the tab (P17b): `Page.startScreencast`, `Page.stopScreencast` and the acks of the
 *   daemon are allowed methods, and `Page.screencastFrame` is forwarded with only what the daemon
 *   reads (the JPEG, its size and the session id). A frame bigger than {@link MAX_FRAME_CHARS} would
 *   not fit a message of the link: the extension acknowledges it itself (so the browser keeps
 *   sending) and says `OTheater.frameDropped`.
 * - Indicate mode (P17b), asked from the popup: the extension itself turns the browser's inspect
 *   overlay on in the tab (`Overlay.setInspectMode`, which highlights what is under the mouse and
 *   swallows the click, so the page never gets it). The Producer's click comes back as the CDP
 *   event `Overlay.inspectNodeRequested`; the extension forwards only its node id as the event
 *   `OTheater.picked`, and the daemon describes the node (it never trusts the page). The overlay is
 *   one pick: it turns itself off after the click. No new permission: it is the `debugger` one.
 */

/** The CDP methods the daemon may call; anything else is refused with `denied`. */
export const ALLOWED_METHODS: ReadonlySet<string> = new Set([
  'Accessibility.enable',
  'Accessibility.getFullAXTree',
  'DOM.describeNode',
  'DOM.enable',
  'DOM.getBoxModel',
  'DOM.getNodeForLocation',
  'DOM.resolveNode',
  'DOM.scrollIntoViewIfNeeded',
  'Fetch.continueRequest',
  'Fetch.failRequest',
  'Input.dispatchKeyEvent',
  'Input.dispatchMouseEvent',
  'Input.insertText',
  'Page.captureScreenshot',
  'Page.navigate',
  'Page.screencastFrameAck',
  'Page.startScreencast',
  'Page.stopScreencast',
  'Runtime.callFunctionOn',
  'Runtime.evaluate',
  'Runtime.releaseObjectGroup',
]);

/** The CDP events that go to the daemon (the guard's and the mirror's), and nothing else of the page. */
const FORWARDED_EVENTS: ReadonlySet<string> = new Set([
  'Fetch.requestPaused',
  'Page.screencastFrame',
]);

/**
 * The most characters of base64 a mirror frame may have to be sent until the daemon says otherwise
 * (`maxFrameChars` of its `ready`, the key `browser.extension.max_frame`, N438): a message of the
 * link is cut at 1 MiB by the daemon. [proposta] A bigger frame is dropped and acknowledged, never
 * sent in pieces.
 */
export const MAX_FRAME_CHARS = 700_000;

/** The highlight of the inspect overlay: the colours the DevTools use, so the Producer knows them. */
const HIGHLIGHT = {
  showInfo: true,
  contentColor: { r: 111, g: 168, b: 220, a: 0.66 },
  paddingColor: { r: 147, g: 196, b: 125, a: 0.55 },
  borderColor: { r: 255, g: 229, b: 153, a: 0.66 },
  marginColor: { r: 246, g: 178, b: 107, a: 0.66 },
};

/** What a command fails with: the `code` is the frame's. */
export class CommandFailure extends Error {
  readonly code: FailureCode;
  constructor(code: FailureCode, message: string) {
    super(message);
    this.name = 'CommandFailure';
    this.code = code;
  }
}

export interface TabInfo {
  readonly url: string;
  readonly title: string;
}

interface Entry {
  tabId: number;
  readonly owned: boolean;
  guard: boolean;
  attached: boolean;
  /** The inspect overlay is on in this tab (indicate mode). */
  indicating: boolean;
}

const DEBUGGER_VERSION = '1.3';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Maps a failure of `chrome.debugger` or `chrome.tabs` to the code the daemon understands. */
export function failureOf(error: unknown): CommandFailure {
  if (error instanceof CommandFailure) return error;
  const message = clip(messageOf(error), 500);
  if (/no tab with given id|tab was closed|no tab with id/i.test(message)) {
    return new CommandFailure('tab_lost', message);
  }
  if (/not attached|detached while|target closed/i.test(message)) {
    return new CommandFailure('detached', message);
  }
  return new CommandFailure('cdp_error', message);
}

function isWeb(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  try {
    const protocol = new URL(url).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

export class TabManager {
  readonly #chrome: ChromeApi;
  readonly #settings: Settings;
  readonly #emit: (frame: ClientFrame) => void;
  readonly #entries = new Map<string, Entry>();
  #restored = false;
  #maxFrame = MAX_FRAME_CHARS;

  constructor(chromeApi: ChromeApi, settings: Settings, emit: (frame: ClientFrame) => void) {
    this.#chrome = chromeApi;
    this.#settings = settings;
    this.#emit = emit;
    chromeApi.debugger.onEvent.addListener((source, method, params) => {
      this.#onEvent(source, method, params);
    });
    chromeApi.debugger.onDetach.addListener((source, reason) => {
      this.#onDetach(source, reason);
    });
    chromeApi.tabs.onRemoved.addListener((tabId) => {
      void this.#onRemoved(tabId);
    });
    chromeApi.tabs.onActivated.addListener((info) => {
      this.#onActivated(info.tabId);
    });
  }

  /** How many scenarios hold a tab. */
  get count(): number {
    return this.#entries.size;
  }

  /** Takes the tabs of a service worker that was asleep: the ones that still exist. */
  async restore(): Promise<void> {
    if (this.#restored) return;
    this.#restored = true;
    const saved = await this.#settings.tabs();
    for (const [scenarioId, tab] of Object.entries(saved)) {
      if (this.#entries.has(scenarioId)) continue;
      try {
        await this.#chrome.tabs.get(tab.tabId);
      } catch {
        continue;
      }
      this.#entries.set(scenarioId, {
        tabId: tab.tabId,
        owned: tab.owned,
        guard: tab.guard,
        attached: false,
        indicating: false,
      });
    }
    await this.#save();
  }

  // ---- the commands of the daemon ----

  /** Finds or makes the tab of the scenario and attaches the debugger to it. */
  async ensure(scenarioId: string, mode: TabsMode, guard: boolean): Promise<TabInfo> {
    let entry = this.#entries.get(scenarioId);
    if (entry !== undefined && !(await this.#exists(entry.tabId))) {
      this.#entries.delete(scenarioId);
      entry = undefined;
    }
    if (entry === undefined) {
      entry = await this.#open(scenarioId, mode, guard);
      this.#entries.set(scenarioId, entry);
      await this.#save();
    }
    const wasGuarded = entry.guard && entry.attached;
    if (entry.guard !== guard) {
      entry.guard = guard;
      await this.#save();
    }
    await this.#attach(entry);
    if (wasGuarded && !guard) await this.#send(entry, 'Fetch.disable', {});
    return this.#info(scenarioId, entry);
  }

  /** One CDP command on the tab of the scenario. */
  async cdp(scenarioId: string, method: string, params: Record<string, unknown>): Promise<unknown> {
    if (!ALLOWED_METHODS.has(method)) {
      throw new CommandFailure('denied', `The extension does not take the method ${method}`);
    }
    if (method === 'Page.navigate' && !isWeb(params.url)) {
      throw new CommandFailure(
        'denied',
        'The extension navigates to http and https addresses only',
      );
    }
    const entry = this.#entries.get(scenarioId);
    if (entry === undefined) throw new CommandFailure('no_tab', 'The scenario has no tab');
    if (!entry.attached) await this.#attach(entry);
    return this.#send(entry, method, params);
  }

  /** Where the tab of the scenario is; `null` when there is none. */
  async info(scenarioId: string): Promise<TabInfo | null> {
    const entry = this.#entries.get(scenarioId);
    if (entry === undefined) return null;
    return this.#info(scenarioId, entry);
  }

  /** Ends the agent's hold: detaches, closes a tab the extension made, forgets the scenario. */
  async close(scenarioId: string): Promise<{ closed: boolean }> {
    const entry = this.#entries.get(scenarioId);
    if (entry === undefined) return { closed: false };
    this.#entries.delete(scenarioId);
    await this.#detach(entry);
    let closed = false;
    if (entry.owned) {
      try {
        await this.#chrome.tabs.remove(entry.tabId);
        closed = true;
      } catch {
        // The Producer already closed it.
      }
    }
    await this.#save();
    return { closed };
  }

  /** "Parar" or a lost link: the debugger leaves every tab, the tabs stay. Returns how many it left. */
  async detachAll(): Promise<number> {
    let count = 0;
    for (const entry of this.#entries.values()) {
      if (!entry.attached) continue;
      count += 1;
      await this.#detach(entry);
    }
    return count;
  }

  // ---- the tabs the Producer shares (`browser.tabs: any`) ----

  /** The active tab of the Producer's window and whether it is shared. */
  async activeShare(): Promise<{ tabId: number; shared: boolean } | undefined> {
    const [tab] = await this.#chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined) return undefined;
    return { tabId: tab.id, shared: (await this.#settings.shared()).includes(tab.id) };
  }

  /** Shares the active tab with the agent, or takes it back; returns whether it is shared now. */
  async toggleShare(): Promise<boolean | undefined> {
    const active = await this.activeShare();
    if (active === undefined) return undefined;
    const shared = new Set(await this.#settings.shared());
    if (active.shared) shared.delete(active.tabId);
    else shared.add(active.tabId);
    await this.#settings.saveShared([...shared]);
    if (active.shared) await this.#release(active.tabId);
    return !active.shared;
  }

  // ---- indicate mode (the Producer asks, from the popup) ----

  /** The scenario of the active tab of the Producer's window, if the agent holds it, and its overlay. */
  async activeScenario(): Promise<{ scenarioId: string; indicating: boolean } | undefined> {
    const [tab] = await this.#chrome.tabs.query({ active: true, currentWindow: true });
    const found = this.#scenarioOf(tab?.id);
    return found === undefined
      ? undefined
      : { scenarioId: found[0], indicating: found[1].indicating };
  }

  /**
   * Turns the inspect overlay on or off in the tab of a scenario (the active tab's when none is
   * named). Returns the state now; `undefined` when there is no tab of the agent to do it in.
   */
  async toggleIndicate(scenarioId?: string): Promise<boolean | undefined> {
    const name = scenarioId ?? (await this.activeScenario())?.scenarioId;
    const entry = name === undefined ? undefined : this.#entries.get(name);
    if (entry === undefined) return undefined;
    if (entry.indicating) {
      await this.#indicate(entry, false);
      return false;
    }
    if (!(await this.#exists(entry.tabId))) return undefined;
    await this.#attach(entry);
    await this.#indicate(entry, true);
    return entry.indicating;
  }

  // ---- inside ----

  async #open(scenarioId: string, mode: TabsMode, guard: boolean): Promise<Entry> {
    if (mode === 'any') {
      const taken = new Set([...this.#entries.values()].map((entry) => entry.tabId));
      for (const tabId of await this.#settings.shared()) {
        if (taken.has(tabId) || !(await this.#exists(tabId))) continue;
        return { tabId, owned: false, guard, attached: false, indicating: false };
      }
    }
    let tab: ChromeTab;
    try {
      tab = await this.#chrome.tabs.create({ url: 'about:blank', active: false });
    } catch (error) {
      throw new CommandFailure('denied', clip(messageOf(error), 500));
    }
    if (tab.id === undefined) throw new CommandFailure('no_tab', 'The browser made no tab');
    await this.#group(tab.id, scenarioId);
    return { tabId: tab.id, owned: true, guard, attached: false, indicating: false };
  }

  /** Puts the tab in a group named after the scenario. Best effort: not every Chromium has groups. */
  async #group(tabId: number, scenarioId: string): Promise<void> {
    try {
      const groupId = await this.#chrome.tabs.group({ tabIds: [tabId] });
      await this.#chrome.tabGroups.update(groupId, {
        title: `OTheater ${clip(scenarioId.replace(/[^\w.-]/g, ''), 24)}`,
        color: 'blue',
      });
    } catch {
      // No groups here: the tab is still the scenario's.
    }
  }

  /** The inspect overlay of a tab on or off. It fails with the browser's own message when it cannot. */
  async #indicate(entry: Entry, on: boolean): Promise<void> {
    if (on) {
      await this.#send(entry, 'DOM.enable', {});
      await this.#send(entry, 'Overlay.enable', {});
      await this.#send(entry, 'Overlay.setInspectMode', {
        mode: 'searchForNode',
        highlightConfig: HIGHLIGHT,
      });
      entry.indicating = true;
      return;
    }
    entry.indicating = false;
    if (!entry.attached) return;
    try {
      await this.#send(entry, 'Overlay.setInspectMode', { mode: 'none', highlightConfig: {} });
      await this.#send(entry, 'Overlay.disable', {});
    } catch {
      // The tab is gone or the debugger left: the overlay went with it.
    }
  }

  async #exists(tabId: number): Promise<boolean> {
    try {
      await this.#chrome.tabs.get(tabId);
      return true;
    } catch {
      return false;
    }
  }

  async #attach(entry: Entry): Promise<void> {
    if (entry.attached) return;
    const target = { tabId: entry.tabId };
    try {
      await this.#chrome.debugger.attach(target, DEBUGGER_VERSION);
    } catch (error) {
      const message = messageOf(error);
      if (/already attached/i.test(message) && (await this.#isOurs(target))) {
        // A service worker that woke up: the debugger stayed attached to it.
      } else if (/no tab with given id/i.test(message)) {
        throw new CommandFailure('tab_lost', clip(message, 500));
      } else {
        throw new CommandFailure('denied', clip(message, 500));
      }
    }
    entry.attached = true;
    try {
      // A tab in the background gets no focus: pages that wait for it would never run.
      await this.#chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', {
        enabled: true,
      });
    } catch {
      // Best effort.
    }
    if (entry.guard) await this.#send(entry, 'Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  }

  /** Whether this extension's debugger is the one attached (a command only works for its own). */
  async #isOurs(target: ChromeDebuggee): Promise<boolean> {
    try {
      await this.#chrome.debugger.sendCommand(target, 'Runtime.evaluate', { expression: '1' });
      return true;
    } catch {
      return false;
    }
  }

  async #detach(entry: Entry): Promise<void> {
    if (!entry.attached) return;
    entry.attached = false;
    entry.indicating = false;
    try {
      await this.#chrome.debugger.detach({ tabId: entry.tabId });
    } catch {
      // Already gone.
    }
  }

  async #send(entry: Entry, method: string, params: Record<string, unknown>): Promise<unknown> {
    try {
      return await this.#chrome.debugger.sendCommand({ tabId: entry.tabId }, method, params);
    } catch (error) {
      const failure = failureOf(error);
      if (failure.code === 'detached' || failure.code === 'tab_lost') {
        entry.attached = false;
        entry.indicating = false;
      }
      throw failure;
    }
  }

  async #info(scenarioId: string, entry: Entry): Promise<TabInfo> {
    try {
      const tab = await this.#chrome.tabs.get(entry.tabId);
      return {
        url: clip(tab.url ?? tab.pendingUrl ?? '', 4096),
        title: clip(tab.title ?? '', 500),
      };
    } catch (error) {
      this.#entries.delete(scenarioId);
      await this.#save();
      throw new CommandFailure('tab_lost', clip(messageOf(error), 500));
    }
  }

  async #release(tabId: number): Promise<void> {
    for (const [scenarioId, entry] of this.#entries) {
      if (entry.tabId !== tabId || entry.owned) continue;
      this.#entries.delete(scenarioId);
      await this.#detach(entry);
      this.#emit({ type: 'tab_closed', scenarioId });
    }
    await this.#save();
  }

  #scenarioOf(tabId: number | undefined): [string, Entry] | undefined {
    if (tabId === undefined) return undefined;
    for (const pair of this.#entries) if (pair[1].tabId === tabId) return pair;
    return undefined;
  }

  #onEvent(
    source: ChromeDebuggee,
    method: string,
    params: Record<string, unknown> | undefined,
  ): void {
    const found = this.#scenarioOf(source.tabId);
    if (found === undefined) return;
    const [scenarioId, entry] = found;
    if (method === 'Overlay.inspectNodeRequested') {
      // The Producer clicked in indicate mode: one pick, and the overlay goes away.
      const backendNodeId = params?.backendNodeId;
      if (!entry.indicating || typeof backendNodeId !== 'number') return;
      void this.#indicate(entry, false);
      this.#emit({
        type: 'event',
        scenarioId,
        method: 'OTheater.picked',
        params: { backendNodeId },
      });
      return;
    }
    if (!FORWARDED_EVENTS.has(method) || params === undefined) return;
    if (method === 'Page.screencastFrame') {
      this.#frame(source, scenarioId, params);
      return;
    }
    this.#emit({ type: 'event', scenarioId, method, params: withoutBodies(params) });
  }

  /** The frame limit the daemon told in `ready`; `undefined` (no field) goes back to the default. */
  setMaxFrame(chars: number | undefined): void {
    this.#maxFrame = chars ?? MAX_FRAME_CHARS;
  }

  /** A frame of the mirror: the JPEG, its size and the session id, or nothing when it is too big. */
  #frame(source: ChromeDebuggee, scenarioId: string, params: Record<string, unknown>): void {
    const { data, sessionId, metadata } = params;
    if (typeof sessionId !== 'number') return;
    if (typeof data !== 'string' || data.length > this.#maxFrame) {
      // The browser waits for an ack before the next frame: the extension gives it, since the daemon
      // never sees this one.
      void this.#chrome.debugger
        .sendCommand(source, 'Page.screencastFrameAck', { sessionId })
        .catch(() => undefined);
      this.#emit({ type: 'event', scenarioId, method: 'OTheater.frameDropped', params: {} });
      return;
    }
    const size = (typeof metadata === 'object' && metadata !== null ? metadata : {}) as Record<
      string,
      unknown
    >;
    this.#emit({
      type: 'event',
      scenarioId,
      method: 'Page.screencastFrame',
      params: {
        data,
        sessionId,
        metadata: { deviceWidth: size.deviceWidth, deviceHeight: size.deviceHeight },
      },
    });
  }

  #onDetach(source: ChromeDebuggee, reason: string): void {
    const found = this.#scenarioOf(source.tabId);
    // Our own `detach` cleared `attached` first: only a detach the browser or the Producer did is told.
    if (found?.[1].attached !== true) return;
    found[1].attached = false;
    found[1].indicating = false;
    this.#emit({ type: 'detached', scenarioId: found[0], reason: clip(reason, 64) });
  }

  async #onRemoved(tabId: number): Promise<void> {
    const found = this.#scenarioOf(tabId);
    if (found !== undefined) {
      this.#entries.delete(found[0]);
      this.#emit({ type: 'tab_closed', scenarioId: found[0] });
      await this.#save();
    }
    const shared = await this.#settings.shared();
    if (shared.includes(tabId)) {
      await this.#settings.saveShared(shared.filter((id) => id !== tabId));
    }
  }

  #onActivated(tabId: number): void {
    const found = this.#scenarioOf(tabId);
    if (found !== undefined) this.#emit({ type: 'touch', scenarioId: found[0] });
  }

  async #save(): Promise<void> {
    const out: Record<string, SavedTab> = {};
    for (const [scenarioId, entry] of this.#entries) {
      out[scenarioId] = { tabId: entry.tabId, owned: entry.owned, guard: entry.guard };
    }
    await this.#settings.saveTabs(out);
  }
}

/** A paused request without the body the page was sending: the guard judges the address, not the data. */
function withoutBodies(params: Record<string, unknown>): Record<string, unknown> {
  const request = params.request;
  if (typeof request !== 'object' || request === null) return params;
  const rest: Record<string, unknown> = { ...(request as Record<string, unknown>) };
  delete rest.postData;
  delete rest.postDataEntries;
  return { ...params, request: rest };
}
