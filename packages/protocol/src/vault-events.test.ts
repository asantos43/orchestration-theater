// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { DAEMON_EVENT_DEFINITIONS } from './events.js';
import { DAEMON_NOTICE_KINDS } from './notice-events.js';
import { VAULT_UNLOCK_MECHANISMS, VaultUnlockedPayloadSchema } from './vault-events.js';

describe('vault.unlocked and the notices of the vault credential (Phase 10b, P3) [proposta]', () => {
  it('is registered at schemaVersion 1 with the schema of this file', () => {
    const definition = DAEMON_EVENT_DEFINITIONS.find((item) => item.type === 'vault.unlocked');
    expect(definition?.schemaVersion).toBe(1);
    expect(definition?.payload).toBe(VaultUnlockedPayloadSchema);
  });

  it('takes each mechanism and nothing else: no password, no path', () => {
    for (const mechanism of VAULT_UNLOCK_MECHANISMS) {
      expect(VaultUnlockedPayloadSchema.safeParse({ mechanism }).success).toBe(true);
    }
    expect(VAULT_UNLOCK_MECHANISMS).toContain('prompt');
    expect(VaultUnlockedPayloadSchema.safeParse({ mechanism: 'other' }).success).toBe(false);
    expect(VaultUnlockedPayloadSchema.safeParse({}).success).toBe(false);
    expect(
      VaultUnlockedPayloadSchema.safeParse({ mechanism: 'prompt', password: 'x' }).success,
    ).toBe(false);
  });

  it('daemon.notice has the kinds vault_credential_missing and vault_credential_failed', () => {
    expect(DAEMON_NOTICE_KINDS).toContain('vault_credential_missing');
    expect(DAEMON_NOTICE_KINDS).toContain('vault_credential_failed');
  });
});
