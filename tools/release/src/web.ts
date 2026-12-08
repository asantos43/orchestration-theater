// SPDX-License-Identifier: MPL-2.0
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { extractTarGz } from '@otheater/daemon/updates/apply/archive';
import { WEB_DIR_NAME, webAssetName } from '@otheater/daemon/updates/manifest';
import { readBuildVersion } from './bundle.js';
import type { ReleaseConfig } from './config.js';
import { collectEntries, compareNames, writeTarGz, type TarEntry } from './tar.js';
import type { TargetId } from './targets.js';

/**
 * The web interface in the release (Phase 13, P7b; N463). Until here `pnpm build` was `tsc -b` and the
 * `vite build` of `packages/web` never ran in the release, so an installed daemon had no web to serve.
 * For each target this:
 * 1. (with `build`) runs `pnpm --filter @otheater/web build` with the three variables the web reads
 *    (`OT_WEB_VERSION`, `OT_WEB_COMMIT`, `OT_WEB_BUILD_TIME`), which leaves `packages/web/dist/`. The
 *    workflows run that step themselves, with the variables in their `env:`, and call this command
 *    without `build`; a local build of the release passes `build`;
 * 2. checks the folder has what the daemon needs to answer the browser (`index.html` and at least one
 *    asset), and adds the notices of the web's production dependencies (the root `THIRD_PARTY_NOTICES.md`);
 * 3. writes `otheater-web-<version>-<platform>.tar.gz` next to the executable of the target, with the
 *    entries of `dist/` at the root of the archive (the convention of the desktop app: the updater extracts
 *    it into `<bin>/web/`, and `install.sh`, the setup.exe and the SEA package put the same folder there).
 *    `manifest.ts` finds it by name and the manifest lists it, kind `web`, under the same signature as the
 *    executable;
 * 4. unpacks that same archive into `<out>/<target>/web/`, beside the executable: the folder of the SEA
 *    package (the executable and its `web/`), the one the smoke test starts the daemon from. The archive
 *    is checked by being extracted by the extractor the updater uses.
 *
 * [proposta] The web is the same for every platform; the archive is still one per platform because the
 * manifest says assets by platform and the updater, `install.sh` and the setup.exe look for the one of
 * their own platform. A missing or empty `dist/` is a build error, never a warning (the release without
 * the web would install a daemon that answers the browser with a notice).
 */

export class WebBuildError extends Error {}

/** The file the notices of the web go into, at the root of the archive. */
export const WEB_NOTICES_NAME = 'THIRD_PARTY_NOTICES-web.md';

/** `<root>/packages/web/dist`: what `vite build` leaves. */
export function webDist(root: string): string {
  return path.join(root, 'packages', 'web', 'dist');
}

/** The notices of the web's production dependencies: the root file lists them. */
export function webNoticesSource(root: string): string {
  return path.join(root, 'THIRD_PARTY_NOTICES.md');
}

/** What the folder must have, relative to it. */
export const WEB_REQUIRED_FILES = ['index.html'] as const;

export interface WebRecord {
  readonly target: TargetId;
  readonly version: string;
  /** The archive, relative to `<out>/<target>/`: `otheater-web-<version>-<platform>.tar.gz`. */
  readonly archive: string;
  readonly archiveBytes: number;
  readonly archiveSha256: string;
  readonly entries: number;
  /** The notices that travel in the archive, at its root. */
  readonly notices: readonly string[];
}

/** The three variables of the build of the web. */
export interface WebBuildEnv {
  readonly OT_WEB_VERSION: string;
  readonly OT_WEB_COMMIT: string;
  readonly OT_WEB_BUILD_TIME: string;
}

export type RunWebBuild = (options: { readonly root: string; readonly env: WebBuildEnv }) => void;

/** The default: `pnpm --filter @otheater/web build` with the variables in the environment. */
export const runWebBuild: RunWebBuild = ({ root, env }) => {
  execFileSync('pnpm', ['--filter', '@otheater/web', 'build'], {
    cwd: root,
    stdio: 'inherit',
    timeout: 900_000,
    // `pnpm` is a `.cmd` shim on Windows, which `execFile` only runs through a shell.
    shell: process.platform === 'win32',
    env: { ...process.env, ...env },
  });
};

/** The commit of the build: `GITHUB_SHA` (the release runs there) or `git rev-parse HEAD`. */
export function currentCommit(root: string): string {
  const fromCi = process.env.GITHUB_SHA;
  if (fromCi !== undefined && fromCi !== '') return fromCi;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 30_000,
    }).trim();
  } catch {
    throw new WebBuildError(
      'the commit of the build is unknown: set GITHUB_SHA or build inside the repository',
    );
  }
}

export interface WebOptions {
  readonly root: string;
  readonly target: TargetId;
  readonly config: ReleaseConfig;
  /** The folder for the outputs; the archive goes in `<outDir>/<target>/`, where the build of the executable left its files. */
  readonly outDir: string;
  /** Runs `pnpm --filter @otheater/web build` first (a local build); the workflows run it in their own step. */
  readonly build?: boolean | undefined;
  readonly log?: ((line: string) => void) | undefined;
  /** Test seam: how the web is built. */
  readonly builder?: RunWebBuild | undefined;
  /** Test seam: the folder to archive, instead of `packages/web/dist`. */
  readonly folder?: string | undefined;
  /** Test seam: the clock of `OT_WEB_BUILD_TIME`. */
  readonly now?: Date | undefined;
}

/** Checks the folder and returns its entries plus the notices file of the web, sorted. */
export async function stageWeb(options: {
  readonly root: string;
  readonly folder: string;
}): Promise<{ entries: TarEntry[]; notices: string[] }> {
  const { folder } = options;
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    throw new WebBuildError(
      `the web build is not there: ${folder} (run \`pnpm --filter @otheater/web build\`)`,
    );
  }
  for (const required of WEB_REQUIRED_FILES) {
    if (!existsSync(path.join(folder, required))) {
      throw new WebBuildError(
        `the web build has no ${required}: a release without the web would install a daemon with nothing to show`,
      );
    }
  }
  const source = webNoticesSource(options.root);
  if (!existsSync(source)) {
    throw new WebBuildError(`${path.relative(options.root, source)} is not there`);
  }
  const entries = await collectEntries(folder);
  if (!entries.some((entry) => entry.kind === 'file' && entry.name !== 'index.html')) {
    throw new WebBuildError('the web build has only index.html: its assets are missing');
  }
  if (entries.some((entry) => entry.name === WEB_NOTICES_NAME)) {
    throw new WebBuildError(`the web build already has a ${WEB_NOTICES_NAME}`);
  }
  const content = readFileSync(source);
  entries.push({
    kind: 'file',
    name: WEB_NOTICES_NAME,
    executable: false,
    source: content,
    size: content.length,
  });
  entries.sort((a, b) => compareNames(a.name, b.name));
  return { entries, notices: [WEB_NOTICES_NAME] };
}

/** Builds (when asked) and archives the web of `options.target`. */
export async function buildWeb(options: WebOptions): Promise<WebRecord> {
  const log = options.log ?? (() => undefined);
  const { root, target } = options;
  const version = readBuildVersion(root, options.config.versionOverride);
  let folder = options.folder;
  if (folder === undefined) {
    if (options.build === true) {
      const env: WebBuildEnv = {
        OT_WEB_VERSION: version,
        OT_WEB_COMMIT: currentCommit(root),
        OT_WEB_BUILD_TIME: (options.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      };
      log(`web: building (version ${version}, commit ${env.OT_WEB_COMMIT.slice(0, 12)})`);
      (options.builder ?? runWebBuild)({ root, env });
    }
    folder = webDist(root);
  }
  const staged = await stageWeb({ root, folder });
  const work = path.join(options.outDir, target);
  mkdirSync(work, { recursive: true });
  const archive = webAssetName(target, version);
  log(`web: archiving ${String(staged.entries.length)} entries`);
  const written = await writeTarGz(staged.entries, path.join(work, archive));
  const unpacked = path.join(work, WEB_DIR_NAME);
  rmSync(unpacked, { recursive: true, force: true });
  await extractTarGz(path.join(work, archive), unpacked);
  const record: WebRecord = {
    target,
    version,
    archive,
    archiveBytes: written.bytes,
    archiveSha256: written.sha256,
    entries: written.entries,
    notices: staged.notices,
  };
  writeFileSync(path.join(work, 'web-record.json'), `${JSON.stringify(record, null, 2)}\n`);
  return record;
}
