// SPDX-License-Identifier: MPL-2.0
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { execRunner } from './command-runner.js';
import { createServiceElevator } from './elevate.js';
import { createServiceManager } from './index.js';
import { daemonCommandOf } from './self-command.js';
import type { ServiceInstallContext, ServiceManager, ServiceSpec } from './types.js';

/**
 * The boot task of Windows, for real (Phase 10b, P2b; docs/31). [proposta] It runs only with
 * `OT_TEST_REAL_BOOT=1`, `CI=true` and on Windows: `.github/workflows/dist-service.yml` sets the
 * first only in its `windows-boot` job, so a developer machine never gets a task. It makes the
 * `BootTrigger` task with `LogonType S4U` (no password), under a test id (`otheater-test-<hex>`,
 * never `otheater-daemon`), fires it with `schtasks /Run` (a runner does not reboot, so the boot
 * itself is not exercised [N]), waits for the `api.json` of the daemon of this checkout, and
 * removes the task. Nothing is published and nothing outside the task and a temp folder is written.
 *
 * The create goes through the real elevator (UAC, `service.elevate: run`). If the runner refuses
 * that, the test says so and runs the create as it is: the runner is already the administrator.
 * `service.console: hidden` (`conhost.exe --headless`) is the product default but is [N] on a real
 * Windows: the test tries it and, if the daemon does not come up, tries `visible` and says which
 * one worked.
 */
const ENABLED =
  process.env.OT_TEST_REAL_BOOT === '1' &&
  process.env.CI === 'true' &&
  process.platform === 'win32';

const CLI = fileURLToPath(new URL('../../dist/cli.js', import.meta.url));

const delay = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

async function waitFor(check: () => Promise<boolean> | boolean, seconds: number): Promise<boolean> {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await delay(1000);
  }
  return false;
}

describe.skipIf(!ENABLED)('the real boot task of Windows (OT_TEST_REAL_BOOT=1)', () => {
  it('makes the S4U boot task, runs it, finds the daemon up (api.json) and removes it', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'otheater-real-boot-'));
    const id = `otheater-test-${randomBytes(4).toString('hex')}`;
    const manager: ServiceManager | undefined = createServiceManager({
      platform: 'win32',
      env: process.env,
      homedir: join(scratch, 'home'),
      run: execRunner,
      tmpDir: scratch,
      id,
    });
    expect(manager).toBeDefined();
    if (manager === undefined) return;
    const elevator = createServiceElevator({
      platform: 'win32',
      mode: 'run',
      run: execRunner,
      hasTerminal: false,
      timeoutMs: 120_000,
    });
    const userId = `${process.env.USERDOMAIN ?? '.'}\\${process.env.USERNAME ?? ''}`;
    let context: ServiceInstallContext = { elevator };
    let worked: string | undefined;
    try {
      for (const consoleMode of ['hidden', 'visible'] as const) {
        const data = join(scratch, `data-${consoleMode}`);
        await mkdir(data, { recursive: true });
        // The vault of the file: the Credential Manager is not used here, and nothing is read from it.
        await writeFile(
          join(data, 'config.yaml'),
          [
            'ui:',
            '  locale: en',
            'adapters:',
            '  vault: encrypted-file',
            'vault:',
            '  scrypt: { N: 16384, r: 8, p: 1 }',
            'backup:',
            '  when: manual',
            '  content: store_only',
            'clients:',
            '  adapters:',
            '    install: off',
            '',
          ].join('\n'),
        );
        const spec: ServiceSpec = {
          id,
          command: daemonCommandOf({ command: process.execPath, args: [CLI] }, data),
          dataDir: data,
          restart: 'on_failure',
          autostart: 'boot',
          logon: 's4u',
          console: consoleMode,
          userId,
        };
        try {
          await manager.install(spec, context);
        } catch (error) {
          if (context.elevator === undefined) throw error;
          console.warn(`the elevator did not make the task (${String(error)}): running as it is`);
          context = {};
          await manager.install(spec, context);
        }
        const installed = await manager.status();
        expect(installed.installed).toBe(true);
        // `starts by itself` read from the XML that the real schtasks prints: the BootTrigger.
        expect(installed.enabled).toBe(true);
        await manager.start();
        const up = await waitFor(() => existsSync(join(data, 'api.json')), 90);
        if (up) {
          const api = JSON.parse(await readFile(join(data, 'api.json'), 'utf8')) as {
            readonly url?: unknown;
            readonly pid?: unknown;
          };
          expect(typeof api.url).toBe('string');
          expect(typeof api.pid).toBe('number');
          worked = consoleMode;
          break;
        }
        console.warn(`console: ${consoleMode}: no api.json in 90 s (N: not confirmed on Windows)`);
        await manager.stop();
        await manager.uninstall(context);
      }
      expect(worked, 'the daemon of the boot task came up with hidden or visible').toBeDefined();
      console.warn(`the boot task started the daemon with service.console: ${worked ?? '?'}`);
      await manager.stop();
    } finally {
      await manager.uninstall(context).catch((error: unknown) => {
        console.warn(`cleanup of ${id} failed: ${String(error)}`);
      });
      const after = await manager.status().catch(() => undefined);
      await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(
        () => undefined,
      );
      expect(after?.installed ?? false).toBe(false);
    }
  }, 360_000);
});
