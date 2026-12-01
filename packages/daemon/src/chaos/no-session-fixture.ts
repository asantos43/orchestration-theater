// SPDX-License-Identifier: MPL-2.0
// Part of the chaos tests of Phase 10b, P6a (excluded from the build of the package).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  SYSTEMD_CREDENTIAL_NAME,
  SystemdCredsSource,
  systemdCredentialBlobPath,
} from '@otheater/adapter-service-credential';
import { Secret } from '@otheater/core';
import { noSessionEnv, SESSION_VARIABLES, type ChaosRig } from './harness.js';
import { SCENARIO_A_CHILD_SCRIPT } from './scenario-a-fixture.js';

/**
 * The child daemon of the chaos case "power loss with nobody logged on" (Phase 10b, P6a; docs/31,
 * P6): the program of {@link SCENARIO_A_CHILD_SCRIPT} with the vault of the product instead of the
 * one in memory. It is the `encrypted-file` vault, opened at the start by the credential of the
 * service (`vault.unlock: service_credential`), with no prompt and no terminal. Each replacement is
 * checked, as in `scenario-a-fixture.ts`.
 *
 * - `OT_CHILD_CREDENTIAL=real`: the source of the system (`systemd-creds`, P3a) is the one the daemon
 *   composes by itself (the key `user`, `vault.seal_key: user`); the child has no `VITEST` in its
 *   environment, so the real adapter is not refused;
 * - `OT_CHILD_CREDENTIAL=fake`: the source is the fake of the tests (`credentialSource` of the
 *   overrides, mechanism `fake`), holding the content of the file `credential.fake` of the run
 *   (`OT_CHAOS_RUN`) as the sealed password, or nothing when the file does not exist;
 * - the report carries `vaultLocked` and `noSession`: what the child saw of its own environment (the
 *   variables of the session it has, whether it leads a session, where its stdin points).
 */

function replaceOnce(text: string, from: string, to: string): string {
  if (text.split(from).length !== 2) {
    throw new Error(
      `scenario-a-fixture changed: ${JSON.stringify(from)} is not there exactly once`,
    );
  }
  return text.replace(from, () => to);
}

let script = SCENARIO_A_CHILD_SCRIPT;

// 1. The vault of the product: no override; the credential source is the fake one on request.
script = replaceOnce(
  script,
  '    vault: new testing.InMemorySecretVault(),',
  `    ...(env.OT_CHILD_CREDENTIAL === 'fake'
      ? {
          credentialSource: new testing.InMemoryServiceCredentialSource(
            existsSync(env.OT_CHAOS_RUN + '/credential.fake')
              ? { secret: readFileSync(env.OT_CHAOS_RUN + '/credential.fake', 'utf8') }
              : {},
          ),
        }
      : {}),`,
);

// 2. The config: the encrypted file with a cheap scrypt (the file is created at the first start),
//    opened by the credential of the service.
script = replaceOnce(
  script,
  "    'backup:',",
  `    'adapters:',
    '  vault: encrypted-file',
    'vault:',
    '  unlock: service_credential',
    '  seal_key: user',
    '  scrypt:',
    '    N: 16384',
    'backup:',`,
);

// 3. What the report says about the vault and the environment of the child.
script = replaceOnce(
  script,
  "  writeSync,\n} from 'node:fs';",
  "  writeSync,\n  readlinkSync,\n} from 'node:fs';",
);
script = replaceOnce(
  script,
  '  pulls: fake.pullRequests().length,',
  `  pulls: fake.pullRequests().length,
  vaultLocked: daemon.vaultLocked,
  noSession: {
    sessionVariables: ${JSON.stringify(SESSION_VARIABLES)}.filter((name) => env[name] !== undefined),
    sessionLeader: Number(readFileSync('/proc/self/stat', 'utf8').slice(readFileSync('/proc/self/stat', 'utf8').lastIndexOf(')') + 2).split(' ')[3]) === process.pid,
    stdin: readlinkSync('/proc/self/fd/0'),
  },`,
);

export const NO_SESSION_CHILD_SCRIPT = script;

/** The password of the vault in these tests: an obvious test value, not a secret. */
export const TEST_VAULT_PASSWORD = 'chaos test vault password, not a secret';

/** What the report of the child adds to a {@link RunReport} (see the script). */
export interface NoSessionReport {
  readonly vaultLocked: boolean;
  readonly noSession: {
    readonly sessionVariables: readonly string[];
    readonly sessionLeader: boolean;
    readonly stdin: string;
  };
}

// --- the credential of the service ---------------------------------------------------------

/** How the password reaches the daemon at the boot: the system's own tool or the fake of the tests. */
export type CredentialPath = 'real' | 'fake';

/** The mechanism the event `vault.unlocked` names for each path. */
export const MECHANISM: Readonly<Record<CredentialPath, string>> = {
  real: 'systemd-creds',
  fake: 'fake',
};

export interface Credential {
  readonly path: CredentialPath;
  /** Why this path (what the probe found), for the log of the run. */
  readonly why: string;
  /** The `env` for the rig: tells the child which source it has. */
  readonly env: Readonly<Record<string, string>>;
  /** Seals the right password (what `ot vault seal` does, run by the user in a session). */
  seal(rig: ChaosRig): Promise<void>;
  /** Leaves a credential that does not open the vault (a blob that is not one, a wrong password). */
  corrupt(rig: ChaosRig): void;
}

function fakeCredential(rig: ChaosRig): string {
  return join(rig.runDir, 'credential.fake');
}

/**
 * Tries the real credential of the system the way the boot will use it: sealed by the user in the
 * session of the test (the key `user`, systemd 256 or newer, no `sudo`), opened by `systemd-creds`
 * in the environment of {@link noSessionEnv}. `undefined` when it works, else the reason.
 */
function probeSystemdCreds(): string | undefined {
  const dir = mkdtempSync(join(tmpdir(), 'ot-chaos-creds-probe-'));
  try {
    const sealed = spawnSync(
      'systemd-creds',
      ['encrypt', '--user', `--name=${SYSTEMD_CREDENTIAL_NAME}`, '-', join(dir, 'blob')],
      { input: TEST_VAULT_PASSWORD, encoding: 'utf8', timeout: 30_000 },
    );
    if (sealed.error !== undefined) return `systemd-creds cannot run (${sealed.error.message})`;
    if (sealed.status !== 0) {
      return `systemd-creds encrypt --user failed (${sealed.stderr.split('\n')[0] ?? ''})`;
    }
    const opened = spawnSync(
      'systemd-creds',
      ['decrypt', '--user', `--name=${SYSTEMD_CREDENTIAL_NAME}`, join(dir, 'blob'), '-'],
      { env: noSessionEnv(), encoding: 'utf8', timeout: 30_000 },
    );
    if (opened.status !== 0) {
      return `systemd-creds decrypt --user fails with no session (${opened.stderr.split('\n')[0] ?? ''})`;
    }
    return opened.stdout === TEST_VAULT_PASSWORD
      ? undefined
      : 'systemd-creds decrypt --user answered another text';
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Which path the cases take (`OT_CHAOS_CREDENTIAL`, [proposta]): `real` (the `systemd-creds` of the
 * machine, no `sudo`; a probe that fails is an error), `fake` (the source of the tests) or `auto`
 * (default: `real` when the probe works, else `fake`, and the log says why).
 */
export function chooseCredential(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Credential {
  const asked = env.OT_CHAOS_CREDENTIAL ?? 'auto';
  if (asked !== 'auto' && asked !== 'real' && asked !== 'fake') {
    throw new Error(`OT_CHAOS_CREDENTIAL=${asked}: use auto, real or fake`);
  }
  let path: CredentialPath = 'fake';
  let why = 'OT_CHAOS_CREDENTIAL=fake';
  if (asked !== 'fake') {
    const problem = probeSystemdCreds();
    if (problem === undefined) {
      path = 'real';
      why = asked === 'real' ? 'OT_CHAOS_CREDENTIAL=real' : 'the probe of systemd-creds worked';
    } else if (asked === 'real') {
      throw new Error(`OT_CHAOS_CREDENTIAL=real, but ${problem}`);
    } else {
      why = `systemd-creds is not usable here: ${problem}`;
    }
  }
  process.stderr.write(`[chaos] credential of the service: ${path} (${why})\n`);
  return {
    path,
    why,
    env: { OT_CHILD_CREDENTIAL: path },
    async seal(rig) {
      if (path === 'fake') {
        writeFileSync(fakeCredential(rig), TEST_VAULT_PASSWORD, { mode: 0o600 });
        return;
      }
      await new SystemdCredsSource({
        blobPath: systemdCredentialBlobPath(rig.dataDir),
        key: 'user',
        credentialsDirectory: undefined,
      }).seal(new Secret(TEST_VAULT_PASSWORD));
    },
    corrupt(rig) {
      if (path === 'fake') {
        writeFileSync(fakeCredential(rig), `${TEST_VAULT_PASSWORD} (wrong)`, { mode: 0o600 });
      } else {
        writeFileSync(systemdCredentialBlobPath(rig.dataDir), 'not a systemd credential', {
          mode: 0o600,
        });
      }
    },
  };
}

// --- what the store says --------------------------------------------------------------------

export interface VaultEvents {
  /** The mechanism of each `vault.unlocked`, in order. */
  readonly unlocked: readonly string[];
  /** The `kind` of each `daemon.notice` about the vault, in order. */
  readonly notices: readonly string[];
}

/** The events of the vault that the store holds: `vault.unlocked` and the `daemon.notice` of the credential. */
export function vaultEvents(storePath: string): VaultEvents {
  const db = new DatabaseSync(storePath);
  try {
    const rows = db
      .prepare(
        "SELECT type, payload FROM events WHERE type IN ('vault.unlocked', 'daemon.notice') ORDER BY id",
      )
      .all() as { type: string; payload: string }[];
    const unlocked: string[] = [];
    const notices: string[] = [];
    for (const row of rows) {
      const payload = JSON.parse(row.payload) as { mechanism?: string; kind?: string };
      if (row.type === 'vault.unlocked' && payload.mechanism !== undefined) {
        unlocked.push(payload.mechanism);
      }
      if (row.type === 'daemon.notice' && payload.kind?.startsWith('vault_') === true) {
        notices.push(payload.kind);
      }
    }
    return { unlocked, notices };
  } finally {
    db.close();
  }
}
