// SPDX-License-Identifier: MPL-2.0
import { mkdir, mkdtemp, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, win32 } from 'node:path';
import {
  AdapterUnavailable,
  InvalidInput,
  Secret,
  type ServiceCredentialMechanism,
  type ServiceCredentialSource,
} from '@otheater/core';
import { spawnRunner, type CredentialRunner, type RunResult } from './runner.js';

/** The file of the blob in the data folder of the daemon. */
export const DPAPI_CREDENTIAL_BLOB_FILE = 'vault-password.dpapi';

/**
 * The optional entropy of the DPAPI call. [proposta] It is not a secret (it is in this file): it
 * only ties the blob to this use, so a blob that another program of the user sealed for another
 * purpose does not open here, and the other way round.
 */
export const DPAPI_ENTROPY = 'otheater-vault-password';

/** Where `ot vault seal` keeps the blob: the data folder of the daemon. */
export function dpapiCredentialBlobPath(dataDir: string): string {
  return join(dataDir, DPAPI_CREDENTIAL_BLOB_FILE);
}

/**
 * Who may read the file of the blob (`vault.blob_acl`, [proposta]). The DPAPI already ties the
 * content to the user, so this is a second fence:
 * - `user_only` (default): the whole DACL of the file is replaced by one entry, the user (by SID)
 *   with full control, protected from inheritance. It does not remove entries by name: the default
 *   DACL of a token (`SYSTEM`, `Administrators`, the logon SID) is explicit, so `icacls
 *   /inheritance:r` would leave it;
 * - `inherit`: the file keeps the rights of the data folder. It is the way out if the replacement fails.
 */
export type DpapiBlobAcl = 'user_only' | 'inherit';

export interface DpapiOptions {
  /** The file of the blob (see {@link dpapiCredentialBlobPath}). */
  readonly blobPath: string;
  /** Default `user_only`. */
  readonly acl?: DpapiBlobAcl | undefined;
  /** The process port; default {@link spawnRunner}. */
  readonly run?: CredentialRunner | undefined;
  /** The Windows PowerShell program; default the one in `%SystemRoot%\System32`, else `powershell.exe`. */
  readonly powershell?: string | undefined;
}

const POWERSHELL_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'] as const;

/**
 * The scripts run by `powershell.exe -EncodedCommand`, so no quoting of the command line matters.
 * What travels is base64 (ASCII only), so the code page of the console cannot spoil a password:
 * the password goes in as the base64 of its UTF-8 bytes on the standard input and comes back out
 * the same way. Never argv. An error writes the message of the exception (it carries no password)
 * and ends with 1; the PowerShell that goes to a redirected pipe would otherwise print CLIXML.
 */
const SCRIPT_PRELUDE: string[] = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  'try {',
  '  Add-Type -AssemblyName System.Security',
  '  $text = [Console]::In.ReadToEnd()',
  '  if ([string]::IsNullOrWhiteSpace($text)) { $text = ($input | Out-String) }',
  '  $text = $text.Trim()',
];
const SCRIPT_BYTES = [
  '  $bytes = [Convert]::FromBase64String($text)',
  `  $entropy = [System.Text.Encoding]::UTF8.GetBytes('${DPAPI_ENTROPY}')`,
  '  $scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser',
];
const SCRIPT_EPILOGUE = [
  '} catch {',
  "  [Console]::Error.WriteLine('DPAPI failed: ' + $_.Exception.Message)",
  '  exit 1',
  '}',
];

/** Seals the bytes on the input; prints `<base64 of the blob>,<SID of the user>`. */
const PROTECT_SCRIPT = [
  ...SCRIPT_PRELUDE,
  ...SCRIPT_BYTES,
  '  $blob = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $entropy, $scope)',
  '  [Array]::Clear($bytes, 0, $bytes.Length)',
  '  $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value',
  "  [Console]::Out.Write([Convert]::ToBase64String($blob) + ',' + $sid)",
  ...SCRIPT_EPILOGUE,
].join('\n');

/** Opens the blob on the input; prints the base64 of the bytes inside. */
const UNPROTECT_SCRIPT = [
  ...SCRIPT_PRELUDE,
  ...SCRIPT_BYTES,
  '  $plain = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $entropy, $scope)',
  '  [Console]::Out.Write([Convert]::ToBase64String($plain))',
  '  [Array]::Clear($plain, 0, $plain.Length)',
  ...SCRIPT_EPILOGUE,
].join('\n');

/**
 * Replaces the whole DACL of a file by ONE entry: the user (by SID), full control, protected from
 * inheritance. The input is `<base64 of the UTF-8 path>,<SID>`; nothing else is touched (the owner
 * stays). [proposta]
 */
const RESTRICT_SCRIPT = [
  ...SCRIPT_PRELUDE,
  "  $parts = $text.Split(',')",
  '  $path = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[0]))',
  '  $sid = New-Object System.Security.Principal.SecurityIdentifier($parts[1])',
  '  $acl = New-Object System.Security.AccessControl.FileSecurity',
  '  $acl.SetAccessRuleProtection($true, $false)',
  "  $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'Allow')",
  '  $acl.AddAccessRule($rule)',
  '  [System.IO.File]::SetAccessControl($path, $acl)',
  ...SCRIPT_EPILOGUE,
].join('\n');

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const SID = /^S-1-[0-9]+(?:-[0-9]+)+$/;

/** The first line of what a program printed, cut, with the password (if it was echoed) taken out. */
function brief(text: string, password?: string): string {
  let line = text.split('\n').find((candidate) => candidate.trim() !== '') ?? '';
  if (password !== undefined && password !== '') line = line.split(password).join('[REDACTED]');
  line = line.trim();
  return line.length > 200 ? `${line.slice(0, 200)}...` : line;
}

function isMissing(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'ENOENT';
}

function defaultPowershell(): string {
  const root = process.env.SystemRoot;
  return root === undefined || root === ''
    ? 'powershell.exe'
    : win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/**
 * `ServiceCredentialSource` of Windows: the password of the vault sealed by the DPAPI of the user
 * (Phase 10b, P3b; docs/31, D8; mechanism `dpapi`).
 *
 * - `seal` protects the password with `ProtectedData.Protect` (scope `CurrentUser`) and keeps the
 *   blob in the data folder, written beside it and renamed, so a failure leaves the old blob. The
 *   blob opens only for the same user on the same machine, in any logon of that user: the one of
 *   the session that sealed it and the one of the boot task with `LogonType S4U` (measured in P1,
 *   docs/31) or `Password`.
 * - `read` opens the blob with `ProtectedData.Unprotect`. No blob is `null`; PowerShell that is
 *   missing or a blob that does not open (another user, another machine) rejects.
 * - [proposta] The DPAPI goes through Windows PowerShell (`powershell.exe`, always present), with no
 *   native dependency: the package would otherwise need a binary per architecture just for two
 *   calls. The cost is one process per call, which a boot unlock pays once.
 * - The password goes to PowerShell through the standard input, never argv, and comes back through
 *   the standard output. No text of an error carries it.
 */
export class DpapiSource implements ServiceCredentialSource {
  readonly mechanism: ServiceCredentialMechanism = 'dpapi';
  readonly #blobPath: string;
  readonly #acl: DpapiBlobAcl;
  readonly #run: CredentialRunner;
  readonly #powershell: string;

  constructor(options: DpapiOptions) {
    this.#blobPath = options.blobPath;
    this.#acl = options.acl ?? 'user_only';
    this.#run = options.run ?? spawnRunner;
    this.#powershell = options.powershell ?? defaultPowershell();
  }

  async read(): Promise<Secret | null> {
    let blob: Buffer;
    try {
      blob = await readFile(this.#blobPath);
    } catch (error) {
      if (isMissing(error)) return null;
      throw new AdapterUnavailable('The sealed password cannot be reached');
    }
    if (blob.length === 0) return null;
    const result = await this.#ps(UNPROTECT_SCRIPT, blob.toString('base64'));
    if (result.spawnFailed === true) {
      throw new AdapterUnavailable('PowerShell is not available on this system');
    }
    const output = result.stdout.trim();
    if (result.code !== 0 || !BASE64.test(output)) {
      throw new AdapterUnavailable(
        `The DPAPI could not open the sealed password (${brief(result.stderr) || 'no answer'}); it opens only for the user who sealed it, on the same machine`,
      );
    }
    const password = Buffer.from(output, 'base64').toString('utf8');
    return password === '' ? null : new Secret(password);
  }

  async seal(secret: Secret): Promise<void> {
    const password = secret.reveal();
    if (password === '') throw new InvalidInput('The password to seal is empty');
    await mkdir(dirname(this.#blobPath), { recursive: true });
    const dir = await mkdtemp(join(dirname(this.#blobPath), '.seal-'));
    const out = join(dir, 'blob');
    try {
      const input = Buffer.from(password, 'utf8').toString('base64');
      const result = await this.#ps(PROTECT_SCRIPT, input);
      if (result.spawnFailed === true) {
        throw new AdapterUnavailable('PowerShell is not available on this system');
      }
      const [blob = '', sid = ''] = result.stdout.trim().split(',');
      if (result.code !== 0 || !BASE64.test(blob) || !SID.test(sid)) {
        throw new AdapterUnavailable(
          `The DPAPI could not seal the password (${brief(result.stderr, password) || 'no answer'})`,
        );
      }
      await writeFile(out, Buffer.from(blob, 'base64'));
      if (this.#acl === 'user_only') await this.#restrict(out, sid);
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

  /** Runs one of the scripts with the input on stdin. The script is the only thing on the command line. */
  #ps(script: string, stdin: string): Promise<RunResult> {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    return this.#run(this.#powershell, [...POWERSHELL_ARGS, '-EncodedCommand', encoded], {
      stdin,
    });
  }

  /** The DACL of the file is replaced by one entry: full control to the user (by SID), no inheritance. */
  async #restrict(file: string, sid: string): Promise<void> {
    const input = `${Buffer.from(file, 'utf8').toString('base64')},${sid}`;
    const result = await this.#ps(RESTRICT_SCRIPT, input);
    if (result.spawnFailed !== true && result.code === 0) return;
    throw new AdapterUnavailable(
      `The rights of the sealed password could not be restricted to the user (${brief(result.stderr) || 'no answer'}); set vault.blob_acl: inherit to keep the rights of the data folder`,
    );
  }
}
