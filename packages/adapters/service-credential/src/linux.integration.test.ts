// SPDX-License-Identifier: MPL-2.0
// Runs against the REAL `systemd-creds` and the real systemd of the machine. [proposta] It runs only
// on Linux and only on a CI runner (`CI=true`), or where `OT_TEST_REAL_SYSTEMD_CREDS=1` says so;
// `OT_TEST_REAL_SYSTEMD_CREDS=0` switches it off. On a developer machine it never runs by itself:
// it asks `sudo` for the host key and starts a transient system service. It uses a temporary data
// folder and a test password, and keeps nothing: the transient service ends with `--wait`.
//
// It also MEASURES the risk R7 of docs/31 (does this systemd have `systemd-creds --user`, which
// arrived in systemd 256?) and writes the answer to the log and to the step summary of the job.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Secret } from '@otheater/core';
import {
  SYSTEMD_CREDENTIAL_NAME,
  SystemdCredsSource,
  spawnRunner,
  systemdCredentialBlobPath,
} from './index.js';

const FLAG = process.env.OT_TEST_REAL_SYSTEMD_CREDS;
const enabled =
  process.platform === 'linux' && (FLAG === '1' || (FLAG !== '0' && process.env.CI === 'true'));

const PASSWORD = 'integration test password, not a secret';
const DIST = join(import.meta.dirname, '..', 'dist', 'index.js');

function report(line: string): void {
  console.log(`[service-credential] ${line}`);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary !== undefined && summary !== '') appendFileSync(summary, `- ${line}\n`);
}

describe.skipIf(!enabled)('SystemdCredsSource on the real systemd-creds', () => {
  let dir: string;
  let userKey: boolean | undefined;
  let sudo = false;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ot-svc-cred-real-'));
    const version = await spawnRunner('systemctl', ['--version']);
    const creds = await spawnRunner('systemd-creds', ['--version']);
    report(
      `R7: ${version.stdout.split('\n')[0] ?? 'systemctl --version failed'} (systemd-creds: ${creds.stdout.split('\n')[0] ?? 'missing'})`,
    );
    // The probe seals in a folder of its own: the tests below do not depend on its blob.
    const probeDir = await mkdtemp(join(tmpdir(), 'ot-svc-cred-probe-'));
    try {
      await new SystemdCredsSource({
        blobPath: systemdCredentialBlobPath(probeDir),
        key: 'user',
        credentialsDirectory: undefined,
      }).seal(new Secret(PASSWORD));
      userKey = true;
      report('R7: `systemd-creds encrypt --user` works on this runner');
    } catch (error) {
      userKey = false;
      report(
        `R7: \`systemd-creds encrypt --user\` does NOT work on this runner: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      await rm(probeDir, { recursive: true, force: true });
    }
    sudo = (await spawnRunner('sudo', ['-n', 'true'])).code === 0;
    report(`sudo without a password: ${sudo ? 'yes' : 'no'}`);
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('seals and opens with the user key, keeps 0600, and forgets', async ({ skip }) => {
    if (userKey !== true) skip();
    const creds = new SystemdCredsSource({
      blobPath: systemdCredentialBlobPath(join(dir, 'user')),
      key: 'user',
      credentialsDirectory: undefined,
    });
    expect(await creds.read()).toBeNull();
    await creds.seal(new Secret(PASSWORD));
    expect((await stat(systemdCredentialBlobPath(join(dir, 'user')))).mode & 0o777).toBe(0o600);
    expect((await creds.read())?.reveal()).toBe(PASSWORD);
    // A second seal replaces the first.
    await creds.seal(new Secret('another test password'));
    expect((await creds.read())?.reveal()).toBe('another test password');
    expect(await creds.remove()).toBe(true);
    expect(await creds.read()).toBeNull();
  });

  it('seals with the host key through sudo, and a unit of the system delivers it with no password', async ({
    skip,
  }) => {
    if (!sudo) skip();
    const folder = join(dir, 'host');
    const blob = systemdCredentialBlobPath(folder);
    const creds = new SystemdCredsSource({
      blobPath: blob,
      key: 'host',
      credentialsDirectory: undefined,
    });
    await creds.seal(new Secret(PASSWORD));
    const info = await stat(blob);
    expect(info.mode & 0o777).toBe(0o600);
    expect(info.uid).toBe(userInfo().uid);

    // What a non-root process gets from a blob of the host key outside the unit: measured, not asserted.
    const outside = await spawnRunner('systemd-creds', [
      'decrypt',
      `--name=${SYSTEMD_CREDENTIAL_NAME}`,
      blob,
      '-',
    ]);
    report(
      `host key, systemd-creds decrypt as the user outside a unit: ${outside.code === 0 ? 'opens' : `fails (${outside.stderr.split('\n')[0] ?? ''})`}`,
    );

    // The unit: a transient service of the system, as the user, with LoadCredentialEncrypted= (what
    // the unit of `service.linux_scope: system` carries). The adapter inside it opens the blob with
    // no password and answers with a digest, never the password.
    const digest = createHash('sha256').update(PASSWORD).digest('hex');
    const script = existsSync(DIST)
      ? `import(${JSON.stringify(DIST)}).then(async (m) => { const p = await new m.SystemdCredsSource({ blobPath: ${JSON.stringify(blob)}, key: 'host' }).read(); const h = (await import('node:crypto')).createHash('sha256'); console.log(p === null ? 'null' : h.update(p.reveal()).digest('hex')); })`
      : undefined;
    const command =
      script === undefined
        ? ['sh', '-c', `sha256sum < "$$CREDENTIALS_DIRECTORY/${SYSTEMD_CREDENTIAL_NAME}"`]
        : [process.execPath, '-e', script];
    const ran = await spawnRunner(
      'sudo',
      [
        'systemd-run',
        '--pipe',
        '--wait',
        '--quiet',
        '--collect',
        `--property=User=${userInfo().username}`,
        `--property=LoadCredentialEncrypted=${SYSTEMD_CREDENTIAL_NAME}:${blob}`,
        ...command,
      ],
      { timeoutMs: 90_000 },
    );
    report(
      `host key, transient unit with LoadCredentialEncrypted= (${script === undefined ? 'sha256sum' : 'the adapter'}): exit ${String(ran.code)}${ran.code === 0 ? '' : `, ${ran.stderr.split('\n')[0] ?? ''}`}`,
    );
    expect(ran.code).toBe(0);
    expect(ran.stdout.trim().split(' ')[0]).toBe(digest);
  });
});
