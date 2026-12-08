// SPDX-License-Identifier: MPL-2.0
import { spawnSync } from 'node:child_process';
import { access, mkdtemp, readFile, readlink, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  hostPlatform,
  runInstaller,
  sha256,
  startReleaseServer,
  type ReleaseServer,
} from './install-sh-fixture.js';
import { buildRelease, makeKeys } from './release-fixture.js';

/**
 * `installer/install.sh` with the real single executable (SEA, P1) and the real logon service
 * (Phase 10, P5). [proposta] It runs only on a CI runner (`CI=true`), with
 * `OT_TEST_REAL_SERVICE=1` and `OT_TEST_INSTALL_EXE=<path of the SEA>`, which is what
 * `.github/workflows/dist-install-sh.yml` sets: on a developer machine this file does nothing, so a
 * real service is never installed there.
 *
 * HOME: `systemd --user` reads the units of the HOME of the runner user, so on Linux the install
 * goes to the real HOME of the runner (an ephemeral machine; the test refuses to run if an install
 * is already there). On macOS it is a temporary HOME. The release server is on the loopback and the
 * files are signed by a key made here.
 *
 * Where the runner has no user service manager the test says so and still checks what does not need
 * it (the install with `OT_INSTALL_SERVICE=off`).
 *
 * The second test is the service with no login (Phase 10b, P5; [proposta]): `OT_INSTALL_SERVICE=boot`
 * with the password of the vault in a file, a test data folder (`OT_DATA_DIR`, never the real one)
 * and a test password. The service id is the one of the product (`ot service install` has no
 * override of it): the runner is disposable and the test refuses to run on a machine that has an
 * install. It needs `sudo` without a password (a hosted Linux or macOS runner), the elevation of
 * `service.elevate`; where the service cannot be registered the test says so (exit 4) and checks
 * the rest.
 */
const SEA = process.env.OT_TEST_INSTALL_EXE;
const ENABLED =
  process.env.OT_TEST_REAL_SERVICE === '1' &&
  process.env.CI === 'true' &&
  SEA !== undefined &&
  SEA !== '' &&
  hostPlatform() !== undefined;
const OPENSSL = process.env.OT_TEST_OPENSSL ?? 'openssl';
// The real app archive that `otheater-release desktop` made (Phase 13, P7; the CI job that fetched Electron).
const DESKTOP_ARCHIVE = process.env.OT_TEST_DESKTOP_ARCHIVE ?? '';
// The archive of the web interface that `otheater-release web` made (Phase 13, P7b); the install tests carry it when it is set.
const WEB_ARCHIVE = process.env.OT_TEST_WEB_ARCHIVE ?? '';

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

function run(command: string, args: string[], env: Record<string, string>) {
  const result = spawnSync(command, args, {
    env: { PATH: process.env.PATH ?? '', ...env },
    encoding: 'utf8',
    timeout: 60_000,
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

interface Release {
  readonly server: ReleaseServer;
  readonly keyFile: string;
  readonly exe: Buffer;
  readonly name: string;
  readonly platform: string;
  readonly keys: ReturnType<typeof makeKeys>;
}

/** A signed release of the SEA on the loopback, and the key file that the installer is told to trust. */
async function publishRelease(
  scratch: string,
  platform: string,
  sea: string,
  desktop?: Buffer,
  web?: Buffer,
): Promise<Release> {
  const keys = makeKeys();
  const keyFile = join(scratch, 'public-key.pem');
  // Where openssl has `-rawin` (OpenSSL 3) the override is the PEM and the openssl verifier decides;
  // elsewhere (the LibreSSL of macOS) it is the `ssh-ed25519` line and ssh-keygen decides.
  const help = spawnSync(OPENSSL, ['pkeyutl', '-help'], { encoding: 'utf8', timeout: 20_000 });
  const opensslChecks = `${help.stdout}${help.stderr}`.includes('rawin');
  await writeFile(keyFile, opensslChecks ? keys.publicPem : `${keys.sshLine}\n`);
  const exe = await readFile(sea);
  const name = `otheater-${platform}`;
  const server = await startReleaseServer();
  const release = buildRelease(keys, {
    version: '1.0.0',
    platform,
    name,
    exe,
    ...(desktop === undefined ? {} : { desktop: { archive: desktop } }),
    ...(web === undefined ? {} : { web: { archive: web } }),
  });
  server.files.set('manifest.json', release.manifestBytes);
  server.files.set('manifest.json.sig', release.signature);
  server.files.set('manifest.json.sshsig', release.sshsig);
  server.files.set(name, exe);
  if (release.desktop !== undefined)
    server.files.set(release.desktop.name, release.desktop.archive);
  if (release.web !== undefined) server.files.set(release.web.name, release.web.archive);
  return { server, keyFile, exe, name, platform, keys };
}

function installerEnv(home: string, release: Release): Record<string, string> {
  const env: Record<string, string> = {
    HOME: home,
    OT_INSTALL_BASE_URL: release.server.base,
    OT_INSTALL_PUBLIC_KEY_FILE: release.keyFile,
    OT_INSTALL_OPENSSL: OPENSSL,
    OT_INSTALL_ALLOW_KEY_OVERRIDE: '1',
    // No download from the npm registry in a test (N322).
    OT_INSTALL_PREFETCH: 'off',
  };
  for (const key of ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'USER']) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

describe.skipIf(!ENABLED)('install.sh with the real executable and service (CI only)', () => {
  it('installs, refuses a bad signature, and uninstalls', async () => {
    const platform = hostPlatform();
    if (platform === undefined || SEA === undefined) throw new Error('not enabled');
    const scratch = await mkdtemp(join(tmpdir(), 'otheater-install-real-'));
    const home = process.platform === 'linux' ? homedir() : join(scratch, 'home');
    const bin = join(home, '.local', 'bin', 'ot');
    const installed = join(home, '.local', 'share', 'otheater', 'bin', 'otheater');
    if (await exists(installed)) {
      throw new Error(`${installed} already exists: this test only runs on a clean runner`);
    }
    const release = await publishRelease(
      scratch,
      platform,
      SEA,
      undefined,
      WEB_ARCHIVE === '' ? undefined : await readFile(WEB_ARCHIVE),
    );
    const { server, exe, name } = release;
    const env = installerEnv(home, release);
    try {
      const first = await runInstaller(
        [],
        { ...env, OT_INSTALL_SERVICE: 'auto' },
        { timeoutMs: 170_000 },
      );
      // 4: installed, but this runner has no user service manager (it is said, not hidden).
      if (first.code === 4) console.warn(`no user service manager here: ${first.stderr}`);
      expect([0, 4], first.stderr).toContain(first.code);
      // Compared by hash: `toEqual` on a buffer of tens of MB throws RangeError on the macOS runner.
      expect(sha256(await readFile(installed))).toBe(sha256(exe));
      const version = run(bin, ['--version'], env);
      expect(version.code, version.stderr).toBe(0);
      expect(version.stdout.trim()).not.toBe('');
      // The web interface (Phase 13, P7b): `web/` beside the executable, where the daemon looks for it.
      if (WEB_ARCHIVE !== '') {
        expect(await exists(join(dirname(installed), 'web', 'index.html'))).toBe(true);
      }
      if (first.code === 0) {
        const status = run(bin, ['service', 'status', '--json'], env);
        expect(status.code, status.stderr).toBe(0);
        const parsed = JSON.parse(status.stdout) as { service: { installed: boolean } };
        expect(parsed.service.installed).toBe(true);
      }

      // A bad signature: refused, and what was installed stays as it was.
      const other = makeKeys();
      const forged = buildRelease(other, { version: '1.0.1', platform, name, exe });
      server.files.set('manifest.json', forged.manifestBytes);
      server.files.set('manifest.json.sig', forged.signature);
      server.files.set('manifest.json.sshsig', forged.sshsig);
      const bad = await runInstaller(
        [],
        { ...env, OT_INSTALL_SERVICE: 'auto' },
        { timeoutMs: 120_000 },
      );
      expect(bad.code, bad.stderr).toBe(3);
      expect(bad.stderr).toContain('REFUSED');
      // Compared by hash: `toEqual` on a buffer of tens of MB throws RangeError on the macOS runner.
      expect(sha256(await readFile(installed))).toBe(sha256(exe));
    } finally {
      const gone = await runInstaller(
        ['--uninstall'],
        { ...env, OT_INSTALL_SERVICE: 'auto' },
        { timeoutMs: 120_000 },
      );
      await server.close();
      try {
        expect([0, 4], gone.stderr).toContain(gone.code);
        expect(await exists(installed)).toBe(false);
        expect(await exists(bin)).toBe(false);
        expect(await exists(join(dirname(installed), 'web'))).toBe(false);
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    }
  }, 420_000);

  // The service with no login (Phase 10b, P5; docs/22; [proposta]).
  it('installs the service with no login: the key, the password sealed from a file, the service', async () => {
    const platform = hostPlatform();
    if (platform === undefined || SEA === undefined) throw new Error('not enabled');
    const scratch = await mkdtemp(join(tmpdir(), 'otheater-install-boot-'));
    const home = process.platform === 'linux' ? homedir() : join(scratch, 'home');
    const bin = join(home, '.local', 'bin', 'ot');
    const installed = join(home, '.local', 'share', 'otheater', 'bin', 'otheater');
    if (await exists(installed)) {
      throw new Error(`${installed} already exists: this test only runs on a clean runner`);
    }
    // A test data folder and a test password (a value made for this test, not a secret): the
    // password goes in a file, which is what a script of a CI would do.
    const data = join(scratch, 'data');
    const password = 'otheater-test-boot-password';
    const passwordFile = join(scratch, 'vault-password');
    await writeFile(passwordFile, `${password}\n`, { mode: 0o600 });
    const release = await publishRelease(scratch, platform, SEA);
    const env = {
      ...installerEnv(home, release),
      OT_DATA_DIR: data,
      OT_INSTALL_VAULT: 'encrypted-file',
      OT_INSTALL_VAULT_PASSWORD_FILE: passwordFile,
      OT_INSTALL_ASK: 'off',
      OT_INSTALL_SERVICE: 'boot',
    };
    try {
      const result = await runInstaller([], env, { timeoutMs: 240_000 });
      // 4: installed, but the service could not be registered here (it is said, not hidden).
      if (result.code === 4)
        console.warn(`the boot service was not registered here: ${result.stderr}`);
      expect([0, 4], result.stderr).toContain(result.code);
      // The password is only ever read from the file and piped to `ot vault seal`.
      expect(`${result.stdout}${result.stderr}`).not.toContain(password);
      expect(sha256(await readFile(installed))).toBe(sha256(release.exe));
      // The key is written first, whatever happens after it.
      const config = await readFile(join(data, 'config.yaml'), 'utf8');
      expect(config).toMatch(/autostart:\s*boot/);
      expect(config).toMatch(/vault:\s*encrypted-file/);
      if (result.code === 0) {
        expect(result.stdout).toContain('The master password is sealed with');
        // (The warning of the test key is always there.)
        expect(result.stderr).not.toContain('WARNING: no vault password');
        const status = run(bin, ['service', 'status', '--json'], env);
        expect(status.code, status.stderr).toBe(0);
        const parsed = JSON.parse(status.stdout) as { service: { installed: boolean } };
        expect(parsed.service.installed).toBe(true);
      }
    } finally {
      const gone = await runInstaller(['--uninstall'], env, { timeoutMs: 120_000 });
      await release.server.close();
      try {
        expect([0, 4], gone.stderr).toContain(gone.code);
        expect(await exists(installed)).toBe(false);
        expect(await exists(bin)).toBe(false);
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    }
  }, 420_000);

  // The desktop app (Phase 13, P7 and P9; [proposta]): the real archive of `otheater-release desktop`, extracted by
  // the real install.sh, with the integration of the system, and removed by the uninstall. The app is not run
  // (a runner has no display; the window is the business of the desktop tests).
  // The order: `OT_INSTALL_DESKTOP=no` on a clean machine installs only ot; the default installs the app and
  // its entries; `--desktop no` over that install takes them away; the uninstall of an install with the app
  // leaves nothing.
  it.skipIf(DESKTOP_ARCHIVE === '')(
    'installs and removes the real desktop app',
    async () => {
      const platform = hostPlatform();
      if (platform === undefined || SEA === undefined) throw new Error('not enabled');
      const mac = platform === 'darwin-arm64';
      const scratch = await mkdtemp(join(tmpdir(), 'otheater-install-desktop-'));
      const home = process.platform === 'linux' ? homedir() : join(scratch, 'home');
      const share = join(home, '.local', 'share');
      const installed = join(share, 'otheater', 'bin', 'otheater');
      if (await exists(installed)) {
        throw new Error(`${installed} already exists: this test only runs on a clean runner`);
      }
      const release = await publishRelease(scratch, platform, SEA, await readFile(DESKTOP_ARCHIVE));
      const env = {
        ...installerEnv(home, release),
        OT_INSTALL_SERVICE: 'off',
        OT_INSTALL_ASK: 'off',
      };
      const appDir = join(share, 'otheater', 'bin', 'desktop');
      const app = join(appDir, mac ? 'OTheater.app/Contents/MacOS/OTheater' : 'otheater');
      const entry = join(share, 'applications', 'otheater.desktop');
      const link = join(home, 'Applications', 'OTheater.app');
      // Nothing of the app, in the folder or in the entries of the system.
      const expectNoApp = async (): Promise<void> => {
        expect(await exists(app), 'the app is not installed').toBe(false);
        expect(await exists(appDir), 'no desktop folder').toBe(false);
        expect(await exists(entry), 'no applications-menu entry').toBe(false);
        expect(await exists(link), 'no link in ~/Applications').toBe(false);
      };
      try {
        // `OT_INSTALL_DESKTOP=no` (the environment, not the flag) on a clean machine: only ot.
        const off = await runInstaller(
          [],
          { ...env, OT_INSTALL_DESKTOP: 'no' },
          { timeoutMs: 300_000 },
        );
        expect(off.code, off.stderr).toBe(0);
        expect(await exists(installed)).toBe(true);
        await expectNoApp();

        // The default (`yes`) over it: the app and the integration with the system.
        const result = await runInstaller([], env, { timeoutMs: 600_000 });
        expect(result.code, result.stderr).toBe(0);
        expect(await exists(app)).toBe(true);
        const resources = mac
          ? join(appDir, 'OTheater.app', 'Contents', 'Resources')
          : join(appDir, 'resources');
        expect(await exists(join(resources, 'app.asar')), 'the code of the app (app.asar)').toBe(
          true,
        );
        expect((await stat(app)).mode & 0o111, 'the app is executable').not.toBe(0);
        if (platform === 'linux-x64') {
          const text = await readFile(entry, 'utf8');
          expect(text).toContain('Type=Application');
          expect(text).toContain('MimeType=x-scheme-handler/otheater;');
          // The app finds `ot` through OT_DESKTOP_OT, the first thing its resolver reads.
          expect(text).toContain(`Exec=env "OT_DESKTOP_OT=${installed}" "${app}" %u`);
          // xdg-mime, when the runner has it and the installer did not warn about it, binds the scheme.
          const query = spawnSync('xdg-mime', ['query', 'default', 'x-scheme-handler/otheater'], {
            env: { PATH: process.env.PATH ?? '', HOME: home },
            encoding: 'utf8',
            timeout: 20_000,
          });
          if (
            query.error === undefined &&
            !`${result.stdout}${result.stderr}`.includes('xdg-mime')
          ) {
            expect(query.stdout.trim(), 'the handler of otheater://').toBe('otheater.desktop');
          }
          // [N] Informational: the libraries the app needs and the runner lacks (an app that cannot start).
          const ldd = spawnSync('ldd', [app], { encoding: 'utf8', timeout: 30_000 });
          const missing = ldd.stdout.split('\n').filter((line) => line.includes('not found'));
          if (missing.length > 0) {
            console.warn(`libraries the app lacks on this runner:\n${missing.join('\n')}`);
          }
        } else {
          expect(await readlink(link), '~/Applications/OTheater.app points to the app').toBe(
            join(appDir, 'OTheater.app'),
          );
          expect(await exists(join(link, 'Contents', 'MacOS', 'OTheater'))).toBe(true);
          // The `ot` the app finds beside its resources is the installed one.
          expect(await readlink(join(resources, 'bin', 'ot'))).toBe(installed);
          // The scheme otheater:// is in the Info.plist the packager wrote (Launch Services reads it).
          const plist = spawnSync(
            'plutil',
            ['-convert', 'json', '-o', '-', join(appDir, 'OTheater.app', 'Contents', 'Info.plist')],
            { encoding: 'utf8', timeout: 20_000 },
          );
          expect(plist.status, plist.stderr).toBe(0);
          const info = JSON.parse(plist.stdout) as {
            CFBundleURLTypes?: { CFBundleURLSchemes?: string[] }[];
          };
          const schemes = (info.CFBundleURLTypes ?? []).flatMap(
            (type) => type.CFBundleURLSchemes ?? [],
          );
          expect(schemes, 'the schemes of the Info.plist').toContain('otheater');
          // [N] Informational: no code signing (N247); the report says what the system thinks of the seal.
          const seal = spawnSync(
            'codesign',
            ['--verify', '--deep', '--strict', join(appDir, 'OTheater.app')],
            { encoding: 'utf8', timeout: 60_000 },
          );
          console.info(
            `codesign --verify of the installed app: exit ${String(seal.status)} ${seal.stderr.trim()}`,
          );
        }
        // Running it again changes nothing (an upgrade over the same app).
        const again = await runInstaller([], env, { timeoutMs: 600_000 });
        expect(again.code, again.stderr).toBe(0);
        expect(await exists(app)).toBe(true);

        // `--desktop no` over the install takes the app away and leaves ot.
        const without = await runInstaller(['--desktop', 'no'], env, { timeoutMs: 300_000 });
        expect(without.code, without.stderr).toBe(0);
        await expectNoApp();
        expect(await exists(installed)).toBe(true);

        // The app back, so that the uninstall below has the app to remove.
        const back = await runInstaller(['--desktop', 'yes'], env, { timeoutMs: 600_000 });
        expect(back.code, back.stderr).toBe(0);
        expect(await exists(app)).toBe(true);
      } finally {
        const gone = await runInstaller(['--uninstall'], env, { timeoutMs: 120_000 });
        await release.server.close();
        try {
          expect(gone.code, gone.stderr).toBe(0);
          expect(await exists(installed)).toBe(false);
          await expectNoApp();
        } finally {
          await rm(scratch, { recursive: true, force: true });
        }
      }
    },
    1_800_000,
  );
});
