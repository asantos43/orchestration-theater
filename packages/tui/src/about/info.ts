// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * What the window "Sobre o OTheater" and the splash say about the product (N404): the version, the
 * build, the licence, the credits and the links. The version comes from the build of the single
 * executable (the `define` of esbuild, as in the daemon) or, in a checkout, from the `package.json`
 * of this package; the commit and the time of the build come from two `define`s the release bundle
 * does not set yet, so today they read as unknown [N].
 */

declare const __OT_BUILD_VERSION__: string | undefined;
declare const __OT_BUILD_COMMIT__: string | undefined;
declare const __OT_BUILD_TIME__: string | undefined;

export const REPO_URL = 'https://github.com/asantos43/orchestration-theater';
export const DOCS_URL = `${REPO_URL}/tree/main/docs`;
export const LICENSE_ID = 'MPL-2.0';

/** A piece of software the TUI and the daemon stand on, with its version (as pinned) and licence. */
export interface AboutCredit {
  readonly name: string;
  readonly version: string;
  readonly license: string;
}

/**
 * The direct dependencies that run in the product, in the order the mockup lists the short line
 * (the first five). The versions are the ones pinned in the `package.json` files; a test compares
 * them. The licences are those the projects declare [S].
 */
export const CREDITS: readonly AboutCredit[] = [
  { name: 'Ink', version: '8.0.0', license: 'MIT' },
  { name: 'React', version: '19.3.1', license: 'MIT' },
  { name: 'Hono', version: '4.13.16', license: 'MIT' },
  { name: 'ws', version: '8.23.0', license: 'MIT' },
  { name: 'Zod', version: '4.6.7', license: 'MIT' },
  { name: '@inkjs/ui', version: '2.0.0', license: 'MIT' },
  { name: 'i18next', version: '26.6.0', license: 'MIT' },
  { name: 'react-i18next', version: '17.1.13', license: 'MIT' },
  { name: '@hono/node-server', version: '2.1.6', license: 'MIT' },
];

/** How many of the credits go in the short line of the window. */
export const SHORT_CREDITS = 5;

export interface AboutInfo {
  readonly version: string;
  /** The commit of the build; `undefined` when the build did not say. */
  readonly commit: string | undefined;
  /** The time of the build, as the build wrote it; `undefined` when it did not say. */
  readonly build: string | undefined;
  readonly license: string;
  readonly repoUrl: string;
  readonly docsUrl: string;
}

/** The version of the TUI: the build constant, or the `package.json` of the package; `0.0.0` when neither can be read. */
export function tuiVersion(): string {
  if (typeof __OT_BUILD_VERSION__ === 'string') return __OT_BUILD_VERSION__;
  try {
    const file = fileURLToPath(new URL('../../package.json', import.meta.url));
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof parsed === 'object' && parsed !== null && 'version' in parsed) {
      const version = parsed.version;
      if (typeof version === 'string' && version !== '') return version;
    }
  } catch {
    // No package.json next to the code (a bundle without the define): the version is unknown.
  }
  return '0.0.0';
}

/** What the window shows of this build. */
export function aboutInfo(): AboutInfo {
  return {
    version: tuiVersion(),
    commit: typeof __OT_BUILD_COMMIT__ === 'string' ? __OT_BUILD_COMMIT__ : undefined,
    build: typeof __OT_BUILD_TIME__ === 'string' ? __OT_BUILD_TIME__ : undefined,
    license: LICENSE_ID,
    repoUrl: REPO_URL,
    docsUrl: DOCS_URL,
  };
}
