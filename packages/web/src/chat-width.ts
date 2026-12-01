// SPDX-License-Identifier: MPL-2.0
import { CHAT_MIN_WIDTH, RESIZER_WIDTH, WORK_MIN_WIDTH } from './defaults.js';

/**
 * The widest the chat can be: what is left of the window after the side bar, the narrowest work
 * panel and the handle, never below the narrowest chat (the mockup's `maxChat`).
 */
export function maxChatWidth(viewportWidth: number, sideWidth: number): number {
  return Math.max(CHAT_MIN_WIDTH, viewportWidth - sideWidth - WORK_MIN_WIDTH - RESIZER_WIDTH);
}

/** A width the screen can draw: rounded and between the narrowest and the widest (`setChat`). */
export function clampChatWidth(width: number, viewportWidth: number, sideWidth: number): number {
  return Math.round(
    Math.min(Math.max(width, CHAT_MIN_WIDTH), maxChatWidth(viewportWidth, sideWidth)),
  );
}
