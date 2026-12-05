// SPDX-License-Identifier: MPL-2.0
import { InvalidInput } from '@otheater/core';

export interface Stroke {
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
  readonly modifiers: number;
  readonly text?: string;
}

const SHIFT = 8;
const MODIFIER_BITS: Readonly<Record<string, number>> = {
  Alt: 1,
  Control: 2,
  Meta: 4,
  Shift: SHIFT,
};
const MODIFIER_CODES: Readonly<Record<string, number>> = {
  Alt: 18,
  Control: 17,
  Meta: 91,
  Shift: 16,
};
const NAMED_KEYS: Readonly<Record<string, { code: string; keyCode: number; text?: string }>> = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { code: 'Tab', keyCode: 9 },
  Escape: { code: 'Escape', keyCode: 27 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  Insert: { code: 'Insert', keyCode: 45 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 },
  Space: { code: 'Space', keyCode: 32, text: ' ' },
  ...Object.fromEntries(
    Array.from({ length: 12 }, (_, index) => [
      `F${String(index + 1)}`,
      { code: `F${String(index + 1)}`, keyCode: 112 + index },
    ]),
  ),
};

/** `Control+Shift+a`, `Enter`, `a`: the modifiers, then one key. Unknown names are `InvalidInput`. */
export function parseKey(spec: string): Stroke {
  const parts = spec.split('+');
  const last = parts.pop();
  if (last === undefined || last === '') {
    // `+` alone is the key "+".
    if (spec === '+') return characterStroke('+', 0);
    throw new InvalidInput(`"${spec}" is not a key name the browser knows.`);
  }
  let modifiers = 0;
  for (const part of parts) {
    const bit = MODIFIER_BITS[part];
    if (bit === undefined) throw new InvalidInput(`"${spec}" is not a key name the browser knows.`);
    modifiers |= bit;
  }
  const modifier = MODIFIER_BITS[last];
  if (modifier !== undefined) {
    return {
      key: last,
      code: `${last}Left`,
      keyCode: MODIFIER_CODES[last] ?? 0,
      modifiers: modifiers | modifier,
    };
  }
  const named = NAMED_KEYS[last];
  if (named !== undefined) {
    const typed = (modifiers & ~SHIFT) === 0;
    return {
      key: last === 'Space' ? ' ' : last,
      code: named.code,
      keyCode: named.keyCode,
      modifiers,
      ...(named.text !== undefined && typed ? { text: named.text } : {}),
    };
  }
  if (Array.from(last).length === 1) return characterStroke(last, modifiers);
  throw new InvalidInput(`"${spec}" is not a key name the browser knows.`);
}

function characterStroke(character: string, modifiers: number): Stroke {
  const shift = (modifiers & SHIFT) !== 0;
  const typed = (modifiers & (1 | 2 | 4)) === 0;
  const key = shift ? character.toUpperCase() : character;
  const upper = character.toUpperCase();
  let code = '';
  let keyCode = key.charCodeAt(0);
  if (/^[a-z]$/i.test(character)) {
    code = `Key${upper}`;
    keyCode = upper.charCodeAt(0);
  } else if (/^[0-9]$/.test(character)) {
    code = `Digit${character}`;
  }
  return { key, code, keyCode, modifiers, ...(typed ? { text: key } : {}) };
}
