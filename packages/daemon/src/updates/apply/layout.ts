// SPDX-License-Identifier: MPL-2.0
import { basename, dirname, join } from 'node:path';
import { DESKTOP_DIR_NAME } from '@otheater/protocol';

/**
 * Where the files of an installation are (Phase 10, P8; architecture 5.21). [proposta]
 * - `<folder>/ot[.exe]`: the version that runs;
 * - `<folder>/previous/ot[.exe]`: the one before it (only one, so a rollback has something to go back to);
 * - `<folder>/staging/ot[.exe]`: the version that was downloaded and checked (P7), put beside the
 *   executable so that the swap is a rename inside one volume;
 * - `<folder>/update-state.json`: the journal of the swap, one step at a time.
 *
 * The desktop app (Phase 13, P8; [proposta]) is one more component with the same three places:
 * `<folder>/desktop/` runs, `<folder>/previous/desktop/` is the one before it and
 * `<folder>/staging/desktop/` is the new one, taken out of its archive by the applier. The daemon
 * and the app move together or not at all; an installation without `desktop/` never gets any of them.
 */
export interface InstallLayout {
  readonly folder: string;
  /** The running executable. */
  readonly exe: string;
  readonly previousDir: string;
  readonly previousExe: string;
  readonly stagingDir: string;
  readonly stagingExe: string;
  /** The folder of the desktop app (it exists only where the app is installed). */
  readonly desktopDir: string;
  readonly previousDesktopDir: string;
  readonly stagingDesktopDir: string;
  readonly journal: string;
}

/** The layout of the installation whose executable is `exe` (an absolute path). */
export function layoutOf(exe: string): InstallLayout {
  const folder = dirname(exe);
  const name = basename(exe);
  const previousDir = join(folder, 'previous');
  const stagingDir = join(folder, 'staging');
  return {
    folder,
    exe,
    previousDir,
    previousExe: join(previousDir, name),
    stagingDir,
    stagingExe: join(stagingDir, name),
    desktopDir: join(folder, DESKTOP_DIR_NAME),
    previousDesktopDir: join(previousDir, DESKTOP_DIR_NAME),
    stagingDesktopDir: join(stagingDir, DESKTOP_DIR_NAME),
    journal: join(folder, 'update-state.json'),
  };
}
