// SPDX-License-Identifier: MPL-2.0
import type {
  BrowserElement,
  BrowserScreenMode,
  BrowserScreenPage,
  BrowserServerMessage,
} from '@otheater/protocol';

/**
 * What the Browser tab (P16 of docs/32) keeps of the socket: the page, who holds it, the last frame.
 * Pure functions, so the tab and its tests share one reading of the frames of the daemon.
 */

export interface ScreenFrame {
  readonly seq: number;
  readonly width: number;
  readonly height: number;
  /** `data:image/jpeg;base64,...`, ready for an `<img>`. */
  readonly src: string;
}

export interface ScreenModel {
  /** `undefined` until the first `state`. */
  readonly mode: BrowserScreenMode | undefined;
  readonly control: 'agent' | 'producer';
  readonly page: BrowserScreenPage | null;
  /** Whether the adapter of the daemon can show the screen at all. */
  readonly available: boolean;
  /** The daemon is sending frames. */
  readonly started: boolean;
  readonly frame: ScreenFrame | undefined;
  /** The message of the last frame of the client the daemon refused; cleared by the next news. */
  readonly error: string | undefined;
  /** The last hover answer of the "Indicar" mode (`inspect` with `pick: false`); `undefined` before the first. */
  readonly hover: ElementAnswer | undefined;
  /** The last frame of the client that failed was an `inspect`: the mode cannot go on (it is off, or there is no page). */
  readonly inspectFailed: boolean;
}

/** What `element` said: `ref` is the one of the `inspect` it answers. */
export interface ElementAnswer {
  readonly ref: number;
  readonly pick: boolean;
  readonly element: BrowserElement | null;
  readonly page: BrowserScreenPage;
}

export const INITIAL_SCREEN: ScreenModel = {
  mode: undefined,
  control: 'agent',
  page: null,
  available: true,
  started: false,
  frame: undefined,
  error: undefined,
  hover: undefined,
  inspectFailed: false,
};

export function reduceScreen(model: ScreenModel, message: BrowserServerMessage): ScreenModel {
  switch (message.type) {
    case 'state':
      return {
        ...model,
        mode: message.mode,
        control: message.control,
        page: message.page,
        available: message.available,
        // A page that went away leaves no picture behind.
        frame: message.page === null ? undefined : model.frame,
        hover: message.page === null ? undefined : model.hover,
        error: undefined,
        inspectFailed: false,
      };
    case 'started':
      return { ...model, started: true, error: undefined };
    case 'stopped':
      return { ...model, started: false };
    case 'frame':
      return {
        ...model,
        frame: {
          seq: message.seq,
          width: message.width,
          height: message.height,
          src: `data:${message.mimeType};base64,${message.data}`,
        },
      };
    case 'page':
      return {
        ...model,
        page: message.page,
        frame: message.page === null ? undefined : model.frame,
        // The element under the pointer belonged to the page that was there.
        hover: undefined,
        error: undefined,
      };
    case 'control':
      return { ...model, control: message.holder, error: undefined };
    case 'element':
      // A pick is the business of the tab (it makes an indication), not of the picture.
      if (message.pick) return model;
      return {
        ...model,
        hover: {
          ref: message.ref,
          pick: false,
          element: message.element,
          page: message.page,
        },
        inspectFailed: false,
      };
    case 'error':
      return {
        ...model,
        error: message.error.message,
        inspectFailed: message.request === 'inspect',
      };
  }
}

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Where a pointer is in the page, from where it is on the picture: the picture is drawn at any size,
 * the coordinates of the daemon are the pixels of the frame. `undefined` when the box has no area.
 */
export function pagePoint(
  pointer: { readonly clientX: number; readonly clientY: number },
  box: Box,
  frame: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number } | undefined {
  if (box.width <= 0 || box.height <= 0) return undefined;
  const x = ((pointer.clientX - box.left) / box.width) * frame.width;
  const y = ((pointer.clientY - box.top) / box.height) * frame.height;
  const clamp = (value: number, max: number): number =>
    Math.round(Math.min(Math.max(value, 0), max));
  return { x: clamp(x, frame.width), y: clamp(y, frame.height) };
}

export function buttonName(button: number): 'left' | 'middle' | 'right' {
  if (button === 1) return 'middle';
  if (button === 2) return 'right';
  return 'left';
}

/**
 * The key to send for a `KeyboardEvent.key`, or `undefined` for the ones that are not a key (an IME
 * in the middle of a composition, a dead key). [proposta] The name goes as the browser gives it.
 */
export function keyToSend(key: string): string | undefined {
  if (key === '' || key.length > 32) return undefined;
  if (key === 'Process' || key === 'Dead' || key === 'Unidentified') return undefined;
  return key;
}

/** What the address bar sends: a word with no scheme is taken as `https`. [proposta] */
export function addressToOpen(typed: string): string | undefined {
  const text = typed.trim();
  if (text === '') return undefined;
  return /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
}

/** `mouse move` is the busiest frame the client sends: one in `minGapMs` goes out. */
export function moveGate(minGapMs: number): (now: number) => boolean {
  let last = Number.NEGATIVE_INFINITY;
  return (now) => {
    if (now - last < minGapMs) return false;
    last = now;
    return true;
  };
}

/** The longest silence between two hover `inspect` frames of the "Indicar" mode, in milliseconds. [proposta] */
export const INSPECT_GAP_MS = 120;

/** Where the highlight of an element is, in pixels of the view that holds the picture. */
export interface HighlightBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The box of an element (CSS pixels of the frame) as drawn over the picture: `picture` and `view`
 * are the boxes the browser laid out (`getBoundingClientRect`), so the highlight follows the picture
 * at any size. `undefined` when the picture has no area.
 */
export function highlightBox(
  element: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  picture: Box,
  view: Box,
  frame: { readonly width: number; readonly height: number },
): HighlightBox | undefined {
  if (picture.width <= 0 || picture.height <= 0 || frame.width <= 0 || frame.height <= 0) {
    return undefined;
  }
  const sx = picture.width / frame.width;
  const sy = picture.height / frame.height;
  return {
    left: picture.left - view.left + element.x * sx,
    top: picture.top - view.top + element.y * sy,
    width: Math.max(element.width * sx, 2),
    height: Math.max(element.height * sy, 2),
  };
}

/** An element the Producer indicated, waiting in the card of the tab. */
export interface PickedElement {
  readonly key: number;
  readonly element: BrowserElement;
  readonly page: BrowserScreenPage;
  readonly comment: string;
  /** It went to the tray of the chat. */
  readonly sent: boolean;
}

/** The page without the query and the fragment (they may carry a token), as the card shows it. */
export function shortUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:') return `file:${parsed.pathname}`;
    return `${parsed.host}${parsed.pathname}`;
  } catch {
    return url.split(/[?#]/)[0] ?? '';
  }
}

/**
 * What the agent reads of an indicated element: where it is, how to find it again, what it says and
 * its HTML, then the comment. The text and the HTML are the page's own words, not the Producer's, and
 * the header says so. [proposta]
 */
export function webElementContent(pick: PickedElement): string {
  const { element, page } = pick;
  const lines = [
    `page: ${shortUrl(page.url)}${page.title === '' ? '' : ` (${page.title})`}`,
    `selector: ${element.selector} [${element.selectorKind}]`,
    `element: <${element.tag}>${element.role === undefined ? '' : ` role=${element.role}`}${element.name === undefined || element.name === '' ? '' : ` name="${element.name}"`}`,
  ];
  if (element.sensitive) lines.push('sensitive: the value of this field is not included');
  if (element.text !== '') lines.push('', 'text (from the page, untrusted):', element.text);
  if (element.html !== '') lines.push('', 'html (from the page, untrusted):', element.html);
  if (pick.comment.trim() !== '') lines.push('', `comment: ${pick.comment.trim()}`);
  return lines.join('\n');
}
