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

/** A running screencast: `stop` ends it (idempotent, never rejects). */
export interface BrowserScreencast {
  stop(): Promise<void>;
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
