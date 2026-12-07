// SPDX-License-Identifier: MPL-2.0
import { delimiter, dirname, join } from 'node:path';

/**
 * Finds the `ot` the app talks to (Phase 13, P5). The app never reads the token of the daemon: it
 * runs `ot web --json --surface desktop` and `ot config get --json`, and the CLI does the rest. The
 * `ot` is the one next to the app (the installer of P7 puts it there), so the app and the daemon
 * it opens are of the same version. [proposta] The order of the candidates; `OT_DESKTOP_OT` is the
 * escape hatch for a person who keeps `ot` elsewhere and for the tests of the app.
 */

/** How to start `ot`: a program, the arguments before the real ones, and extra environment. */
export interface OtCommand {
  readonly command: string;
  /** Put before the arguments of the call (`[cli.js]` when `ot` is a script run by Node). */
  readonly prefix: readonly string[];
  /** Where it was found, for the log and the message of the dialog. */
  readonly source: 'env' | 'beside' | 'workspace' | 'path';
}

export interface ResolveOtOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
  /** The executable of the app (`process.execPath`, or the path of the packaged app). */
  readonly execPath: string;
  /** The root of the repository, when the app runs from the workspace (`pnpm --filter @otheater/desktop dev`). */
  readonly workspaceRoot?: string | undefined;
  /** Whether a file exists; a seam, so a test needs no disk. */
  readonly exists: (path: string) => boolean;
}

/** The name of the executable on `platform`. */
export function otFileName(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'ot.exe' : 'ot';
}

/**
 * The names of the executable on `platform`. The installer of Windows names it `ot.exe`; `install.sh`
 * (Linux and macOS) names it `otheater` (N303), and a hand-made folder may still call it `ot`.
 */
export function otFileNames(platform: NodeJS.Platform): readonly string[] {
  return platform === 'win32' ? ['ot.exe'] : ['ot', 'otheater'];
}

/** The places beside the app where the installer of P7 puts `ot`, in the order they are tried. */
export function besideCandidates(execPath: string, platform: NodeJS.Platform): readonly string[] {
  const here = dirname(execPath);
  return otFileNames(platform).flatMap((name) => [
    join(here, name),
    join(here, 'bin', name),
    join(here, '..', 'bin', name),
    // The folder `desktop/` next to the executable (Windows and Linux; desktop-install.ts).
    join(here, '..', name),
    // macOS: Foo.app/Contents/MacOS/Foo, with `ot` in Foo.app/Contents/Resources/bin.
    join(here, '..', 'Resources', 'bin', name),
    // macOS: the bundle inside the folder `desktop/` that install.sh puts next to `otheater`; this
    // place survives the updater of P8, which replaces the whole folder.
    join(here, '..', '..', '..', '..', name),
  ]);
}

/** Where `ot` is, or `undefined` when no place has it. */
export function resolveOt(options: ResolveOtOptions): OtCommand | undefined {
  const fromEnv = options.env.OT_DESKTOP_OT;
  if (fromEnv !== undefined && fromEnv !== '' && options.exists(fromEnv)) {
    return { command: fromEnv, prefix: [], source: 'env' };
  }
  for (const candidate of besideCandidates(options.execPath, options.platform)) {
    if (options.exists(candidate)) return { command: candidate, prefix: [], source: 'beside' };
  }
  if (options.workspaceRoot !== undefined) {
    const cli = join(options.workspaceRoot, 'packages', 'daemon', 'dist', 'cli.js');
    if (options.exists(cli)) {
      // The daemon has native modules built for Node, so the CLI runs under Node, not under Electron.
      const node = options.env.OT_DESKTOP_NODE;
      return {
        command: node === undefined || node === '' ? 'node' : node,
        prefix: [cli],
        source: 'workspace',
      };
    }
  }
  // The `PATH` last: a development machine with `ot` installed, and the user of a portable folder.
  const separator = options.platform === 'win32' ? ';' : delimiter;
  for (const folder of (options.env.PATH ?? '').split(separator)) {
    if (folder === '') continue;
    for (const name of otFileNames(options.platform)) {
      const candidate = join(folder, name);
      if (options.exists(candidate)) return { command: candidate, prefix: [], source: 'path' };
    }
  }
  return undefined;
}
