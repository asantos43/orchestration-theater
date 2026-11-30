// SPDX-License-Identifier: MPL-2.0
import type { Secret } from '../secret.js';

/** Semver of the `ServiceCredentialSource` port contract. */
export const SERVICE_CREDENTIAL_SOURCE_PORT_VERSION = '0.1.0';

/**
 * How the operating system keeps the password of the vault for the service (Phase 10b, P3; docs/31,
 * D8). [proposta] The names:
 * - `systemd-creds`: a credential sealed by `systemd-creds` (Linux);
 * - `dpapi`: a blob of the data protection API of the user (Windows);
 * - `system-keychain`: an item of the system Keychain (macOS);
 * - `fake`: the in-memory source of the tests.
 */
export const SERVICE_CREDENTIAL_MECHANISMS = [
  'systemd-creds',
  'dpapi',
  'system-keychain',
  'fake',
] as const;
export type ServiceCredentialMechanism = (typeof SERVICE_CREDENTIAL_MECHANISMS)[number];

/**
 * Where the daemon finds the master password of the `encrypted-file` vault when nobody is there to
 * type it (a service that starts with the machine, with no user logged in; architecture 5.21). The
 * adapters of each system keep the password sealed (P3a to P3c); `ot vault seal` writes it.
 *
 * Contract:
 * - `read` resolves with the password, or `null` when none was sealed. It rejects when the system
 *   could not be asked (the tool is missing, the blob does not open). A rejection carries no
 *   password.
 * - `seal` stores the password, replacing the one there. `remove` forgets it and says whether
 *   there was one.
 * - The password travels as a {@link Secret} and is never written to a log, an event or an error.
 */
export interface ServiceCredentialSource {
  readonly mechanism: ServiceCredentialMechanism;
  read(): Promise<Secret | null>;
  seal(secret: Secret): Promise<void>;
  remove(): Promise<boolean>;
}
