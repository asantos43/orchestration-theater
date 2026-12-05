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
  type BrowserElementInfo,
  type BrowserInspect,
  type BrowserInspectOptions,
  type BrowserScreen,
  type BrowserScreenFrame,
  type BrowserScreenInput,
  type BrowserScreenOptions,
  type BrowserScreenScope,
  type BrowserScreencast,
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
import { parseKey } from './keys.js';

export { parseKey } from './keys.js';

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
 * - The mirror of the tab (`BrowserScreen`, P17b): `Page.startScreencast` on the tab, a frame at a
 *   time (the browser sends the next one when it gets the ack, which goes after `onFrame` returned,
 *   like the Playwright adapter). A frame is checked (size, a JPEG, a plausible page size) before it
 *   is handed on. A mirror ends on its own (`ended`) when the tab is lost or the Producer presses
 *   "Parar". The Producer's input is CDP input events on the tab; the modifiers held between two
 *   keys are kept.
 * - Indicating an element (`BrowserInspect`, P17b), by a point of the mirror or by a pick the Producer
 *   made inside the browser (the extension's overlay, which sends the node id): in both cases the
 *   browser, not the page, says which node it is, and the page only describes it (`describeElement`,
 *   which runs on the node). That answer is untrusted: it is checked against a schema and cut, and the
 *   daemon asks the browser itself (`DOM.describeNode`) whether the node is a password, one-time
 *   code or card field, so a page that lies about it still never gives the value of one (a field
 *   that cannot be checked is taken as secret).
 * - [N] Not here: the pages a click opens in another tab (the tab of the scenario stays the one it was).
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
/**
 * The hard ceiling of the characters of base64 a frame of the mirror may have, whatever
 * `browser.extension.max_frame` says (a message of the link is cut at 1 MiB).
 */
const MAX_FRAME_CHARS = 1_000_000;
/** The largest page, in CSS pixels, a frame may say it shows. */
const MAX_PAGE_SIZE = 16_384;
const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;
/** The object group of the objects of an indicated element (the agent's calls use `otheater`). */
const PICK_GROUP = 'otheater-pick';
const MOUSE_BUTTONS = { left: 1, right: 2, middle: 4 } as const;
const MODIFIER_NAMES = ['Alt', 'Control', 'Meta', 'Shift'] as const;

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
const LocationSchema = z.looseObject({ backendNodeId: z.int().min(0) });
const DescribedNodeSchema = z.looseObject({
  node: z.looseObject({
    nodeName: z.string().max(64),
    attributes: z.array(z.string().max(2048)).max(1024).optional(),
  }),
});
/** What the page says about an element: checked field by field, because the page wrote it. */
const ElementAnswerSchema = z.looseObject({
  selector: z.string().min(1).max(4096),
  selectorKind: z.string().max(16),
  tag: z.string().min(1).max(64),
  role: z.string().max(256).optional(),
  name: z.string().max(4096).optional(),
  text: z.string(),
  html: z.string(),
  box: z.looseObject({
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
  }),
  sensitive: z.boolean(),
});
/** One frame of the mirror, as the extension forwards it. */
const FrameSchema = z.looseObject({
  data: z.string().min(1).max(MAX_FRAME_CHARS),
  sessionId: z.int().min(0),
  metadata: z.looseObject({
    deviceWidth: z.number().positive().max(MAX_PAGE_SIZE),
    deviceHeight: z.number().positive().max(MAX_PAGE_SIZE),
  }),
});
const PickedSchema = z.looseObject({ backendNodeId: z.int().min(0) });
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
  /** The modifier keys the Producer holds down on the mirror, by name. */
  held: Set<string>;
}

/** The mirror of one tab: where its frames go and how it ends. */
interface Cast {
  readonly onFrame: (frame: BrowserScreenFrame) => void | Promise<void>;
  live: boolean;
  /** Frames are handed on one after the other, in the order they came. */
  chain: Promise<void>;
  readonly end: () => void;
  readonly ended: Promise<void>;
  /** A bad frame or a dropped one was said (once for each mirror). */
  readonly said: { invalid: boolean; dropped: boolean };
}

export interface ExtensionBrowserSessionOptions {
  readonly hub: ExtensionHub;
  /** The configuration of now: `browser.tabs` is read at each `ensure_tab`. */
  readonly browser: () => Pick<BrowserConfig, 'tabs' | 'indicate'>;
  readonly logger: Logger;
  /**
   * The function the page runs on an element to describe it (`describeElementInPage` of the Playwright
   * adapter, handed in by `compose.ts`: this module does not import adapters). It must be
   * self-contained: it is sent as source. Without it the adapter cannot indicate an element.
   */
  readonly describeElement?: ((...args: never[]) => unknown) | undefined;
  /** Called with the element the Producer picked in the browser (indicate mode of the extension). */
  readonly onPick?: ((scenarioId: string, element: BrowserElementInfo) => void) | undefined;
}

type FailureKind = 'element' | 'navigation' | 'other';

export class ExtensionBrowserSession implements BrowserSession, BrowserScreen, BrowserInspect {
  readonly id = 'extension';
  readonly implements: AdapterImplements = {
    port: 'BrowserSession',
    range: `^${BROWSER_SESSION_PORT_VERSION}`,
  };

  readonly #options: ExtensionBrowserSessionOptions;
  readonly #states = new Map<string, ScenarioState>();
  readonly #casts = new Map<string, Cast>();

  constructor(options: ExtensionBrowserSessionOptions) {
    this.#options = options;
    options.hub.onEvent((scenarioId, method, params) => {
      switch (method) {
        case 'Fetch.requestPaused':
          void this.#judge(scenarioId, params);
          return;
        case 'Page.screencastFrame':
          this.#frame(scenarioId, params);
          return;
        case 'OTheater.frameDropped':
          this.#dropped(scenarioId);
          return;
        case 'OTheater.picked':
          void this.#picked(scenarioId, params);
          return;
      }
    });
    options.hub.onTabLost((scenarioId) => {
      const state = this.#states.get(scenarioId);
      this.#endCast(scenarioId);
      if (state === undefined) return;
      state.ensured = false;
      state.refs = new Map();
      state.held.clear();
    });
    options.hub.onStop((scenarioIds) => {
      for (const scenarioId of scenarioIds) this.#endCast(scenarioId);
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
    this.#endCast(scenarioId);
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

  /** The tab of the scenario exists on the extension's side (the router sends the mirror here). */
  holds(scenarioId: string): boolean {
    return this.#states.get(scenarioId)?.ensured === true;
  }

  // ---- the mirror of the tab (BrowserScreen) ----

  async startScreencast(
    scope: BrowserScreenScope,
    options: BrowserScreenOptions,
    onFrame: (frame: BrowserScreenFrame) => void | Promise<void>,
  ): Promise<BrowserScreencast> {
    const id = scope.scenarioId;
    this.#tabOf(id);
    this.#endCast(id);
    let end = (): void => undefined;
    const ended = new Promise<void>((resolve) => {
      end = resolve;
    });
    const cast: Cast = {
      onFrame,
      live: true,
      chain: Promise.resolve(),
      end,
      ended,
      said: { invalid: false, dropped: false },
    };
    this.#casts.set(id, cast);
    try {
      await this.#cdp(
        id,
        'Page.startScreencast',
        {
          format: 'jpeg',
          quality: options.quality,
          maxWidth: options.maxWidth,
          maxHeight: options.maxHeight,
          everyNthFrame: options.everyNthFrame,
        },
        Loose,
        'other',
      );
    } catch (error) {
      if (this.#casts.get(id) === cast) this.#casts.delete(id);
      cast.live = false;
      throw error;
    }
    return {
      ended,
      stop: async () => {
        if (!cast.live) return;
        cast.live = false;
        if (this.#casts.get(id) === cast) this.#casts.delete(id);
        await this.#cdpQuiet(id, 'Page.stopScreencast', {});
      },
    };
  }

  async dispatchInput(scope: BrowserScreenScope, input: BrowserScreenInput): Promise<void> {
    const id = scope.scenarioId;
    const state = this.#tabOf(id);
    switch (input.kind) {
      case 'mouse': {
        const x = finite(input.x);
        const y = finite(input.y);
        const button = input.button ?? 'left';
        const modifiers = heldModifiers(state);
        const mouse = async (params: Record<string, unknown>): Promise<void> => {
          await this.#cdp(
            id,
            'Input.dispatchMouseEvent',
            { x, y, modifiers, ...params },
            Loose,
            'other',
          );
        };
        switch (input.action) {
          case 'move':
            await mouse({ type: 'mouseMoved' });
            return;
          case 'down':
            await mouse({ type: 'mouseMoved' });
            await mouse({
              type: 'mousePressed',
              button,
              buttons: MOUSE_BUTTONS[button],
              clickCount: input.clickCount ?? 1,
            });
            return;
          case 'up':
            await mouse({ type: 'mouseMoved' });
            await mouse({
              type: 'mouseReleased',
              button,
              buttons: 0,
              clickCount: input.clickCount ?? 1,
            });
            return;
          case 'wheel':
            await mouse({
              type: 'mouseWheel',
              deltaX: finite(input.deltaX ?? 0),
              deltaY: finite(input.deltaY ?? 0),
            });
            return;
        }
        return;
      }
      case 'key': {
        const modifier = MODIFIER_NAMES.find((name) => name === input.key);
        const held = MODIFIER_NAMES.filter((name) => state.held.has(name));
        const stroke = parseKey(
          modifier === undefined && held.length > 0 ? `${held.join('+')}+${input.key}` : input.key,
        );
        const base = {
          key: stroke.key,
          code: stroke.code,
          windowsVirtualKeyCode: stroke.keyCode,
          nativeVirtualKeyCode: stroke.keyCode,
          modifiers: stroke.modifiers,
        };
        if (input.action === 'down') {
          if (modifier !== undefined) state.held.add(modifier);
          await this.#cdp(
            id,
            'Input.dispatchKeyEvent',
            {
              type: stroke.text === undefined ? 'rawKeyDown' : 'keyDown',
              ...base,
              ...(stroke.text === undefined ? {} : { text: stroke.text }),
            },
            Loose,
            'other',
          );
        } else {
          if (modifier !== undefined) state.held.delete(modifier);
          await this.#cdp(id, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base }, Loose, 'other');
        }
        return;
      }
      case 'text':
        await this.#cdp(id, 'Input.insertText', { text: input.text }, Loose, 'other');
        return;
    }
  }

  /** The mirror of a scenario ends because the browser lost it (not because the owner stopped it). */
  #endCast(scenarioId: string): void {
    const cast = this.#casts.get(scenarioId);
    if (cast === undefined) return;
    this.#casts.delete(scenarioId);
    cast.live = false;
    cast.end();
  }

  /** One frame of the tab. It is checked, handed on, and only then acknowledged (the backpressure). */
  #frame(scenarioId: string, params: Record<string, unknown>): void {
    const cast = this.#casts.get(scenarioId);
    if (cast?.live !== true) {
      // A frame nobody asked for (a mirror that was stopped): the browser is told to stop sending.
      void this.#cdpQuiet(scenarioId, 'Page.stopScreencast', {});
      return;
    }
    const sessionId = typeof params.sessionId === 'number' ? params.sessionId : undefined;
    const ack = (): Promise<void> =>
      sessionId === undefined
        ? Promise.resolve()
        : this.#cdpQuiet(scenarioId, 'Page.screencastFrameAck', { sessionId });
    const parsed = FrameSchema.safeParse(params);
    if (parsed.success && parsed.data.data.length > this.#options.hub.maxFrameChars) {
      // `browser.extension.max_frame` (N438): a frame above the key is dropped, as the extension does.
      this.#dropped(scenarioId);
      void ack();
      return;
    }
    const data = parsed.success ? Buffer.from(parsed.data.data, 'base64') : undefined;
    if (
      !parsed.success ||
      data === undefined ||
      data.length === 0 ||
      !JPEG_MAGIC.every((byte, index) => data[index] === byte)
    ) {
      if (!cast.said.invalid) {
        cast.said.invalid = true;
        this.#options.hub.reportDegraded(scenarioId, 'invalid_response', 'screencast');
      }
      void ack();
      return;
    }
    const { deviceWidth, deviceHeight } = parsed.data.metadata;
    const frame: BrowserScreenFrame = {
      mimeType: 'image/jpeg',
      data: new Uint8Array(data),
      width: Math.max(1, Math.round(deviceWidth)),
      height: Math.max(1, Math.round(deviceHeight)),
    };
    cast.chain = cast.chain.then(async () => {
      if (!cast.live) return;
      try {
        await cast.onFrame(frame);
      } catch {
        // A consumer that fails loses the frame; the mirror goes on.
      } finally {
        await ack();
      }
    });
  }

  /** The extension dropped a frame that did not fit a message of the link (and acknowledged it). */
  #dropped(scenarioId: string): void {
    const cast = this.#casts.get(scenarioId);
    if (cast === undefined || cast.said.dropped) return;
    cast.said.dropped = true;
    this.#options.hub.reportDegraded(scenarioId, 'frame_too_big', 'screencast');
  }

  // ---- indicating an element (BrowserInspect) ----

  async elementAt(
    scope: BrowserScreenScope,
    point: { readonly x: number; readonly y: number },
    options: BrowserInspectOptions,
  ): Promise<BrowserElementInfo | undefined> {
    const id = scope.scenarioId;
    this.#tabOf(id);
    await this.#cdp(id, 'DOM.enable', {}, Loose, 'other');
    let hit: z.infer<typeof LocationSchema>;
    try {
      hit = await this.#options.hub.request(
        id,
        'DOM.getNodeForLocation',
        (requestId) => ({
          type: 'cdp',
          id: requestId,
          scenarioId: id,
          method: 'DOM.getNodeForLocation',
          params: {
            x: Math.round(finite(point.x)),
            y: Math.round(finite(point.y)),
            includeUserAgentShadowDOM: false,
          },
        }),
        LocationSchema,
      );
    } catch (error) {
      // "No node found at the location": a point outside the page is no element, not a failure.
      if (error instanceof ExtensionCommandError) return undefined;
      throw error;
    }
    return this.#describe(id, hit.backendNodeId, {
      maxText: options.maxTextChars,
      maxHtml: options.maxHtmlChars,
    });
  }

  /** The Producer clicked an element in the tab in indicate mode: the browser said which node. */
  async #picked(scenarioId: string, params: Record<string, unknown>): Promise<void> {
    const onPick = this.#options.onPick;
    const parsed = PickedSchema.safeParse(params);
    if (onPick === undefined || !parsed.success || this.#states.get(scenarioId)?.ensured !== true) {
      return;
    }
    try {
      const { indicate } = this.#options.browser();
      const element = await this.#describe(scenarioId, parsed.data.backendNodeId, {
        maxText: indicate.max_text_chars,
        maxHtml: indicate.max_html_chars,
      });
      if (element !== undefined) onPick(scenarioId, element);
    } catch (error) {
      this.#options.logger.warn(
        { err: error, scenarioId },
        'a pick in the browser was not handled',
      );
    }
  }

  /**
   * What the page says about a node the browser named. The page's answer is checked against a schema
   * and cut at the limits; whether the node is a field of a secret is asked of the browser, not the page.
   */
  async #describe(
    scenarioId: string,
    backendNodeId: number,
    limits: { readonly maxText: number; readonly maxHtml: number },
  ): Promise<BrowserElementInfo | undefined> {
    const describe = this.#options.describeElement;
    if (describe === undefined) {
      throw new AdapterUnavailable(
        'The browser extension adapter has no way to describe an element.',
      );
    }
    const functionDeclaration = `function(limits) { const describe = ${describe.toString()}; return describe({ element: this, limits }); }`;
    const secret = this.#secretField(scenarioId, backendNodeId);
    const answer = await this.#onNode(
      scenarioId,
      backendNodeId,
      (objectId) =>
        this.#cdp(
          scenarioId,
          'Runtime.callFunctionOn',
          {
            objectId,
            functionDeclaration,
            arguments: [{ value: limits }],
            returnByValue: true,
            silent: true,
          },
          EvaluateSchema,
          'element',
        ),
      PICK_GROUP,
    );
    const isSecret = await secret;
    if (answer.exceptionDetails !== undefined || answer.result.value === null) return undefined;
    const parsed = ElementAnswerSchema.safeParse(answer.result.value);
    if (!parsed.success) {
      this.#options.logger.warn(
        { scenarioId },
        'the page answered an element lookup with nonsense',
      );
      return undefined;
    }
    const found = parsed.data;
    const sensitive = found.sensitive || isSecret;
    return {
      selector: found.selector,
      selectorKind:
        found.selectorKind === 'role' || found.selectorKind === 'testid'
          ? found.selectorKind
          : 'css',
      tag: found.tag,
      ...(found.role === undefined ? {} : { role: found.role }),
      ...(found.name === undefined ? {} : { name: found.name }),
      text: sensitive ? '' : found.text.slice(0, limits.maxText),
      html: sensitive ? '' : found.html.slice(0, limits.maxHtml),
      box: found.box,
      sensitive,
    };
  }

  /**
   * Whether the browser itself says the node is a field of a secret (a password, a one-time code or
   * a card). A node the browser cannot describe is taken as one.
   */
  async #secretField(scenarioId: string, backendNodeId: number): Promise<boolean> {
    try {
      const described = await this.#cdp(
        scenarioId,
        'DOM.describeNode',
        { backendNodeId },
        DescribedNodeSchema,
        'element',
      );
      return isSecretField(described.node.nodeName, described.node.attributes ?? []);
    } catch {
      return true;
    }
  }

  /** The state of a scenario whose tab exists, or `NotFound` (a mirror of a page that is not there). */
  #tabOf(scenarioId: string): ScenarioState {
    const state = this.#states.get(scenarioId);
    if (state?.ensured !== true) {
      throw new NotFound('No page is open for this scenario: call browser_open first.');
    }
    return state;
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
        held: new Set(),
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

  /** A command whose failure does not matter (an ack, a stop): it never rejects. */
  async #cdpQuiet(
    scenarioId: string,
    method: string,
    params: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.#options.hub.request(
        scenarioId,
        method,
        (id) => ({ type: 'cdp', id, scenarioId, method, params }),
        Loose,
      );
    } catch {
      // The tab or the link is gone: there is nothing left to acknowledge.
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
    group = 'otheater',
  ): Promise<T> {
    const resolved = await this.#cdp(
      scenarioId,
      'DOM.resolveNode',
      { backendNodeId, objectGroup: group },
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
        { objectGroup: group },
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

/** A finite number for the browser: `0` for anything else (a NaN would be refused by the protocol). */
function finite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

/** The modifier bits of the keys the Producer holds on the mirror. */
function heldModifiers(state: ScenarioState): number {
  const bits: Readonly<Record<string, number>> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
  let modifiers = 0;
  for (const name of state.held) modifiers |= bits[name] ?? 0;
  return modifiers;
}

/** Whether a field is one whose value never leaves the browser: password, one-time code, card. */
export function isSecretField(nodeName: string, attributes: readonly string[]): boolean {
  const tag = nodeName.toLowerCase();
  if (tag !== 'input' && tag !== 'textarea') return false;
  const named = new Map<string, string>();
  for (let index = 0; index + 1 < attributes.length; index += 2) {
    named.set((attributes[index] ?? '').toLowerCase(), attributes[index + 1] ?? '');
  }
  const type = (named.get('type') ?? '').toLowerCase();
  const autocomplete = (named.get('autocomplete') ?? '').toLowerCase();
  return (
    type === 'password' ||
    autocomplete.includes('password') ||
    autocomplete.includes('one-time-code') ||
    autocomplete.startsWith('cc-')
  );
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
