// SPDX-License-Identifier: MPL-2.0
import {
  APP_KEYMAP_PRESETS,
  DESKTOP_ABOUT_SPLASH_MODES,
  DESKTOP_QUICK_CHAT_MODES,
  normalizeKeyCombo,
  type AppKeymapPreset,
  type DesktopAboutSplashMode,
  type DesktopQuickChatMode,
} from '@otheater/protocol';

/**
 * What the person set for the app: the keys `app.desktop.*` (docs/33, P5), plus the few others the
 * window needs (the language and the keymap). The modes are the ones of `packages/daemon/src/config.ts`.
 * [proposta] The lists live here, next to the code that follows them, because the protocol is out
 * of the boundary of P5; P8 may move them to `@otheater/protocol` and make the daemon import them.
 * Every parser is tolerant: a value the daemon would refuse (an old file, a hand edit) falls back
 * to the default, so the app always starts.
 */

export const DESKTOP_CLOSE_MODES = ['tray', 'quit'] as const;
export type DesktopCloseMode = (typeof DESKTOP_CLOSE_MODES)[number];

export const DESKTOP_START_MODES = ['manual', 'login'] as const;
export type DesktopStartMode = (typeof DESKTOP_START_MODES)[number];

export const DESKTOP_INSTANCE_MODES = ['single', 'multi'] as const;
export type DesktopInstanceMode = (typeof DESKTOP_INSTANCE_MODES)[number];

export const DESKTOP_NO_SERVICE_MODES = ['assistant', 'message'] as const;
export type DesktopNoServiceMode = (typeof DESKTOP_NO_SERVICE_MODES)[number];

export const DESKTOP_ZOOM_MODES = ['remember', 'reset'] as const;
export type DesktopZoomMode = (typeof DESKTOP_ZOOM_MODES)[number];

export const DESKTOP_GPU_MODES = ['auto', 'off'] as const;
export type DesktopGpuMode = (typeof DESKTOP_GPU_MODES)[number];

export const DESKTOP_UPDATE_RESTART_MODES = ['idle', 'ask', 'next_start'] as const;
export type DesktopUpdateRestartMode = (typeof DESKTOP_UPDATE_RESTART_MODES)[number];

/** `app.deep_link` (P6b): whether the app opens the links `otheater://`. The key is not under `app.desktop`: the web reads it too. */
export const DEEP_LINK_MODES = ['on', 'off'] as const;
export type DeepLinkMode = (typeof DEEP_LINK_MODES)[number];

/**
 * `app.quick_chat` (P6c, [proposta]): the global shortcut of the quick chat (`off` or a combination
 * of the grammar of the keymap, in its canonical spelling) and where the message goes. Not under
 * `app.desktop` because the web reads `target` too. Both need a restart of the app.
 */
export const QUICK_CHAT_SHORTCUT_OFF = 'off';
export interface QuickChatSettings {
  readonly shortcut: string;
  readonly target: DesktopQuickChatMode;
}

export const DEFAULT_QUICK_CHAT_SETTINGS: QuickChatSettings = {
  shortcut: 'Ctrl+Alt+K',
  target: 'new_chat',
};

/** The shortcut from a value of the config: `off`, a valid combination (canonical), or the default. */
function parseQuickChatShortcut(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_QUICK_CHAT_SETTINGS.shortcut;
  const text = value.trim();
  if (text.toLowerCase() === QUICK_CHAT_SHORTCUT_OFF) return QUICK_CHAT_SHORTCUT_OFF;
  return normalizeKeyCombo(text) ?? DEFAULT_QUICK_CHAT_SETTINGS.shortcut;
}

export interface DesktopSettings {
  readonly close: DesktopCloseMode;
  readonly start: DesktopStartMode;
  readonly instance: DesktopInstanceMode;
  readonly noService: DesktopNoServiceMode;
  readonly zoom: DesktopZoomMode;
  readonly gpu: DesktopGpuMode;
  readonly updateRestart: DesktopUpdateRestartMode;
  /** `app.desktop.about.splash` (P12, [proposta]): whether the About screen opens by itself when the app opens. */
  readonly aboutSplash: DesktopAboutSplashMode;
  /**
   * `app.desktop.about.splash_min` (N463, owner's decision): the least time, in milliseconds, the
   * splash stays on screen once shown. `0` closes it as soon as the main window loads.
   */
  readonly aboutSplashMinMs: number;
}

/** The limits of `app.desktop.about.splash_min`, in milliseconds (the daemon refuses what is out of them). */
export const ABOUT_SPLASH_MIN_LIMIT_MS = 10_000;

/** The defaults of the table of docs/33 (the first mode of each key). */
export const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  close: 'tray',
  start: 'manual',
  instance: 'single',
  noService: 'assistant',
  zoom: 'remember',
  gpu: 'auto',
  updateRestart: 'idle',
  aboutSplash: 'first_run',
  aboutSplashMinMs: 2_500,
};

function pick<T extends string>(modes: readonly T[], value: unknown, fallback: T): T {
  return typeof value === 'string' && (modes as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/** A whole number of milliseconds from 0 to `max`; anything else (text, a fraction, out of range) is the fallback. */
function pickMs(value: unknown, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max
    ? value
    : fallback;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The settings from the `app.desktop` object (nested, as the config file and `GET /v1/config` give it). */
export function parseDesktopSettings(value: unknown): DesktopSettings {
  const raw = isRecord(value) ? value : {};
  const d = DEFAULT_DESKTOP_SETTINGS;
  return {
    close: pick(DESKTOP_CLOSE_MODES, raw.close, d.close),
    start: pick(DESKTOP_START_MODES, raw.start, d.start),
    instance: pick(DESKTOP_INSTANCE_MODES, raw.instance, d.instance),
    noService: pick(DESKTOP_NO_SERVICE_MODES, raw.no_service, d.noService),
    zoom: pick(DESKTOP_ZOOM_MODES, raw.zoom, d.zoom),
    gpu: pick(DESKTOP_GPU_MODES, raw.gpu, d.gpu),
    updateRestart: pick(DESKTOP_UPDATE_RESTART_MODES, raw.update_restart, d.updateRestart),
    aboutSplash: pick(
      DESKTOP_ABOUT_SPLASH_MODES,
      isRecord(raw.about) ? raw.about.splash : undefined,
      d.aboutSplash,
    ),
    aboutSplashMinMs: pickMs(
      isRecord(raw.about) ? raw.about.splash_min : undefined,
      ABOUT_SPLASH_MIN_LIMIT_MS,
      d.aboutSplashMinMs,
    ),
  };
}

/** The settings from the `app.quick_chat` object; an invalid value falls back to its default. */
export function parseQuickChatSettings(value: unknown): QuickChatSettings {
  const raw = isRecord(value) ? value : {};
  return {
    shortcut: parseQuickChatShortcut(raw.shortcut),
    target: pick(DESKTOP_QUICK_CHAT_MODES, raw.target, DEFAULT_QUICK_CHAT_SETTINGS.target),
  };
}

/** One row of `ot config get --json`: the path of a leaf and its value. */
export interface ConfigRow {
  readonly path: string;
  readonly value: unknown;
}

/**
 * The settings from the rows of `ot config get app.desktop --json`. The CLI flattens the tree into
 * leaves (`app.desktop.close`), so the rows are put back as the `app.desktop` object first.
 */
export function desktopSettingsFromRows(rows: readonly ConfigRow[]): DesktopSettings {
  const object: Record<string, unknown> = {};
  const prefix = 'app.desktop.';
  for (const row of rows) {
    if (!row.path.startsWith(prefix)) continue;
    const parts = row.path.slice(prefix.length).split('.');
    // A leaf below a group (`about.splash`) goes back into its group.
    let node = object;
    for (const part of parts.slice(0, -1)) {
      const next = node[part];
      if (isRecord(next)) node = next;
      else {
        const created: Record<string, unknown> = {};
        node[part] = created;
        node = created;
      }
    }
    node[parts[parts.length - 1] ?? ''] = row.value;
  }
  return parseDesktopSettings(object);
}

/** Parses the output of `ot config get --json`: an array of rows, or `undefined` when it is not one. */
export function parseConfigRows(text: string): readonly ConfigRow[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  const rows: ConfigRow[] = [];
  for (const item of parsed as unknown[]) {
    if (isRecord(item) && typeof item.path === 'string') {
      rows.push({ path: item.path, value: item.value });
    }
  }
  return rows;
}

/** What the window needs from `GET /v1/config`, with the defaults for what is missing. */
export interface RuntimeSettings {
  readonly desktop: DesktopSettings;
  /** `ui.locale`: `auto`, `en` or `pt-BR`. */
  readonly locale: string;
  /** `app.deep_link`: `on` (default) or `off`. */
  readonly deepLink: DeepLinkMode;
  /** `app.quick_chat`: the shortcut and the destination of the quick chat. */
  readonly quickChat: QuickChatSettings;
  readonly keymapPreset: AppKeymapPreset;
  readonly keymapOverrides: Readonly<Record<string, string | readonly string[]>>;
}

export const DEFAULT_RUNTIME_SETTINGS: RuntimeSettings = {
  desktop: DEFAULT_DESKTOP_SETTINGS,
  locale: 'auto',
  deepLink: 'on',
  quickChat: DEFAULT_QUICK_CHAT_SETTINGS,
  keymapPreset: 'claude',
  keymapOverrides: {},
};

function isKeymapPreset(value: unknown): value is AppKeymapPreset {
  return (APP_KEYMAP_PRESETS as readonly unknown[]).includes(value);
}

/** The settings from the `config` of `GET /v1/config` (the same reading `keymapSettingsFromConfig` of the web does). */
export function runtimeSettingsFromConfig(
  config: Readonly<Record<string, unknown>>,
): RuntimeSettings {
  const app = isRecord(config.app) ? config.app : {};
  const ui = isRecord(config.ui) ? config.ui : {};
  const keymap = isRecord(app.keymap) ? app.keymap : {};
  const overrides: Record<string, string | readonly string[]> = {};
  if (isRecord(keymap.overrides)) {
    for (const [id, value] of Object.entries(keymap.overrides)) {
      if (typeof value === 'string') overrides[id] = value;
      else if (
        Array.isArray(value) &&
        (value as unknown[]).every((item) => typeof item === 'string')
      )
        overrides[id] = value as string[];
    }
  }
  return {
    desktop: parseDesktopSettings(app.desktop),
    locale: typeof ui.locale === 'string' ? ui.locale : DEFAULT_RUNTIME_SETTINGS.locale,
    deepLink: pick(DEEP_LINK_MODES, app.deep_link, DEFAULT_RUNTIME_SETTINGS.deepLink),
    quickChat: parseQuickChatSettings(app.quick_chat),
    keymapPreset: isKeymapPreset(keymap.preset)
      ? keymap.preset
      : DEFAULT_RUNTIME_SETTINGS.keymapPreset,
    keymapOverrides: overrides,
  };
}

/** `en` or `pt-BR` for a setting (`auto` follows the system) and the locale of the system. */
export function effectiveLocale(setting: string, systemLocale: string): 'en' | 'pt-BR' {
  const source = setting === 'en' || setting === 'pt-BR' ? setting : systemLocale;
  return /^pt/i.test(source) ? 'pt-BR' : 'en';
}
