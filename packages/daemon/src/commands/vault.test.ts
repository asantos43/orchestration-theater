// SPDX-License-Identifier: MPL-2.0
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { PermissionDenied, Secret, type SecretVault } from '@otheater/core';
import { InMemorySecretVault, InMemoryServiceCredentialSource } from '@otheater/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type CliDeps } from '../cli.js';
import type { PasswordPrompt } from '../daemon.js';
import { dataPaths } from '../paths.js';
import { EXIT_NO_CREDENTIAL_SOURCE } from './vault.js';

/**
 * `ot vault status|use` (Phase 11b, N322): the installers write the choice of the vault through it.
 * Temporary data folder only; no vault is opened (the command edits `config.yaml` and nothing else).
 */

let root: string;
let data: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'otheater-vault-'));
  data = join(root, 'data');
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

interface Run {
  readonly code: number;
  readonly out: string[];
  readonly err: string[];
}
async function ot(
  argv: readonly string[],
  locale = 'en',
  extra: Partial<CliDeps> = {},
): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main([...argv, '--data-dir', data], {
    env: { PATH: '/nowhere' },
    platform: 'linux',
    homedir: join(root, 'home'),
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    systemLocale: locale,
    version: '0.0.0-test',
    ...extra,
  });
  return { code, out, err };
}
const config = (): Promise<string> => readFile(dataPaths(data).config, 'utf8');

describe('ot vault (N322)', () => {
  it('status says the default, keyring, with no config file', async () => {
    const run = await ot(['vault', 'status']);
    expect(run.code, run.err.join('\n')).toBe(0);
    expect(run.out.join('\n')).toContain('(adapters.vault) is keyring');
    const json = await ot(['vault', 'status', '--json']);
    expect(JSON.parse(json.out.join(''))).toEqual({ vault: 'keyring' });
  });

  it('use writes adapters.vault and keeps the comments and the other keys', async () => {
    await mkdir(data, { recursive: true });
    await writeFile(
      dataPaths(data).config,
      '# my config\nbackup:\n  when: manual # by hand\nadapters:\n  store: sqlite\n',
    );
    const run = await ot(['vault', 'use', 'encrypted-file']);
    expect(run.code, run.err.join('\n')).toBe(0);
    expect(run.out.join('\n')).toContain('now encrypted-file (it was keyring)');
    const text = await config();
    expect(text).toContain('# my config');
    expect(text).toContain('when: manual # by hand');
    expect(text).toContain('store: sqlite');
    expect(text).toContain('vault: encrypted-file');
    expect((await ot(['vault', 'status', '--json'])).out.join('')).toBe(
      '{"vault":"encrypted-file"}',
    );

    const again = await ot(['vault', 'use', 'encrypted-file']);
    expect(again.code).toBe(0);
    expect(again.out.join('\n')).toContain('already encrypted-file');
  });

  it('use creates the config file when there is none, and speaks pt-BR', async () => {
    const run = await ot(['vault', 'use', 'auto'], 'pt-BR');
    expect(run.code, run.err.join('\n')).toBe(0);
    expect(run.out.join('\n')).toContain('agora é auto (era keyring)');
    expect(await config()).toContain('vault: auto');
  });

  it('a config that is not valid YAML is left as it is and the command fails', async () => {
    await mkdir(data, { recursive: true });
    await writeFile(dataPaths(data).config, 'adapters: [\n');
    const run = await ot(['vault', 'use', 'auto']);
    expect(run.code).toBe(1);
    expect(await config()).toBe('adapters: [\n');
    expect((await ot(['vault', 'status'])).code).toBe(1);
  });

  it('wrong usage exits with 2', async () => {
    for (const argv of [
      ['vault'],
      ['vault', 'open'],
      ['vault', 'use'],
      ['vault', 'use', 'memory'],
      ['vault', 'use', 'auto', 'extra'],
      ['vault', 'status', 'extra'],
    ]) {
      const run = await ot(argv);
      expect(run.code, argv.join(' ')).toBe(2);
    }
    expect((await ot(['vault', 'use', 'memory'])).err[0]).toContain('Unknown vault "memory"');
  });
});

const RIGHT = 'correct horse';

/** A vault with a master password, like the encrypted-file one, without scrypt. */
class LockableVault implements SecretVault {
  readonly #inner = new InMemorySecretVault();
  readonly #password: string;
  #locked = true;
  unlocks = 0;
  locks = 0;

  constructor(password = RIGHT) {
    this.#password = password;
  }

  get isLocked(): boolean {
    return this.#locked;
  }

  unlock(password: Secret): Promise<void> {
    this.unlocks += 1;
    if (password.reveal() !== this.#password)
      return Promise.reject(new PermissionDenied('Wrong password'));
    this.#locked = false;
    return Promise.resolve();
  }

  lock(): void {
    this.locks += 1;
    this.#locked = true;
  }

  get = this.#inner.get.bind(this.#inner);
  set = this.#inner.set.bind(this.#inner);
  delete = this.#inner.delete.bind(this.#inner);
  list = this.#inner.list.bind(this.#inner);
}

function answers(...given: (string | undefined)[]): {
  prompt: () => PasswordPrompt;
  asked: () => number;
} {
  let asked = 0;
  return {
    asked: () => asked,
    prompt: () => () => {
      const answer = given[asked];
      asked += 1;
      return Promise.resolve(answer === undefined ? undefined : new Secret(answer));
    },
  };
}

describe('ot vault seal (Phase 10b, P3) [proposta]', () => {
  it('seals the password, after opening the vault with it, and locks the vault again', async () => {
    const source = new InMemoryServiceCredentialSource();
    const vault = new LockableVault();
    const typed = answers(RIGHT);
    const run = await ot(['vault', 'seal'], 'en', {
      overrides: { vault, credentialSource: source },
      passwordPrompt: typed.prompt,
    });
    expect(run.code, run.err.join('\n')).toBe(0);
    expect(run.out.join('\n')).toContain('sealed with fake');
    expect(source.sealed).toBe(true);
    expect(source.seals).toBe(1);
    expect((await source.read())?.reveal()).toBe(RIGHT);
    expect(vault.isLocked).toBe(true);
    expect(run.out.join('\n') + run.err.join('\n')).not.toContain(RIGHT);
  });

  it('speaks pt-BR', async () => {
    const run = await ot(['vault', 'seal'], 'pt-BR', {
      overrides: {
        vault: new LockableVault(),
        credentialSource: new InMemoryServiceCredentialSource(),
      },
      passwordPrompt: answers(RIGHT).prompt,
    });
    expect(run.code, run.err.join('\n')).toBe(0);
    expect(run.out.join('\n')).toContain('selada com fake');
  });

  it('a wrong password is asked again; after the last try nothing is sealed and it exits 1', async () => {
    const source = new InMemoryServiceCredentialSource();
    const wrongOnce = answers('nope', RIGHT);
    const ok = await ot(['vault', 'seal'], 'en', {
      overrides: { vault: new LockableVault(), credentialSource: source },
      passwordPrompt: wrongOnce.prompt,
    });
    expect(ok.code, ok.err.join('\n')).toBe(0);
    expect(wrongOnce.asked()).toBe(2);
    expect(ok.err.join('\n')).toContain('attempt 1 of 3');
    expect(source.seals).toBe(1);

    const other = new InMemoryServiceCredentialSource();
    const wrong = answers('a', 'b', 'c', RIGHT);
    const failed = await ot(['vault', 'seal'], 'en', {
      overrides: { vault: new LockableVault(), credentialSource: other },
      passwordPrompt: wrong.prompt,
    });
    expect(failed.code).toBe(1);
    expect(wrong.asked()).toBe(3);
    expect(other.seals).toBe(0);
    expect(other.sealed).toBe(false);
    expect(failed.out.join('')).not.toContain('sealed with');
  });

  it('with no password to give (no terminal, or the user gave up) nothing is sealed', async () => {
    const source = new InMemoryServiceCredentialSource();
    const noTerminal = await ot(['vault', 'seal'], 'en', {
      overrides: { vault: new LockableVault(), credentialSource: source },
    });
    expect(noTerminal.code).toBe(1);
    expect(noTerminal.err.join('\n')).toContain('No master password');

    const gaveUp = await ot(['vault', 'seal'], 'en', {
      overrides: { vault: new LockableVault(), credentialSource: source },
      passwordPrompt: answers(undefined).prompt,
    });
    expect(gaveUp.code).toBe(1);
    expect(source.seals).toBe(0);
  });

  it('exits 3 when this system has no source to keep the password, for seal and for --remove', async () => {
    expect(EXIT_NO_CREDENTIAL_SOURCE).toBe(3);
    const seal = await ot(['vault', 'seal'], 'en', {
      overrides: { vault: new LockableVault() },
      passwordPrompt: answers(RIGHT).prompt,
    });
    expect(seal.code).toBe(3);
    expect(seal.err.join('\n')).toContain('no way to keep the vault password sealed');
    const remove = await ot(['vault', 'seal', '--remove'], 'en');
    expect(remove.code).toBe(3);
  });

  it('refuses a vault that has no master password, and says how to choose the file one', async () => {
    const source = new InMemoryServiceCredentialSource();
    const run = await ot(['vault', 'seal'], 'en', {
      overrides: { vault: new InMemorySecretVault(), credentialSource: source },
      passwordPrompt: answers(RIGHT).prompt,
    });
    expect(run.code).toBe(1);
    expect(run.err.join('\n')).toContain('ot vault use encrypted-file');
    expect(source.seals).toBe(0);
  });

  it('--remove forgets the sealed password, and says when there was none', async () => {
    const source = new InMemoryServiceCredentialSource({ secret: RIGHT });
    const run = await ot(['vault', 'seal', '--remove'], 'en', {
      overrides: { credentialSource: source },
    });
    expect(run.code, run.err.join('\n')).toBe(0);
    expect(run.out.join('\n')).toContain('was removed');
    expect(source.sealed).toBe(false);
    expect(source.removes).toBe(1);

    const again = await ot(['vault', 'seal', '--remove'], 'pt-BR', {
      overrides: { credentialSource: source },
    });
    expect(again.code).toBe(0);
    expect(again.out.join('\n')).toContain('Nenhuma senha estava selada');
    expect(source.seals).toBe(0);
  });

  it('a source that fails to seal or to remove exits 1 with its masked reason, never the password', async () => {
    const failing = new InMemoryServiceCredentialSource();
    failing.seal = () => Promise.reject(new Error('systemd-creds: not found'));
    failing.remove = () => Promise.reject(new Error('systemd-creds: not found'));
    const seal = await ot(['vault', 'seal'], 'en', {
      overrides: { vault: new LockableVault(), credentialSource: failing },
      passwordPrompt: answers(RIGHT).prompt,
    });
    expect(seal.code).toBe(1);
    expect(seal.err.join('\n')).toContain('systemd-creds: not found');
    expect(seal.err.join('\n')).not.toContain(RIGHT);
    const remove = await ot(['vault', 'seal', '--remove'], 'en', {
      overrides: { credentialSource: failing },
    });
    expect(remove.code).toBe(1);
  });

  it('with the encrypted file of the data folder: the first password makes the vault, a wrong one is never sealed', async () => {
    const source = new InMemoryServiceCredentialSource();
    const deps = (...given: (string | undefined)[]): Partial<CliDeps> => ({
      overrides: { credentialSource: source },
      passwordPrompt: answers(...given).prompt,
    });
    await mkdir(data, { recursive: true });
    await writeFile(dataPaths(data).config, 'adapters:\n  vault: encrypted-file\n');
    const first = await ot(['vault', 'seal'], 'en', deps('first password'));
    expect(first.code, first.err.join('\n')).toBe(0);
    expect((await source.read())?.reveal()).toBe('first password');

    const wrong = await ot(['vault', 'seal'], 'en', deps('x', 'y', 'z'));
    expect(wrong.code).toBe(1);
    expect(source.seals).toBe(1);
    expect((await source.read())?.reveal()).toBe('first password');
  });

  it('--password-stdin reads the password from the first line of the input, with no prompt (P5) [proposta]', async () => {
    const source = new InMemoryServiceCredentialSource();
    const run = await ot(['vault', 'seal', '--password-stdin'], 'en', {
      overrides: { vault: new LockableVault(), credentialSource: source },
      input: Readable.from([`${RIGHT}\r\nsecond line\n`]),
    });
    expect(run.code, run.err.join('\n')).toBe(0);
    expect((await source.read())?.reveal()).toBe(RIGHT);
    expect(run.out.join('\n') + run.err.join('\n')).not.toContain(RIGHT);
  });

  it('--password-stdin keeps the spaces of the password and takes the place of the prompt of the terminal', async () => {
    const source = new InMemoryServiceCredentialSource();
    const typed = answers('never asked');
    const run = await ot(['vault', 'seal', '--password-stdin'], 'en', {
      overrides: { vault: new LockableVault(' a b '), credentialSource: source },
      input: Readable.from([' a b \n']),
      passwordPrompt: typed.prompt,
    });
    expect(run.code, run.err.join('\n')).toBe(0);
    expect((await source.read())?.reveal()).toBe(' a b ');
    expect(typed.asked()).toBe(0);
  });

  it('--password-stdin with a wrong password asks nothing more: it exits 1 and seals nothing', async () => {
    const source = new InMemoryServiceCredentialSource();
    const run = await ot(['vault', 'seal', '--password-stdin'], 'en', {
      overrides: { vault: new LockableVault(), credentialSource: source },
      input: Readable.from(['nope\n']),
    });
    expect(run.code).toBe(1);
    expect(source.seals).toBe(0);
    expect(run.err.join('\n')).not.toContain('nope');
  });

  it('--password-stdin with an empty input seals nothing and says no password was given', async () => {
    const source = new InMemoryServiceCredentialSource();
    for (const lines of [[], ['\n']]) {
      const run = await ot(['vault', 'seal', '--password-stdin'], 'en', {
        overrides: { vault: new LockableVault(), credentialSource: source },
        input: Readable.from(lines),
      });
      expect(run.code).toBe(1);
      expect(run.err.join('\n')).toContain('No master password was given');
    }
    expect(source.seals).toBe(0);
  });

  it('--password-stdin is a usage error without an input, or on another action', async () => {
    expect((await ot(['vault', 'seal', '--password-stdin'], 'en', { input: undefined })).code).toBe(
      2,
    );
    expect((await ot(['vault', 'status', '--password-stdin'])).code).toBe(2);
    expect((await ot(['vault', 'use', 'auto', '--password-stdin'])).code).toBe(2);
  });

  it('wrong usage exits with 2: seal takes no argument', async () => {
    for (const argv of [
      ['vault', 'seal', 'extra'],
      ['vault', 'seal', '--remove', 'extra'],
    ]) {
      const run = await ot(argv);
      expect(run.code, argv.join(' ')).toBe(2);
    }
  });
});

describe('ot vault init (Phase 12, P23) [proposta]', () => {
  const useFile = async (): Promise<void> => {
    await mkdir(data, { recursive: true });
    await writeFile(dataPaths(data).config, 'adapters:\n  vault: encrypted-file\n');
  };

  it('creates the encrypted file of the data folder with the password from the input', async () => {
    await useFile();
    const run = await ot(['vault', 'init', '--password-stdin'], 'en', {
      input: Readable.from(['first password\r\n']),
    });
    expect(run.code, run.err.join('\n')).toBe(0);
    expect(run.out.join('\n')).toContain('The encrypted vault is ready');
    const file = await readFile(join(data, 'vault.enc'), 'utf8');
    expect(file).not.toContain('first password');
    expect(run.out.join('\n') + run.err.join('\n')).not.toContain('first password');

    // On the vault that exists: the same password succeeds with nothing changed, another one fails.
    const again = await ot(['vault', 'init', '--password-stdin'], 'pt-BR', {
      input: Readable.from(['first password\n']),
    });
    expect(again.code, again.err.join('\n')).toBe(0);
    expect(again.out.join('\n')).toContain('O cofre criptografado está pronto');
    expect(await readFile(join(data, 'vault.enc'), 'utf8')).toBe(file);
    const wrong = await ot(['vault', 'init', '--password-stdin'], 'en', {
      input: Readable.from(['other\n']),
    });
    expect(wrong.code).toBe(1);
    expect(wrong.err.join('\n')).toContain('already exists and this is not its master password');
    expect(wrong.err.join('\n')).not.toContain('other');
    expect(await readFile(join(data, 'vault.enc'), 'utf8')).toBe(file);
  });

  it('asks again on the terminal after a wrong password, and locks the vault in the end', async () => {
    const vault = new LockableVault();
    const typed = answers('x', RIGHT);
    const run = await ot(['vault', 'init'], 'en', {
      overrides: { vault },
      passwordPrompt: typed.prompt,
    });
    expect(run.code, run.err.join('\n')).toBe(0);
    expect(typed.asked()).toBe(2);
    expect(vault.isLocked).toBe(true);
    expect(vault.locks).toBe(1);
  });

  it('with no password, or with a vault that has none, nothing is created', async () => {
    const empty = await ot(['vault', 'init', '--password-stdin'], 'en', {
      overrides: { vault: new LockableVault() },
      input: Readable.from(['\n']),
    });
    expect(empty.code).toBe(1);
    expect(empty.err.join('\n')).toContain('the vault was not created');
    const noTerminal = await ot(['vault', 'init'], 'en', {
      overrides: { vault: new LockableVault() },
    });
    expect(noTerminal.code).toBe(1);
    const keyring = await ot(['vault', 'init', '--password-stdin'], 'en', {
      overrides: { vault: new InMemorySecretVault() },
      input: Readable.from([`${RIGHT}\n`]),
    });
    expect(keyring.code).toBe(1);
    expect(keyring.err.join('\n')).toContain('ot vault use encrypted-file');
  });

  it('refuses while the daemon holds the data folder', async () => {
    await useFile();
    const { InstanceLock } = await import('../instance-lock.js');
    const paths = dataPaths(data);
    const lock = await InstanceLock.acquire(paths.lock, paths.lockInfo);
    try {
      const run = await ot(['vault', 'init', '--password-stdin'], 'en', {
        input: Readable.from([`${RIGHT}\n`]),
      });
      expect(run.code).toBe(1);
      expect(run.err.join('\n')).toContain('the daemon is running');
    } finally {
      await lock.release();
    }
  });

  it('wrong usage exits with 2: init takes no argument', async () => {
    expect((await ot(['vault', 'init', 'extra'])).code).toBe(2);
  });
});
