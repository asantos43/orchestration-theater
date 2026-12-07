// SPDX-License-Identifier: MPL-2.0
import { parseKeyCombo } from '@otheater/protocol';
import { DEFAULT_UI_REGISTRY } from './default-registry.js';
import {
  resolveKeymapOrPreset,
  type KeymapError,
  type KeymapNotice,
  type ResolvedKeymap,
} from './keymap.js';
import { UI_MENU_GROUPS, type UiMenuGroup, type UiMenuRole, type UiRegistry } from './registry.js';
import {
  catalogTranslator,
  translateUiText,
  UI_NAMESPACE,
  type UiCatalogResources,
  type UiLanguage,
  type UiTranslate,
} from './text.js';

/**
 * The surface `desktop` (Phase 13, P3): the keymap of the app window and the model of its native
 * menu. The window is the web in a shell (D1 of docs/33), so it has the keys of the web plus the
 * ones a browser keeps for itself (Ctrl+N, Ctrl+W, Ctrl+T, Ctrl+Tab), and the actions of the
 * system the web cannot have (zoom, reload, full screen, editing, quit). Pure: the platform and
 * the language come in as arguments, and the catalogs too, so the shell (Electron or Tauri) and a
 * test get the same menu.
 */

export interface DesktopKeymapOptions {
  /** `app.keymap.overrides` of the desktop surface. */
  readonly overrides?: Readonly<Record<string, string | readonly string[]>> | undefined;
  /** Another registry (a test); the default one otherwise. */
  readonly registry?: UiRegistry | undefined;
}

/** The result of {@link resolveDesktopKeymap}. */
export interface DesktopKeymapResult {
  readonly keymap: ResolvedKeymap;
  readonly warnings: readonly KeymapNotice[];
  readonly errors: readonly KeymapError[];
}

/**
 * The keymap of the desktop window in `preset` (`claude`, `agents` or `classic`, N398) on `platform`,
 * with the overrides when they pass and the plain preset when they do not (the `errors` say why).
 * `tmux` and `vscode` do not apply to a window, and the `browser_reserved` warning is not given:
 * the shell, not a browser, owns the keys.
 */
export function resolveDesktopKeymap(
  preset: string,
  platform: 'mac' | 'other',
  options: DesktopKeymapOptions = {},
): DesktopKeymapResult {
  return resolveKeymapOrPreset(options.registry ?? DEFAULT_UI_REGISTRY, {
    surface: 'desktop',
    preset,
    overrides: options.overrides ?? {},
    environment: { platform, tmux: false, vscode: false },
  });
}

/** The keymap of the desktop window; same as {@link resolveDesktopKeymap} without the notices. */
export function desktopKeymap(
  preset: string,
  platform: 'mac' | 'other',
  options: DesktopKeymapOptions = {},
): ResolvedKeymap {
  return resolveDesktopKeymap(preset, platform, options).keymap;
}

// ---- Accelerators -------------------------------------------------------------------------------

/** A key combination in a neutral shape: what a shell needs to build its own accelerator text. */
export interface DesktopAccelerator {
  /** A name of the grammar of the keymap (`Tab`, `Left`, `F5`) or one printable character in upper case. */
  readonly key: string;
  readonly ctrl: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  /** The Command key on macOS, the Windows or Super key elsewhere. */
  readonly meta: boolean;
}

/** The neutral accelerator of a combination (`Ctrl+Shift+O`), or `undefined` when it is not valid. */
export function toDesktopAccelerator(combo: string): DesktopAccelerator | undefined {
  const parsed = parseKeyCombo(combo);
  if (parsed === undefined) return undefined;
  return {
    key: parsed.key,
    ctrl: parsed.ctrl,
    shift: parsed.shift,
    alt: parsed.alt,
    meta: parsed.cmd,
  };
}

export type DesktopPlatform = 'mac' | 'other';

/**
 * The accelerator text of Electron (`Menu` items): modifiers `Ctrl`, `Alt`, `Shift`, `Command` on
 * macOS and `Super` elsewhere, then the key; `+` is written `Plus`. [S: the accelerator syntax of
 * the Electron documentation, from memory, not checked against a running Electron.]
 */
export function toElectronAccelerator(
  accelerator: DesktopAccelerator,
  platform: DesktopPlatform = 'other',
): string {
  const parts: string[] = [];
  if (accelerator.ctrl) parts.push('Ctrl');
  if (accelerator.alt) parts.push('Alt');
  if (accelerator.shift) parts.push('Shift');
  if (accelerator.meta) parts.push(platform === 'mac' ? 'Command' : 'Super');
  parts.push(accelerator.key === '+' ? 'Plus' : accelerator.key);
  return parts.join('+');
}

/**
 * The names `muda` (the menu of Tauri) takes for the keys that are not a letter, a digit or a named
 * key. [N: the spellings come from the `global-hotkey` parser, from memory; check them in the
 * Tauri shell before relying on one.]
 */
const TAURI_PUNCTUATION: Readonly<Record<string, string>> = {
  '+': 'Plus',
  '=': 'Equal',
  '-': 'Minus',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  '\\': 'Backslash',
  ';': 'Semicolon',
  "'": 'Quote',
  '`': 'Backquote',
};

/** The accelerator text of Tauri (`muda`): `Ctrl`, `Alt`, `Shift`, `Cmd` (`Super` off macOS) and the key. [N] */
export function toTauriAccelerator(
  accelerator: DesktopAccelerator,
  platform: DesktopPlatform = 'other',
): string {
  const parts: string[] = [];
  if (accelerator.ctrl) parts.push('Ctrl');
  if (accelerator.alt) parts.push('Alt');
  if (accelerator.shift) parts.push('Shift');
  if (accelerator.meta) parts.push(platform === 'mac' ? 'Cmd' : 'Super');
  parts.push(TAURI_PUNCTUATION[accelerator.key] ?? accelerator.key);
  return parts.join('+');
}

// ---- The native menu ----------------------------------------------------------------------------

/** One item of the native menu. */
export interface DesktopMenuItem {
  /** The id of the action of the registry; the shell sends it back when the item is chosen. */
  readonly id: string;
  readonly label: string;
  /** The first key of the action on this platform, the one the menu shows. */
  readonly accelerator?: DesktopAccelerator | undefined;
  /** The other keys of the action: they work, but the menu has room for one only. */
  readonly alternates: readonly DesktopAccelerator[];
  /** The behaviour of the system the shell gives the item (Electron `role`), instead of sending the id. */
  readonly role?: UiMenuRole | undefined;
  /** A line goes before the item (the tens digit of the order changed). */
  readonly separatorBefore: boolean;
}

/** One menu of the bar (`File`, `Edit`, ...). */
export interface DesktopMenuGroup {
  readonly id: UiMenuGroup;
  readonly label: string;
  readonly items: readonly DesktopMenuItem[];
}

/** The catalog language for a locale such as `pt-BR`, `pt` or `en-US`; English when it is not Portuguese. */
export function menuLanguage(locale: string): UiLanguage {
  return /^pt/i.test(locale) ? 'pt-BR' : 'en';
}

/** The catalog key of the title of a menu of the bar. */
export function menuGroupTextKey(group: UiMenuGroup): string {
  return `menu.groups.${group}`;
}

/**
 * The native menu of the desktop: the entries of `registry` that have a `menu`, in their groups and
 * order, with the label in `locale` (`pt-BR` or `en`, from `catalogs`) and the accelerator the
 * keymap of `preset` gives them on `platform`. A group with no item is left out. An item whose
 * action has no key (it was taken away by an override) has no accelerator but stays in the menu.
 */
export function desktopMenu(
  registry: UiRegistry,
  preset: string,
  platform: DesktopPlatform,
  locale: string,
  catalogs: UiCatalogResources,
  options: { readonly keymap?: ResolvedKeymap | undefined } = {},
): readonly DesktopMenuGroup[] {
  const keymap = options.keymap ?? desktopKeymap(preset, platform, { registry });
  const t: UiTranslate = catalogTranslator(catalogs[menuLanguage(locale)][UI_NAMESPACE]);
  const groups: DesktopMenuGroup[] = [];
  for (const group of UI_MENU_GROUPS) {
    const entries = registry.entries
      .filter((entry) => entry.menu?.group === group && entry.surfaces.includes('desktop'))
      .sort((a, b) => (a.menu?.order ?? 0) - (b.menu?.order ?? 0));
    if (entries.length === 0) continue;
    const items = entries.map((entry, index): DesktopMenuItem => {
      const accelerators = (keymap.bindings.get(entry.id) ?? [])
        .map(toDesktopAccelerator)
        .filter((accelerator): accelerator is DesktopAccelerator => accelerator !== undefined);
      const order = entry.menu?.order ?? 0;
      const previous = index > 0 ? (entries[index - 1]?.menu?.order ?? 0) : order;
      return {
        id: entry.id,
        label: translateUiText(t, entry.text),
        accelerator: accelerators[0],
        alternates: accelerators.slice(1),
        role: entry.menu?.role,
        separatorBefore: index > 0 && Math.floor(order / 10) !== Math.floor(previous / 10),
      };
    });
    groups.push({ id: group, label: t(menuGroupTextKey(group)), items });
  }
  return groups;
}
