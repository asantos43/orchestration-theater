// SPDX-License-Identifier: MPL-2.0
// Downloads the Electron binary on purpose (N457). `pnpm install` runs no install scripts here, so
// `node_modules/electron/dist` does not exist until this script runs. It runs the own `install.js`
// of the `electron` package, which downloads `electron-v<version>-<platform>-<arch>.zip` from the
// GitHub releases of `electron/electron` and checks it against the SHASUMS256 the package ships in
// `checksums.json` (it never trusts a checksum downloaded next to the file). The zip stays in the
// cache of `@electron/get` (`electron_config_cache` or the default), which `package.mjs` reuses.
// Run it in the CI jobs of the app and once on a development machine; nothing else runs it.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const installScript = require.resolve('electron/install.js');
const folder = dirname(installScript);
const { version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));

const env = { ...process.env };
// The checksums of the package, never the remote ones.
delete env.electron_use_remote_checksums;
delete env.npm_config_electron_use_remote_checksums;
delete env.ELECTRON_SKIP_BINARY_DOWNLOAD;

console.info(
  `[fetch-electron] Electron ${version}: downloading the binary (checked by the SHASUMS256 of the package)`,
);
const result = spawnSync(process.execPath, [installScript], { stdio: 'inherit', env });
if (result.status !== 0) {
  console.error('[fetch-electron] the download failed');
  process.exit(result.status ?? 1);
}
const pathFile = join(folder, 'path.txt');
if (!existsSync(pathFile)) {
  console.error('[fetch-electron] the download ended but the binary is not in place (no path.txt)');
  process.exit(1);
}
console.info(
  `[fetch-electron] ready: ${join(folder, 'dist', readFileSync(pathFile, 'utf8').trim())}`,
);
