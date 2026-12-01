// SPDX-License-Identifier: MPL-2.0
// The adapter with a fake PowerShell and a fake DACL step: no real DPAPI, so it runs on any system
// (the real one is `windows.integration.test.ts`).
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AdapterUnavailable, InvalidInput, Secret } from '@otheater/core';
import {
  DPAPI_ENTROPY,
  DpapiSource,
  createServiceCredentialSource,
  dpapiCredentialBlobPath,
  type CredentialRunner,
  type RunOptions,
  type RunResult,
} from './index.js';

const PASSWORD = 'correct horse battery staple';
const SID = 'S-1-5-21-1111111111-2222222222-3333333333-1001';

interface Call {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: RunOptions | undefined;
  /** The script that `-EncodedCommand` carried, decoded (PowerShell calls only). */
  readonly script: string | undefined;
}

interface Overrides {
  readonly protect?: RunResult;
  readonly unprotect?: RunResult;
  readonly restrict?: RunResult;
}

/**
 * A fake `powershell.exe`. `Protect` prints `<base64 of sealed(<password>)>,<SID>` for
 * the base64 it got on stdin, and `Unprotect` prints back the base64 inside `sealed(...)`. The
 * calls are recorded.
 */
function fakeRunner(overrides: Overrides = {}): {
  readonly run: CredentialRunner;
  readonly calls: Call[];
} {
  const calls: Call[] = [];
  const answer = (command: string, args: readonly string[], options?: RunOptions): RunResult => {
    const encoded = args[args.indexOf('-EncodedCommand') + 1];
    const script =
      args.includes('-EncodedCommand') && encoded !== undefined
        ? Buffer.from(encoded, 'base64').toString('utf16le')
        : undefined;
    calls.push({ command, args, options, script });
    const input = options?.stdin ?? '';
    if (script?.includes('SetAccessControl(') === true) {
      return overrides.restrict ?? { code: 0, stdout: '', stderr: '' };
    }
    if (script?.includes('::Unprotect(') === true) {
      if (overrides.unprotect !== undefined) return overrides.unprotect;
      const blob = Buffer.from(input, 'base64').toString('utf8');
      const inner = /^sealed\((.*)\)$/s.exec(blob)?.[1];
      if (inner === undefined) return { code: 1, stdout: '', stderr: 'DPAPI failed: not a blob' };
      return { code: 0, stdout: inner, stderr: '' };
    }
    if (script?.includes('::Protect(') === true) {
      if (overrides.protect !== undefined) return overrides.protect;
      const plain = Buffer.from(input, 'base64').toString('utf8');
      const blob = Buffer.from(`sealed(${Buffer.from(plain, 'utf8').toString('base64')})`);
      return { code: 0, stdout: `${blob.toString('base64')},${SID}`, stderr: '' };
    }
    return { code: 1, stdout: '', stderr: `unexpected ${command}` };
  };
  const run: CredentialRunner = (command, args, options) =>
    Promise.resolve(answer(command, args, options));
  return { run, calls };
}

describe('DpapiSource', () => {
  let dir: string;
  let blobPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ot-svc-cred-win-'));
    blobPath = dpapiCredentialBlobPath(dir);
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const source = (
    runner: CredentialRunner,
    extra: Partial<ConstructorParameters<typeof DpapiSource>[0]> = {},
  ): DpapiSource =>
    new DpapiSource({ blobPath, run: runner, powershell: 'powershell.exe', ...extra });

  it('names the mechanism and the blob in the data folder', () => {
    const { run } = fakeRunner();
    expect(source(run).mechanism).toBe('dpapi');
    expect(blobPath).toBe(join(dir, 'vault-password.dpapi'));
  });

  it('reads null when nothing is sealed, without running anything', async () => {
    const { run, calls } = fakeRunner();
    expect(await source(run).read()).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('seals through PowerShell with the password on stdin (never argv), and opens it again', async () => {
    const { run, calls } = fakeRunner();
    const creds = source(run);
    await creds.seal(new Secret(PASSWORD));

    const [protect, acl] = calls;
    expect(protect?.command).toBe('powershell.exe');
    expect(protect?.args.slice(0, 4)).toEqual([
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
    ]);
    expect(protect?.script).toContain('::Protect(');
    expect(protect?.script).toContain('CurrentUser');
    expect(protect?.script).toContain(DPAPI_ENTROPY);
    // The input is the base64 of the UTF-8 bytes of the password: ASCII only on the pipe.
    expect(protect?.options?.stdin).toBe(Buffer.from(PASSWORD, 'utf8').toString('base64'));
    expect(JSON.stringify(protect?.args)).not.toContain(PASSWORD);
    expect(protect?.script).not.toContain(PASSWORD);
    expect(acl?.command).toBe('powershell.exe');
    expect(acl?.script).toContain('SetAccessControl(');

    const read = await creds.read();
    expect(read?.reveal()).toBe(PASSWORD);
    const unprotect = calls[2];
    expect(unprotect?.script).toContain('::Unprotect(');
    expect(unprotect?.options?.stdin).toBe((await readFile(blobPath)).toString('base64'));
    expect(JSON.stringify(unprotect?.args)).not.toContain(PASSWORD);
  });

  it('keeps a password with spaces, quotes and non-ASCII letters whole', async () => {
    const { run } = fakeRunner();
    const hard = ' pässwörd "with" \'quotes\' $env:X `n and 日本語 ';
    const creds = source(run);
    await creds.seal(new Secret(hard));
    expect((await creds.read())?.reveal()).toBe(hard);
  });

  it('replaces the whole DACL by one entry for the user, by SID, with the path and the SID on stdin', async () => {
    const { run, calls } = fakeRunner();
    await source(run).seal(new Secret(PASSWORD));
    const step = calls.find((call) => call.script?.includes('SetAccessControl(') === true);
    // A new FileSecurity, protected from inheritance, with the one rule: no list of accounts to remove.
    expect(step?.script).toContain('New-Object System.Security.AccessControl.FileSecurity');
    expect(step?.script).toContain('SetAccessRuleProtection($true, $false)');
    expect(step?.script).toContain("'FullControl', 'Allow'");
    expect(step?.script).not.toMatch(/SYSTEM|Administrators|S-1-5-18|S-1-5-32/);
    const [path = '', sid = ''] = (step?.options?.stdin ?? '').split(',');
    expect(sid).toBe(SID);
    // It restricts the file before it is put in place, not the one that is there.
    const target = Buffer.from(path, 'base64').toString('utf8');
    expect(target).not.toBe(blobPath);
    expect(target).toContain('.seal-');
    // Neither the path nor the SID are in argv or in the script.
    expect(JSON.stringify(step?.args.slice(0, 4))).not.toContain('.seal-');
    expect(step?.script).not.toContain(SID);
  });

  it('with blob_acl inherit does not touch the rights', async () => {
    const { run, calls } = fakeRunner();
    await source(run, { acl: 'inherit' }).seal(new Secret(PASSWORD));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.script).toContain('::Protect(');
  });

  it('fails the seal, leaving no blob, when the DACL step fails, and names the way out', async () => {
    const { run } = fakeRunner({
      restrict: { code: 1, stdout: '', stderr: 'DPAPI failed: Access is denied.' },
    });
    const failure = await source(run)
      .seal(new Secret(PASSWORD))
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    expect(failure).toBeInstanceOf(AdapterUnavailable);
    expect(String(failure)).toContain('vault.blob_acl: inherit');
    expect(await readdir(dir)).toEqual([]);
  });

  it('leaves no temporary folder behind and replaces the blob', async () => {
    const { run } = fakeRunner();
    const creds = source(run);
    await creds.seal(new Secret('first'));
    await creds.seal(new Secret('second'));
    expect(await readdir(dir)).toEqual(['vault-password.dpapi']);
    expect((await creds.read())?.reveal()).toBe('second');
  });

  it('a failed seal keeps the old blob', async () => {
    const good = fakeRunner();
    await source(good.run).seal(new Secret('first'));
    const bad = fakeRunner({
      protect: { code: 1, stdout: '', stderr: 'DPAPI failed: The parameter is incorrect.' },
    });
    await expect(source(bad.run).seal(new Secret('second'))).rejects.toBeInstanceOf(
      AdapterUnavailable,
    );
    expect((await source(good.run).read())?.reveal()).toBe('first');
    expect(await readdir(dir)).toEqual(['vault-password.dpapi']);
  });

  it('refuses an empty password without running anything', async () => {
    const { run, calls } = fakeRunner();
    await expect(source(run).seal(new Secret(''))).rejects.toBeInstanceOf(InvalidInput);
    expect(calls).toHaveLength(0);
  });

  it('removes the blob and says whether there was one', async () => {
    const { run } = fakeRunner();
    const creds = source(run);
    expect(await creds.remove()).toBe(false);
    await creds.seal(new Secret(PASSWORD));
    expect(await creds.remove()).toBe(true);
    expect(await creds.read()).toBeNull();
  });

  it('rejects, with no password in the message, when the blob does not open', async () => {
    await writeFile(blobPath, 'not a blob of this user');
    const { run } = fakeRunner({
      unprotect: {
        code: 1,
        stdout: '',
        stderr: 'DPAPI failed: Key not valid for use in specified state.',
      },
    });
    const failure = await source(run)
      .read()
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    expect(failure).toBeInstanceOf(AdapterUnavailable);
    expect(String(failure)).toContain('Key not valid');
  });

  it('rejects when PowerShell cannot be started, and when it answers with junk', async () => {
    const good = fakeRunner();
    await source(good.run).seal(new Secret(PASSWORD));
    const missing = fakeRunner({
      unprotect: { code: -1, stdout: '', stderr: 'spawn powershell.exe ENOENT', spawnFailed: true },
    });
    await expect(source(missing.run).read()).rejects.toThrow('PowerShell is not available');
    const junk = fakeRunner({ unprotect: { code: 0, stdout: '#< CLIXML <junk>', stderr: '' } });
    await expect(source(junk.run).read()).rejects.toBeInstanceOf(AdapterUnavailable);
    const noSeal = fakeRunner({
      protect: { code: -1, stdout: '', stderr: 'ENOENT', spawnFailed: true },
    });
    await expect(source(noSeal.run).seal(new Secret(PASSWORD))).rejects.toThrow(
      'PowerShell is not available',
    );
    const badAnswer = fakeRunner({
      protect: { code: 0, stdout: 'not base64,not a sid', stderr: '' },
    });
    await expect(source(badAnswer.run).seal(new Secret(PASSWORD))).rejects.toBeInstanceOf(
      AdapterUnavailable,
    );
  });

  it('never writes the password into the error of a seal that failed', async () => {
    const { run } = fakeRunner({
      protect: { code: 1, stdout: '', stderr: `DPAPI failed: bad ${PASSWORD}` },
    });
    const failure = await source(run)
      .seal(new Secret(PASSWORD))
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    expect(String(failure)).not.toContain(PASSWORD);
    expect(String(failure)).toContain('[REDACTED]');
  });
});

describe('createServiceCredentialSource on Windows', () => {
  it('gives the DPAPI source, at the blob of the data folder, with the acl of the settings', async () => {
    const { run, calls } = fakeRunner();
    const dir = await mkdtemp(join(tmpdir(), 'ot-svc-cred-win-'));
    try {
      const made = createServiceCredentialSource('win32', {
        dataDir: dir,
        run,
        windowsBlobAcl: 'inherit',
      });
      expect(made?.mechanism).toBe('dpapi');
      await made?.seal(new Secret(PASSWORD));
      expect((await readdir(dir)).sort()).toEqual(['vault-password.dpapi']);
      expect(calls.some((call) => call.script?.includes('SetAccessControl(') === true)).toBe(false);
      expect((await made?.read())?.reveal()).toBe(PASSWORD);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
