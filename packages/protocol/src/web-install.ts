// SPDX-License-Identifier: MPL-2.0

/**
 * Where the web interface is in an installation, and how the release names it (Phase 13, P7b; docs/33;
 * [proposta]). The same agreement as `desktop-install.ts` makes for the app, for the three that share it:
 * the daemon (`resolveWebDist` looks for `<beside the binary>/web`), the installers (`install.sh`, the
 * setup.exe) and the updater of the daemon (N73).
 *
 * - The folder of the web is `web/`, beside the executable `ot` (`<folder>/ot[.exe]`, `<folder>/web/index.html`):
 *   it is the `dist` of `vite build` of `packages/web`, whole.
 * - The release carries the folder as one archive per platform, a gzipped tar
 *   (`otheater-web-<version>-<platform>.tar.gz`) whose entries are the files of the folder at its root
 *   (`./index.html`, `./assets/...`, with no `web/` prefix). The web is the same on every platform;
 *   there is one archive per platform because the manifest lists the files of a platform, and that
 *   keeps the manifest and the updater as they are for the executable and the app. The manifest lists
 *   it with the kind `web` and a SHA-256 of its own, under the same signature as the executable.
 */

/** The name of the folder of the web interface, beside the executable of the daemon. */
export const WEB_DIR_NAME = 'web';

/** The extension of the archive of the web in a release. */
export const WEB_ARCHIVE_EXTENSION = '.tar.gz';

/** `otheater-web-<semver>-<platform>.tar.gz`: the archive of the web as the release names it. */
export function webAssetName(platform: string, version: string): string {
  return `otheater-web-${version.split('+')[0] ?? version}-${platform}${WEB_ARCHIVE_EXTENSION}`;
}
