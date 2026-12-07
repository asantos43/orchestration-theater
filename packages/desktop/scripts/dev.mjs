// SPDX-License-Identifier: MPL-2.0
// Opens the app against the daemon of the workspace: `pnpm --filter @otheater/desktop dev`. It needs
// the binary (`pnpm --filter @otheater/desktop fetch-electron`, once) and a built daemon
// (`pnpm build`), whose `ot` the app finds through OT_DESKTOP_WORKSPACE. It stops with `Ctrl+C`.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = join(packageRoot, '..', '..');
const require = createRequire(import.meta.url);

let electron;
try {
  // The `electron` package exports the path of the binary and throws when it was never downloaded.
  electron = require('electron');
} catch (error) {
  console.error(`[dev] ${error.message}`);
  console.error('[dev] run `pnpm --filter @otheater/desktop fetch-electron` first');
  process.exit(1);
}

const args = ['.'];
// [N] On Linux the sandbox of Chromium needs `chrome-sandbox` with the setuid bit; a development
// machine without it can ask for `OT_DESKTOP_NO_SANDBOX=1`. Never set it in a packaged app.
if (process.env.OT_DESKTOP_NO_SANDBOX === '1') args.push('--no-sandbox');
const child = spawn(electron, args, {
  cwd: packageRoot,
  stdio: 'inherit',
  env: { ...process.env, OT_DESKTOP_WORKSPACE: process.env.OT_DESKTOP_WORKSPACE ?? repositoryRoot },
});
child.on('exit', (code) => {
  process.exit(code ?? 0);
});
