// SPDX-License-Identifier: MPL-2.0
import type { ServiceCredentialSource } from '@otheater/core';
import {
  SystemdCredsSource,
  systemdCredentialBlobPath,
  type SystemdCredsKey,
  type SystemdCredsOptions,
} from './linux.js';
import {
  SystemKeychainSource,
  type SystemKeychainAccess,
  type SystemKeychainOptions,
} from './macos.js';
import type { CredentialRunner } from './runner.js';
import { DpapiSource, dpapiCredentialBlobPath, type DpapiBlobAcl } from './windows.js';

export {
  SYSTEMD_CREDENTIAL_BLOB_FILE,
  SYSTEMD_CREDENTIAL_NAME,
  SystemdCredsSource,
  systemdCredentialBlobPath,
  type SystemdCredsKey,
  type SystemdCredsOptions,
} from './linux.js';
export {
  SECURITY_TOOL,
  SYSTEM_KEYCHAIN_ACCOUNT,
  SYSTEM_KEYCHAIN_PATH,
  SystemKeychainSource,
  systemKeychainServiceName,
  type SystemKeychainAccess,
  type SystemKeychainOptions,
} from './macos.js';
export {
  DPAPI_CREDENTIAL_BLOB_FILE,
  DPAPI_ENTROPY,
  DpapiSource,
  dpapiCredentialBlobPath,
  type DpapiBlobAcl,
  type DpapiOptions,
} from './windows.js';
export { spawnRunner, type CredentialRunner, type RunOptions, type RunResult } from './runner.js';

/** What a platform adapter needs to place and reach the sealed password. */
export interface ServiceCredentialSettings {
  /** The data folder of the daemon: the blob (or the item) of the password is kept in or for it. */
  readonly dataDir: string;
  /** The process port; default the real one. */
  readonly run?: CredentialRunner | undefined;
  /** Linux only: which key seals the blob (default `user`). */
  readonly linuxKey?: SystemdCredsKey | undefined;
  /** Linux only: the folder the unit delivers its credentials in (default `$CREDENTIALS_DIRECTORY`). */
  readonly credentialsDirectory?: string | undefined;
  /** macOS only: which programs may read the item without a prompt (default `security_tool`). */
  readonly macosAccess?: SystemKeychainAccess | undefined;
  /** Windows only: who may read the file of the blob (default `user_only`). */
  readonly windowsBlobAcl?: DpapiBlobAcl | undefined;
}

/**
 * The source of the vault password that the operating system keeps for the service, by platform
 * (Phase 10b, P3; docs/31, D8). [proposta] One factory so that P3b (Windows, DPAPI) and P3c (macOS,
 * the system Keychain) add a case here and a file of their own, without touching the callers.
 * `undefined` where this platform has no adapter (yet).
 */
export function createServiceCredentialSource(
  platform: NodeJS.Platform,
  settings: ServiceCredentialSettings,
): ServiceCredentialSource | undefined {
  switch (platform) {
    case 'linux': {
      const options: SystemdCredsOptions = {
        blobPath: systemdCredentialBlobPath(settings.dataDir),
        key: settings.linuxKey,
        run: settings.run,
        ...('credentialsDirectory' in settings
          ? { credentialsDirectory: settings.credentialsDirectory }
          : {}),
      };
      return new SystemdCredsSource(options);
    }
    case 'darwin': {
      const options: SystemKeychainOptions = {
        dataDir: settings.dataDir,
        access: settings.macosAccess,
        run: settings.run,
      };
      return new SystemKeychainSource(options);
    }
    case 'win32':
      return new DpapiSource({
        blobPath: dpapiCredentialBlobPath(settings.dataDir),
        acl: settings.windowsBlobAcl,
        run: settings.run,
      });
    default:
      return undefined;
  }
}
