// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Where the desktop app is in an installation, and how it tells the daemon it is open (Phase 13, P8;
 * docs/33; [proposta]). One place for what the installers (P7), the app (P5) and the updater of the
 * daemon (N73) have to agree on, so none of them guesses the other's paths.
 *
 * - The folder of the app is `desktop/`, beside the executable `ot` (`<folder>/ot[.exe]`,
 *   `<folder>/desktop/`): it is what `@electron/packager` generates, whole. An installation without
 *   the app has no such folder and the updater changes nothing about it.
 * - The release carries the folder as one archive per platform, a gzipped tar
 *   (`otheater-desktop-<version>-<platform>.tar.gz`) whose entries are the files of the folder at its root
 *   (`./otheater-desktop`, `./resources/...`, with no `desktop/` prefix). The manifest lists it with the
 *   kind `desktop` and a SHA-256 of its own, under the same signature as the executable.
 * - An app that is open writes `desktop-presence.json` in the data folder of the daemon when it starts
 *   and removes it when it quits. The daemon reads it to know whether the app is open (the pid must be
 *   alive: a file left by a crash does not count) and which file to run to open it again.
 */

/** The name of the folder of the app, beside the executable of the daemon. */
export const DESKTOP_DIR_NAME = 'desktop';

/** The extension of the archive of the app in a release. */
export const DESKTOP_ARCHIVE_EXTENSION = '.tar.gz';

/** `otheater-desktop-<semver>-<platform>.tar.gz`: the archive of the app as the release names it. */
export function desktopAssetName(platform: string, version: string): string {
  return `otheater-desktop-${version.split('+')[0] ?? version}-${platform}${DESKTOP_ARCHIVE_EXTENSION}`;
}

/** The file, in the data folder of the daemon, with which an open app says it is there. */
export const DESKTOP_PRESENCE_FILE = 'desktop-presence.json';

export const DesktopPresenceSchema = z.strictObject({
  v: z.literal(1),
  /** The process of the app (the main one): it must be alive for the app to count as open. */
  pid: z.int().min(1),
  /** The version of the app. */
  version: z.string().min(1).max(64),
  /**
   * The absolute path of the executable the app runs from; it is where the daemon opens it again, and
   * it must be inside the folder of the app (`desktop/`), or the daemon does not open it.
   */
  exe: z.string().min(1).max(1024),
  startedAt: z.int().min(0),
});
export type DesktopPresence = z.infer<typeof DesktopPresenceSchema>;
