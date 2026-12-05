// SPDX-License-Identifier: MPL-2.0
import { WEB_TERMINAL_INPUT_MODES, type TerminalInfo } from '@otheater/protocol';
import {
  freshOutput,
  inputChunks,
  inputModeFor,
  LineEditor,
  type LineStep,
  type TerminalInputMode,
} from '@otheater/client';

export {
  freshOutput,
  inputChunks,
  inputModeFor,
  LineEditor,
  type LineStep,
  type TerminalInputMode,
};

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
