// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import {
  AdapterUnavailable,
  InvalidInput,
  Secret,
  type ServiceCredentialMechanism,
  type ServiceCredentialSource,
} from '@otheater/core';
import { spawnRunner, type CredentialRunner } from './runner.js';

/** The Keychain of the machine (not the one of the user, which does not open in a LaunchDaemon: R3). */
export const SYSTEM_KEYCHAIN_PATH = '/Library/Keychains/System.keychain';

/** The tool of the system that writes and reads the items. The only program the item trusts. */
export const SECURITY_TOOL = '/usr/bin/security';

/** The account of the item. The item of each data folder differs by its service name. */
export const SYSTEM_KEYCHAIN_ACCOUNT = 'vault-password';

/**
 * The service name of the item of a data folder: `com.otheater.vault-password.<16 hex>`, the hex
 * being the start of the SHA-256 of the path. [proposta] Only `[A-Za-z0-9.-]`, so the name needs no
 * quoting in the commands of `security -i`; and two daemons of one machine (two data folders) keep
 * two items.
 */
export function systemKeychainServiceName(dataDir: string): string {
  const digest = createHash('sha256').update(dataDir).digest('hex').slice(0, 16);
  return `com.otheater.vault-password.${digest}`;
}

/**
 * Who may read the item without a prompt (`vault.keychain_access`, [proposta]):
 * - `security_tool` (default): only `/usr/bin/security` (`-T`), the program the daemon runs to read;
 * - `any`: any program (`-A`).
 *
 * [N] `security_tool` limits which program asks, not which user: any program that runs
 * `/usr/bin/security` as a user the System Keychain lets read can get the password. What keeps the
 * others out is the file mode of the data folder and the user of the daemon, not this list.
 */
export type SystemKeychainAccess = 'security_tool' | 'any';

export interface SystemKeychainOptions {
  /** The data folder of the daemon: it names the item (see {@link systemKeychainServiceName}). */
  readonly dataDir: string;
  /** Default `security_tool`. */
  readonly access?: SystemKeychainAccess | undefined;
  /** The process port; default {@link spawnRunner}. */
  readonly run?: CredentialRunner | undefined;
  /**
   * How the write to the System Keychain gets the administrator: `sudo` (default) asks through the
   * terminal of `ot vault seal`; `none` runs `security` as it is (a process that is already `root`,
   * and the tests). The read never asks.
   */
  readonly elevate?: 'sudo' | 'none' | undefined;
  /** The uid of this process (default: the real one); `0` needs no `sudo`. */
  readonly uid?: number | undefined;
  /** The keychain file; default {@link SYSTEM_KEYCHAIN_PATH}. Only the tests change it. */
  readonly keychainPath?: string | undefined;
}

/** The text stored in the item: the password in base64, so any character survives `security`. */
const VALUE_PREFIX = 'v1:';
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

function encodeValue(password: string): string {
  return `${VALUE_PREFIX}${Buffer.from(password, 'utf8').toString('base64')}`;
}

function decodeValue(text: string): string | undefined {
  if (!text.startsWith(VALUE_PREFIX)) return undefined;
  const body = text.slice(VALUE_PREFIX.length);
  if (!BASE64.test(body) || body.length % 4 !== 0) return undefined;
  return Buffer.from(body, 'base64').toString('utf8');
}

/**
 * The first line of what a program printed, cut, with the password (and its stored form), if
 * echoed, taken out.
 */
function brief(text: string, password: string): string {
  let line = text.split('\n').find((candidate) => candidate.trim() !== '') ?? '';
  for (const secret of [
    encodeValue(password),
    Buffer.from(password, 'utf8').toString('base64'),
    password,
  ]) {
    if (secret !== '') line = line.split(secret).join('[REDACTED]');
  }
  line = line.trim();
  return line.length > 200 ? `${line.slice(0, 200)}...` : line;
}

/** `security` answers "The specified item could not be found in the keychain." (exit 44) for an absent item. */
const NOT_FOUND = /could not be found in the keychain/i;

/**
 * `ServiceCredentialSource` of macOS: the password of the vault in an item of the System Keychain
 * (Phase 10b, P3c; docs/31, D8; mechanism `system-keychain`).
 *
 * - `seal` writes a generic password item in `/Library/Keychains/System.keychain` with
 *   `security add-generic-password`, as the administrator (`sudo`), after deleting the one there was
 *   (no `-U`, see `seal`), and then reads it back as the
 *   user of this process, which is who the daemon runs as (the LaunchDaemon `UserName`): a password
 *   that the service could not read is an error here, not at the next boot.
 * - `read` is `security find-generic-password -w` on that keychain, with no administrator.
 * - The password never goes in argv, where `ps` shows it: `security add-generic-password -w <text>`
 *   would, and a bare `-w` asks on the terminal, not on stdin. [proposta] The write goes through
 *   `security -i` (interactive mode), whose commands come from the standard input of the process;
 *   the password travels there, in base64 inside quotes (`v1:<base64>`). `sudo` forwards its stdin
 *   to the program it runs. No text of an error carries the password.
 * - `/usr/bin/security` is the only program the item trusts (`-T`), so a read by it raises no
 *   dialog (a LaunchDaemon has no screen for one).
 */
export class SystemKeychainSource implements ServiceCredentialSource {
  readonly mechanism: ServiceCredentialMechanism = 'system-keychain';
  readonly #service: string;
  readonly #access: SystemKeychainAccess;
  readonly #run: CredentialRunner;
  readonly #elevate: 'sudo' | 'none';
  readonly #uid: number | undefined;
  readonly #keychain: string;

  constructor(options: SystemKeychainOptions) {
    this.#service = systemKeychainServiceName(options.dataDir);
    this.#access = options.access ?? 'security_tool';
    this.#run = options.run ?? spawnRunner;
    this.#elevate = options.elevate ?? 'sudo';
    this.#uid = options.uid ?? process.getuid?.();
    this.#keychain = options.keychainPath ?? SYSTEM_KEYCHAIN_PATH;
  }

  async read(): Promise<Secret | null> {
    const result = await this.#find();
    if (result === null) return null;
    const password = decodeValue(result);
    if (password === undefined || password === '') {
      throw new AdapterUnavailable('The password sealed in the System Keychain cannot be read');
    }
    return new Secret(password);
  }

  async seal(secret: Secret): Promise<void> {
    const password = secret.reveal();
    if (password === '') throw new InvalidInput('The password to seal is empty');
    const direct = this.#elevate === 'none' || this.#uid === 0;
    // A replacement deletes the old item and adds a new one in the same root session: updating it in
    // place (`add-generic-password -U`) changes an item whose owner is not root, which waits for a
    // dialog nobody answers (measured on the macOS runner, 2026-12-01; the reason is [N]).
    const forget = [
      'delete-generic-password',
      '-a',
      SYSTEM_KEYCHAIN_ACCOUNT,
      '-s',
      this.#service,
      `"${this.#keychain}"`,
    ].join(' ');
    const command = [
      'add-generic-password',
      '-a',
      SYSTEM_KEYCHAIN_ACCOUNT,
      '-s',
      this.#service,
      '-l',
      '"OTheater vault password"',
      '-w',
      `"${encodeValue(password)}"`,
      this.#access === 'any' ? '-A' : `-T ${SECURITY_TOOL}`,
      `"${this.#keychain}"`,
    ].join(' ');
    const stdin = `${forget}\n${command}\n`;
    const result = direct
      ? await this.#run(SECURITY_TOOL, ['-i'], { stdin })
      : await this.#run('sudo', ['--', SECURITY_TOOL, '-i'], { stdin, timeoutMs: 120_000 });
    if (result.spawnFailed === true) {
      throw new AdapterUnavailable(
        direct
          ? 'The security tool is not available on this system'
          : 'sudo or the security tool is not available on this system',
      );
    }
    // `security -i` can end with 0 after a command that failed: its messages are read too.
    // The delete of an item that is not there is the one message that is not a failure.
    const text = `${result.stderr}\n${result.stdout}`
      .split('\n')
      .filter((line) => !NOT_FOUND.test(line))
      .join('\n');
    if (result.code !== 0 || /^security: /m.test(text)) {
      throw new AdapterUnavailable(
        `The System Keychain refused the password (${brief(text.trim(), password)})`,
      );
    }
    // The proof that counts: the user of this process, which is the one the daemon runs as, reads it.
    const back = await this.#find();
    if (back === null || decodeValue(back) !== password) {
      throw new AdapterUnavailable(
        'The password was written, but this user cannot read it back from the System Keychain',
      );
    }
  }

  async remove(): Promise<boolean> {
    const direct = this.#elevate === 'none' || this.#uid === 0;
    const args = [
      'delete-generic-password',
      '-a',
      SYSTEM_KEYCHAIN_ACCOUNT,
      '-s',
      this.#service,
      this.#keychain,
    ];
    const result = direct
      ? await this.#run(SECURITY_TOOL, args)
      : await this.#run('sudo', ['--', SECURITY_TOOL, ...args], { timeoutMs: 120_000 });
    if (result.spawnFailed === true) {
      throw new AdapterUnavailable('The security tool is not available on this system');
    }
    if (result.code === 0) return true;
    if (NOT_FOUND.test(`${result.stderr}\n${result.stdout}`)) return false;
    throw new AdapterUnavailable(
      `The System Keychain could not forget the password (${brief(result.stderr, '')})`,
    );
  }

  /** The text stored in the item, or `null` when there is none. */
  async #find(): Promise<string | null> {
    const result = await this.#run(SECURITY_TOOL, [
      'find-generic-password',
      '-w',
      '-a',
      SYSTEM_KEYCHAIN_ACCOUNT,
      '-s',
      this.#service,
      this.#keychain,
    ]);
    if (result.spawnFailed === true) {
      throw new AdapterUnavailable('The security tool is not available on this system');
    }
    if (result.code === 0) return result.stdout.replace(/\r?\n$/, '');
    if (NOT_FOUND.test(result.stderr)) return null;
    throw new AdapterUnavailable(
      `The System Keychain could not be read (${brief(result.stderr, '')})`,
    );
  }
}
