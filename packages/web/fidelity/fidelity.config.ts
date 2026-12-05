// SPDX-License-Identifier: MPL-2.0

/*
 * The limits and the screens of the fidelity comparison (Phase 12, P3, D2, N386): the web is drawn
 * from docs/framework-ideas/mockup/app.html, and this check says how far it drifted.
 *
 * [proposta] The three `web.fidelity.*` keys live here, not in the daemon schema, until the P4
 * registers the `web.*` keys; each one can be overridden by an environment variable, so the CI (or
 * a person) changes a limit without touching the code. The names and the default values are the
 * ones of docs/32 (table of keys).
 */

/** `fail` stops the CI when a capture is over the limit; `report` only writes the artifact; `off` skips the run. */
export const FIDELITY_MODES = ['fail', 'report', 'off'] as const;
export type FidelityMode = (typeof FIDELITY_MODES)[number];

export const THEMES = ['light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export interface FidelityConfig {
  /** `web.fidelity.mode` (env `OT_WEB_FIDELITY_MODE`). */
  readonly mode: FidelityMode;
  /** `web.fidelity.threshold` (env `OT_WEB_FIDELITY_THRESHOLD`): the largest fraction of differing pixels in a capture, from 0 to 1. */
  readonly threshold: number;
  /** `web.fidelity.widths` (env `OT_WEB_FIDELITY_WIDTHS`, numbers separated by commas): the viewport widths, in pixels. */
  readonly widths: readonly number[];
  /** [proposta] `web.fidelity.pixelTolerance` (env `OT_WEB_FIDELITY_PIXEL_TOLERANCE`): the color distance, from 0 to 1, below which two pixels are the same (pixelmatch `threshold`). */
  readonly pixelTolerance: number;
  /** [proposta] `web.fidelity.height` (env `OT_WEB_FIDELITY_HEIGHT`): the viewport height, in pixels. */
  readonly height: number;
  /** [proposta] `web.fidelity.outDir` (env `OT_WEB_FIDELITY_OUT`): where the captures, the diffs and the report go (the CI uploads it as an artifact). */
  readonly outDir: string;
}

export const DEFAULT_FIDELITY_CONFIG: FidelityConfig = {
  // `report` until P7 and P9 bring the chat and the side bar; those steps set it back to `fail` (N401).
  mode: 'report',
  threshold: 0.002,
  widths: [1440, 1024, 760],
  pixelTolerance: 0.1,
  height: 900,
  outDir: 'fidelity-out',
};

export class FidelityConfigError extends Error {}

function parseNumber(name: string, raw: string, min: number, max: number): number {
  const value = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(value) || value < min || value > max) {
    throw new FidelityConfigError(
      `${name}=${raw}: use a number from ${String(min)} to ${String(max)}`,
    );
  }
  return value;
}

/** Reads the configuration: the defaults, then the environment variables. A wrong value is an error, never a silent default. */
export function loadFidelityConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): FidelityConfig {
  const defaults = DEFAULT_FIDELITY_CONFIG;
  const pick = (name: string): string | undefined => {
    const value = env[name];
    return value === undefined || value === '' ? undefined : value;
  };

  const modeRaw = pick('OT_WEB_FIDELITY_MODE');
  let mode = defaults.mode;
  if (modeRaw !== undefined) {
    const found = FIDELITY_MODES.find((candidate) => candidate === modeRaw);
    if (found === undefined) {
      throw new FidelityConfigError(
        `OT_WEB_FIDELITY_MODE=${modeRaw}: use ${FIDELITY_MODES.join(', ')}`,
      );
    }
    mode = found;
  }

  const thresholdRaw = pick('OT_WEB_FIDELITY_THRESHOLD');
  const widthsRaw = pick('OT_WEB_FIDELITY_WIDTHS');
  const toleranceRaw = pick('OT_WEB_FIDELITY_PIXEL_TOLERANCE');
  const heightRaw = pick('OT_WEB_FIDELITY_HEIGHT');

  return {
    mode,
    threshold:
      thresholdRaw === undefined
        ? defaults.threshold
        : parseNumber('OT_WEB_FIDELITY_THRESHOLD', thresholdRaw, 0, 1),
    widths:
      widthsRaw === undefined
        ? defaults.widths
        : widthsRaw
            .split(',')
            .map((part) => Math.trunc(parseNumber('OT_WEB_FIDELITY_WIDTHS', part, 320, 7680))),
    pixelTolerance:
      toleranceRaw === undefined
        ? defaults.pixelTolerance
        : parseNumber('OT_WEB_FIDELITY_PIXEL_TOLERANCE', toleranceRaw, 0, 1),
    height:
      heightRaw === undefined
        ? defaults.height
        : Math.trunc(parseNumber('OT_WEB_FIDELITY_HEIGHT', heightRaw, 240, 4320)),
    outDir: pick('OT_WEB_FIDELITY_OUT') ?? defaults.outDir,
  };
}

/**
 * A screen that the web already has and that is compared. `webTab` and `mockupTab` are the ids of
 * the tab in each page (`data-tab`); `undefined` means the page as it opens, with no click.
 */
export interface Screen {
  readonly id: string;
  readonly mockupTab: string | undefined;
  readonly webTab: string | undefined;
}

/** The screens of the shell of P2 (the mockup ids on the left of the pair are `geral`, `traj`, `consumo`, `config`, `plugins`). */
export const SCREENS: readonly Screen[] = [
  { id: 'shell', mockupTab: undefined, webTab: undefined },
  { id: 'trajectories', mockupTab: 'traj', webTab: 'trajectories' },
  { id: 'usage', mockupTab: 'consumo', webTab: 'usage' },
  { id: 'changes', mockupTab: 'mudancas', webTab: 'changes' },
  { id: 'terminal', mockupTab: 'terminal', webTab: 'terminal' },
  { id: 'browser', mockupTab: 'navegador', webTab: 'browser' },
  { id: 'files', mockupTab: 'arquivos', webTab: 'files' },
  { id: 'settings', mockupTab: 'config', webTab: 'settings' },
  { id: 'plugins', mockupTab: 'plugins', webTab: 'plugins' },
  { id: 'schedule', mockupTab: 'agenda', webTab: 'agenda' },
  { id: 'orders', mockupTab: 'ordens', webTab: 'orders' },
  { id: 'bundles', mockupTab: 'bundles', webTab: 'bundles' },
  { id: 'direct', mockupTab: 'direta', webTab: 'direct' },
  { id: 'daemons', mockupTab: 'daemons', webTab: 'daemons' },
  { id: 'shortcuts', mockupTab: 'atalhos', webTab: 'shortcuts' },
];

/**
 * The screens of the mockup that the web does not have yet. They are listed in the report and
 * never fail the run. The step that builds one moves it to `SCREENS` (the web tab id is then
 * the one it registers). [proposta] The step of each line is the plan's (docs/32, table of steps).
 */
export interface PendingScreen {
  readonly id: string;
  readonly mockupTab: string | undefined;
  readonly step: string;
}

export const PENDING_SCREENS: readonly PendingScreen[] = [
  { id: 'workflows', mockupTab: 'workflows', step: 'a definir' },
  { id: 'chat-permission-card', mockupTab: undefined, step: 'P15' },
  { id: 'command-palette', mockupTab: undefined, step: 'P10' },
  { id: 'split-screen', mockupTab: undefined, step: 'P7' },
];
