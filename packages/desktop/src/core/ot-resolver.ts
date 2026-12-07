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
 * The places beside the app where the installers of P7 put `ot`, in the order they are tried. The
 * app itself is named `otheater` too (scripts/package.mjs), so that name is looked for only outside
 * the folder of the app: next to the folder `desktop/` (Linux) and next to the folder that holds
 * the bundle (macOS), which also survive the updater of P8, which replaces the whole folder.
 */
export function besideCandidates(execPath: string, platform: NodeJS.Platform): readonly string[] {
  const here = dirname(execPath);
  const ot = otFileName(platform);
  const candidates = [
    join(here, ot),
    join(here, 'bin', ot),
    join(here, '..', 'bin', ot),
    join(here, '..', ot),
    // macOS: Foo.app/Contents/MacOS/Foo, with `ot` in Foo.app/Contents/Resources/bin.
    join(here, '..', 'Resources', 'bin', ot),
  ];
  if (platform === 'win32') return candidates;
  // install.sh (N303): <app>/bin/otheater, with the app in <app>/bin/desktop/.
  const named =
    platform === 'darwin'
      ? join(here, '..', '..', '..', '..', 'otheater')
      : join(here, '..', 'otheater');
  return [...candidates, named];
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
  // install.sh links its `otheater` as `ot` in the PATH, so `ot` is the one name looked for here.
  const name = otFileName(options.platform);
  const separator = options.platform === 'win32' ? ';' : delimiter;
  for (const folder of (options.env.PATH ?? '').split(separator)) {
    if (folder === '') continue;
    const candidate = join(folder, name);
    if (options.exists(candidate)) return { command: candidate, prefix: [], source: 'path' };
  }
  return undefined;
}
