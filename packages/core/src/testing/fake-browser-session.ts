// SPDX-License-Identifier: MPL-2.0
import { NotFound, PermissionDenied } from '../errors.js';
import type { AdapterImplements } from '../ports/adapter.js';
import type {
  BrowserElementInfo,
  BrowserInspect,
  BrowserInspectOptions,
  BrowserScreen,
  BrowserScreencast,
  BrowserScreenFrame,
  BrowserScreenInput,
  BrowserScreenOptions,
  BrowserScreenScope,
} from '../ports/browser-screen.js';
import {
  BROWSER_SESSION_PORT_VERSION,
  type BrowserCapabilities,
  type BrowserPageState,
  type BrowserRead,
  type BrowserReadOptions,
  type BrowserScope,
  type BrowserSession,
  type BrowserShot,
} from '../ports/browser-session.js';

/** What a made-up page holds: the text and the tree `read` returns. */
export interface FakePage {
  readonly title?: string;
  readonly text?: string;
  /** Lines with `[ref=eN]`; the fake accepts the refs it finds in it. */
  readonly tree?: string;
}

export type BrowserMethod =
  'open' | 'read' | 'screenshot' | 'click' | 'fill' | 'pressKey' | 'closeScenario' | 'close';

/** One call the fake received, for the assertions of a test. */
export interface BrowserCall {
  readonly method: BrowserMethod;
  readonly scenarioId: string;
  readonly args: readonly unknown[];
}

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * A browser in memory: no Chromium. Pages are made up with {@link addPage}; `open` asks the
 * guard of the scope for the URL, like a real adapter does, and a URL nobody made up opens as an
 * empty page. Every call is recorded in {@link calls}.
 */
export class FakeBrowserSession implements BrowserSession, BrowserScreen, BrowserInspect {
  readonly id = 'fake';
  readonly implements: AdapterImplements = {
    port: 'BrowserSession',
    range: `^${BROWSER_SESSION_PORT_VERSION}`,
  };

  readonly calls: BrowserCall[] = [];

  readonly #pages = new Map<string, FakePage>();
  readonly #current = new Map<string, { url: string; page: FakePage }>();
  #closed = false;

  /** Makes up the page `url` serves. */
  addPage(url: string, page: FakePage): void {
    this.#pages.set(url, page);
  }

  /** How many times `method` was called. */
  callCount(method: BrowserMethod): number {
    return this.calls.filter((call) => call.method === method).length;
  }

  get closed(): boolean {
    return this.#closed;
  }

  /** The input the screen received, in order (the assertions of a test). */
  readonly inputs: { readonly scenarioId: string; readonly input: BrowserScreenInput }[] = [];
  /** The options of every screencast started, in order. */
  readonly screencasts: { readonly scenarioId: string; readonly options: BrowserScreenOptions }[] =
    [];
  readonly #screens = new Map<string, Set<(frame: BrowserScreenFrame) => void | Promise<void>>>();

  /** How many screencasts of the scenario run now. */
  screenCount(scenarioId: string): number {
    return this.#screens.get(scenarioId)?.size ?? 0;
  }

  /**
   * Sends a frame to every screencast of the scenario, as the browser would paint one; resolves when
   * every `onFrame` has returned. `bytes` is the size of the made-up JPEG (default 8).
   */
  async paint(
    scenarioId: string,
    frame: { readonly width?: number; readonly height?: number; readonly bytes?: number } = {},
  ): Promise<void> {
    const full: BrowserScreenFrame = {
      mimeType: 'image/jpeg',
      data: new Uint8Array(frame.bytes ?? 8).fill(0xff),
      width: frame.width ?? 1280,
      height: frame.height ?? 720,
    };
    for (const onFrame of [...(this.#screens.get(scenarioId) ?? [])]) await onFrame(full);
  }

  startScreencast(
    scope: BrowserScreenScope,
    options: BrowserScreenOptions,
    onFrame: (frame: BrowserScreenFrame) => void | Promise<void>,
  ): Promise<BrowserScreencast> {
    if (!this.#current.has(scope.scenarioId)) {
      return Promise.reject(new NotFound('No page is open: use open first'));
    }
    this.screencasts.push({ scenarioId: scope.scenarioId, options });
    let set = this.#screens.get(scope.scenarioId);
    if (set === undefined) {
      set = new Set();
      this.#screens.set(scope.scenarioId, set);
    }
    set.add(onFrame);
    return Promise.resolve({
      stop: () => {
        this.#screens.get(scope.scenarioId)?.delete(onFrame);
        return Promise.resolve();
      },
    });
  }

  dispatchInput(scope: BrowserScreenScope, input: BrowserScreenInput): Promise<void> {
    if (!this.#current.has(scope.scenarioId)) {
      return Promise.reject(new NotFound('No page is open: use open first'));
    }
    this.inputs.push({ scenarioId: scope.scenarioId, input });
    return Promise.resolve();
  }

  /** The elements the made-up page holds, per scenario; `elementAt` finds the smallest box that has the point. */
  readonly #elements = new Map<string, BrowserElementInfo[]>();
  /** The points `elementAt` was asked about, in order, with the limits it got. */
  readonly inspected: {
    readonly scenarioId: string;
    readonly x: number;
    readonly y: number;
    readonly options: BrowserInspectOptions;
  }[] = [];

  /** Makes up the elements of the page of the scenario (replaces the earlier ones). */
  setElements(scenarioId: string, elements: readonly BrowserElementInfo[]): void {
    this.#elements.set(scenarioId, [...elements]);
  }

  elementAt(
    scope: BrowserScreenScope,
    point: { readonly x: number; readonly y: number },
    options: BrowserInspectOptions,
  ): Promise<BrowserElementInfo | undefined> {
    if (!this.#current.has(scope.scenarioId)) {
      return Promise.reject(new NotFound('No page is open: use open first'));
    }
    this.inspected.push({ scenarioId: scope.scenarioId, ...point, options });
    let found: BrowserElementInfo | undefined;
    for (const element of this.#elements.get(scope.scenarioId) ?? []) {
      const { x, y, width, height } = element.box;
      if (point.x < x || point.y < y || point.x > x + width || point.y > y + height) continue;
      if (found === undefined || width * height < found.box.width * found.box.height) {
        found = element;
      }
    }
    return Promise.resolve(found);
  }

  capabilities(): BrowserCapabilities {
    return { profiles: ['shared', 'per_scenario'], extension: false };
  }

  async open(scope: BrowserScope, url: string): Promise<BrowserPageState> {
    this.#record('open', scope, url);
    const verdict = await scope.guard({ url, navigation: true });
    if (!verdict.allow) throw new PermissionDenied(`Page refused: ${verdict.reason}`);
    const page = this.#pages.get(url) ?? {};
    this.#current.set(scope.scenarioId, { url, page });
    return stateOf(url, page);
  }

  read(scope: BrowserScope, options: BrowserReadOptions): Promise<BrowserRead> {
    this.#record('read', scope, options);
    try {
      const { url, page } = this.#need(scope);
      const text = page.text ?? '';
      const tree = page.tree ?? '';
      const max = options.maxChars;
      return Promise.resolve({
        ...stateOf(url, page),
        text: text.slice(0, max),
        tree: tree.slice(0, max),
        truncated: text.length > max || tree.length > max,
      });
    } catch (error) {
      return Promise.reject(asError(error));
    }
  }

  screenshot(scope: BrowserScope, ref?: string): Promise<BrowserShot> {
    this.#record('screenshot', scope, ref);
    try {
      const { url, page } = this.#need(scope);
      if (ref !== undefined) this.#needRef(page, ref);
      return Promise.resolve({
        ...stateOf(url, page),
        mimeType: 'image/png',
        data: PNG_SIGNATURE,
      });
    } catch (error) {
      return Promise.reject(asError(error));
    }
  }

  click(scope: BrowserScope, ref: string): Promise<BrowserPageState> {
    return this.#act('click', scope, ref);
  }

  fill(scope: BrowserScope, ref: string, value: string): Promise<BrowserPageState> {
    return this.#act('fill', scope, ref, value);
  }

  pressKey(scope: BrowserScope, key: string): Promise<BrowserPageState> {
    this.#record('pressKey', scope, key);
    try {
      const { url, page } = this.#need(scope);
      return Promise.resolve(stateOf(url, page));
    } catch (error) {
      return Promise.reject(asError(error));
    }
  }

  state(scenarioId: string): Promise<BrowserPageState | undefined> {
    const current = this.#current.get(scenarioId);
    return Promise.resolve(current === undefined ? undefined : stateOf(current.url, current.page));
  }

  closeScenario(scenarioId: string): Promise<void> {
    this.calls.push({ method: 'closeScenario', scenarioId, args: [] });
    this.#current.delete(scenarioId);
    this.#screens.delete(scenarioId);
    this.#elements.delete(scenarioId);
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.calls.push({ method: 'close', scenarioId: '', args: [] });
    this.#closed = true;
    this.#current.clear();
    this.#screens.clear();
    return Promise.resolve();
  }

  #act(
    method: 'click' | 'fill',
    scope: BrowserScope,
    ref: string,
    ...rest: unknown[]
  ): Promise<BrowserPageState> {
    this.#record(method, scope, ref, ...rest);
    try {
      const { url, page } = this.#need(scope);
      this.#needRef(page, ref);
      return Promise.resolve(stateOf(url, page));
    } catch (error) {
      return Promise.reject(asError(error));
    }
  }

  #record(method: BrowserMethod, scope: BrowserScope, ...args: unknown[]): void {
    this.calls.push({ method, scenarioId: scope.scenarioId, args });
  }

  #need(scope: BrowserScope): { url: string; page: FakePage } {
    const current = this.#current.get(scope.scenarioId);
    if (current === undefined) throw new NotFound('No page is open: use open first');
    return current;
  }

  #needRef(page: FakePage, ref: string): void {
    if (!(page.tree ?? '').includes(`[ref=${ref}]`)) {
      throw new NotFound(`Unknown ref ${ref}: read the page again`);
    }
  }
}

function stateOf(url: string, page: FakePage): BrowserPageState {
  return { url, title: page.title ?? '' };
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
