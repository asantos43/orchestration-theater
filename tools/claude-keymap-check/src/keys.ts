// SPDX-License-Identifier: MPL-2.0
import { normalizeKeyCombo } from '@otheater/protocol';

/** The two platforms the keymap tells apart (`bindingsFor` of the client does the same). */
export type Platform = 'mac' | 'non-mac';
export const PLATFORMS: readonly Platform[] = ['non-mac', 'mac'];

const KEY_NAMES: Readonly<Record<string, string>> = {
  arrowleft: 'Left',
  arrowright: 'Right',
  arrowup: 'Up',
  arrowdown: 'Down',
  left: 'Left',
  right: 'Right',
  up: 'Up',
  down: 'Down',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  home: 'Home',
  end: 'End',
  escape: 'Esc',
  esc: 'Esc',
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  space: 'Space',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  plus: 'Plus',
};

/**
 * What a modifier of the app means on a platform. `cmd` (and `CmdOrCtrl` in a menu) is the
 * command key on macOS and Control elsewhere; `ctrl` is always Control.
 */
function modifierName(name: string, platform: Platform): string | undefined {
  switch (name.toLowerCase()) {
    case 'cmd':
    case 'command':
    case 'cmdorctrl':
    case 'commandorcontrol':
    case 'mod':
      return platform === 'mac' ? 'Cmd' : 'Ctrl';
    case 'ctrl':
    case 'control':
      return 'Ctrl';
    case 'alt':
    case 'option':
      return 'Alt';
    case 'shift':
      return 'Shift';
    case 'meta':
    case 'super':
      return 'Cmd';
    default:
      return undefined;
  }
}

/**
 * The canonical combination (the spelling of `normalizeKeyCombo`) for the modifiers and the key
 * the app writes, on one platform; `undefined` when a name is not one the keymap has (a numpad
 * key, for one).
 */
export function claudeCombo(
  modifiers: readonly string[],
  key: string,
  platform: Platform,
): string | undefined {
  const names: string[] = [];
  for (const modifier of modifiers) {
    const name = modifierName(modifier, platform);
    if (name === undefined) return undefined;
    if (!names.includes(name)) names.push(name);
  }
  const named = KEY_NAMES[key.toLowerCase()];
  const keyText = named ?? (key === '+' ? 'Plus' : key);
  return normalizeKeyCombo([...names, keyText].join('+'));
}

/** Splits `ctrl+shift+i` (or `CmdOrCtrl+Shift+I`) into modifiers and key; the key `+` is kept. */
export function splitAccelerator(text: string): { modifiers: string[]; key: string } | undefined {
  const trimmed = text.trim();
  const plusKey = trimmed.endsWith('++');
  const parts = (plusKey ? trimmed.slice(0, -2) : trimmed).split('+');
  const key = plusKey ? '+' : parts.pop();
  if (key === undefined || key === '' || parts.some((part) => part === '')) return undefined;
  return { modifiers: parts, key };
}
