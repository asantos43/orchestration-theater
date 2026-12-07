// SPDX-License-Identifier: MPL-2.0
import {
  DEFAULT_UI_REGISTRY,
  resolveKeymapOrPreset,
  type ApiClient,
  type KeymapEnvironment,
  type KeymapError,
  type KeymapNotice,
  type ResolvedKeymap,
} from '@otheater/client';
import {
  API_ROUTES,
  APP_KEYMAP_PRESETS,
  type AppKeymapDigitsMode,
  type AppKeymapPreset,
} from '@otheater/protocol';
import { useEffect, useState } from 'react';
import { useApiClient } from '../api-context.js';
import type { WebSurface } from '../surface.js';

/*
 * The keymap of the web (P10 of docs/32): the keys `app.keymap.preset`, `app.keymap.digits` and `app.keymap.overrides`
 * read from `GET /v1/config`, and the keymap they give for the `web` surface. The resolution is the
 * client's (`resolveKeymapOrPreset`), the same the terminal runs, so a key means the same thing in
 * both interfaces and a bad override falls back to the plain preset with the reasons.
 */

/** What the person set for the keymap. */
export interface KeymapSettings {
  readonly preset: AppKeymapPreset;
  /** `app.keymap.digits` (P10b): `off` takes away the keys of the scenario positions 1 to 9. */
  readonly digits: AppKeymapDigitsMode;
  readonly overrides: Readonly<Record<string, string | readonly string[]>>;
  /**
   * `app.deep_link` (Phase 13, P6b): `on` makes `scenarios.copyLink` copy an `otheater://` link
   * inside the app; `off` keeps the address of the page.
   */
  readonly deepLink: 'on' | 'off';
}

/** [proposta] `claude` is the default of the web: it is the map that follows the table of N39. */
export const DEFAULT_KEYMAP_SETTINGS: KeymapSettings = {
  preset: 'claude',
  digits: 'on',
  overrides: {},
  deepLink: 'on',
};

export function isKeymapPreset(value: unknown): value is AppKeymapPreset {
  return (APP_KEYMAP_PRESETS as readonly unknown[]).includes(value);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The keymap settings from the `config` of `GET /v1/config`. A value that is not what the daemon
 * writes (an old file, a hand edit) is left out: the preset falls back to the default and an
 * override that is not a combination or a list of them is dropped.
 */
export function keymapSettingsFromConfig(
  config: Readonly<Record<string, unknown>>,
): KeymapSettings {
  const app = config.app;
  const keymap = isRecord(app) ? app.keymap : undefined;
  const deepLink = isRecord(app) && app.deep_link === 'off' ? 'off' : 'on';
  if (!isRecord(keymap)) return { ...DEFAULT_KEYMAP_SETTINGS, deepLink };
  const preset = isKeymapPreset(keymap.preset) ? keymap.preset : DEFAULT_KEYMAP_SETTINGS.preset;
  const overrides: Record<string, string | readonly string[]> = {};
  if (isRecord(keymap.overrides)) {
    for (const [id, value] of Object.entries(keymap.overrides)) {
      if (typeof value === 'string') overrides[id] = value;
      else if (Array.isArray(value) && value.every((item) => typeof item === 'string'))
        overrides[id] = value;
    }
  }
  const digits = keymap.digits === 'off' ? 'off' : 'on';
  return { preset, digits, overrides, deepLink };
}

/** The system the page runs on: macOS takes Cmd where the map says Ctrl. [proposta] `userAgent` reads it. */
export function detectWebEnvironment(userAgent: string): KeymapEnvironment {
  return {
    platform: /Mac|iPhone|iPad/.test(userAgent) ? 'mac' : 'other',
    tmux: false,
    vscode: false,
  };
}

const loaded = new WeakMap<ApiClient, Promise<KeymapSettings>>();

/** Reads the configuration once per client; a failure is not kept, the next mount tries again. */
function readSettings(client: ApiClient): Promise<KeymapSettings> {
  const known = loaded.get(client);
  if (known !== undefined) return known;
  const read = client
    .call(API_ROUTES.getConfig, {})
    .then((answer) => keymapSettingsFromConfig(answer.config));
  loaded.set(client, read);
  read.catch(() => {
    if (loaded.get(client) === read) loaded.delete(client);
  });
  return read;
}

/**
 * The keymap settings of the daemon (`app.keymap.*`). In the `sample` data mode, while the daemon
 * has not answered and when it fails, the default (`claude`, no overrides): the page works with it.
 */
export function useKeymapSettings(): KeymapSettings {
  const client = useApiClient();
  const [settings, setSettings] = useState<KeymapSettings>(DEFAULT_KEYMAP_SETTINGS);
  useEffect(() => {
    if (client === undefined) return undefined;
    let current = true;
    readSettings(client).then(
      (read) => {
        if (current) setSettings(read);
      },
      () => {
        // The default stays: the keys work with it.
      },
    );
    return () => {
      current = false;
    };
  }, [client]);
  return settings;
}

export interface WebKeymap {
  readonly keymap: ResolvedKeymap;
  /** Why the overrides were refused (the plain preset is in force then); empty when they passed. */
  readonly errors: readonly KeymapError[];
  /** What the person should know about the keys that work (a key the browser keeps for itself). */
  readonly warnings: readonly KeymapNotice[];
}

/** The ids of the nine "go to the scenario of a position" actions (`scenarios.go1` to `go9`). */
const GO_TO_SCENARIO_IDS = Array.from(
  { length: 9 },
  (_, index) => `scenarios.go${String(index + 1)}`,
);

/**
 * The overrides with `app.keymap.digits` applied: `off` takes the keys of the nine positions away,
 * except where the person wrote an override for one of them (theirs wins).
 */
export function withDigits(
  settings: KeymapSettings,
): Readonly<Record<string, string | readonly string[]>> {
  if (settings.digits === 'on') return settings.overrides;
  const overrides: Record<string, string | readonly string[]> = {};
  for (const id of GO_TO_SCENARIO_IDS) overrides[id] = [];
  return { ...overrides, ...settings.overrides };
}

/**
 * The keymap of the page for these settings, on this system: the `web` surface's, or the `desktop`
 * one's when the page runs in the window of the app (`surface=desktop`, P3 of Phase 13).
 */
export function resolveWebKeymap(
  settings: KeymapSettings,
  environment: KeymapEnvironment,
  surface: WebSurface = 'web',
): WebKeymap {
  return resolveKeymapOrPreset(DEFAULT_UI_REGISTRY, {
    surface,
    preset: settings.preset,
    overrides: withDigits(settings),
    environment,
  });
}
