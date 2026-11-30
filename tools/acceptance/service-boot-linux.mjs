// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/restrict-template-expressions -- a plain script that imports the compiled package at run time: there are no types to check against */
// The driver of the `linux-boot` job of `.github/workflows/dist-service.yml` (Phase 10b, P2a). Started
// by `service-boot-linux.sh` on a disposable CI runner, never by hand and never on a developer machine.
//
//   node service-boot-linux.mjs <install|uninstall|status> <id> <data dir> [user_linger|system]
//
// It uses the compiled service of the daemon (`packages/daemon/dist/service`), with a TEST id (never
// `otheater-daemon`) and a command that does nothing but write `api.json` into the data folder and
// wait: that file is the proof that the unit came up. `install` is `autostart: boot` in the scope
// given; the elevation is the product's own (`sudo`, which a runner has without a password).
import { pathToFileURL } from 'node:url';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [action, id, dataDir, scope = 'user_linger'] = process.argv.slice(2);
if (
  !['install', 'uninstall', 'status'].includes(action ?? '') ||
  !id?.startsWith('otheater-test-') ||
  dataDir === undefined
) {
  console.error(
    'usage: service-boot-linux.mjs <install|uninstall|status> <otheater-test-id> <data dir> [scope]',
  );
  process.exit(2);
}

const root = resolve(import.meta.dirname, '..', '..');
const service = await import(
  pathToFileURL(join(root, 'packages', 'daemon', 'dist', 'service', 'index.js')).href
);

const manager = service.createServiceManager({
  platform: 'linux',
  env: process.env,
  homedir: homedir(),
  uid: process.getuid?.(),
  run: service.execRunner,
  tmpDir: tmpdir(),
  id,
});
const elevator = service.createServiceElevator({
  platform: 'linux',
  mode: 'run',
  run: service.execRunner,
  hasTerminal: true,
  timeoutMs: 120_000,
});

// The "daemon" of the test: it writes `api.json` (as the real one does when it is up) and waits.
const script =
  "require('node:fs').writeFileSync(require('node:path').join(process.argv[1], 'api.json'), JSON.stringify({ test: true, pid: process.pid })); setInterval(() => {}, 1e9)";

try {
  if (action === 'install') {
    const result = await manager.install(
      {
        id,
        command: { command: process.execPath, args: ['-e', script, dataDir] },
        dataDir,
        restart: 'on_failure',
        autostart: 'boot',
        console: 'hidden',
        scope: scope === 'system' ? 'system' : 'user',
        path: process.env.PATH,
      },
      { elevator },
    );
    console.log(JSON.stringify({ action, result }));
  } else if (action === 'uninstall') {
    await manager.uninstall({ elevator });
    console.log(JSON.stringify({ action, status: await manager.status() }));
  } else {
    console.log(JSON.stringify({ action, status: await manager.status() }));
  }
} catch (error) {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  console.error(`${action} failed: ${text}`);
  if (error?.outcome !== undefined) console.error(JSON.stringify(error.outcome));
  if (error?.detail !== undefined) console.error(error.detail);
  process.exit(1);
}
