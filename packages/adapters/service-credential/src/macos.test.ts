// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { AdapterUnavailable, InvalidInput, Secret } from '@otheater/core';
import {
  SECURITY_TOOL,
  SYSTEM_KEYCHAIN_PATH,
  SystemKeychainSource,
  createServiceCredentialSource,
  systemKeychainServiceName,
  type CredentialRunner,
  type RunOptions,
  type RunResult,
} from './index.js';

const PASSWORD = 'correct horse "battery" staple \\ with $pecial chars and ação';
const DATA_DIR = '/Users/someone/Library/Application Support/otheater';
const NOT_FOUND: RunResult = {
  code: 44,
  stdout: '',
  stderr:
    'security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.',
};

interface Call {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: RunOptions | undefined;
}

/**
 * A fake `security` (and the `sudo` in front of it): `security -i` reads `add-generic-password`
 * from stdin and keeps the value of `-w`; `find-generic-password -w` prints it; `delete-...` forgets it.
 */
function fakeSecurity(overrides: { add?: RunResult; find?: RunResult; del?: RunResult } = {}): {
  readonly run: CredentialRunner;
  readonly calls: Call[];
  readonly items: Map<string, string>;
} {
  const calls: Call[] = [];
  const items = new Map<string, string>();
  const handle = (command: string, args: readonly string[], options?: RunOptions): RunResult => {
    calls.push({ command, args, options });
    const argv = command === 'sudo' ? args.slice(2) : args; // sudo -- <program> <args>
    const verb = argv[0];
    if (verb === '-i') {
      if (overrides.add !== undefined) return overrides.add;
      // One command per line, as `security -i` reads them; a delete of nothing prints, then goes on.
      let stderr = '';
      for (const line of (options?.stdin ?? '').split('\n').filter((text) => text !== '')) {
        const service = /-s (\S+)/.exec(line)?.[1] ?? '';
        if (line.startsWith('delete-generic-password ')) {
          if (!items.delete(service)) stderr += `${NOT_FOUND.stderr}\n`;
        } else if (line.startsWith('add-generic-password ')) {
          if (items.has(service)) {
            return { code: 0, stdout: '', stderr: 'security: The item already exists.' };
          }
          items.set(service, /-w "([^"]*)"/.exec(line)?.[1] ?? '');
        }
      }
      return { code: 0, stdout: 'security> ', stderr };
    }
    const service = argv[argv.indexOf('-s') + 1] ?? '';
    if (verb === 'find-generic-password') {
      if (overrides.find !== undefined) return overrides.find;
      const value = items.get(service);
      return value === undefined ? NOT_FOUND : { code: 0, stdout: `${value}\n`, stderr: '' };
    }
    if (verb === 'delete-generic-password') {
      if (overrides.del !== undefined) return overrides.del;
      return items.delete(service) ? { code: 0, stdout: '', stderr: '' } : NOT_FOUND;
    }
    return { code: 1, stdout: '', stderr: `unexpected ${command}` };
  };
  const run: CredentialRunner = (command, args, options) =>
    Promise.resolve(handle(command, args, options));
  return { run, calls, items };
}

function source(
  run: CredentialRunner,
  extra: Partial<ConstructorParameters<typeof SystemKeychainSource>[0]> = {},
): SystemKeychainSource {
  return new SystemKeychainSource({ dataDir: DATA_DIR, run, uid: 501, ...extra });
}

describe('SystemKeychainSource', () => {
  it('names the mechanism and one item per data folder', () => {
    const { run } = fakeSecurity();
    expect(source(run).mechanism).toBe('system-keychain');
    const name = systemKeychainServiceName(DATA_DIR);
    expect(name).toMatch(/^com\.otheater\.vault-password\.[0-9a-f]{16}$/);
    expect(systemKeychainServiceName('/other')).not.toBe(name);
    expect(systemKeychainServiceName(DATA_DIR)).toBe(name);
  });

  it('reads null when nothing is sealed', async () => {
    const { run, calls } = fakeSecurity();
    expect(await source(run).read()).toBeNull();
    expect(calls[0]?.command).toBe(SECURITY_TOOL);
    expect(calls[0]?.args).toEqual([
      'find-generic-password',
      '-w',
      '-a',
      'vault-password',
      '-s',
      systemKeychainServiceName(DATA_DIR),
      SYSTEM_KEYCHAIN_PATH,
    ]);
  });

  it('seals through sudo and security -i with the password only on stdin, and reads it back', async () => {
    const { run, calls } = fakeSecurity();
    const keychain = source(run);
    await keychain.seal(new Secret(PASSWORD));

    const add = calls[0];
    expect(add?.command).toBe('sudo');
    // The first seal deletes nothing: that "not found" is not a failure.
    expect(add?.options?.stdin).toMatch(/^delete-generic-password .*\nadd-generic-password /);
    expect(add?.args).toEqual(['--', SECURITY_TOOL, '-i']);
    const base64 = Buffer.from(PASSWORD, 'utf8').toString('base64');
    expect(add?.options?.stdin).toContain(`-w "v1:${base64}"`);
    expect(add?.options?.stdin).toContain(`-T ${SECURITY_TOOL}`);
    expect(add?.options?.stdin).toContain(`"${SYSTEM_KEYCHAIN_PATH}"`);
    // Never in argv, in any call.
    for (const call of calls) {
      const text = JSON.stringify([call.command, ...call.args]);
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain(base64);
    }
    // The read-back (as the user, no sudo) came right after the write.
    expect(calls[1]?.command).toBe(SECURITY_TOOL);
    expect((await keychain.read())?.reveal()).toBe(PASSWORD);
  });

  it('runs security as it is when the process is root or the elevation is off', async () => {
    for (const extra of [{ uid: 0 }, { elevate: 'none' as const }]) {
      const { run, calls } = fakeSecurity();
      await source(run, extra).seal(new Secret(PASSWORD));
      expect(calls[0]?.command).toBe(SECURITY_TOOL);
      expect(calls[0]?.args).toEqual(['-i']);
    }
  });

  it('trusts any program with vault.keychain_access: any', async () => {
    const { run, calls } = fakeSecurity();
    await source(run, { access: 'any' }).seal(new Secret(PASSWORD));
    expect(calls[0]?.options?.stdin).toContain(' -A ');
    expect(calls[0]?.options?.stdin).not.toContain('-T');
  });

  it('replaces the sealed password by a delete and an add in one root session, never -U', async () => {
    const { run, calls } = fakeSecurity();
    const keychain = source(run);
    await keychain.seal(new Secret('first'));
    await keychain.seal(new Secret('second'));
    const sessions = calls.filter((call) => call.args.includes('-i'));
    expect(sessions).toHaveLength(2);
    for (const session of sessions) {
      const lines = (session.options?.stdin ?? '').split('\n');
      expect(lines[0]).toMatch(/^delete-generic-password -a vault-password -s /);
      expect(lines[1]).toMatch(/^add-generic-password -a /);
      expect(session.options?.stdin).not.toContain(' -U');
    }
    expect((await keychain.read())?.reveal()).toBe('second');
  });

  it('refuses an empty password', async () => {
    const { run, calls } = fakeSecurity();
    await expect(source(run).seal(new Secret(''))).rejects.toBeInstanceOf(InvalidInput);
    expect(calls).toHaveLength(0);
  });

  it('rejects, with no password in the message, when the keychain refuses it', async () => {
    for (const add of [
      { code: 1, stdout: '', stderr: `security: refused ${PASSWORD}` },
      // `security -i` can end with 0 after a failed command.
      {
        code: 0,
        stdout: '',
        stderr: 'security: SecKeychainItemCreateFromContent: Write permissions error.',
      },
    ]) {
      const { run } = fakeSecurity({ add });
      const error = await source(run)
        .seal(new Secret(PASSWORD))
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AdapterUnavailable);
      expect((error as Error).message).not.toContain(PASSWORD);
      expect((error as Error).message).toContain('System Keychain refused');
    }
  });

  it('fails the seal when the user of the process cannot read the item back (R6)', async () => {
    const { run } = fakeSecurity({
      find: { code: 36, stdout: '', stderr: 'security: User interaction is not allowed.' },
    });
    await expect(source(run).seal(new Secret(PASSWORD))).rejects.toBeInstanceOf(AdapterUnavailable);
  });

  it('reports a missing sudo or security tool', async () => {
    const run: CredentialRunner = () =>
      Promise.resolve({ code: -1, stdout: '', stderr: 'spawn sudo ENOENT', spawnFailed: true });
    await expect(source(run).seal(new Secret(PASSWORD))).rejects.toThrow(/not available/);
    await expect(source(run).read()).rejects.toThrow(/not available/);
  });

  it('rejects a read the keychain cannot answer, and a value that is not ours', async () => {
    const locked = fakeSecurity({
      find: { code: 36, stdout: '', stderr: 'security: User interaction is not allowed.' },
    });
    await expect(source(locked.run).read()).rejects.toThrow(/could not be read/);
    const foreign = fakeSecurity({ find: { code: 0, stdout: 'plain-text\n', stderr: '' } });
    await expect(source(foreign.run).read()).rejects.toThrow(/cannot be read/);
  });

  it('removes the item and says whether there was one', async () => {
    const { run, calls } = fakeSecurity();
    const keychain = source(run);
    expect(await keychain.remove()).toBe(false);
    await keychain.seal(new Secret(PASSWORD));
    expect(await keychain.remove()).toBe(true);
    expect(await keychain.read()).toBeNull();
    const del = calls.find((call) => call.args.includes('delete-generic-password'));
    expect(del?.command).toBe('sudo');
  });

  it('is what the factory gives on darwin, and builds without running anything', () => {
    const { run, calls } = fakeSecurity();
    const made = createServiceCredentialSource('darwin', { dataDir: DATA_DIR, run });
    expect(made?.mechanism).toBe('system-keychain');
    expect(calls).toHaveLength(0);
  });
});
