// SPDX-License-Identifier: MPL-2.0
import type { WebSurface } from '../surface.js';

/**
 * What the screen "Sobre o OTheater" says about the product (Phase 13, P12; the same texts as the
 * window of the TUI, N404): the version, the build, the licence, the credits and the links. The
 * version, the commit and the time of the build come from three `define`s of `vite.config.ts`
 * (`OT_WEB_VERSION`, `OT_WEB_COMMIT` and `OT_WEB_BUILD_TIME`, [proposta]); outside a build that
 * defines them (vitest, an old bundle) the version reads `0.0.0` and the others read as unknown. The
 * release does not set the commit and the time yet [N].
 */

export const REPO_URL = 'https://github.com/asantos43/orchestration-theater';
export const DOCS_URL = `${REPO_URL}/tree/main/docs`;
/** The file with the licences of every dependency, direct or not. [proposta] */
export const NOTICES_URL = `${REPO_URL}/blob/main/THIRD_PARTY_NOTICES.md`;
export const LICENSE_ID = 'MPL-2.0';

/** A piece of software the web or the shell stands on, with its version (as pinned) and licence. */
export interface AboutCredit {
  /** The package name, as it is in the `package.json`. */
  readonly pkg: string;
  /** How the short line of the screen calls it; absent for the ones that stay in the full list. */
  readonly short?: string;
  readonly version: string;
  readonly license: string;
  /** Where it runs: the page (in a tab and in the app) or the shell of the app only. */
  readonly runs: 'page' | 'shell';
  /** The surfaces whose short line has it: the page in a browser tab (`web`) and the app (`desktop`). */
  readonly shortIn: readonly WebSurface[];
}

/**
 * The direct dependencies of the web and of the shell, in the order of the mockup. The versions are
 * the ones pinned in `packages/web/package.json` and `packages/desktop/package.json`; a test compares
 * them. The licences are those the projects declare [S].
 */
export const CREDITS: readonly AboutCredit[] = [
  {
    pkg: 'react',
    short: 'React',
    version: '19.3.1',
    license: 'MIT',
    runs: 'page',
    shortIn: ['web', 'desktop'],
  },
  { pkg: 'react-dom', version: '19.3.1', license: 'MIT', runs: 'page', shortIn: [] },
  {
    pkg: 'electron',
    short: 'Electron',
    version: '45.6.1',
    license: 'MIT',
    runs: 'shell',
    shortIn: ['desktop'],
  },
  {
    pkg: '@codemirror/view',
    short: 'CodeMirror',
    version: '6.43.14',
    license: 'MIT',
    runs: 'page',
    shortIn: ['web', 'desktop'],
  },
  {
    pkg: '@xterm/xterm',
    short: 'xterm.js',
    version: '6.0.0',
    license: 'MIT',
    runs: 'page',
    shortIn: ['web', 'desktop'],
  },
  {
    pkg: '@xyflow/react',
    short: 'React Flow',
    version: '12.12.1',
    license: 'MIT',
    runs: 'page',
    shortIn: ['web', 'desktop'],
  },
  {
    pkg: 'i18next',
    short: 'i18next',
    version: '26.6.0',
    license: 'MIT',
    runs: 'page',
    shortIn: ['web'],
  },
  { pkg: 'react-i18next', version: '17.1.13', license: 'MIT', runs: 'page', shortIn: [] },
  { pkg: 'pdfjs-dist', version: '6.4.299', license: 'Apache-2.0', runs: 'page', shortIn: [] },
  { pkg: '@codemirror/commands', version: '6.11.1', license: 'MIT', runs: 'page', shortIn: [] },
  { pkg: '@codemirror/language', version: '6.13.1', license: 'MIT', runs: 'page', shortIn: [] },
  { pkg: '@codemirror/lang-yaml', version: '6.1.3', license: 'MIT', runs: 'page', shortIn: [] },
  { pkg: '@codemirror/state', version: '6.7.6', license: 'MIT', runs: 'page', shortIn: [] },
  { pkg: '@lezer/highlight', version: '1.2.5', license: 'MIT', runs: 'page', shortIn: [] },
  { pkg: '@xterm/addon-fit', version: '0.11.0', license: 'MIT', runs: 'page', shortIn: [] },
];

/** The credits that apply to the surface: the shell's ones only in the app. */
export function creditsFor(surface: WebSurface): readonly AboutCredit[] {
  return CREDITS.filter((credit) => surface === 'desktop' || credit.runs === 'page');
}

/** The short line of the screen: the main ones, by name. */
export function shortCredits(surface: WebSurface): readonly AboutCredit[] {
  return CREDITS.filter((credit) => credit.shortIn.includes(surface));
}

export interface AboutInfo {
  readonly version: string;
  /** The commit of the build; `undefined` when the build did not say. */
  readonly commit: string | undefined;
  /** The time of the build, as the build wrote it; `undefined` when it did not say. */
  readonly build: string | undefined;
  readonly license: string;
  readonly repoUrl: string;
  readonly docsUrl: string;
  readonly noticesUrl: string;
}

/** What the screen shows of this build. */
export function aboutInfo(): AboutInfo {
  return {
    version: typeof __OT_WEB_VERSION__ === 'string' ? __OT_WEB_VERSION__ : '0.0.0',
    commit: typeof __OT_WEB_COMMIT__ === 'string' ? __OT_WEB_COMMIT__ : undefined,
    build: typeof __OT_WEB_BUILD_TIME__ === 'string' ? __OT_WEB_BUILD_TIME__ : undefined,
    license: LICENSE_ID,
    repoUrl: REPO_URL,
    docsUrl: DOCS_URL,
    noticesUrl: NOTICES_URL,
  };
}
