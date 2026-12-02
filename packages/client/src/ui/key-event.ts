// SPDX-License-Identifier: MPL-2.0
import { normalizeKeyCombo } from '@otheater/protocol';

/**
 * A key press of a browser as a combination of the keymap (P10 of docs/32). Pure and with no
 * dependency on the DOM: the part of the event it reads is the interface below, so a test builds it
 * by hand.
 */

/** The part of a `KeyboardEvent` the conversion reads. */
export interface KeyEventLike {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}

const NAMED: Readonly<Record<string, string>> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Escape: 'Esc',
  ' ': 'Space',
};

/** The key of a physical key that types a symbol, for the ones Shift or Alt change the character of. */
const BY_CODE: Readonly<Record<string, string>> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Backquote: '`',
  Semicolon: ';',
  Quote: "'",
  Equal: '=',
  Minus: '-',
};

const MODIFIER_KEYS: ReadonlySet<string> = new Set(['Control', 'Alt', 'Shift', 'Meta', 'AltGraph']);

/**
 * The canonical combination of the event (`Ctrl+Shift+K`, `F6`, `Cmd+,`), or `undefined` for a
 * modifier alone and for a key the grammar has no name for. With Ctrl, Alt, Cmd or Shift held, a
 * letter, a digit or a symbol is read from the physical key (`event.code`), so Shift+] is `Shift+]`
 * and not `}` and Option+K on macOS is `Alt+K` and not the character it types.
 */
export function keyEventToCombo(event: KeyEventLike): string | undefined {
  if (MODIFIER_KEYS.has(event.key)) return undefined;
  const modified = event.ctrlKey || event.altKey || event.metaKey || event.shiftKey;
  let key = NAMED[event.key] ?? event.key;
  if (modified && Array.from(event.key).length === 1) {
    const code = event.code;
    if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
    else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
    else key = BY_CODE[code] ?? key;
  }
  const parts: string[] = [];
  if (event.ctrlKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  if (event.metaKey) parts.push('Cmd');
  parts.push(key === '+' ? 'Plus' : key);
  return normalizeKeyCombo(parts.join('+'));
}
