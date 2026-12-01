# @otheater/adapter-service-credential

The adapters of the `ServiceCredentialSource` port of `@otheater/core` (Phase 10b, P3; [docs/31](../../../docs/31-PLANO-DA-FASE-10B.md), D8): where the operating system keeps the master password of the `encrypted-file` vault, so the daemon, running as a service with nobody logged in, opens the vault with no prompt (`vault.unlock: service_credential`).

- **Linux (P3a, `src/linux.ts`):** `SystemdCredsSource`, mechanism `systemd-creds`. The password is sealed with `systemd-creds encrypt` into `vault-password.cred` in the data folder (mode `0600`) and opened with `systemd-creds decrypt`, or taken from `$CREDENTIALS_DIRECTORY` when the unit delivered it (`LoadCredentialEncrypted=`). `vault.credential_key` picks the key: `user` (`--user`, systemd 256 or newer) or `host` (the host key; sealing asks `sudo`, and the unit of `service.linux_scope: system` opens it).
- **Windows and macOS:** P3b (DPAPI) and P3c (system Keychain) add `windows.ts` and `macos.ts` and one `case` in `createServiceCredentialSource` (`src/index.ts`).
- **The password never goes in argv, a log, an event or an error:** it travels by the standard input of the program (`CredentialRunner`, the injectable process port). The unit tests use a fake runner; `src/linux.integration.test.ts` runs the real `systemd-creds` and only on a CI runner (or with `OT_TEST_REAL_SYSTEMD_CREDS=1`).
- **Guide:** how an adapter is written, tested and mounted in `compose.ts` is in [docs/25-GUIA-DE-ADAPTADORES-E-PLUGINS.md](../../../docs/25-GUIA-DE-ADAPTADORES-E-PLUGINS.md).
