// SPDX-License-Identifier: MPL-2.0
import { DEFAULT_THEME_MODE, THEME_MODES, type ThemeMode } from './defaults.js';
import { readStored, writeStored, type KeyValueStorage } from './storage.js';

const THEME_KEY = 'theme';

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === 'string' && (THEME_MODES as readonly string[]).includes(value);
}

/** The mode saved in the browser, or the default. */
export function readThemeMode(storage?: KeyValueStorage): ThemeMode {
  const stored = readStored(THEME_KEY, storage);
  return isThemeMode(stored) ? stored : DEFAULT_THEME_MODE;
}

export function saveThemeMode(mode: ThemeMode, storage?: KeyValueStorage): void {
  writeStored(THEME_KEY, mode, storage);
}

/**
 * The mockup sets `data-theme` on `<html>` for light and dark, and leaves it out so the media
 * query `prefers-color-scheme` decides: that is the `system` mode.
 */
export function applyTheme(mode: ThemeMode, root: HTMLElement = document.documentElement): void {
  if (mode === 'system') delete root.dataset.theme;
  else root.dataset.theme = mode;
}

/** The theme button cycles system, light, dark. */
export function nextThemeMode(mode: ThemeMode): ThemeMode {
  const index = THEME_MODES.indexOf(mode);
  return THEME_MODES[(index + 1) % THEME_MODES.length] ?? DEFAULT_THEME_MODE;
}
