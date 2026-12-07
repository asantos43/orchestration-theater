// SPDX-License-Identifier: MPL-2.0
import { chmod, copyFile, link, mkdir, rename, rm, stat } from 'node:fs/promises';
import { crashPoint } from '../../chaos/crash-points.js';
import { retryFs, type FsRetryPolicy } from './fs-retry.js';
import type { InstallLayout } from './layout.js';

/**
 * The file moves of a swap (Phase 10, P8). Each is a rename or a link inside one folder tree, so it
 * is atomic, and `ot` is never absent: the old executable is first linked to `previous/` (a
 * hard link; a copy where the volume has no links), and only then does the new one replace it by
 * a rename. [proposta] This is one step more careful than "rename `ot` to `previous/ot`, then
 * `staging/ot` to `ot`" (docs/21): between those two renames there would be no executable at all.
 */

const EXECUTABLE_MODE = 0o755;

/**
 * The named points of the file moves where the chaos tests kill the applier (Phase 11, P6; docs/23):
 * between the calls of one step, where the journal and the disk can disagree. Free while no plan is armed.
 */
export const SWAP_CRASH_POINTS = {
  beforeLink: 'swap.before_link',
  /** The old `previous/` copy is gone and the new link is not made yet. */
  afterUnlinkPrevious: 'swap.after_unlink_previous',
  afterLink: 'swap.after_link',
  beforePlace: 'swap.before_place',
  /** The new executable is the executable and the journal still says `linked`. */
  afterPlace: 'swap.after_place',
  beforeRestore: 'swap.before_restore',
  afterRestore: 'swap.after_restore',
  beforeClearStaging: 'swap.before_clear_staging',
  /** The folder of the app is at `previous/desktop/` and the new one is not in place yet (Phase 13, P8). */
  afterMovePreviousDesktop: 'swap.after_move_previous_desktop',
  /** The new executable is in place and the new folder of the app is not (the app moves second). */
  beforePlaceDesktop: 'swap.before_place_desktop',
  afterPlaceDesktop: 'swap.after_place_desktop',
  beforeRestoreDesktop: 'swap.before_restore_desktop',
  afterRestoreDesktop: 'swap.after_restore_desktop',
} as const;

export async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * Puts the running executable at `previous/`, replacing the one that was there. `retry` is the policy
 * of every file call below: a hold of the file that ends in a moment is not a failed step.
 */
export async function linkPrevious(layout: InstallLayout, retry?: FsRetryPolicy): Promise<void> {
  await crashPoint(SWAP_CRASH_POINTS.beforeLink);
  await mkdir(layout.previousDir, { recursive: true });
  await retryFs('rm previous', () => rm(layout.previousExe, { force: true }), retry);
  await crashPoint(SWAP_CRASH_POINTS.afterUnlinkPrevious);
  try {
    await link(layout.exe, layout.previousExe);
  } catch {
    await retryFs('copy previous', () => copyFile(layout.exe, layout.previousExe), retry);
    await chmod(layout.previousExe, EXECUTABLE_MODE);
  }
  await crashPoint(SWAP_CRASH_POINTS.afterLink);
}

/** Makes the staged executable the executable. The old one is still at `previous/`. */
export async function placeStaged(layout: InstallLayout, retry?: FsRetryPolicy): Promise<void> {
  await crashPoint(SWAP_CRASH_POINTS.beforePlace);
  await chmod(layout.stagingExe, EXECUTABLE_MODE);
  await retryFs('place staged', () => rename(layout.stagingExe, layout.exe), retry);
  await crashPoint(SWAP_CRASH_POINTS.afterPlace);
}

/** Takes the old executable back: `previous/` replaces the executable. */
export async function restorePrevious(layout: InstallLayout, retry?: FsRetryPolicy): Promise<void> {
  await crashPoint(SWAP_CRASH_POINTS.beforeRestore);
  await retryFs('restore previous', () => rename(layout.previousExe, layout.exe), retry);
  await crashPoint(SWAP_CRASH_POINTS.afterRestore);
}

/** Forgets the copy at `previous/` (the swap did not get to place the new one). */
export async function undoLink(layout: InstallLayout, retry?: FsRetryPolicy): Promise<void> {
  await retryFs('rm previous', () => rm(layout.previousExe, { force: true }), retry);
}

/** Removes what is left of the staging folder. */
export async function clearStaging(layout: InstallLayout, retry?: FsRetryPolicy): Promise<void> {
  await crashPoint(SWAP_CRASH_POINTS.beforeClearStaging);
  await retryFs('rm staging', () => rm(layout.stagingDir, { recursive: true, force: true }), retry);
}

/**
 * The folder of the desktop app moves with the executable (Phase 13, P8; [proposta]): the same three
 * places (`desktop/`, `previous/desktop/`, `staging/desktop/`) and the same rule, a rename inside one
 * volume. The state of the folders on the disk says where a swap stopped, so each function looks at
 * what is there and can run again after a stop:
 * - S0: `desktop/` is the old app, `staging/desktop/` the new one;
 * - S1: `desktop/` is gone, `previous/desktop/` is the old app (after {@link movePreviousDesktop});
 * - S2: `desktop/` is the new app, `previous/desktop/` the old one (after {@link placeDesktop}).
 * The executable is placed before the app, so S1 with the new executable in place is a swap that
 * goes on, and S1 with the old one is a swap that goes back ({@link restoreDesktop}).
 */

/** S0 to S1: the old folder of the app is kept at `previous/desktop/`, replacing an older copy. */
export async function movePreviousDesktop(
  layout: InstallLayout,
  retry?: FsRetryPolicy,
): Promise<void> {
  await mkdir(layout.previousDir, { recursive: true });
  await retryFs(
    'rm previous desktop',
    () => rm(layout.previousDesktopDir, { recursive: true, force: true }),
    retry,
  );
  await retryFs(
    'move desktop to previous',
    () => rename(layout.desktopDir, layout.previousDesktopDir),
    retry,
  );
  await crashPoint(SWAP_CRASH_POINTS.afterMovePreviousDesktop);
}

/** S1 to S2: the new folder of the app becomes `desktop/`. */
export async function placeDesktop(layout: InstallLayout, retry?: FsRetryPolicy): Promise<void> {
  await crashPoint(SWAP_CRASH_POINTS.beforePlaceDesktop);
  await retryFs(
    'place staged desktop',
    () => rename(layout.stagingDesktopDir, layout.desktopDir),
    retry,
  );
  await crashPoint(SWAP_CRASH_POINTS.afterPlaceDesktop);
}

/** Whether the swap stopped between the move of the old app and the place of the new one (S1). */
export async function desktopHalfSwapped(layout: InstallLayout): Promise<boolean> {
  return (
    !(await exists(layout.desktopDir)) &&
    (await exists(layout.previousDesktopDir)) &&
    (await exists(layout.stagingDesktopDir))
  );
}

/**
 * Takes the old folder of the app back (S1 or S2 to S0 as far as the old app goes): what is at
 * `desktop/` (the new app, or nothing) is removed and `previous/desktop/` takes its place. Does
 * nothing when there is no `previous/desktop/` (the swap never moved it). Only to be called for a
 * swap that has the app in it: a `previous/desktop/` that an older swap left is not this swap's.
 */
export async function restoreDesktop(layout: InstallLayout, retry?: FsRetryPolicy): Promise<void> {
  if (!(await exists(layout.previousDesktopDir))) return;
  await crashPoint(SWAP_CRASH_POINTS.beforeRestoreDesktop);
  await retryFs(
    'rm new desktop',
    () => rm(layout.desktopDir, { recursive: true, force: true }),
    retry,
  );
  await retryFs(
    'restore previous desktop',
    () => rename(layout.previousDesktopDir, layout.desktopDir),
    retry,
  );
  await crashPoint(SWAP_CRASH_POINTS.afterRestoreDesktop);
}

/**
 * Puts the old app back when the swap goes back before the new executable was placed (S1 to S0): only
 * when `desktop/` is gone and `previous/desktop/` is there, so a `previous/desktop/` left by an older
 * swap never replaces the folder that is in use.
 */
export async function undoMoveDesktop(layout: InstallLayout, retry?: FsRetryPolicy): Promise<void> {
  if (await exists(layout.desktopDir)) return;
  if (!(await exists(layout.previousDesktopDir))) return;
  await retryFs(
    'undo move desktop',
    () => rename(layout.previousDesktopDir, layout.desktopDir),
    retry,
  );
}
