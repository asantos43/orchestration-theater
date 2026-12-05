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
  // `fail` again (N401 fulfilled by P21d, owner decision of 2026-12-05, N440): the chat, the side bar
  // and every pane were brought to the mockup, so a capture over the limit stops the CI.
  mode: 'fail',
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
  /** The steps that bring each page to the state of the screen (an overlay, a layout), after the tab is open. */
  readonly prepare?: {
    readonly mockup?: readonly PrepareStep[];
    readonly web?: readonly PrepareStep[];
  };
}

/**
 * One step of a screen's preparation (P21d). `key` presses a key (Playwright's name, `Control+K`),
 * `type` types text into the focused field, `click` clicks the first visible match of a selector,
 * `dispatch` sends the click even to an element the page hides at that width (the mockup hides the
 * layout button at 760 px) `wait` waits until a selector is visible and `attached` until it is in the page, shown or not.
 */
export type PrepareStep =
  | { readonly key: string }
  | { readonly type: string }
  | { readonly click: string }
  | { readonly dispatch: string }
  | { readonly wait: string }
  | { readonly attached: string };

/** The palette of both pages, opened by `Ctrl+K` (`#ovl.on`, field `#pal-q`). */
export const OPEN_PALETTE: readonly PrepareStep[] = [
  { key: 'Control+k' },
  { wait: '#ovl.on #pal-q' },
];

/** The setup assistant, found through the palette line of the same name in both pages. */
export const OPEN_WIZARD: readonly PrepareStep[] = [
  ...OPEN_PALETTE,
  { type: 'Assistente de configuração' },
  { key: 'Enter' },
  { wait: '.ovl.on .dlg.wiz' },
];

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
  // P21d: the states that are not a tab. The preparation is the same in both pages, because the web
  // follows the mockup's keys and DOM.
  {
    id: 'chat-permission-card',
    mockupTab: undefined,
    webTab: undefined,
    // The first permission card of the thread, answered with its first option. `dispatch`, because
    // at 760 px both pages hide the chat (the screen is then the same as the shell's).
    prepare: {
      mockup: [{ dispatch: '.decision.perm .opts .btn' }, { attached: '.decision.perm.done' }],
      web: [{ dispatch: '.decision.perm .opts .btn' }, { attached: '.decision.perm.done' }],
    },
  },
  {
    id: 'split-screen',
    mockupTab: undefined,
    webTab: undefined,
    prepare: {
      mockup: [{ dispatch: '#layout-toggle' }, { wait: '.app.split' }],
      web: [{ dispatch: '#layout-toggle' }, { wait: '.app.split' }],
    },
  },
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

/**
 * Pending after P21d (N440): the three screens below were tried and stay out, each for a reason that
 * is a difference of content, not of style. [proposta] `OPEN_PALETTE` and `OPEN_WIZARD` above are
 * ready: the step that settles the reason moves the line to `SCREENS` with them.
 */
export const PENDING_SCREENS: readonly PendingScreen[] = [
  {
    id: 'workflows',
    mockupTab: 'workflows',
    step: 'P21d: 1,7 a 6,2% [V]; a paleta de nós do web lista o catálogo real de tipos (mais grupos e tipos que o mockup) e o web tem um parágrafo a mais sobre as execuções em andamento [N: decidir se o mockup ganha o catálogo real]',
  },
  {
    id: 'command-palette',
    mockupTab: undefined,
    step: 'P21d: 0,32 a 0,62% [V]; a paleta do web lista o registro de comandos do cliente, o mesmo da TUI (P10), e a do mockup tem uma lista simplificada [N: atualizar a lista do mockup]',
  },
  {
    id: 'setup-wizard',
    mockupTab: undefined,
    step: 'P21d: 1,3 a 9,4% [V]; o assistente do web mostra só o que o daemon informa (nome e se está instalado) e o do mockup traz versão dos clientes, nota de primeira execução e texto explicativo [N: o contrato do daemon pode ganhar a versão]',
  },
];
