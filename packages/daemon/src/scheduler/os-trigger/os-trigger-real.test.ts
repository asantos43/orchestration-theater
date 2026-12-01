// SPDX-License-Identifier: MPL-2.0
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { OsTriggerError, type OsTriggerSpec } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import { execRunner } from '../../service/command-runner.js';
import { createOsTrigger } from './index.js';
import { windowsUserId } from './no-login.js';

/**
 * The OS triggers for real, with nobody logged in (Phase 10b, P4; docs/31). [proposta] It runs only
 * with `OT_TEST_REAL_OS_TRIGGER=1` and `CI=true`: `.github/workflows/dist-service.yml` sets the first
 * only in its `os-trigger` job, so a developer machine never gets a timer or a task. Every name has
 * the test prefix (`otheater-test-<hex>-`, never `otheater-run-`) and everything is removed at the end.
 * Nothing is published.
 *
 * - Linux (`service.linux_scope: user_linger`): a real `systemd --user` timer for the next minute
 *   (with `WakeSystem=true`, as the product writes it), while the job has ended the other sessions of
 *   the user and linger is on. The proof is that the marker file appears. [N] `WakeSystem=` is said
 *   by `systemd.timer(5)` to need privileges that the user manager may not have: if the timer does
 *   not ring, the test prints the status of the units, which is the evidence that decides it.
 * - Windows (`service.windows_logon: s4u`): the task is made with `LogonType S4U` (no password), is
 *   read back, is started with `schtasks /Run` (a runner does not wait for the minute: it is the
 *   same task, with the same logon, with no interactive session) and removed. A runner is already
 *   the administrator, so it cannot say whether a plain user may create an S4U task [N]; when
 *   `/Create` is refused (`denied`) the test says so, and the service turns the trigger off.
 * - macOS: nothing real. A LaunchDaemon has no user domain for the trigger, so it is off (D11) and
 *   the policy is covered by `no-login.test.ts`.
 */
const ENABLED = process.env.OT_TEST_REAL_OS_TRIGGER === '1' && process.env.CI === 'true';

const delay = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

async function waitFor(check: () => boolean, seconds: number): Promise<boolean> {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    if (check()) return true;
    await delay(1000);
  }
  return check();
}

describe.skipIf(!ENABLED)('the real OS trigger of this runner (OT_TEST_REAL_OS_TRIGGER=1)', () => {
  it('rings with no login session and is removed', { timeout: 300_000 }, async (ctx) => {
    const platform = process.platform;
    if (platform !== 'linux' && platform !== 'win32') {
      ctx.skip(`no real trigger to try on ${platform}`);
      return;
    }
    const scratch = await mkdtemp(join(tmpdir(), 'otheater-real-trigger-'));
    const prefix = `otheater-test-${randomBytes(4).toString('hex')}-`;
    const marker = join(scratch, 'fired.txt');
    const script = join(scratch, 'fire.cjs');
    await writeFile(
      script,
      `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'fired\\n');\n`,
    );
    const trigger = createOsTrigger({
      platform,
      env: process.env,
      homedir: homedir(),
      uid: process.getuid?.(),
      run: execRunner,
      tmpDir: scratch,
      prefix,
    });
    expect(trigger).toBeDefined();
    if (trigger === undefined) return;
    const userId = platform === 'win32' ? windowsUserId(process.env) : undefined;
    const spec: OsTriggerSpec = {
      id: 'fire',
      // The next minute for the Linux timer; the Windows task is started by hand, so any moment.
      at: Date.now() + 5_000,
      command: { command: process.execPath, args: [script] },
      ...(userId === undefined ? {} : { logon: { type: 's4u' as const, userId } }),
    };
    const dump = async (): Promise<void> => {
      if (platform === 'linux') {
        for (const args of [
          ['--user', 'list-timers', '--all', '--no-pager'],
          ['--user', 'status', `${prefix}fire.timer`, `${prefix}fire.service`, '--no-pager'],
        ]) {
          const result = await execRunner('systemctl', args);
          console.warn(`systemctl ${args.join(' ')}\n${result.stdout}${result.stderr}`);
        }
        const journal = await execRunner('journalctl', ['--user', '-n', '40', '--no-pager']);
        console.warn(`journalctl --user\n${journal.stdout}${journal.stderr}`);
      } else {
        const result = await execRunner('schtasks.exe', ['/Query', '/TN', `${prefix}fire`, '/V']);
        console.warn(`schtasks /Query\n${result.stdout}${result.stderr}`);
      }
    };
    try {
      if (platform === 'linux') {
        const manager = await execRunner('systemctl', ['--user', 'show-environment']);
        if (manager.code !== 0) {
          console.warn(`the user manager does not answer on this runner: ${manager.stderr}`);
          ctx.skip('the user manager does not answer on this runner');
          return;
        }
        const sessions = await execRunner('loginctl', ['list-sessions', '--no-legend']);
        console.warn(`login sessions while the timer is armed:\n${sessions.stdout || '(none)'}`);
      }
      try {
        expect((await trigger.set(spec)).changed).toBe(true);
      } catch (error) {
        if (error instanceof OsTriggerError && error.code === 'denied') {
          console.warn(`[N] the S4U task was REFUSED (denied): ${error.detail}`);
          console.warn('the service turns the trigger off here (os_trigger_off) and croner fires');
          return;
        }
        await dump();
        throw error;
      }
      expect((await trigger.list()).map((info) => info.id)).toContain('fire');
      if (platform === 'win32') {
        const xml = await execRunner('schtasks.exe', ['/Query', '/TN', `${prefix}fire`, '/XML']);
        expect(xml.stdout).toContain('S4U');
        expect(xml.stdout).toContain('<WakeToRun>true</WakeToRun>');
        const run = await execRunner('schtasks.exe', ['/Run', '/TN', `${prefix}fire`]);
        expect(run.code).toBe(0);
      }
      // systemd rings within the minute (AccuracySec defaults to 1 min): up to two minutes.
      const rang = await waitFor(() => existsSync(marker), platform === 'linux' ? 180 : 60);
      if (!rang) await dump();
      expect(rang).toBe(true);
      console.warn(`the ${trigger.kind} trigger rang with no login session`);
    } finally {
      await trigger.remove('fire').catch((error: unknown) => {
        console.warn(`could not remove the test trigger: ${String(error)}`);
      });
      await rm(scratch, { recursive: true, force: true });
    }
    expect((await trigger.list()).map((info) => info.id)).not.toContain('fire');
  });
});
