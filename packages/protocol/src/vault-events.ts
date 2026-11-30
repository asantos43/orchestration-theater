// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payload of the event of the vault without a password (Phase 10b, P3; plan `docs/31`, "Eventos";
 * architecture 5.21). Registered in `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; a
 * strict object. [proposta] The name, the field and the values below.
 *
 * The event says that the vault opened and how, and nothing else: it never carries the password,
 * a path or the reason of an earlier failure (`daemon.notice` `vault_credential_missing` and
 * `vault_credential_failed` say those).
 */

/**
 * How the vault was opened: the way the system keeps the password for the service
 * (`systemd-creds`, `dpapi`, `system-keychain`; `fake` is the source of the tests) or `prompt`, the
 * master password typed on the terminal.
 */
export const VAULT_UNLOCK_MECHANISMS = [
  'systemd-creds',
  'dpapi',
  'system-keychain',
  'fake',
  'prompt',
] as const;
export type VaultUnlockMechanism = (typeof VAULT_UNLOCK_MECHANISMS)[number];

/** `vault.unlocked`: the encrypted-file vault was opened at the start of the daemon. */
export const VaultUnlockedPayloadSchema = z.strictObject({
  mechanism: z.enum(VAULT_UNLOCK_MECHANISMS),
});
export type VaultUnlockedPayload = z.infer<typeof VaultUnlockedPayloadSchema>;
