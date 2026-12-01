// SPDX-License-Identifier: MPL-2.0
import { chmod, mkdir, mkdtemp, readFile, rename, rm, stat, unlink } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import {
  AdapterUnavailable,
  InvalidInput,
  Secret,
  type ServiceCredentialMechanism,
  type ServiceCredentialSource,
} from '@otheater/core';
import { spawnRunner, type CredentialRunner } from './runner.js';

/**
 * The name the credential has inside the blob and in the folder `$CREDENTIALS_DIRECTORY` of the unit
 * (`LoadCredentialEncrypted=<name>:<blob>`). `systemd-creds` checks it at the decrypt, so the blob
 * of another name does not open here.
 */
export const SYSTEMD_CREDENTIAL_NAME = 'otheater-vault-password';

/** The file of the blob in the data folder of the daemon. */
export const SYSTEMD_CREDENTIAL_BLOB_FILE = 'vault-password.cred';

/** Where `ot vault seal` keeps the blob: the data folder of the daemon, mode `0600`. */
export function systemdCredentialBlobPath(dataDir: string): string {
  return posix.join(dataDir, SYSTEMD_CREDENTIAL_BLOB_FILE);
}

/**
 * Which key seals the blob (`vault.seal_key`, [proposta]):
 * - `user`: `systemd-creds encrypt --user` (systemd 256 or newer). The key is derived from the
 *   machine and the user, so the user seals and opens it with no administrator; it goes with the
 *   `systemd --user` unit of `service.linux_scope: user_linger`;
 * - `host`: the host key of `systemd-creds` (`/var/lib/systemd/credential.secret`, readable only
 *   by `root`). Sealing it needs the administrator (`sudo`), and the unit of
 *   `service.linux_scope: system` opens it with `LoadCredentialEncrypted=`.
 */
export type SystemdCredsKey = 'user' | 'host';

export interface SystemdCredsOptions {
  /** The file of the blob (see {@link systemdCredentialBlobPath}). */
  readonly blobPath: string;
  /** Default `user`. */
  readonly key?: SystemdCredsKey | undefined;
  /** The process port; default {@link spawnRunner}. */
  readonly run?: CredentialRunner | undefined;
  /** Where the unit delivers its credentials; default `$CREDENTIALS_DIRECTORY`. */
  readonly credentialsDirectory?: string | undefined;
  /**
   * How the `host` key is sealed by someone who is not `root`: `sudo` (default) asks through the
   * terminal of `ot vault seal`; `none` runs `systemd-creds` as it is. The `user` key never asks.
   */
  readonly elevate?: 'sudo' | 'none' | undefined;
  /** The uid of the user (default: the one of this process); the blob of the `host` key is handed to it. */
  readonly uid?: number | undefined;
}

/** The first line of what a program printed, cut, with the password (if it was echoed) taken out. */
function brief(text: string, password?: string): string {
  let line = text.split('\n').find((candidate) => candidate.trim() !== '') ?? '';
  if (password !== undefined && password !== '') line = line.split(password).join('[REDACTED]');
  line = line.trim();
  return line.length > 200 ? `${line.slice(0, 200)}...` : line;
}

const UNKNOWN_OPTION = /unrecognized option|unknown option|invalid option/i;

function isMissing(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'ENOENT';
}

/**
 * `ServiceCredentialSource` of Linux: the password of the vault sealed by `systemd-creds` (Phase
 * 10b, P3a; docs/31, D8; mechanism `systemd-creds`).
 *
 * - `seal` encrypts the password with `systemd-creds encrypt` into a blob in the data folder (mode
 *   `0600`, written beside it and renamed, so a failure leaves the old blob).
 * - `read` takes first the plain credential the unit delivered (`$CREDENTIALS_DIRECTORY`), then
 *   `systemd-creds decrypt` of the blob. No blob is `null`; a tool that is missing or a blob that
 *   does not open rejects.
 * - The password goes to `systemd-creds` through the standard input, never argv, and comes back
 *   through the standard output. No text of an error carries it.
 */
export class SystemdCredsSource implements ServiceCredentialSource {
  readonly mechanism: ServiceCredentialMechanism = 'systemd-creds';
  readonly #blobPath: string;
  readonly #key: SystemdCredsKey;
  readonly #run: CredentialRunner;
  readonly #credentialsDirectory: string | undefined;
  readonly #elevate: 'sudo' | 'none';
  readonly #uid: number | undefined;

  constructor(options: SystemdCredsOptions) {
    this.#blobPath = options.blobPath;
    this.#key = options.key ?? 'user';
    this.#run = options.run ?? spawnRunner;
    this.#credentialsDirectory =
      'credentialsDirectory' in options
        ? options.credentialsDirectory
        : (process.env.CREDENTIALS_DIRECTORY ?? undefined);
    this.#elevate = options.elevate ?? 'sudo';
    this.#uid = options.uid ?? process.getuid?.();
  }

  async read(): Promise<Secret | null> {
    const delivered = await this.#readDelivered();
    if (delivered !== undefined) return delivered;
    if (!(await this.#blobExists())) return null;
    const args = [
      'decrypt',
      ...(this.#key === 'user' ? ['--user'] : []),
      `--name=${SYSTEMD_CREDENTIAL_NAME}`,
      this.#blobPath,
      '-',
    ];
    const result = await this.#run('systemd-creds', args);
    if (result.spawnFailed === true) {
      throw new AdapterUnavailable('systemd-creds is not available on this system');
    }
    if (result.code !== 0) {
      throw new AdapterUnavailable(
        `systemd-creds could not open the sealed password (${brief(result.stderr)})` +
          (this.#key === 'host'
            ? '; a blob of the host key opens only inside the unit (LoadCredentialEncrypted=), so install the service again after sealing'
            : ''),
      );
    }
    if (result.stdout === '') return null;
    return new Secret(result.stdout);
  }

  async seal(secret: Secret): Promise<void> {
    const password = secret.reveal();
    if (password === '') throw new InvalidInput('The password to seal is empty');
    await mkdir(dirname(this.#blobPath), { recursive: true, mode: 0o700 });
    const dir = await mkdtemp(join(dirname(this.#blobPath), '.seal-'));
    const out = join(dir, 'blob');
    try {
      await this.#encrypt(password, out);
      let size: number;
      try {
        size = (await stat(out)).size;
      } catch {
        size = 0;
      }
      if (size === 0) throw new AdapterUnavailable('systemd-creds wrote no blob');
      await chmod(out, 0o600);
      await rename(out, this.#blobPath);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async remove(): Promise<boolean> {
    try {
      await unlink(this.#blobPath);
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
  }

  /** The plain credential the unit put in `$CREDENTIALS_DIRECTORY`; `undefined` when it is not there. */
  async #readDelivered(): Promise<Secret | null | undefined> {
    const directory = this.#credentialsDirectory;
    if (directory === undefined || directory === '') return undefined;
    let text: string;
    try {
      text = await readFile(join(directory, SYSTEMD_CREDENTIAL_NAME), 'utf8');
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw new AdapterUnavailable('The credential the service unit delivered cannot be read');
    }
    return text === '' ? undefined : new Secret(text);
  }

  async #blobExists(): Promise<boolean> {
    try {
      await stat(this.#blobPath);
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      throw new AdapterUnavailable('The sealed password cannot be reached');
    }
  }

  async #encrypt(password: string, out: string): Promise<void> {
    const name = `--name=${SYSTEMD_CREDENTIAL_NAME}`;
    const direct = this.#key === 'user' || this.#elevate === 'none' || this.#uid === 0;
    const result = direct
      ? await this.#run(
          'systemd-creds',
          ['encrypt', ...(this.#key === 'user' ? ['--user'] : ['--with-key=host']), name, '-', out],
          { stdin: password },
        )
      : // The host key is readable by `root` only: the administrator runs the encryption and hands
        // the blob to the user. The password still travels by stdin, not by argv.
        await this.#run(
          'sudo',
          [
            '--',
            'sh',
            '-c',
            'systemd-creds encrypt --with-key=host --name="$1" - "$2" && chown "$3" "$2"',
            'sh',
            SYSTEMD_CREDENTIAL_NAME,
            out,
            String(this.#uid ?? 0),
          ],
          { stdin: password, timeoutMs: 120_000 },
        );
    if (result.spawnFailed === true) {
      throw new AdapterUnavailable(
        direct
          ? 'systemd-creds is not available on this system'
          : 'sudo or systemd-creds is not available on this system',
      );
    }
    if (result.code === 0) return;
    const reason = brief(result.stderr, password);
    if (this.#key === 'user' && UNKNOWN_OPTION.test(result.stderr)) {
      throw new AdapterUnavailable(
        'This systemd has no "systemd-creds --user" (it needs version 256). Use the host key (service.linux_scope: system) or vault.unlock: prompt.',
      );
    }
    throw new AdapterUnavailable(`systemd-creds could not seal the password (${reason})`);
  }
}
