// SPDX-License-Identifier: MPL-2.0
import {
  TERMINAL_INPUT_MAX,
  WEB_TERMINAL_INPUT_MODES,
  type TerminalInfo,
} from '@otheater/protocol';

/**
 * The pure parts of the Terminal tab of the web (P13b of docs/32): the configuration it reads, the
 * line editor of the sessions with no pseudo-terminal, the replay of the output by its offset and
 * the snippet that a selection becomes.
 */

/** `app.terminal` (the daemon's key, architecture 5.19): where the shell runs, or no terminal. */
export const APP_TERMINAL_MODES = ['sandbox', 'host', 'off'] as const;
export type AppTerminalMode = (typeof APP_TERMINAL_MODES)[number];

/**
 * `web.terminal.input` (N414, owner, 2026-12-02; the daemon's key, `WEB_TERMINAL_INPUT_MODES`): how
 * the keys reach the session. `auto` (default) sends each key when the session has a pseudo-terminal
 * and edits a line on the page when it has none (the `pipe` adapter has no echo); `line` always edits
 * a line on the page; `raw` always sends each key.
 */
export const TERMINAL_INPUT_MODES = WEB_TERMINAL_INPUT_MODES;
export type TerminalInputMode = (typeof TERMINAL_INPUT_MODES)[number];

/** `terminal.snippet.keep` (daemon): which lines stay when a snippet is longer than the limit. */
export const SNIPPET_KEEP_MODES = ['tail', 'head'] as const;
export type SnippetKeepMode = (typeof SNIPPET_KEEP_MODES)[number];

export interface TerminalWebConfig {
  readonly mode: AppTerminalMode;
  readonly input: TerminalInputMode;
  /** `terminal.snippet.max_lines`. */
  readonly snippetMaxLines: number;
  readonly snippetKeep: SnippetKeepMode;
}

export const DEFAULT_TERMINAL_WEB_CONFIG: TerminalWebConfig = {
  mode: 'sandbox',
  input: 'auto',
  snippetMaxLines: 200,
  snippetKeep: 'tail',
};

function pick<Mode extends string>(modes: readonly Mode[], value: unknown, fallback: Mode): Mode {
  return modes.find((mode) => mode === value) ?? fallback;
}

/** The keys of the tab from the flat configuration (`{ 'app.terminal': 'host' }`); an unknown value is the default. */
export function terminalConfigFrom(flat: Readonly<Record<string, unknown>>): TerminalWebConfig {
  const defaults = DEFAULT_TERMINAL_WEB_CONFIG;
  const max = flat['terminal.snippet.max_lines'];
  return {
    mode: pick(APP_TERMINAL_MODES, flat['app.terminal'], defaults.mode),
    input: pick(TERMINAL_INPUT_MODES, flat['web.terminal.input'], defaults.input),
    snippetMaxLines:
      typeof max === 'number' && Number.isInteger(max) && max > 0 ? max : defaults.snippetMaxLines,
    snippetKeep: pick(SNIPPET_KEEP_MODES, flat['terminal.snippet.keep'], defaults.snippetKeep),
  };
}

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

/** The selection of the screen as an indication (`terminal_snippet`). */
export interface TerminalSnippet {
  readonly lines: readonly string[];
  /** The first line, cut at 60 characters (the detail of the indication, as in the mockup). */
  readonly first: string;
  readonly content: string;
  /** Whether lines were left out by `terminal.snippet.max_lines`. */
  readonly cut: boolean;
}

/** The lines of the selection without their edges and the empty ones; `undefined` when nothing is left. */
export function snippetOf(
  text: string,
  maxLines: number = DEFAULT_TERMINAL_WEB_CONFIG.snippetMaxLines,
  keep: SnippetKeepMode = DEFAULT_TERMINAL_WEB_CONFIG.snippetKeep,
): TerminalSnippet | undefined {
  const all = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  if (all.length === 0) return undefined;
  const cut = all.length > maxLines;
  const lines = !cut ? all : keep === 'head' ? all.slice(0, maxLines) : all.slice(-maxLines);
  return { lines, first: (lines[0] ?? '').slice(0, 60), content: lines.join('\n'), cut };
}

/** The name of each session on its tab: `shell N` for the Producer's (in order), the role for an Actor's. */
export function sessionNames(
  sessions: readonly Pick<TerminalInfo, 'id' | 'origin' | 'label'>[],
  shellName: (n: number) => string,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  let shells = 0;
  for (const session of sessions) {
    if (session.origin === 'producer') {
      shells += 1;
      names.set(session.id, shellName(shells));
    } else {
      names.set(session.id, session.label);
    }
  }
  return names;
}
