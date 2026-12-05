// SPDX-License-Identifier: MPL-2.0
import type { LinkDeps, SocketLike } from './link.js';

/**
 * Fakes for the tests of the extension (Phase 12, P17 part a): a `chrome` with the narrow surface the
 * extension uses, a WebSocket, a fetch and a clock. Nothing here is a real browser; what a real one
 * does is in the [N] of docs/32.
 */

type Listener = (...args: never[]) => unknown;

/** What a CDP method answers in the fake: a fixed object, or a function of the call. */
type Responder = (params: unknown, tabId: number) => unknown;

export class FakeEvent<L extends Listener> {
  readonly listeners: L[] = [];
  addListener(listener: L): void {
    this.listeners.push(listener);
  }
  removeListener(listener: L): void {
    const index = this.listeners.indexOf(listener);
    if (index >= 0) this.listeners.splice(index, 1);
  }
  fire(...args: Parameters<L>): void {
    for (const listener of [...this.listeners]) {
      (listener as unknown as (...rest: unknown[]) => unknown)(...args);
    }
  }
}

export interface DebuggerCall {
  readonly tabId: number | undefined;
  readonly method: string;
  readonly params: unknown;
}

export class FakeChrome {
  readonly storage = new Map<string, unknown>();
  readonly tabs = new Map<number, { id: number; url: string; title: string; groupId: number }>();
  readonly groups = new Map<number, { title?: string; color?: string; tabIds: number[] }>();
  readonly attached = new Set<number>();
  readonly calls: DebuggerCall[] = [];
  readonly alarms: string[] = [];
  readonly badges: string[] = [];
  /** What `sendCommand` answers per method; a function answers per call. */
  readonly responses = new Map<string, Responder | object>();
  /** When set, `debugger.attach` rejects with it. */
  attachError: string | undefined;
  /** When true, the browser has no tab groups. */
  noGroups = false;
  activeTabId: number | undefined;
  #nextTab = 100;
  #nextGroup = 500;

  readonly onMessage = new FakeEvent<
    (
      message: unknown,
      sender: unknown,
      sendResponse: (response?: unknown) => void,
    ) => boolean | undefined
  >();
  readonly onTabRemoved = new FakeEvent<(tabId: number) => void>();
  readonly onTabActivated = new FakeEvent<(info: { tabId: number }) => void>();
  readonly onDebuggerEvent = new FakeEvent<
    (source: ChromeDebuggee, method: string, params?: Record<string, unknown>) => void
  >();
  readonly onDebuggerDetach = new FakeEvent<(source: ChromeDebuggee, reason: string) => void>();
  readonly onCommand = new FakeEvent<(command: string) => void>();
  readonly onAlarm = new FakeEvent<(alarm: { name: string }) => void>();

  readonly api: ChromeApi = {
    runtime: {
      getManifest: () => ({ version: '0.1.0' }),
      sendMessage: () => Promise.resolve(undefined),
      onMessage: this.onMessage,
      onStartup: new FakeEvent<() => void>(),
      onInstalled: new FakeEvent<() => void>(),
    },
    storage: {
      local: {
        get: (keys) => {
          const list = typeof keys === 'string' ? [keys] : [...keys];
          const out: Record<string, unknown> = {};
          for (const key of list) if (this.storage.has(key)) out[key] = this.storage.get(key);
          return Promise.resolve(out);
        },
        set: (items) => {
          for (const [key, value] of Object.entries(items)) this.storage.set(key, value);
          return Promise.resolve();
        },
        remove: (keys) => {
          for (const key of typeof keys === 'string' ? [keys] : keys) this.storage.delete(key);
          return Promise.resolve();
        },
      },
    },
    tabs: {
      create: (properties) => {
        const id = this.#nextTab++;
        this.tabs.set(id, { id, url: properties.url ?? '', title: '', groupId: -1 });
        return Promise.resolve({ id, url: properties.url ?? '' });
      },
      get: (tabId) => {
        const tab = this.tabs.get(tabId);
        if (tab === undefined)
          return Promise.reject(new Error(`No tab with id: ${String(tabId)}.`));
        return Promise.resolve({ ...tab });
      },
      query: () => {
        const tab = this.activeTabId === undefined ? undefined : this.tabs.get(this.activeTabId);
        return Promise.resolve(tab === undefined ? [] : [{ ...tab }]);
      },
      remove: (tabId) => {
        if (!this.tabs.delete(tabId)) {
          return Promise.reject(new Error(`No tab with id: ${String(tabId)}.`));
        }
        this.attached.delete(tabId);
        this.onTabRemoved.fire(tabId);
        return Promise.resolve();
      },
      group: (options) => {
        if (this.noGroups) return Promise.reject(new Error('tabs.group is not available'));
        const tabIds = typeof options.tabIds === 'number' ? [options.tabIds] : options.tabIds;
        const groupId = this.#nextGroup++;
        this.groups.set(groupId, { tabIds });
        for (const tabId of tabIds) {
          const tab = this.tabs.get(tabId);
          if (tab !== undefined) tab.groupId = groupId;
        }
        return Promise.resolve(groupId);
      },
      onRemoved: this.onTabRemoved,
      onActivated: this.onTabActivated,
    },
    tabGroups: {
      update: (groupId, properties) => {
        const group = this.groups.get(groupId);
        if (group === undefined) return Promise.reject(new Error('No group'));
        if (properties.title !== undefined) group.title = properties.title;
        if (properties.color !== undefined) group.color = properties.color;
        return Promise.resolve(group);
      },
    },
    debugger: {
      attach: (target, version) => {
        this.calls.push({ tabId: target.tabId, method: `attach:${version}`, params: undefined });
        if (this.attachError !== undefined) return Promise.reject(new Error(this.attachError));
        const tabId = target.tabId;
        if (tabId === undefined || !this.tabs.has(tabId)) {
          return Promise.reject(new Error(`No tab with given id ${String(tabId)}.`));
        }
        this.attached.add(tabId);
        return Promise.resolve();
      },
      detach: (target) => {
        this.calls.push({ tabId: target.tabId, method: 'detach', params: undefined });
        if (target.tabId !== undefined) this.attached.delete(target.tabId);
        return Promise.resolve();
      },
      sendCommand: (target, method, params) => {
        this.calls.push({ tabId: target.tabId, method, params });
        const tabId = target.tabId;
        if (tabId === undefined || !this.attached.has(tabId)) {
          return Promise.reject(
            new Error('Debugger is not attached to the tab with id: ' + String(tabId)),
          );
        }
        const answer = this.responses.get(method);
        if (typeof answer === 'function') {
          return Promise.resolve((answer as (p: unknown, t: number) => unknown)(params, tabId));
        }
        return Promise.resolve(answer ?? {});
      },
      onEvent: this.onDebuggerEvent,
      onDetach: this.onDebuggerDetach,
    },
    commands: { onCommand: this.onCommand },
    alarms: {
      create: (name) => {
        this.alarms.push(name);
        return Promise.resolve();
      },
      onAlarm: this.onAlarm,
    },
    action: {
      setBadgeText: (details) => {
        this.badges.push(details.text);
        return Promise.resolve();
      },
    },
  };

  /** A tab of the Producer's own, as the browser would have one. */
  addTab(url = 'https://example.test/', title = 'Example'): number {
    const id = this.#nextTab++;
    this.tabs.set(id, { id, url, title, groupId: -1 });
    return id;
  }

  /** The names of the CDP methods sent, in order, for one tab or all. */
  methods(tabId?: number): string[] {
    return this.calls
      .filter((call) => tabId === undefined || call.tabId === tabId)
      .map((call) => call.method);
  }

  /** The debugger left the tab on its own (the Producer closed the infobar). */
  detachFromOutside(tabId: number, reason = 'canceled_by_user'): void {
    this.attached.delete(tabId);
    this.onDebuggerDetach.fire({ tabId }, reason);
  }
}

export class FakeSocket implements SocketLike {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: ((event: { readonly code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly sent: string[] = [];
  closed: { code: number | undefined; reason: string | undefined } | undefined;

  constructor(readonly url: string) {}

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
    this.readyState = 3;
  }

  /** The handshake finished. */
  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  /** The daemon sent a frame. */
  receive(frame: unknown): void {
    this.onmessage?.({ data: typeof frame === 'string' ? frame : JSON.stringify(frame) });
  }

  /** The daemon (or the network) ended it. */
  serverClose(code = 1006): void {
    this.readyState = 3;
    this.onclose?.({ code });
  }

  /** The frames the extension sent, parsed. */
  frames(): Record<string, unknown>[] {
    return this.sent.map((text) => JSON.parse(text) as Record<string, unknown>);
  }
}

interface FetchCall {
  readonly url: string;
  readonly init: { method: string; headers: Record<string, string>; body?: string };
}

/** `bodyOf` makes the body from the request (the answer to a challenge depends on its nonce). */
type Reply =
  { status: number; body?: unknown; bodyOf?: (init: FetchCall['init']) => unknown } | Error;

export class FakeClock {
  now = 0;
  readonly timers: { at: number; callback: () => void; handle: number }[] = [];
  #next = 1;

  setTimeout = (callback: () => void, ms: number): unknown => {
    const handle = this.#next++;
    this.timers.push({ at: this.now + ms, callback, handle });
    return handle;
  };

  clearTimeout = (handle: unknown): void => {
    const index = this.timers.findIndex((timer) => timer.handle === handle);
    if (index >= 0) this.timers.splice(index, 1);
  };

  /** The delays of the timers waiting, in order of when they fire. */
  pending(): number[] {
    return this.timers.map((timer) => timer.at - this.now).sort((a, b) => a - b);
  }

  /** Fires the next timer and moves the clock to it. */
  fireNext(): boolean {
    this.timers.sort((a, b) => a.at - b.at);
    const timer = this.timers.shift();
    if (timer === undefined) return false;
    this.now = timer.at;
    timer.callback();
    return true;
  }
}

/** The `LinkDeps` of a test: replies queued per call, sockets made on demand, a clock and a fixed random. */
export class FakeNetwork {
  readonly clock = new FakeClock();
  readonly fetchCalls: FetchCall[] = [];
  readonly sockets: FakeSocket[] = [];
  readonly replies: Reply[] = [];
  randomValue = 0;

  readonly deps: LinkDeps = {
    fetch: (url, init) => {
      this.fetchCalls.push({ url, init });
      const reply = this.replies.shift() ?? { status: 500 };
      if (reply instanceof Error) return Promise.reject(reply);
      return Promise.resolve({
        status: reply.status,
        ok: reply.status >= 200 && reply.status < 300,
        json: () => Promise.resolve(reply.bodyOf === undefined ? reply.body : reply.bodyOf(init)),
      });
    },
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      this.sockets.push(socket);
      return socket;
    },
    setTimeout: this.clock.setTimeout,
    clearTimeout: this.clock.clearTimeout,
    random: () => this.randomValue,
  };

  get lastSocket(): FakeSocket {
    const socket = this.sockets.at(-1);
    if (socket === undefined) throw new Error('No socket was made');
    return socket;
  }
}

/** Lets the promises that are ready run (the code under test awaits a few microtasks in a row). */
export async function flush(times = 20): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
}
