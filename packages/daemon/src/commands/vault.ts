// SPDX-License-Identifier: MPL-2.0
import { createInterface } from 'node:readline';
import { hasErrorCode, isLockableSecretVault, Secret } from '@otheater/core';
import { composeCredentialSource, composeVault } from '../compose.js';
import { EXIT_FAILED, EXIT_OK, type CommandContext } from '../commands.js';
import { editConfigFile } from '../config-edit.js';
import { DaemonConfigSchema, loadConfig, VAULT_ADAPTER_IDS, type DaemonConfig } from '../config.js';
import { MAX_PASSWORD_ATTEMPTS, type PasswordPrompt } from '../daemon.js';
import { InstanceLock } from '../instance-lock.js';
import { dataPaths, ensureDataDir } from '../paths.js';
import { situationText } from '../situations.js';

/**
 * `ot vault seal [--remove]` (Phase 10b, P3; docs/31, D8; [proposta] the name): hands the master
 * password of the `encrypted-file` vault to the system, which keeps it sealed for the service
 * (`ServiceCredentialSource`), so the daemon opens the vault with no one to type it. `seal` asks for
 * the password, checks it by opening the vault and seals it; `--remove` forgets the sealed one. The
 * password is never printed, logged or put in an error.
 */

/** [proposta] `ot vault seal`: this system has no way to keep the password sealed. */
export const EXIT_NO_CREDENTIAL_SOURCE = 3;

/**
 * `ot vault status|use <keyring|encrypted-file|auto>` (Phase 11b, N322; [proposta] the name): the
 * vault of the secrets, the key `adapters.vault` of `<data>/config.yaml`. The installers (setup.exe and
 * install.sh) ask the choice and write it through `use`, so they never edit the YAML themselves.
 * `use` keeps the comments and the rest of the file (`editConfigFile`) and moves no secret: one
 * saved in the other vault stays there.
 */

/**
 * `ot vault init [--password-stdin]` (Phase 12, P23; [proposta] the name): creates the
 * `encrypted-file` vault with a master password, so the Windows setup can create it at install
 * time (decision of the owner, 2026-12-02). It opens the vault with the password, which creates the
 * file when it does not exist, and locks it again. On a vault that already exists it only checks the
 * password: the same password succeeds with nothing changed, another one fails.
 */
export const VAULT_ACTIONS = ['status', 'use', 'seal', 'init'] as const;
export type VaultAction = (typeof VAULT_ACTIONS)[number];
export type VaultMode = (typeof VAULT_ADAPTER_IDS)[number];

export function isVaultAction(name: string): name is VaultAction {
  return (VAULT_ACTIONS as readonly string[]).includes(name);
}

export function isVaultMode(name: string): name is VaultMode {
  return (VAULT_ADAPTER_IDS as readonly string[]).includes(name);
}

export interface VaultOptions {
  readonly json: boolean;
  /** `use`: the vault to write. */
  readonly mode?: VaultMode | undefined;
  /** `seal`: forget the sealed password instead of sealing one. */
  readonly remove?: boolean | undefined;
  /** `seal` and `init`: asks the master password (the terminal; tests hand a function). */
  readonly passwordPrompt?: PasswordPrompt | undefined;
}

/**
 * [proposta] `ot vault seal --password-stdin`: the master password is the first line of the input
 * (the installers pipe it, never in an argument), with no prompt and no echo. One line only: a
 * second ask (after a wrong password) gets none, so the command stops instead of waiting. The line
 * is read as it is (a password may start or end with a space); only the end of line is dropped.
 */
export function stdinPasswordPrompt(input: NodeJS.ReadableStream): PasswordPrompt {
  let asked = false;
  return async () => {
    if (asked) return undefined;
    asked = true;
    const lines = createInterface({ input, crlfDelay: Infinity });
    try {
      for await (const line of lines) return line === '' ? undefined : new Secret(line);
      return undefined;
    } finally {
      lines.close();
    }
  };
}

async function currentConfig(dataDir: string): Promise<{ config: DaemonConfig; problem?: string }> {
  try {
    return { config: await loadConfig(dataPaths(dataDir).config) };
  } catch (error) {
    return {
      config: DaemonConfigSchema.parse({}),
      problem: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function runVaultCommand(
  context: CommandContext,
  action: VaultAction,
  options: VaultOptions,
): Promise<number> {
  const { t } = context;
  if (action === 'seal') return await runSeal(context, options);
  if (action === 'init') return await runInit(context, options);
  if (action === 'status') {
    const { config, problem } = await currentConfig(context.dataDir);
    if (problem !== undefined) {
      context.err(t('vault.configProblem', { reason: problem }));
      return EXIT_FAILED;
    }
    const mode = config.adapters.vault;
    context.out(
      options.json
        ? JSON.stringify({ vault: mode })
        : t('vault.status', { mode, modes: VAULT_ADAPTER_IDS.join(', ') }),
    );
    return EXIT_OK;
  }

  const mode = options.mode;
  if (mode === undefined) return EXIT_FAILED;
  const path = dataPaths(context.dataDir).config;
  let before: VaultMode;
  try {
    before = (await currentConfig(context.dataDir)).config.adapters.vault;
    // A first install writes the choice before the daemon ever ran: the folder may not exist yet.
    await ensureDataDir(context.dataDir);
    await editConfigFile(path, (editor) => {
      editor.set(['adapters', 'vault'], mode);
    });
  } catch (error) {
    context.err(
      t('vault.writeFailed', {
        path,
        reason: error instanceof Error ? error.message : String(error),
      }),
    );
    return EXIT_FAILED;
  }
  if (before === mode) {
    context.out(t('vault.unchanged', { mode }));
    return EXIT_OK;
  }
  context.out(t('vault.changed', { before, mode, path }));
  context.out(t('vault.restartHint'));
  return EXIT_OK;
}

/** `ot vault seal [--remove]`. */
async function runSeal(context: CommandContext, options: VaultOptions): Promise<number> {
  const { t } = context;
  // A configuration that cannot be read gives the defaults here: `--remove` needs no more than that.
  const { config, problem } = await currentConfig(context.dataDir);
  const source = composeCredentialSource(context.overrides, {
    config,
    dataDir: context.dataDir,
  });
  if (source === undefined) {
    context.err(t('vault.sealNoSource'));
    return EXIT_NO_CREDENTIAL_SOURCE;
  }
  const { mechanism } = source;
  if (options.remove === true) {
    try {
      const had = await source.remove();
      context.out(t(had ? 'vault.sealRemoved' : 'vault.sealNothingToRemove', { mechanism }));
      return EXIT_OK;
    } catch (error) {
      context.err(t('vault.sealFailed', { mechanism, reason: reasonOf(error) }));
      return EXIT_FAILED;
    }
  }

  if (problem !== undefined) {
    context.err(t('vault.configProblem', { reason: problem }));
    return EXIT_FAILED;
  }
  const prompt = options.passwordPrompt;
  if (prompt === undefined) {
    context.err(t('vault.sealNoPassword'));
    return EXIT_FAILED;
  }
  const paths = dataPaths(context.dataDir);
  await ensureDataDir(paths.dataDir);
  const { vault } = await composeVault(config, paths.dataDir, context.overrides);
  if (!isLockableSecretVault(vault)) {
    context.err(t('vault.sealNotLockable'));
    return EXIT_FAILED;
  }
  // The file of the vault belongs to one process: with a daemon running it is the daemon's.
  let lock: InstanceLock | undefined;
  if (context.overrides?.vault === undefined) {
    try {
      lock = await InstanceLock.acquire(paths.lock, paths.lockInfo);
    } catch (error) {
      if (!hasErrorCode(error, 'CONFLICT')) throw error;
      context.err(t('vault.sealDaemonRunning'));
      return EXIT_FAILED;
    }
  }
  try {
    // The password is checked by opening the vault with it: a wrong one is never sealed.
    let opened = false;
    for (let attempt = 1; attempt <= MAX_PASSWORD_ATTEMPTS && !opened; attempt += 1) {
      const password = await prompt({ attempt, maxAttempts: MAX_PASSWORD_ATTEMPTS });
      if (password === undefined) {
        context.err(t('vault.sealNoPassword'));
        return EXIT_FAILED;
      }
      try {
        await vault.unlock(password);
      } catch (error) {
        if (!hasErrorCode(error, 'PERMISSION_DENIED')) throw error;
        context.err(t('vault.sealWrongPassword', { attempt, max: MAX_PASSWORD_ATTEMPTS }));
        continue;
      }
      opened = true;
      try {
        await source.seal(password);
      } catch (error) {
        context.err(t('vault.sealFailed', { mechanism, reason: reasonOf(error) }));
        return EXIT_FAILED;
      }
    }
    if (!opened) return EXIT_FAILED;
  } finally {
    await vault.lock();
    await lock?.release();
  }
  context.out(t('vault.sealed', { mechanism }));
  return EXIT_OK;
}

/** `ot vault init`: creates the encrypted file with the master password, or checks it. */
async function runInit(context: CommandContext, options: VaultOptions): Promise<number> {
  const { t } = context;
  const { config, problem } = await currentConfig(context.dataDir);
  if (problem !== undefined) {
    context.err(t('vault.configProblem', { reason: problem }));
    return EXIT_FAILED;
  }
  const prompt = options.passwordPrompt;
  if (prompt === undefined) {
    context.err(t('vault.initNoPassword'));
    return EXIT_FAILED;
  }
  const paths = dataPaths(context.dataDir);
  await ensureDataDir(paths.dataDir);
  const { vault } = await composeVault(config, paths.dataDir, context.overrides);
  if (!isLockableSecretVault(vault)) {
    context.err(t('vault.initNotLockable'));
    return EXIT_FAILED;
  }
  let lock: InstanceLock | undefined;
  if (context.overrides?.vault === undefined) {
    try {
      lock = await InstanceLock.acquire(paths.lock, paths.lockInfo);
    } catch (error) {
      if (!hasErrorCode(error, 'CONFLICT')) throw error;
      context.err(t('vault.initDaemonRunning'));
      return EXIT_FAILED;
    }
  }
  try {
    for (let attempt = 1; attempt <= MAX_PASSWORD_ATTEMPTS; attempt += 1) {
      const password = await prompt({ attempt, maxAttempts: MAX_PASSWORD_ATTEMPTS });
      if (password === undefined) {
        context.err(t('vault.initNoPassword'));
        return EXIT_FAILED;
      }
      try {
        await vault.unlock(password);
      } catch (error) {
        if (hasErrorCode(error, 'PERMISSION_DENIED')) {
          context.err(t('vault.initWrongPassword', { attempt, max: MAX_PASSWORD_ATTEMPTS }));
          continue;
        }
        if (hasErrorCode(error, 'INVALID_INPUT')) {
          context.err(t('vault.initNoPassword'));
          return EXIT_FAILED;
        }
        context.err(t('vault.initFailed', { reason: reasonOf(error) }));
        return EXIT_FAILED;
      }
      context.out(t('vault.initReady'));
      return EXIT_OK;
    }
    return EXIT_FAILED;
  } finally {
    await vault.lock();
    await lock?.release();
  }
}

/** The masked, cut message of an error: the source's texts carry no password, this is a second guard. */
function reasonOf(error: unknown): string {
  return situationText(error instanceof Error ? error.message : String(error)) ?? '';
}
