// SPDX-License-Identifier: MPL-2.0
import { realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Where the build of the web interface is (Phase 12, P4). [proposta] The order, from the first that
 * has an `index.html`:
 *
 * 1. `web.dist_dir`, when set (absolute, or `~/...`): if it has no `index.html` nothing else is
 *    tried, because the owner pointed at that folder;
 * 2. the `dist` of `packages/web`, found from the place of this module (a checkout, or a build of it);
 * 3. the `web` folder beside the binary of the daemon (what a release carries), then its `dist`.
 */

export interface WebDistOptions {
  /** `web.dist_dir`, as written (may start with `~`). */
  readonly configured?: string | undefined;
  /** The home folder, for a `dist_dir` that starts with `~`. */
  readonly home: string;
  /** The binary of the daemon (`process.execPath`); a test passes its own. */
  readonly execPath?: string;
  /** The URL of the module that looks for the checkout (`import.meta.url`); a test passes its own. */
  readonly moduleUrl?: string;
}

/** `~` and `~/x` as an absolute path under `home`; any other path is resolved as it is. */
export function expandHomePath(path: string, home: string): string {
  if (path === '~') return home;
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(home, path.slice(2));
  return isAbsolute(path) ? resolve(path) : resolve(home, path);
}

async function hasIndex(dir: string): Promise<string | undefined> {
  try {
    const real = await realpath(dir);
    const file = await stat(join(real, 'index.html'));
    return file.isFile() ? real : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The folder of the build (resolved with `realpath`, so what is served from it can be checked
 * against it), or `undefined` when none has an `index.html`.
 */
export async function resolveWebDist(options: WebDistOptions): Promise<string | undefined> {
  if (options.configured !== undefined) {
    return hasIndex(expandHomePath(options.configured, options.home));
  }
  const moduleUrl = options.moduleUrl ?? import.meta.url;
  const here = dirname(fileURLToPath(moduleUrl));
  // `packages/daemon/{src,dist}/api/web` -> `packages/web/dist`.
  const beside = dirname(options.execPath ?? process.execPath);
  const candidates = [
    resolve(here, '..', '..', '..', '..', 'web', 'dist'),
    join(beside, 'web'),
    join(beside, 'web', 'dist'),
  ];
  for (const candidate of candidates) {
    const found = await hasIndex(candidate);
    if (found !== undefined) return found;
  }
  return undefined;
}
