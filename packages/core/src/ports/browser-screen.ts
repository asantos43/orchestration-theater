// SPDX-License-Identifier: MPL-2.0

/**
 * One frame of the screen of the scenario's page (architecture 5.19; plan of Phase 12, P16). JPEG
 * from the CDP screencast of the page. [proposta] The shape.
 */
export interface BrowserScreenFrame {
  readonly mimeType: 'image/jpeg';
  readonly data: Uint8Array;
  /** The size of the page in CSS pixels: the space the coordinates of {@link BrowserScreenInput} are in. */
  readonly width: number;
  readonly height: number;
}

/** What the screencast asks of the browser; the daemon reads it from `browser.screen.*`. */
export interface BrowserScreenOptions {
  /** JPEG quality, 1 to 100. */
  readonly quality: number;
  /** One frame of every N the browser paints, 1 or more. */
  readonly everyNthFrame: number;
  /** The frame is scaled down to fit, never up; CSS pixels. */
  readonly maxWidth: number;
  readonly maxHeight: number;
}

/**
 * What the Producer does on the screen, in the coordinates of the frame (CSS pixels of the page).
 * `key` is a `KeyboardEvent.key` (`a`, `Enter`, `ArrowLeft`); `text` inserts text as a paste does.
 */
export type BrowserScreenInput =
  | {
      readonly kind: 'mouse';
      readonly action: 'move' | 'down' | 'up' | 'wheel';
      readonly x: number;
      readonly y: number;
      readonly button?: 'left' | 'middle' | 'right';
      readonly clickCount?: number;
      readonly deltaX?: number;
      readonly deltaY?: number;
    }
  | { readonly kind: 'key'; readonly action: 'down' | 'up'; readonly key: string }
  | { readonly kind: 'text'; readonly text: string };

/**
 * A running screencast: `stop` ends it (idempotent, never rejects). `ended` is optional: it resolves
 * when the adapter lost the screencast on its own (the extension's tab was closed, the Producer pressed
 * "Parar"), so the owner can start another one; an adapter whose screencast cannot end alone (the
 * Playwright one, which follows the page) leaves it out. It never rejects, and it does not resolve for
 * a `stop`. (Phase 12, P17 part b) [proposta]
 */
export interface BrowserScreencast {
  stop(): Promise<void>;
  readonly ended?: Promise<void>;
}

/** The scenario whose page the screen shows. The rule of the page is the one the last call set. */
export interface BrowserScreenScope {
  readonly scenarioId: string;
}

/**
 * The screen of the page (Phase 12, P16): an OPTIONAL half of the `BrowserSession` port, found with
 * {@link isBrowserScreen}, so an adapter with no screen (the extension, one day) stays a valid
 * `BrowserSession`. [proposta]
 *
 * - `startScreencast` rejects with `NotFound` when the scenario has no page. `onFrame` is called
 *   once per frame, in order; the next frame is not asked for until it returns (a promise it
 *   returns is awaited), which is the backpressure. A page that is replaced (a popup becomes the
 *   page of the scenario) keeps the same screencast.
 * - `dispatchInput` sends the input to the page of the scenario, under the rule of the page like
 *   any request it makes. `NotFound` when there is no page; `InvalidInput` for a key Chromium does
 *   not know.
 */
export interface BrowserScreen {
  startScreencast(
    scope: BrowserScreenScope,
    options: BrowserScreenOptions,
    onFrame: (frame: BrowserScreenFrame) => void | Promise<void>,
  ): Promise<BrowserScreencast>;
  dispatchInput(scope: BrowserScreenScope, input: BrowserScreenInput): Promise<void>;
}

/** Whether `session` also has the screen. */
export function isBrowserScreen<T extends object>(session: T): session is T & BrowserScreen {
  const candidate = session as Partial<BrowserScreen>;
  return (
    typeof candidate.startScreencast === 'function' && typeof candidate.dispatchInput === 'function'
  );
}

/** How the selector of an indicated element was built, the most stable first (architecture 5.19). */
export type BrowserSelectorKind = 'role' | 'testid' | 'css';

/** The box of an element on the page, in CSS pixels of the frame (the space of {@link BrowserScreenInput}). */
export interface BrowserElementBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * What the page says about the element at a point (Phase 12, P16 part 2). [proposta] The shape. The
 * page is hostile until proven otherwise: the daemon cuts and validates every field.
 *
 * `sensitive` is true for a field whose value must not leave the browser (a password): `text` and
 * `html` are then empty and the value never appears.
 */
export interface BrowserElementInfo {
  /** The stable selector: role plus accessible name first, then `data-testid`, then CSS. */
  readonly selector: string;
  readonly selectorKind: BrowserSelectorKind;
  readonly tag: string;
  readonly role?: string;
  /** The accessible name (or label) of the element. */
  readonly name?: string;
  /** The visible text, cut. */
  readonly text: string;
  /** The HTML of the element, cut and without the value of a field. */
  readonly html: string;
  readonly box: BrowserElementBox;
  readonly sensitive: boolean;
}

/** Limits the adapter cuts the text and the HTML at; the daemon reads them from `browser.indicate.*`. */
export interface BrowserInspectOptions {
  readonly maxTextChars: number;
  readonly maxHtmlChars: number;
}

/**
 * Indicating an element on the screen (Phase 12, P16 part 2): an OPTIONAL half of the
 * `BrowserSession` port, found with {@link isBrowserInspect}. [proposta]
 *
 * `elementAt` resolves the element under the point of the frame (CSS pixels) without clicking it:
 * it does not reach the page as input. `undefined` when there is no element there (a point outside
 * the page). `NotFound` when the scenario has no page.
 */
export interface BrowserInspect {
  elementAt(
    scope: BrowserScreenScope,
    point: { readonly x: number; readonly y: number },
    options: BrowserInspectOptions,
  ): Promise<BrowserElementInfo | undefined>;
}

/** Whether `session` can also indicate an element. */
export function isBrowserInspect<T extends object>(session: T): session is T & BrowserInspect {
  return typeof (session as Partial<BrowserInspect>).elementAt === 'function';
}
