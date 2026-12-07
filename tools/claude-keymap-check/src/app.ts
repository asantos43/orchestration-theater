// SPDX-License-Identifier: MPL-2.0
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { openAsar, type AsarArchive } from './asar.js';
import { extractAll, type Extraction, type SourceText } from './extract.js';

/** Where the Linux package puts the app (no user name in it). */
export const DEFAULT_APP_DIR_LINUX = '/usr/lib/claude-desktop';
export const APP_DIR_ENV = 'OT_CLAUDE_DESKTOP_DIR';

/** The biggest file the scan reads as text: the bundles of the app are some megabytes. */
const MAX_SCRIPT_BYTES = 64 * 1024 * 1024;

export interface AppVersion {
  /** The `version` of the `package.json` inside the archive that has one. */
  readonly app: string | undefined;
  /** The text of the `version` file next to the app (the Electron version in the Linux package). */
  readonly runtime: string | undefined;
}

export interface AppScan extends Extraction {
  readonly version: AppVersion;
  readonly archives: readonly string[];
  readonly scripts: number;
}

export class AppNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppNotFoundError';
  }
}

/** The folder of the app: the argument, then the variable, then the default of the platform. */
export function resolveAppDir(
  argument: string | undefined,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): string {
  const chosen = argument ?? env[APP_DIR_ENV];
  if (chosen !== undefined && chosen !== '') return chosen;
  if (platform === 'linux') return DEFAULT_APP_DIR_LINUX;
  throw new AppNotFoundError(`Give the folder of the app as an argument or in ${APP_DIR_ENV}.`);
}

/** The `.asar` files of the app: a file, a folder that has them, or its `resources` folder. */
export function findArchives(dir: string): string[] {
  if (!existsSync(dir)) throw new AppNotFoundError(`Not found: ${dir}`);
  if (statSync(dir).isFile()) return [dir];
  for (const candidate of [dir, join(dir, 'resources'), join(dir, 'Contents', 'Resources')]) {
    if (!existsSync(candidate) || !statSync(candidate).isDirectory()) continue;
    const found = readdirSync(candidate)
      .filter((name) => name.endsWith('.asar'))
      .sort()
      .map((name) => join(candidate, name));
    if (found.length > 0) return found;
  }
  throw new AppNotFoundError(`No .asar archive in ${dir}`);
}

function readPackageVersion(archive: AsarArchive): string | undefined {
  if (!archive.has('package.json')) return undefined;
  try {
    const parsed = JSON.parse(archive.read('package.json').toString('utf8')) as {
      version?: unknown;
    };
    return typeof parsed.version === 'string' ? parsed.version : undefined;
  } catch {
    return undefined;
  }
}

function readRuntimeVersion(dir: string): string | undefined {
  const file = join(dir, 'version');
  try {
    return readFileSync(file, 'utf8').trim() || undefined;
  } catch {
    return undefined;
  }
}

function* scripts(archive: AsarArchive): Generator<SourceText> {
  for (const path of archive.paths) {
    if (!/\.(?:js|mjs|cjs)$/.test(path) || path.includes('node_modules/')) continue;
    const data = archive.read(path);
    if (data.length > MAX_SCRIPT_BYTES) continue;
    yield { path, text: data.toString('utf8') };
  }
}

/** Reads the app in `dir` and returns what its shortcuts are, and its version. */
export function scanApp(dir: string): AppScan {
  const archivePaths = findArchives(dir);
  const files: SourceText[] = [];
  let app: string | undefined;
  const archives: AsarArchive[] = archivePaths.map((path) => openAsar(path));
  try {
    for (const archive of archives) {
      app ??= readPackageVersion(archive);
      for (const file of scripts(archive)) files.push(file);
    }
  } finally {
    for (const archive of archives) archive.close();
  }
  const extraction = extractAll(files);
  const runtimeDir = statSync(dir).isFile() ? undefined : dir;
  return {
    ...extraction,
    version: {
      app,
      runtime: runtimeDir === undefined ? undefined : readRuntimeVersion(runtimeDir),
    },
    archives: archivePaths,
    scripts: files.length,
  };
}
