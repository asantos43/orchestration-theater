// SPDX-License-Identifier: MPL-2.0
import {
  TERMINAL_INPUT_MAX,
  type TerminalInfo,
  type WEB_TERMINAL_INPUT_MODES,
} from '@otheater/protocol';

/**
 * What the terminal of the web (P13b of docs/32) and the `!` of the TUI (P13c) share: how the keys
 * reach a session, the line editor of the sessions with no pseudo-terminal (the `pipe` adapter has
 * no echo) and the replay of the output by its offset.
 */

export type TerminalInputMode = (typeof WEB_TERMINAL_INPUT_MODES)[number];

/** `line` or `raw` for one session: `auto` follows whether it has a pseudo-terminal. */
export function inputModeFor(
  mode: TerminalInputMode,
  session: Pick<TerminalInfo, 'pty'>,
): 'line' | 'raw' {
  if (mode === 'auto') return session.pty ? 'raw' : 'line';
  return mode;
}

/** `data` cut in pieces that fit one `input` frame. */
export function inputChunks(data: string, max: number = TERMINAL_INPUT_MAX): readonly string[] {
  if (data.length <= max) return data === '' ? [] : [data];
  const chunks: string[] = [];
  let start = 0;
  while (start < data.length) {
    let end = Math.min(start + max, data.length);
    // Never split a surrogate pair.
    const last = data.charCodeAt(end - 1);
    if (end < data.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    chunks.push(data.slice(start, end));
    start = end;
  }
  return chunks;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * What of an `output` frame is new. `have` is how many bytes of the session the screen already
 * shows; `offset` is where the frame starts. A frame the screen already has (the buffer sent again
 * after a reconnection) gives `''`; a frame that starts past `have` is written whole (the start of
 * the session is no longer in the daemon's buffer).
 */
export function freshOutput(
  have: number,
  offset: number,
  data: string,
): { readonly data: string; readonly have: number } {
  const bytes = encoder.encode(data);
  const end = offset + bytes.length;
  if (end <= have) return { data: '', have };
  if (offset >= have) return { data, have: end };
  return { data: decoder.decode(bytes.subarray(have - offset)), have: end };
}

/** What a key does in the line editor: what the screen shows, and the lines that go to the session. */
export interface LineStep {
  readonly echo: string;
  readonly send: readonly string[];
}

/**
 * The line editor of a session with no pseudo-terminal (the `pipe` adapter): the page shows what is
 * typed, Backspace erases, Ctrl+U erases the line, Ctrl+C drops it, and Enter sends it with a
 * newline. The escape sequences (arrows, function keys) and the other control keys are dropped.
 */
export class LineEditor {
  #line = '';

  get line(): string {
    return this.#line;
  }

  reset(): void {
    this.#line = '';
  }

  feed(data: string): LineStep {
    if (data.startsWith('\x1b')) return { echo: '', send: [] };
    let echo = '';
    const send: string[] = [];
    for (const char of data) {
      if (char === '\r' || char === '\n') {
        echo += '\r\n';
        send.push(this.#line + '\n');
        this.#line = '';
      } else if (char === '\x7f' || char === '\b') {
        if (this.#line === '') continue;
        // One code point, as a line discipline erases one character.
        this.#line = Array.from(this.#line).slice(0, -1).join('');
        echo += '\b \b';
      } else if (char === '\x15') {
        echo += '\b \b'.repeat(Array.from(this.#line).length);
        this.#line = '';
      } else if (char === '\x03') {
        echo += '^C\r\n';
        this.#line = '';
      } else if (char >= ' ') {
        this.#line += char;
        echo += char;
      }
    }
    return { echo, send };
  }
}
