// SPDX-License-Identifier: MPL-2.0
// ot-ci: cross (the real System Keychain, `sudo` and `launchctl` of a macOS runner)
// Runs against the REAL System Keychain of the machine. [proposta] It runs only on macOS and only on
// a CI runner (`CI=true`), or where `OT_TEST_REAL_SYSTEM_KEYCHAIN=1` says so;
// `OT_TEST_REAL_SYSTEM_KEYCHAIN=0` switches it off. On a developer machine it never runs by itself:
// it asks `sudo` to write an item to `/Library/Keychains/System.keychain` and to load a LaunchDaemon.
// It uses a test password and a data folder that no daemon owns (so the item has a name of its own),
// and removes what it made (the item, the plist, the job).
//
// It MEASURES the risk R6 of docs/31 (can a user who is not root read an item of the System
// Keychain, and from a LaunchDaemon with `UserName`, with nobody logged in?) and writes the answer
// to the log and to the step summary of the job. The password is never printed: the LaunchDaemon
// answers with a digest.
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Secret } from '@otheater/core';
import {
  SECURITY_TOOL,
  SYSTEM_KEYCHAIN_ACCOUNT,
  SYSTEM_KEYCHAIN_PATH,
  SystemKeychainSource,
  spawnRunner,
  systemKeychainServiceName,
} from './index.js';

const FLAG = process.env.OT_TEST_REAL_SYSTEM_KEYCHAIN;
const enabled =
  process.platform === 'darwin' && (FLAG === '1' || (FLAG !== '0' && process.env.CI === 'true'));

const PASSWORD = 'integration test password, not a secret';
const DIST = join(import.meta.dirname, '..', 'dist', 'index.js');

function report(line: string): void {
  console.log(`[service-credential] ${line}`);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary !== undefined && summary !== '') appendFileSync(summary, `- ${line}\n`);
}

const first = (text: string): string => text.split('\n').find((line) => line.trim() !== '') ?? '';
/** Every `sudo` call waits up to 2 min (`timeoutMs` of the adapter); a test makes a few of them. */
const STEP_TIMEOUT_MS = 600_000;
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

describe.skipIf(!enabled)('SystemKeychainSource on the real System Keychain', () => {
  let dir: string;
  let dataDir: string;
  let sudo = false;
  let keychain: SystemKeychainSource;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ot-svc-cred-mac-'));
    dataDir = join(dir, 'data');
    keychain = new SystemKeychainSource({ dataDir });
    const version = await spawnRunner('sw_vers', ['-productVersion']);
    report(
      `R6: macOS ${version.stdout.trim()}; user ${userInfo().username} (uid ${String(process.getuid?.())})`,
    );
    sudo = (await spawnRunner('sudo', ['-n', 'true'])).code === 0;
    report(`sudo without a password: ${sudo ? 'yes' : 'no'}`);
  }, STEP_TIMEOUT_MS);

  afterAll(async () => {
    // What the test sealed goes away even when an assertion failed.
    if (sudo) {
      await spawnRunner('sudo', [
        '-n',
        SECURITY_TOOL,
        'delete-generic-password',
        '-a',
        SYSTEM_KEYCHAIN_ACCOUNT,
        '-s',
        systemKeychainServiceName(dataDir),
        SYSTEM_KEYCHAIN_PATH,
      ]);
    }
    await rm(dir, { recursive: true, force: true });
  }, STEP_TIMEOUT_MS);

  it(
    'seals with sudo, reads as the plain user, replaces and forgets',
    async ({ skip }) => {
      if (!sudo) skip();
      expect(await keychain.read()).toBeNull();
      // R6, first measure: the write is root's; the read below is the runner user's, with no sudo.
      report('sealing');
      await keychain.seal(new Secret(PASSWORD));
      const read = await keychain.read();
      report(`R6: the plain user reads the System Keychain item: ${read === null ? 'no' : 'yes'}`);
      expect(read?.reveal()).toBe(PASSWORD);

      // Each step says when it starts, so a step that waits for a dialog shows in the log.
      report('replacing the sealed password');
      await keychain.seal(new Secret('another test password'));
      expect((await keychain.read())?.reveal()).toBe('another test password');
      report('replaced; removing');

      expect(await keychain.remove()).toBe(true);
      expect(await keychain.read()).toBeNull();
      expect(await keychain.remove()).toBe(false);
      report('removed');
    },
    STEP_TIMEOUT_MS,
  );

  it(
    'reads the item from a LaunchDaemon with UserName, with no prompt',
    async ({ skip }) => {
      if (!sudo) skip();
      await keychain.seal(new Secret(PASSWORD));
      const viaAdapter = existsSync(DIST);
      // The adapter answers with the digest of the password; the shell, with the one of the stored text.
      const digest = createHash('sha256')
        .update(viaAdapter ? PASSWORD : `v1:${Buffer.from(PASSWORD, 'utf8').toString('base64')}`)
        .digest('hex');
      const me = userInfo().username;
      const label = `com.otheater.test.keychain${randomBytes(4).toString('hex')}`;
      const plist = `/Library/LaunchDaemons/${label}.plist`;
      const staged = join(dir, `${label}.plist`);
      const out = join(dir, 'daemon.out');
      const err = join(dir, 'daemon.err');

      // The adapter itself, if the package was built; else the `security` tool through the shell.
      const service = systemKeychainServiceName(dataDir);
      const words = viaAdapter
        ? [
            process.execPath,
            '-e',
            `import(${JSON.stringify(DIST)}).then(async (m) => { const p = await new m.SystemKeychainSource({ dataDir: ${JSON.stringify(dataDir)} }).read(); const h = (await import('node:crypto')).createHash('sha256'); console.log(p === null ? 'null' : h.update(p.reveal()).digest('hex')); })`,
          ]
        : [
            '/bin/sh',
            '-c',
            `${SECURITY_TOOL} find-generic-password -w -a ${SYSTEM_KEYCHAIN_ACCOUNT} -s ${service} ${SYSTEM_KEYCHAIN_PATH} | tr -d '\\n' | /usr/bin/shasum -a 256 | cut -d' ' -f1`,
          ];
      const xml = (text: string): string =>
        text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      await writeFile(
        staged,
        [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
          '<plist version="1.0"><dict>',
          `<key>Label</key><string>${label}</string>`,
          `<key>UserName</key><string>${xml(me)}</string>`,
          `<key>ProgramArguments</key><array>${words.map((word) => `<string>${xml(word)}</string>`).join('')}</array>`,
          '<key>RunAtLoad</key><true/>',
          `<key>StandardOutPath</key><string>${xml(out)}</string>`,
          `<key>StandardErrorPath</key><string>${xml(err)}</string>`,
          `<key>EnvironmentVariables</key><dict><key>HOME</key><string>${xml(homedir())}</string></dict>`,
          '</dict></plist>',
          '',
        ].join('\n'),
      );
      const sh = (args: string[]) => spawnRunner('sudo', ['-n', ...args], { timeoutMs: 60_000 });
      try {
        expect((await sh(['cp', staged, plist])).code).toBe(0);
        expect((await sh(['chown', 'root:wheel', plist])).code).toBe(0);
        expect((await sh(['chmod', '644', plist])).code).toBe(0);
        const loaded = await sh(['launchctl', 'bootstrap', 'system', plist]);
        expect(loaded.code, loaded.stderr).toBe(0);

        let answer = '';
        for (let i = 0; i < 120 && answer === ''; i += 1) {
          await sleep(500);
          try {
            answer = (await readFile(out, 'utf8')).trim();
          } catch {
            answer = '';
          }
        }
        let stderrText = '';
        try {
          stderrText = first(await readFile(err, 'utf8'));
        } catch {
          stderrText = '';
        }
        report(
          `R6: a LaunchDaemon with UserName=${me} reads the System Keychain item: ${answer === digest ? 'yes' : `no (answer: ${answer === '' ? 'none' : answer.slice(0, 40)}; stderr: ${stderrText})`}`,
        );
        expect(answer).toBe(digest);
      } finally {
        await sh(['launchctl', 'bootout', `system/${label}`]);
        await sh(['rm', '-f', plist]);
        await keychain.remove().catch(() => false);
      }
    },
    STEP_TIMEOUT_MS,
  );
});
