// SPDX-License-Identifier: MPL-2.0

/**
 * The settings of the comparison of the TUI with the mockup (P22a of Phase 12, N402). Every default
 * is a key (the rule of the owner for any new default) and is a [proposta]: the values come from what
 * was measured on the four screens (docs/32, "Feito no P22a"), never from what would make the check
 * pass. A key is read from the environment (`OT_TUI_FIDELITY_MODE`, ...), so the CI and the person
 * who runs it by hand change it without touching the code.
 */

/** `fail`: a difference above the limit fails the run; `report`: only the report is written; `off`: nothing runs. */
export const FIDELITY_MODES = ['fail', 'report', 'off'] as const;
export type FidelityMode = (typeof FIDELITY_MODES)[number];

export interface TuiFidelityConfig {
  /** `tui.fidelity.mode`. */
  readonly mode: FidelityMode;
  /**
   * `tui.fidelity.threshold`: the largest fraction of cells that may differ from the mockup, in each
   * of the five metrics that judge (structure, palette, background, color and weight), on each screen.
   */
  readonly threshold: number;
  /**
   * `tui.fidelity.textMinimum`: the smallest fraction of cells whose character is the same, on each
   * screen. The text of the product is not the text of the mockup on purpose (labels in the language
   * of the person, the keys of N35, the state of each scenario), so this is a floor against drift, not a goal.
   */
  readonly textMinimum: number;
  /**
   * `tui.fidelity.baselines`: a limit of its own for one metric of one screen (`<screen>.<metric>`), above
   * `threshold`. It is for a gap the measure found and that has a cause outside what this step may change
   * (content that the product draws another way, which needs a decision of the owner): the gap stays
   * written down and cannot grow, and each entry goes away when its cause is solved.
   */
  readonly baselines: Readonly<Record<string, number>>;
  /** `tui.fidelity.screens`: ids of the screens to compare; empty: every screen of the mockup that has a fixture. */
  readonly screens: readonly string[];
  /** `tui.fidelity.reportRows`: rows of text differences listed per screen in the report (`0`: none; all are in the diff files). */
  readonly reportRows: number;
}

/** [proposta] The defaults. */
export const TUI_FIDELITY_DEFAULTS: TuiFidelityConfig = {
  mode: 'fail',
  threshold: 0.03,
  textMinimum: 0.5,
  // The background of the trajectories and of the settings tab: the mockup paints a selected row of a list
  // and the active sub-tab that the product has no equivalent of yet (docs/32, "Feito no P22a"). Measured
  // 25.36% and 36.09%; the margin is half a point.
  baselines: { 'traj.background': 0.26, 'config.background': 0.37 },
  screens: [],
  reportRows: 12,
};

/** The size of the terminal of the mockup: its grid is fixed. */
export const MOCKUP_SIZE = { columns: 140, rows: 42 } as const;

function fraction(text: string | undefined, fallback: number): number {
  if (text === undefined || text.trim() === '') return fallback;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback;
}

function baselinesOf(text: string | undefined): Record<string, number> {
  if (text === undefined || text.trim() === '') return { ...TUI_FIDELITY_DEFAULTS.baselines };
  const found: Record<string, number> = {};
  for (const part of text.split(',')) {
    const [key, value] = part.split('=').map((piece) => piece.trim());
    const number = Number(value);
    if (
      key !== undefined &&
      key !== '' &&
      value !== undefined &&
      Number.isFinite(number) &&
      number >= 0 &&
      number <= 1
    ) {
      found[key] = number;
    }
  }
  return found;
}

/** The configuration, with what the environment overrides. */
export function readFidelityConfig(env: NodeJS.ProcessEnv = process.env): TuiFidelityConfig {
  const mode = FIDELITY_MODES.find((candidate) => candidate === env.OT_TUI_FIDELITY_MODE);
  const rows = Number(env.OT_TUI_FIDELITY_REPORT_ROWS);
  const screens = (env.OT_TUI_FIDELITY_SCREENS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
  return {
    mode: mode ?? TUI_FIDELITY_DEFAULTS.mode,
    threshold: fraction(env.OT_TUI_FIDELITY_THRESHOLD, TUI_FIDELITY_DEFAULTS.threshold),
    textMinimum: fraction(env.OT_TUI_FIDELITY_TEXT_MINIMUM, TUI_FIDELITY_DEFAULTS.textMinimum),
    baselines: baselinesOf(env.OT_TUI_FIDELITY_BASELINES),
    screens: screens.length > 0 ? screens : TUI_FIDELITY_DEFAULTS.screens,
    reportRows:
      Number.isInteger(rows) && rows >= 0 && env.OT_TUI_FIDELITY_REPORT_ROWS !== undefined
        ? rows
        : TUI_FIDELITY_DEFAULTS.reportRows,
  };
}
