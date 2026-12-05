// SPDX-License-Identifier: MPL-2.0
import {
  AdapterUnavailable,
  BROWSER_SESSION_PORT_VERSION,
  InvalidInput,
  NotFound,
  PermissionDenied,
  Transient,
  type AdapterImplements,
  type BrowserCapabilities,
  type BrowserGuard,
  type BrowserPageState,
  type BrowserRead,
  type BrowserReadOptions,
  type BrowserScope,
  type BrowserSession,
  type BrowserShot,
} from '@otheater/core';
import {
  ExtensionClosedTabSchema,
  ExtensionEnsuredTabSchema,
  ExtensionTabInfoResultSchema,
} from '@otheater/protocol';
import { z } from 'zod';
import type { BrowserConfig } from '../../config.js';
import type { Logger } from '../../logger.js';
import { ExtensionCommandError, cleanText } from './errors.js';
import type { ExtensionHub } from './hub.js';

/**
 * The `BrowserSession` over the browser extension of the Producer (architecture 5.19; plan of Phase
 * 12, P17 part a). [proposta] The same port as the Playwright adapter, but the browser is the
 * Producer's: every call is a CDP command relayed by the extension (`chrome.debugger`) to the tab of
 * the scenario, a tab in a group named after the scenario (`browser.tabs`).
 *
 * - The extension and the page are untrusted data: every answer is checked against a schema, and the
 *   tree, the text and the names are cleaned and cut before they reach the agent.
 * - The guard: `ensure_tab` asks the extension to hold every request of the tab (`Fetch.enable`) and
 *   forward it; this adapter judges each with the guard of the scenario and answers with a
 *   `Fetch.continueRequest` or a `Fetch.failRequest`. It fails closed: no guard, a guard that throws
 *   or an answer that does not fit is a refusal, and `file:` is never let through.
 * - A `ref` is the number of an element of the accessibility tree of the last `read` (the
 *   `backendNodeId` of the DOM node), valid until the next `read`; the extension never sees it.
 * - Nothing here reads a cookie, and the value of a field is never in the tree.
 * - [N] Not here (P17b): the indicate mode on the page, the mirror of the tab (`BrowserScreen`), and
 *   the pages a click opens in another tab (the tab of the scenario stays the one it was).
 */

const MAX_NODES = 5000;
const MAX_DEPTH = 40;
const MAX_NAME_CHARS = 200;
const NAVIGATION_SETTLE_MS = 5000;
const POLL_MS = 100;
const SETTLE_MS = 150;
/** The most bytes of a screenshot the adapter hands on. */
const MAX_SHOT_BYTES = 12 * 1024 * 1024;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47] as const;
const REF_PATTERN = /^[a-z0-9]+$/;

const Loose = z.looseObject({});

const EvaluateSchema = z.looseObject({
  result: z.looseObject({ type: z.string(), value: z.unknown().optional() }),
  exceptionDetails: z.unknown().optional(),
});
const NavigateSchema = z.looseObject({ errorText: z.string().max(500).optional() });
const ScreenshotSchema = z.looseObject({ data: z.string().max(MAX_SHOT_BYTES * 2) });
const BoxSchema = z.looseObject({
  model: z.looseObject({ content: z.array(z.number()).length(8) }),
});
const ResolvedSchema = z.looseObject({
  object: z.looseObject({ objectId: z.string().min(1).max(256).optional() }),
});
const AxValue = z.looseObject({ value: z.unknown().optional() });
const AxNodeSchema = z.looseObject({
  nodeId: z.string().max(64),
  ignored: z.boolean().optional(),
  role: AxValue.optional(),
  name: AxValue.optional(),
  properties: z.array(z.looseObject({ name: z.string(), value: AxValue })).optional(),
  childIds: z.array(z.string().max(64)).optional(),
  parentId: z.string().max(64).optional(),
  backendDOMNodeId: z.int().optional(),
});
const AxTreeSchema = z.looseObject({ nodes: z.array(AxNodeSchema).max(100_000) });
type AxNode = z.infer<typeof AxNodeSchema>;

/** What the extension forwards of a request the tab is about to make (`Fetch.requestPaused`). */
const PausedSchema = z.looseObject({
  requestId: z.string().min(1).max(256),
  request: z.looseObject({ url: z.string().max(65_536) }),
  resourceType: z.string().max(64).optional(),
});

/** Roles a `ref` is given to: what an agent clicks, fills or reads by name. */
const REF_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'checkbox',
  'radio',
  'switch',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'option',
  'slider',
  'spinbutton',
  'listbox',
  'treeitem',
  'heading',
  'img',
]);
/** Roles the tree leaves out and whose children it shows in their place. */
const FLAT_ROLES = new Set([
  'none',
  'presentation',
  'generic',
  'InlineTextBox',
  'LineBreak',
  'StaticText',
]);
const PROPERTY_FLAGS = new Set([
  'checked',
  'disabled',
  'expanded',
  'selected',
  'pressed',
  'required',
]);
const EDITABLE_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton', 'slider']);

interface ScenarioState {
  guard: BrowserGuard;
  /** `ref` to `backendNodeId`, of the last `read`. */
  refs: Map<string, number>;
  /** The tab exists on the extension's side (`ensure_tab` was answered). */
  ensured: boolean;
  /** Why the guard refused the last navigation, for the error of the call that was refused. */
  lastRefusal: string | undefined;
  chain: Promise<unknown>;
}

export interface ExtensionBrowserSessionOptions {
  readonly hub: ExtensionHub;
  /** The configuration of now: `browser.tabs` is read at each `ensure_tab`. */
  readonly browser: () => Pick<BrowserConfig, 'tabs'>;
  readonly logger: Logger;
}

type FailureKind = 'element' | 'navigation' | 'other';

export class ExtensionBrowserSession implements BrowserSession {
  readonly id = 'extension';
  readonly implements: AdapterImplements = {
    port: 'BrowserSession',
    range: `^${BROWSER_SESSION_PORT_VERSION}`,
  };

  readonly #options: ExtensionBrowserSessionOptions;
  readonly #states = new Map<string, ScenarioState>();

  constructor(options: ExtensionBrowserSessionOptions) {
    this.#options = options;
    options.hub.onEvent((scenarioId, method, params) => {
      if (method === 'Fetch.requestPaused') void this.#judge(scenarioId, params);
    });
    options.hub.onTabLost((scenarioId) => {
      const state = this.#states.get(scenarioId);
      if (state === undefined) return;
      state.ensured = false;
      state.refs = new Map();
    });
  }

  capabilities(): BrowserCapabilities {
    return { profiles: ['extension'], extension: true };
  }

  async open(scope: BrowserScope, url: string): Promise<BrowserPageState> {
    const target = parseNavigable(url);
    const state = this.#stateFor(scope);
    return this.#serial(state, async () => {
      state.guard = scope.guard;
      state.lastRefusal = undefined;
      await this.#ensure(scope.scenarioId, state);
      state.refs = new Map();
      const navigated = await this.#cdp(
        scope.scenarioId,
        'Page.navigate',
        { url: target },
        NavigateSchema,
        'navigation',
      );
      if (navigated.errorText !== undefined) {
        // The guard refused it (see `#judge`), or the page could not be reached.
        const refusal = this.#states.get(scope.scenarioId)?.lastRefusal;
        if (refusal !== undefined) throw new PermissionDenied(refusal);
        throw new Transient(`The page did not load: ${cleanText(navigated.errorText)}`);
      }
      await this.#loaded(scope.scenarioId);
      return this.#stateOf(scope.scenarioId);
    });
  }

  async read(scope: BrowserScope, options: BrowserReadOptions): Promise<BrowserRead> {
    return this.#act(scope, async (state) => {
      const id = scope.scenarioId;
      const backendNodeId = options.ref === undefined ? undefined : this.#node(state, options.ref);
      const rawText =
        backendNodeId === undefined
          ? await this.#evaluateString(
              id,
              'document.body ? document.body.innerText : ""',
              'element',
            )
          : await this.#onNode(id, backendNodeId, (objectId) =>
              this.#callString(
                id,
                objectId,
                'function() { return this.innerText ?? this.textContent ?? ""; }',
              ),
            );
      await this.#cdp(id, 'Accessibility.enable', {}, Loose, 'other');
      const ax = await this.#cdp(id, 'Accessibility.getFullAXTree', {}, AxTreeSchema, 'other');
      const rendered = renderTree(
        ax.nodes,
        backendNodeId,
        options.ref === undefined ? undefined : state.refs,
      );
      if (options.ref === undefined) state.refs = rendered.refs;
      const max = options.maxChars;
      const text = cleanText(rawText, Number.MAX_SAFE_INTEGER);
      return {
        ...(await this.#stateOf(id)),
        text: text.slice(0, max),
        tree: rendered.tree.slice(0, max),
        truncated: text.length > max || rendered.tree.length > max || rendered.truncated,
      };
    });
  }

  async screenshot(scope: BrowserScope, ref?: string): Promise<BrowserShot> {
    return this.#act(scope, async (state) => {
      const id = scope.scenarioId;
      let clip: Record<string, number> | undefined;
      if (ref !== undefined) {
        const box = await this.#box(id, this.#node(state, ref));
        clip = { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 };
      }
      const shot = await this.#cdp(
        id,
        'Page.captureScreenshot',
        { format: 'png', ...(clip === undefined ? {} : { clip }) },
        ScreenshotSchema,
        'other',
      );
      const data = Buffer.from(shot.data, 'base64');
      if (data.length > MAX_SHOT_BYTES) {
        throw new AdapterUnavailable('The screenshot is larger than the adapter hands on.');
      }
      if (!PNG_MAGIC.every((byte, index) => data[index] === byte)) {
        throw new AdapterUnavailable('The browser extension did not answer with a PNG image.');
      }
      return {
        ...(await this.#stateOf(id)),
        mimeType: 'image/png' as const,
        data: new Uint8Array(data),
      };
    });
  }

  async click(scope: BrowserScope, ref: string): Promise<BrowserPageState> {
    return this.#act(scope, async (state) => {
      const id = scope.scenarioId;
      const box = await this.#box(id, this.#node(state, ref));
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await this.#cdp(id, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, Loose, 'other');
      const press = { x, y, button: 'left', clickCount: 1 };
      await this.#cdp(
        id,
        'Input.dispatchMouseEvent',
        { type: 'mousePressed', buttons: 1, ...press },
        Loose,
        'other',
      );
      await this.#cdp(
        id,
        'Input.dispatchMouseEvent',
        { type: 'mouseReleased', buttons: 0, ...press },
        Loose,
        'other',
      );
      return this.#settle(id);
    });
  }

  async fill(scope: BrowserScope, ref: string, value: string): Promise<BrowserPageState> {
    return this.#act(scope, async (state) => {
      const id = scope.scenarioId;
      const backendNodeId = this.#node(state, ref);
      await this.#cdp(id, 'DOM.scrollIntoViewIfNeeded', { backendNodeId }, Loose, 'element');
      const prepared = await this.#onNode(id, backendNodeId, (objectId) =>
        this.#callString(
          id,
          objectId,
          `function() {
            if (this instanceof HTMLInputElement && this.type.toLowerCase() === 'file') return 'file';
            this.focus();
            if (typeof this.select === 'function') this.select();
            else if (this.isContentEditable) document.execCommand('selectAll');
            return 'ok';
          }`,
        ),
      );
      if (prepared === 'file') {
        throw new InvalidInput('A file field cannot be filled: it takes a file, not text.');
      }
      if (value === '') await this.#pressKey(id, 'Delete');
      else await this.#cdp(id, 'Input.insertText', { text: value }, Loose, 'other');
      return this.#settle(id);
    });
  }

  async pressKey(scope: BrowserScope, key: string): Promise<BrowserPageState> {
    return this.#act(scope, async () => {
      await this.#pressKey(scope.scenarioId, key);
      return this.#settle(scope.scenarioId);
    });
  }

  async state(scenarioId: string): Promise<BrowserPageState | undefined> {
    if (this.#options.hub.usableCount === 0) return undefined;
    try {
      const info = await this.#options.hub.request(
        scenarioId,
        'tab_info',
        (id) => ({ type: 'tab_info', id, scenarioId }),
        ExtensionTabInfoResultSchema,
      );
      return info ?? undefined;
    } catch (error) {
      this.#options.logger.warn(
        { err: error, scenarioId },
        'the tab of a scenario could not be asked',
      );
      return undefined;
    }
  }

  async closeScenario(scenarioId: string): Promise<void> {
    const state = this.#states.get(scenarioId);
    this.#states.delete(scenarioId);
    if (state?.ensured === true && this.#options.hub.usableCount > 0) {
      try {
        await this.#options.hub.request(
          scenarioId,
          'close_tab',
          (id) => ({ type: 'close_tab', id, scenarioId }),
          ExtensionClosedTabSchema,
        );
      } catch (error) {
        this.#options.logger.warn(
          { err: error, scenarioId },
          'the tab of a scenario was not closed',
        );
      }
    }
    this.#options.hub.forgetScenario(scenarioId);
  }

  async close(): Promise<void> {
    for (const scenarioId of [...this.#states.keys()]) {
      await this.closeScenario(scenarioId).catch(() => undefined);
    }
  }

  // ---- the guard ----

  /**
   * One request of the tab (`Fetch.requestPaused`): the guard of the scenario judges it and the
   * request goes on or fails. It never throws; a request that cannot be answered stays held, which
   * the extension ends when it detaches.
   */
  async #judge(scenarioId: string, params: Record<string, unknown>): Promise<void> {
    const parsed = PausedSchema.safeParse(params);
    if (!parsed.success) {
      this.#options.logger.warn({ scenarioId }, 'a paused request did not fit the contract');
      return;
    }
    const { requestId, request } = parsed.data;
    const state = this.#states.get(scenarioId);
    let allow = false;
    try {
      if (state !== undefined && !/^file:/i.test(request.url)) {
        const verdict = await state.guard({
          url: request.url,
          navigation: parsed.data.resourceType === 'Document',
        });
        if (verdict.allow) allow = true;
        else state.lastRefusal = verdict.reason;
      } else if (state !== undefined) {
        state.lastRefusal = 'file: URLs are never opened by the browser adapter.';
      }
    } catch (error) {
      // A guard that throws is a refusal.
      this.#options.logger.warn({ err: error, scenarioId }, 'the browser guard failed');
    }
    try {
      await this.#options.hub.request(
        scenarioId,
        allow ? 'Fetch.continueRequest' : 'Fetch.failRequest',
        (id) => ({
          type: 'cdp',
          id,
          scenarioId,
          method: allow ? 'Fetch.continueRequest' : 'Fetch.failRequest',
          params: allow ? { requestId } : { requestId, errorReason: 'BlockedByClient' },
        }),
        Loose,
      );
    } catch (error) {
      this.#options.logger.warn({ err: error, scenarioId }, 'a paused request was not answered');
    }
  }

  // ---- steps ----

  #stateFor(scope: BrowserScope): ScenarioState {
    let state = this.#states.get(scope.scenarioId);
    if (state === undefined) {
      state = {
        guard: scope.guard,
        refs: new Map(),
        ensured: false,
        lastRefusal: undefined,
        chain: Promise.resolve(),
      };
      this.#states.set(scope.scenarioId, state);
    }
    return state;
  }

  /** A call of a scenario runs after the one before it; it refreshes the guard of the scenario. */
  async #act<T>(scope: BrowserScope, run: (state: ScenarioState) => Promise<T>): Promise<T> {
    const state = this.#stateFor(scope);
    return this.#serial(state, () => {
      state.guard = scope.guard;
      return run(state);
    });
  }

  #serial<T>(state: ScenarioState, run: () => Promise<T>): Promise<T> {
    const next = state.chain.then(run, run);
    state.chain = next.catch(() => undefined);
    return next;
  }

  async #ensure(scenarioId: string, state: ScenarioState): Promise<void> {
    await this.#options.hub.request(
      scenarioId,
      'ensure_tab',
      (id) => ({
        type: 'ensure_tab',
        id,
        scenarioId,
        tabs: this.#options.browser().tabs,
        guard: true,
      }),
      ExtensionEnsuredTabSchema,
    );
    state.ensured = true;
  }

  async #cdp<T>(
    scenarioId: string,
    method: string,
    params: Record<string, unknown>,
    schema: z.ZodType<T>,
    kind: FailureKind,
  ): Promise<T> {
    try {
      return await this.#options.hub.request(
        scenarioId,
        method,
        (id) => ({ type: 'cdp', id, scenarioId, method, params }),
        schema,
      );
    } catch (error) {
      if (error instanceof ExtensionCommandError) throw failureOf(kind, method, error);
      throw error;
    }
  }

  async #stateOf(scenarioId: string): Promise<BrowserPageState> {
    const info = await this.#options.hub.request(
      scenarioId,
      'tab_info',
      (id) => ({ type: 'tab_info', id, scenarioId }),
      ExtensionTabInfoResultSchema,
    );
    if (info === null)
      throw new NotFound('No page is open for this scenario: call browser_open first.');
    return info;
  }

  async #settle(scenarioId: string): Promise<BrowserPageState> {
    await sleep(SETTLE_MS);
    return this.#stateOf(scenarioId);
  }

  /** Waits for the page to load: `complete`, or `interactive` once `NAVIGATION_SETTLE_MS` passed. */
  async #loaded(scenarioId: string): Promise<void> {
    const started = Date.now();
    for (;;) {
      let readyState: string;
      try {
        readyState = await this.#evaluateString(scenarioId, 'document.readyState', 'navigation');
      } catch (error) {
        // The page is in the middle of a navigation; look again.
        if (!(error instanceof Transient) || Date.now() - started > NAVIGATION_SETTLE_MS)
          throw error;
        await sleep(POLL_MS);
        continue;
      }
      if (readyState === 'complete') return;
      if (readyState === 'interactive' && Date.now() - started >= NAVIGATION_SETTLE_MS) return;
      if (Date.now() - started >= NAVIGATION_SETTLE_MS * 3) {
        throw new Transient('The page did not finish loading in time.');
      }
      await sleep(POLL_MS);
    }
  }

  async #evaluateString(
    scenarioId: string,
    expression: string,
    kind: FailureKind,
  ): Promise<string> {
    const answer = await this.#cdp(
      scenarioId,
      'Runtime.evaluate',
      { expression, returnByValue: true },
      EvaluateSchema,
      kind,
    );
    return stringOf(answer);
  }

  async #callString(
    scenarioId: string,
    objectId: string,
    functionDeclaration: string,
  ): Promise<string> {
    const answer = await this.#cdp(
      scenarioId,
      'Runtime.callFunctionOn',
      { objectId, functionDeclaration, returnByValue: true },
      EvaluateSchema,
      'element',
    );
    return stringOf(answer);
  }

  /** Runs `use` on the object of a node; the object goes back to the browser after. */
  async #onNode<T>(
    scenarioId: string,
    backendNodeId: number,
    use: (objectId: string) => Promise<T>,
  ): Promise<T> {
    const resolved = await this.#cdp(
      scenarioId,
      'DOM.resolveNode',
      { backendNodeId, objectGroup: 'otheater' },
      ResolvedSchema,
      'element',
    );
    const objectId = resolved.object.objectId;
    if (objectId === undefined) {
      throw new NotFound('The element is not on the page (any more): read the page again.');
    }
    try {
      return await use(objectId);
    } finally {
      await this.#cdp(
        scenarioId,
        'Runtime.releaseObjectGroup',
        { objectGroup: 'otheater' },
        Loose,
        'other',
      ).catch(() => undefined);
    }
  }

  /** The box of an element, scrolled into view: the corners of its content, as a rectangle. */
  async #box(
    scenarioId: string,
    backendNodeId: number,
  ): Promise<{ x: number; y: number; width: number; height: number }> {
    await this.#cdp(scenarioId, 'DOM.scrollIntoViewIfNeeded', { backendNodeId }, Loose, 'element');
    const answer = await this.#cdp(
      scenarioId,
      'DOM.getBoxModel',
      { backendNodeId },
      BoxSchema,
      'element',
    );
    const quad = answer.model.content;
    const xs = [quad[0], quad[2], quad[4], quad[6]].map((n) => n ?? 0);
    const ys = [quad[1], quad[3], quad[5], quad[7]].map((n) => n ?? 0);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    const width = Math.max(...xs) - x;
    const height = Math.max(...ys) - y;
    if (!(width > 0) || !(height > 0) || ![x, y, width, height].every(Number.isFinite)) {
      throw new NotFound('The element has no visible box: read the page again.');
    }
    return { x, y, width, height };
  }

  #node(state: ScenarioState, ref: string): number {
    if (!REF_PATTERN.test(ref)) {
      throw new InvalidInput(`"${ref}" is not a ref: use one from the last browser_read.`);
    }
    const node = state.refs.get(ref);
    if (node === undefined) {
      throw new NotFound(`The ref "${ref}" is not on the page (any more): read the page again.`);
    }
    return node;
  }

  async #pressKey(scenarioId: string, key: string): Promise<void> {
    const stroke = parseKey(key);
    const base = {
      key: stroke.key,
      code: stroke.code,
      windowsVirtualKeyCode: stroke.keyCode,
      nativeVirtualKeyCode: stroke.keyCode,
      modifiers: stroke.modifiers,
    };
    await this.#cdp(
      scenarioId,
      'Input.dispatchKeyEvent',
      {
        type: stroke.text === undefined ? 'rawKeyDown' : 'keyDown',
        ...base,
        ...(stroke.text === undefined ? {} : { text: stroke.text }),
      },
      Loose,
      'other',
    );
    await this.#cdp(
      scenarioId,
      'Input.dispatchKeyEvent',
      { type: 'keyUp', ...base },
      Loose,
      'other',
    );
  }
}

// ---- keys ----

interface Stroke {
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
  readonly modifiers: number;
  readonly text?: string;
}

const SHIFT = 8;
const MODIFIER_BITS: Readonly<Record<string, number>> = {
  Alt: 1,
  Control: 2,
  Meta: 4,
  Shift: SHIFT,
};
const MODIFIER_CODES: Readonly<Record<string, number>> = {
  Alt: 18,
  Control: 17,
  Meta: 91,
  Shift: 16,
};
const NAMED_KEYS: Readonly<Record<string, { code: string; keyCode: number; text?: string }>> = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { code: 'Tab', keyCode: 9 },
  Escape: { code: 'Escape', keyCode: 27 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  Insert: { code: 'Insert', keyCode: 45 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 },
  Space: { code: 'Space', keyCode: 32, text: ' ' },
  ...Object.fromEntries(
    Array.from({ length: 12 }, (_, index) => [
      `F${String(index + 1)}`,
      { code: `F${String(index + 1)}`, keyCode: 112 + index },
    ]),
  ),
};

/** `Control+Shift+a`, `Enter`, `a`: the modifiers, then one key. Unknown names are `InvalidInput`. */
export function parseKey(spec: string): Stroke {
  const parts = spec.split('+');
  const last = parts.pop();
  if (last === undefined || last === '') {
    // `+` alone is the key "+".
    if (spec === '+') return characterStroke('+', 0);
    throw new InvalidInput(`"${spec}" is not a key name the browser knows.`);
  }
  let modifiers = 0;
  for (const part of parts) {
    const bit = MODIFIER_BITS[part];
    if (bit === undefined) throw new InvalidInput(`"${spec}" is not a key name the browser knows.`);
    modifiers |= bit;
  }
  const modifier = MODIFIER_BITS[last];
  if (modifier !== undefined) {
    return {
      key: last,
      code: `${last}Left`,
      keyCode: MODIFIER_CODES[last] ?? 0,
      modifiers: modifiers | modifier,
    };
  }
  const named = NAMED_KEYS[last];
  if (named !== undefined) {
    const typed = (modifiers & ~SHIFT) === 0;
    return {
      key: last === 'Space' ? ' ' : last,
      code: named.code,
      keyCode: named.keyCode,
      modifiers,
      ...(named.text !== undefined && typed ? { text: named.text } : {}),
    };
  }
  if (Array.from(last).length === 1) return characterStroke(last, modifiers);
  throw new InvalidInput(`"${spec}" is not a key name the browser knows.`);
}

function characterStroke(character: string, modifiers: number): Stroke {
  const shift = (modifiers & SHIFT) !== 0;
  const typed = (modifiers & (1 | 2 | 4)) === 0;
  const key = shift ? character.toUpperCase() : character;
  const upper = character.toUpperCase();
  let code = '';
  let keyCode = key.charCodeAt(0);
  if (/^[a-z]$/i.test(character)) {
    code = `Key${upper}`;
    keyCode = upper.charCodeAt(0);
  } else if (/^[0-9]$/.test(character)) {
    code = `Digit${character}`;
  }
  return { key, code, keyCode, modifiers, ...(typed ? { text: key } : {}) };
}

// ---- helpers ----

/** Only `http` and `https` are opened by `open`; `file:` is the daemon's to serve (never here). */
function parseNavigable(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (cause) {
    throw new InvalidInput(`"${url}" is not an absolute URL.`, { cause });
  }
  if (parsed.protocol === 'file:') {
    throw new PermissionDenied(
      'file: URLs are never opened by the browser adapter; the daemon serves files on its own origin.',
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new PermissionDenied(`Only http and https pages are opened (got "${parsed.protocol}").`);
  }
  return parsed.href;
}

function stringOf(answer: z.infer<typeof EvaluateSchema>): string {
  if (answer.exceptionDetails !== undefined) {
    throw new Transient('The page raised an error while it was read.');
  }
  const value = answer.result.value;
  return typeof value === 'string' ? value : '';
}

/** A refusal of the browser as the error of the port that fits the call. */
function failureOf(kind: FailureKind, method: string, error: ExtensionCommandError): Error {
  switch (kind) {
    case 'element':
      return new NotFound(
        `The element is not on the page (any more): read the page again. (${error.detail})`,
      );
    case 'navigation':
      return new Transient(`The page did not answer: ${error.detail}`);
    default:
      return new AdapterUnavailable(`The browser refused ${method}: ${error.detail}`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---- the tree ----

function textOf(value: z.infer<typeof AxValue> | undefined): string {
  const inner = value?.value;
  return typeof inner === 'string' || typeof inner === 'number' ? String(inner) : '';
}

interface Rendered {
  readonly tree: string;
  readonly refs: Map<string, number>;
  readonly truncated: boolean;
}

/**
 * The accessibility tree as `- role "name" [ref=eN]` lines. The name is data the page writes: it is
 * cleaned, cut and quoted (JSON), so a name cannot end its quote and write an attribute of its own.
 * The value of a field is never printed. `only` renders the subtree of one node (a `read` of a
 * `ref`), and then `known` gives the refs the page already has, which are kept.
 */
export function renderTree(
  nodes: readonly AxNode[],
  only: number | undefined,
  known: ReadonlyMap<string, number> | undefined,
): Rendered {
  const byId = new Map<string, AxNode>();
  for (const node of nodes) byId.set(node.nodeId, node);
  const refs = new Map<string, number>();
  const refOfNode = new Map<number, string>();
  if (known !== undefined) {
    for (const [ref, node] of known) {
      refs.set(ref, node);
      refOfNode.set(node, ref);
    }
  }
  const lines: string[] = [];
  let count = 0;
  let truncated = false;
  let next = 1;

  const visit = (node: AxNode, depth: number): void => {
    if (count >= MAX_NODES || depth > MAX_DEPTH) {
      truncated = true;
      return;
    }
    const role = textOf(node.role);
    const printed = node.ignored !== true && role !== '' && !FLAT_ROLES.has(role);
    let childDepth = depth;
    if (printed) {
      count += 1;
      childDepth = depth + 1;
      lines.push(`${'  '.repeat(depth)}- ${describe(node, role)}`);
    }
    for (const childId of node.childIds ?? []) {
      const child = byId.get(childId);
      if (child !== undefined) visit(child, childDepth);
    }
  };

  const describe = (node: AxNode, role: string): string => {
    const name = cleanText(textOf(node.name), MAX_NAME_CHARS);
    const display = role === 'RootWebArea' ? 'document' : role.replace(/[^A-Za-z0-9_-]/g, '');
    let line = display;
    if (name !== '') line += ` ${JSON.stringify(name)}`;
    for (const property of node.properties ?? []) {
      const value = property.value.value;
      if (PROPERTY_FLAGS.has(property.name)) {
        if (value === true || value === 'true') line += ` [${property.name}]`;
        else if (value === 'mixed') line += ` [${property.name}=mixed]`;
      } else if (property.name === 'level' && typeof value === 'number') {
        line += ` [level=${String(Math.trunc(value))}]`;
      }
    }
    const backend = node.backendDOMNodeId;
    if (backend !== undefined && (REF_ROLES.has(role) || EDITABLE_ROLES.has(role))) {
      let ref = refOfNode.get(backend);
      if (ref === undefined && known === undefined) {
        ref = `e${String(next)}`;
        next += 1;
        refs.set(ref, backend);
        refOfNode.set(backend, ref);
      }
      if (ref !== undefined) line += ` [ref=${ref}]`;
    }
    return line;
  };

  const roots =
    only === undefined
      ? nodes.filter((node) => node.parentId === undefined).slice(0, 1)
      : nodes.filter((node) => node.backendDOMNodeId === only).slice(0, 1);
  for (const root of roots) visit(root, 0);
  return { tree: lines.join('\n'), refs, truncated };
}
