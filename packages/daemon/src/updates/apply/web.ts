// SPDX-License-Identifier: MPL-2.0
import { mkdir, rename, rm } from 'node:fs/promises';
import { crashPoint } from '../../chaos/crash-points.js';
import { retryFs, type FsRetryPolicy } from './fs-retry.js';
import type { InstallLayout } from './layout.js';
import { exists } from './swap.js';

/**
 * The folder of the web interface in a swap (Phase 13, P7b; [proposta]). It has the same three places
 * as the app (`web/`, `previous/web/`, `staging/web/`) and the same rule, a rename inside one volume,
 * but a different weight: the daemon starts and runs without `web/` (it only answers the browser with
 * a notice), so a web that cannot be placed or put back is told (a note in the journal, which the new
 * daemon turns into the notice `update_web_not_placed` or `update_web_rollback_failed`) and never stops or undoes the update of the daemon.
 *
 * The state of the folders says where a swap stopped, and each function looks at what is there, so a
 * recovery runs them again:
 * - S0: `web/` is the old web (or absent, in an installation from before the release carried it),
 *   `staging/web/` the new one;
 * - S1: `web/` is gone, `previous/web/` is the old web (after the move in {@link placeWeb});
 * - S2: `web/` is the new web, `previous/web/` the old one (nothing is left in `staging/web/`).
 * `staging/web/` existing is what says there is still something to place.
 */

export const WEB_CRASH_POINTS = {
  /** The old web is at `previous/web/` and the new one is not in place yet (S1). */
  afterMovePreviousWeb: 'web.after_move_previous',
  /** The new web is `web/` and the journal does not say so yet (S2). */
  afterPlaceWeb: 'web.after_place',
  /** The way back of the old web is about to run (a rollback). */
  beforeRestoreWeb: 'web.before_restore',
} as const;

/**
 * S0 to S2: the old web (if there is one) is kept at `previous/web/`, replacing an older copy, and
 * the new one becomes `web/`. Does nothing when `staging/web/` is not there (already placed or
 * never staged). Returns whether a web was placed.
 */
export async function placeWeb(layout: InstallLayout, retry?: FsRetryPolicy): Promise<boolean> {
  if (!(await exists(layout.stagingWebDir))) return false;
  if (await exists(layout.webDir)) {
    await mkdir(layout.previousDir, { recursive: true });
    await retryFs(
      'rm previous web',
      () => rm(layout.previousWebDir, { recursive: true, force: true }),
      retry,
    );
    await retryFs(
      'move web to previous',
      () => rename(layout.webDir, layout.previousWebDir),
      retry,
    );
    await crashPoint(WEB_CRASH_POINTS.afterMovePreviousWeb);
  }
  await retryFs('place staged web', () => rename(layout.stagingWebDir, layout.webDir), retry);
  await crashPoint(WEB_CRASH_POINTS.afterPlaceWeb);
  return true;
}

/**
 * Takes the old web back (S1 or S2): what is at `web/` (the new web, or nothing) is removed and
 * `previous/web/` takes its place. Does nothing when there is no `previous/web/` (the installation
 * had no web before: the new one stays, it is better than none). Only to be called for a swap that
 * placed a web: a `previous/web/` that an older swap left is not this swap's.
 */
export async function restoreWeb(layout: InstallLayout, retry?: FsRetryPolicy): Promise<void> {
  if (!(await exists(layout.previousWebDir))) return;
  await crashPoint(WEB_CRASH_POINTS.beforeRestoreWeb);
  await retryFs('rm new web', () => rm(layout.webDir, { recursive: true, force: true }), retry);
  await retryFs('restore previous web', () => rename(layout.previousWebDir, layout.webDir), retry);
}

/**
 * Puts the old web back when {@link placeWeb} stopped half way (S1 to S0): only when `web/` is gone
 * and `previous/web/` is there, so a `previous/web/` left by an older swap never replaces a web
 * that is in use.
 */
export async function undoMoveWeb(layout: InstallLayout, retry?: FsRetryPolicy): Promise<void> {
  if (await exists(layout.webDir)) return;
  if (!(await exists(layout.previousWebDir))) return;
  await retryFs('undo move web', () => rename(layout.previousWebDir, layout.webDir), retry);
}
