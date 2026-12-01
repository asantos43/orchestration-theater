// SPDX-License-Identifier: MPL-2.0
// ot-ci: no-cross (the adapter is for Linux: the file modes and the folder of the unit are POSIX)
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AdapterUnavailable, InvalidInput, Secret } from '@otheater/core';
import {
  SYSTEMD_CREDENTIAL_NAME,
  SystemdCredsSource,
  createServiceCredentialSource,
  systemdCredentialBlobPath,
  type CredentialRunner,
  type RunOptions,
  type RunResult,
} from './index.js';

const PASSWORD = 'correct horse battery staple';

interface Call {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: RunOptions | undefined;
}

/**
 * A fake `systemd-creds` and `sudo`: `encrypt` writes `sealed(<password>)` to the output file and
 * `decrypt` prints what is inside `sealed(...)`. The calls are recorded.
 */
function fakeRunner(overrides: Partial<Record<'encrypt' | 'decrypt', RunResult>> = {}): {
  readonly run: CredentialRunner;
  readonly calls: Call[];
} {
  const calls: Call[] = [];
  const run: CredentialRunner = async (command, args, options) => {
    calls.push({ command, args, options });
    // `sudo -- sh -c <script> sh <name> <out> <uid>`: the out file is the one before the uid.
    const sudo = command === 'sudo';
    const verb = sudo ? 'encrypt' : args[0];
    if (verb === 'encrypt') {
      if (overrides.encrypt !== undefined) return overrides.encrypt;
      const out = sudo ? (args.at(-2) ?? '') : (args.at(-1) ?? '');
      await writeFile(out, `sealed(${options?.stdin ?? ''})`);
      return { code: 0, stdout: '', stderr: '' };
    }
    if (verb === 'decrypt') {
      if (overrides.decrypt !== undefined) return overrides.decrypt;
      const blob = await readFile(args.at(-2) ?? '', 'utf8');
      return { code: 0, stdout: /^sealed\((.*)\)$/s.exec(blob)?.[1] ?? '', stderr: '' };
    }
    return { code: 1, stdout: '', stderr: `unexpected ${command}` };
  };
  return { run, calls };
}

describe('SystemdCredsSource', () => {
  let dir: string;
  let blobPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ot-svc-cred-'));
    blobPath = systemdCredentialBlobPath(dir);
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const source = (
    runner: CredentialRunner,
    extra: Partial<ConstructorParameters<typeof SystemdCredsSource>[0]> = {},
  ): SystemdCredsSource =>
    new SystemdCredsSource({ blobPath, run: runner, credentialsDirectory: undefined, ...extra });

  it('names the mechanism and the blob in the data folder', () => {
    const { run } = fakeRunner();
    expect(source(run).mechanism).toBe('systemd-creds');
    expect(blobPath).toBe(join(dir, 'vault-password.cred'));
  });

  it('reads null when nothing is sealed, without running anything', async () => {
    const { run, calls } = fakeRunner();
    expect(await source(run).read()).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('seals with --user, the password on stdin and never in argv, and opens it again', async () => {
    const { run, calls } = fakeRunner();
    const creds = source(run);
    await creds.seal(new Secret(PASSWORD));

    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toBe('systemd-creds');
    expect(calls[0]?.args.slice(0, 4)).toEqual([
      'encrypt',
      '--user',
      `--name=${SYSTEMD_CREDENTIAL_NAME}`,
      '-',
    ]);
    expect(calls[0]?.options?.stdin).toBe(PASSWORD);
    expect(JSON.stringify(calls[0]?.args)).not.toContain(PASSWORD);

    const read = await creds.read();
    expect(read?.reveal()).toBe(PASSWORD);
    expect(calls[1]?.args).toEqual([
      'decrypt',
      '--user',
      `--name=${SYSTEMD_CREDENTIAL_NAME}`,
      blobPath,
      '-',
    ]);
    expect(JSON.stringify(calls[1]?.args)).not.toContain(PASSWORD);
  });

  it('keeps the blob at 0600 and leaves no temporary folder behind', async () => {
    const { run } = fakeRunner();
    await source(run).seal(new Secret(PASSWORD));
    expect((await stat(blobPath)).mode & 0o777).toBe(0o600);
    expect(await readdir(dir)).toEqual(['vault-password.cred']);
  });

  it('replaces the blob, and a failed seal keeps the old one', async () => {
    const good = fakeRunner();
    await source(good.run).seal(new Secret('first'));
    const bad = fakeRunner({ encrypt: { code: 1, stdout: '', stderr: 'boom' } });
    await expect(source(bad.run).seal(new Secret('second'))).rejects.toBeInstanceOf(
      AdapterUnavailable,
    );
    expect((await source(good.run).read())?.reveal()).toBe('first');
    expect(await readdir(dir)).toEqual(['vault-password.cred']);
    await source(good.run).seal(new Secret('third'));
    expect((await source(good.run).read())?.reveal()).toBe('third');
  });

  it('removes the blob and says whether there was one', async () => {
    const { run } = fakeRunner();
    const creds = source(run);
    expect(await creds.remove()).toBe(false);
    await creds.seal(new Secret(PASSWORD));
    expect(await creds.remove()).toBe(true);
    expect(await creds.read()).toBeNull();
  });

  it('refuses to seal an empty password', async () => {
    const { run, calls } = fakeRunner();
    await expect(source(run).seal(new Secret(''))).rejects.toBeInstanceOf(InvalidInput);
    expect(calls).toHaveLength(0);
  });

  it('takes the credential the unit delivered before touching systemd-creds', async () => {
    const delivered = join(dir, 'credentials');
    await mkdir(delivered);
    await writeFile(join(delivered, SYSTEMD_CREDENTIAL_NAME), PASSWORD);
    const { run, calls } = fakeRunner();
    const creds = source(run, { credentialsDirectory: delivered });
    await writeFile(blobPath, 'sealed(other)');
    expect((await creds.read())?.reveal()).toBe(PASSWORD);
    expect(calls).toHaveLength(0);
  });

  it('falls back to the blob when the unit delivered no credential', async () => {
    const delivered = join(dir, 'credentials');
    await mkdir(delivered);
    const { run } = fakeRunner();
    const creds = source(run, { credentialsDirectory: delivered });
    await creds.seal(new Secret(PASSWORD));
    expect((await creds.read())?.reveal()).toBe(PASSWORD);
  });

  it('rejects, without the password, when the blob does not open', async () => {
    const good = fakeRunner();
    await source(good.run).seal(new Secret(PASSWORD));
    const bad = fakeRunner({
      decrypt: { code: 1, stdout: '', stderr: 'Failed to decrypt: bad\nmore' },
    });
    const error = await source(bad.run)
      .read()
      .then(
        () => undefined,
        (caught: unknown) => caught,
      );
    expect(error).toBeInstanceOf(AdapterUnavailable);
    expect((error as Error).message).toContain('could not open');
    expect((error as Error).message).not.toContain('more');
  });

  it('rejects when systemd-creds is not installed', async () => {
    const good = fakeRunner();
    await source(good.run).seal(new Secret(PASSWORD));
    const missing: CredentialRunner = () =>
      Promise.resolve({ code: -1, stdout: '', stderr: 'spawn ENOENT', spawnFailed: true });
    await expect(source(missing).read()).rejects.toThrow('not available');
    await expect(source(missing).seal(new Secret(PASSWORD))).rejects.toThrow('not available');
  });

  it('says what to do when this systemd has no --user, and writes no blob', async () => {
    const { run } = fakeRunner({
      encrypt: { code: 1, stdout: '', stderr: 'systemd-creds: unrecognized option --user' },
    });
    const error = await source(run)
      .seal(new Secret(PASSWORD))
      .then(
        () => undefined,
        (caught: unknown) => caught,
      );
    expect((error as Error).message).toContain('version 256');
    expect(await readdir(dir)).toEqual([]);
  });

  it('never puts the password in an error, even when the tool echoes it', async () => {
    const { run } = fakeRunner({
      encrypt: { code: 1, stdout: '', stderr: `cannot seal ${PASSWORD}` },
    });
    const error = await source(run)
      .seal(new Secret(PASSWORD))
      .then(
        () => undefined,
        (caught: unknown) => caught,
      );
    expect((error as Error).message).not.toContain(PASSWORD);
  });

  describe('the host key', () => {
    it('seals as the administrator through sudo, the password still on stdin', async () => {
      const { run, calls } = fakeRunner();
      const creds = source(run, { key: 'host', uid: 1000 });
      await creds.seal(new Secret(PASSWORD));
      expect(calls[0]?.command).toBe('sudo');
      expect(calls[0]?.args.slice(0, 3)).toEqual(['--', 'sh', '-c']);
      expect(calls[0]?.args[3]).toContain('--with-key=host');
      expect(calls[0]?.args.at(-1)).toBe('1000');
      expect(calls[0]?.options?.stdin).toBe(PASSWORD);
      expect(JSON.stringify(calls[0]?.args)).not.toContain(PASSWORD);
      expect((await stat(blobPath)).mode & 0o777).toBe(0o600);
    });

    it('runs systemd-creds as it is for root, or with elevate none', async () => {
      for (const extra of [{ uid: 0 }, { elevate: 'none' as const, uid: 1000 }]) {
        const { run, calls } = fakeRunner();
        await source(run, { key: 'host', ...extra }).seal(new Secret(PASSWORD));
        expect(calls[0]?.command).toBe('systemd-creds');
        expect(calls[0]?.args).toContain('--with-key=host');
        expect(calls[0]?.args).not.toContain('--user');
      }
    });

    it('reads the blob without --user, and explains a failure outside the unit', async () => {
      const good = fakeRunner();
      await source(good.run, { key: 'host', uid: 0 }).seal(new Secret(PASSWORD));
      expect(good.calls[0]?.command).toBe('systemd-creds');
      const bad = fakeRunner({
        decrypt: { code: 1, stdout: '', stderr: 'Failed to determine local credential key' },
      });
      await expect(source(bad.run, { key: 'host' }).read()).rejects.toThrow(
        'LoadCredentialEncrypted',
      );
      expect(bad.calls[0]?.args).not.toContain('--user');
    });
  });
});

describe('createServiceCredentialSource', () => {
  it('gives the systemd-creds source on Linux, at the blob of the data folder', async () => {
    const { run, calls } = fakeRunner();
    const dir = await mkdtemp(join(tmpdir(), 'ot-svc-cred-'));
    try {
      const made = createServiceCredentialSource('linux', {
        dataDir: dir,
        run,
        credentialsDirectory: undefined,
      });
      expect(made?.mechanism).toBe('systemd-creds');
      await made?.seal(new Secret(PASSWORD));
      expect((await stat(systemdCredentialBlobPath(dir))).isFile()).toBe(true);
      expect(calls[0]?.args).toContain('--user');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('has none for the platforms whose step is not here yet', () => {
    expect(createServiceCredentialSource('win32', { dataDir: '/x' })).toBeUndefined();
    expect(createServiceCredentialSource('darwin', { dataDir: '/x' })).toBeUndefined();
  });
});
