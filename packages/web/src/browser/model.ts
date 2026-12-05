// SPDX-License-Identifier: MPL-2.0
import type {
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
}

export const INITIAL_SCREEN: ScreenModel = {
  mode: undefined,
  control: 'agent',
  page: null,
  available: true,
  started: false,
  frame: undefined,
  error: undefined,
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
        error: undefined,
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
        error: undefined,
      };
    case 'control':
      return { ...model, control: message.holder, error: undefined };
    case 'error':
      return { ...model, error: message.error.message };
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
