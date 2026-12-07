// SPDX-License-Identifier: MPL-2.0
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { desktopAssetName } from '@otheater/daemon/updates/manifest';
import { readBuildVersion } from './bundle.js';
import type { ReleaseConfig } from './config.js';
import { collectEntries, compareNames, writeTarGz, type TarEntry } from './tar.js';
import { hostTarget, targetInfo, type TargetId } from './targets.js';

/**
 * The desktop app in the release (Phase 13, P7; D3, N453, N457). For each target the build:
 * 1. runs the packager of `packages/desktop` (`scripts/package.mjs`, `@electron/packager`) on the
 *    platform of the target, which leaves the app folder at `packages/desktop/out/OTheater-<platform>-<arch>/`.
 *    There is no installer of its own: the setup.exe, `install.sh` and the updater take the folder whole;
 * 2. checks the folder has what the release owes the user: the executable of the app and the notices of
 *    Electron and Chromium (`LICENSE`, `LICENSES.chromium.html`), and adds one file of notices of ours;
 * 3. writes `otheater-desktop-<version>-<platform>.tar.gz` next to the executable of the target, with the
 *    entries of the folder at the root of the archive (the convention of P8: the updater extracts it into
 *    `<bin>/desktop/`). `manifest.ts` finds it by name and the manifest lists it, kind `desktop`, under
 *    the same signature as the executable.
 *
 * `desktop.shell` of `release.config.json` says what is built: `electron`, `off` (no app in the release),
 * and `tauri`, which is reserved and refused. The packager downloads nothing here: the Electron zip comes
 * from the cache that `pnpm --filter @otheater/desktop fetch-electron` fills (N457), a step of the jobs
 * that build the release.
 */

export class DesktopBuildError extends Error {}

/** The file the notices of the app go into, at the root of the archive (next to the ones of Electron). */
export const DESKTOP_NOTICES_NAME = 'THIRD_PARTY_NOTICES-desktop.md';

/** `<root>/packages/desktop/THIRD_PARTY_NOTICES.md`: Electron's license and where Chromium's are. */
export function desktopNoticesSource(root: string): string {
  return path.join(root, 'packages', 'desktop', 'THIRD_PARTY_NOTICES.md');
}

/** The folder the packager leaves for `target`: `OTheater-<platform>-<arch>`. */
export function desktopFolder(root: string, target: TargetId): string {
  const info = targetInfo(target);
  return path.join(root, 'packages', 'desktop', 'out', `OTheater-${info.platform}-${info.arch}`);
}

/** The executable of the app inside the folder. */
export function desktopExecutable(target: TargetId): string {
  switch (target) {
    case 'win32-x64':
      return 'otheater.exe';
    case 'darwin-arm64':
      return 'OTheater.app/Contents/MacOS/OTheater';
    case 'linux-x64':
      return 'otheater';
  }
}

/**
 * What the folder must have, relative to it. `LICENSE` and `LICENSES.chromium.html` are the texts that
 * come with Electron (the MIT license of Electron, and the licenses of Chromium and what it carries):
 * redistributing the binary without them would break the licenses, so a folder without them is no release.
 */
export function desktopRequiredFiles(target: TargetId): string[] {
  return [desktopExecutable(target), 'LICENSE', 'LICENSES.chromium.html'];
}

export interface DesktopRecord {
  readonly target: TargetId;
  readonly shell: 'electron';
  readonly version: string;
  /** The archive, relative to `<out>/<target>/`: `otheater-desktop-<version>-<platform>.tar.gz`. */
  readonly archive: string;
  readonly archiveBytes: number;
  readonly archiveSha256: string;
  readonly entries: number;
  /** The licenses that travel in the archive, at its root. */
  readonly notices: readonly string[];
}

export type RunPackager = (options: {
  readonly root: string;
  readonly target: TargetId;
  readonly version: string;
}) => void;

/** The default: `node packages/desktop/scripts/package.mjs` with the target and the version in the environment. */
export const runPackager: RunPackager = ({ root, target, version }) => {
  const info = targetInfo(target);
  const script = path.join(root, 'packages', 'desktop', 'scripts', 'package.mjs');
  execFileSync(process.execPath, [script], {
    cwd: path.join(root, 'packages', 'desktop'),
    stdio: 'inherit',
    timeout: 900_000,
    env: {
      ...process.env,
      OT_DESKTOP_PLATFORM: info.platform,
      OT_DESKTOP_ARCH: info.arch,
      OT_DESKTOP_VERSION: version,
    },
  });
};

export interface DesktopOptions {
  readonly root: string;
  readonly target: TargetId;
  readonly config: ReleaseConfig;
  /** The folder for the outputs; the archive goes in `<outDir>/<target>/`, where the build of the executable left its files. */
  readonly outDir: string;
  readonly log?: ((line: string) => void) | undefined;
  /** Test seam: how the packager runs. */
  readonly packager?: RunPackager | undefined;
  /** Test seam: the app folder to archive, instead of the one the packager leaves. */
  readonly folder?: string | undefined;
}

/** Checks the folder and returns its entries plus the notices file of the app, sorted. */
export async function stageDesktop(options: {
  readonly root: string;
  readonly target: TargetId;
  readonly folder: string;
}): Promise<{ entries: TarEntry[]; notices: string[] }> {
  const { folder, target } = options;
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    throw new DesktopBuildError(`the app folder is not there: ${folder}`);
  }
  for (const required of desktopRequiredFiles(target)) {
    if (!existsSync(path.join(folder, required))) {
      throw new DesktopBuildError(
        `the app folder has no ${required}: a release of the app needs the executable and the licenses of Electron and Chromium`,
      );
    }
  }
  const source = desktopNoticesSource(options.root);
  if (!existsSync(source)) {
    throw new DesktopBuildError(`${path.relative(options.root, source)} is not there`);
  }
  const entries = await collectEntries(folder);
  if (entries.some((entry) => entry.name === DESKTOP_NOTICES_NAME)) {
    throw new DesktopBuildError(`the app folder already has a ${DESKTOP_NOTICES_NAME}`);
  }
  const content = readFileSync(source);
  entries.push({
    kind: 'file',
    name: DESKTOP_NOTICES_NAME,
    executable: false,
    source: content,
    size: content.length,
  });
  entries.sort((a, b) => compareNames(a.name, b.name));
  return { entries, notices: ['LICENSE', 'LICENSES.chromium.html', DESKTOP_NOTICES_NAME] };
}

/**
 * Builds the app of `options.target` and archives it. Returns `undefined` when `desktop.shell` is `off`
 * for the target. A target is built on its own platform only, like the executable: the Electron binary
 * is the one of the platform.
 */
export async function buildDesktop(options: DesktopOptions): Promise<DesktopRecord | undefined> {
  const log = options.log ?? (() => undefined);
  const { root, target } = options;
  const shell = options.config.desktop.shell[target];
  if (shell === 'off') {
    log(`desktop app: off for ${target} (desktop.shell)`);
    return undefined;
  }
  if (shell === 'tauri') {
    throw new DesktopBuildError(
      'desktop.shell "tauri" is reserved: there is no packager for it (D3, N453); use "electron" or "off"',
    );
  }
  const host = hostTarget();
  if (options.folder === undefined && host !== target) {
    throw new DesktopBuildError(
      `the app of ${target} has to be built on its own platform (this machine is ${host ?? `${process.platform}-${process.arch}`})`,
    );
  }
  const version = readBuildVersion(root, options.config.versionOverride);
  let folder = options.folder;
  if (folder === undefined) {
    log(`desktop app: packaging (electron, version ${version})`);
    (options.packager ?? runPackager)({ root, target, version });
    folder = desktopFolder(root, target);
  }
  const staged = await stageDesktop({ root, target, folder });
  const work = path.join(options.outDir, target);
  mkdirSync(work, { recursive: true });
  const archive = desktopAssetName(target, version);
  log(`desktop app: archiving ${String(staged.entries.length)} entries`);
  const written = await writeTarGz(staged.entries, path.join(work, archive));
  const record: DesktopRecord = {
    target,
    shell: 'electron',
    version,
    archive,
    archiveBytes: written.bytes,
    archiveSha256: written.sha256,
    entries: written.entries,
    notices: staged.notices,
  };
  writeFileSync(path.join(work, 'desktop-record.json'), `${JSON.stringify(record, null, 2)}\n`);
  return record;
}
