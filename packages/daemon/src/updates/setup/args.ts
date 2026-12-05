// SPDX-License-Identifier: MPL-2.0

/**
 * The command line of the setup.exe an update runs (Phase 12, P23b; N413; installer/inno). The update
 * is silent and for all users (it runs as the administrator), and it keeps what the person chose at
 * the first install ([proposta]):
 * - `/DIR` is the folder the key `InstallDir` names, so the new files replace the old ones;
 * - `/VAULT=keep` leaves the vault as it is (the update never creates or changes one);
 * - `/PREFETCH_ADAPTERS=0` downloads no adapter (an update is not a first install; `ot adapters
 *   install` does it when it is wanted);
 * - the service follows `service.autostart` of the configuration: `logon` and `boot` keep a service
 *   of that mode, `manual` has none (`/LOGON_SERVICE=0`). The setup has no "leave the service as it is",
 *   so without this an update would put a logon service back for someone who chose none.
 *
 * There is no `/LOG`: the setup runs as the administrator, and a log file in a folder the user can
 * write could be a link to a file only the administrator may write. [proposta]
 */

export type SetupAutostart = 'logon' | 'boot' | 'manual';

export interface SetupArgsInput {
  readonly installDir: string;
  readonly autostart: SetupAutostart;
}

/** A value that goes inside `"` in a command line: no quote and no line break. */
function checked(name: string, value: string): string {
  if (value === '' || /["\r\n\0]/.test(value)) {
    throw new Error(`the ${name} of the setup is not a path that can go on a command line`);
  }
  return value;
}

/** The arguments, one word each (the quoting for `Start-Process` is made by the script). */
export function setupArguments(input: SetupArgsInput): string[] {
  const args = [
    '/VERYSILENT',
    '/SUPPRESSMSGBOXES',
    '/NORESTART',
    '/ALLUSERS',
    `/DIR=${checked('install folder', input.installDir)}`,
    '/VAULT=keep',
    '/PREFETCH_ADAPTERS=0',
  ];
  if (input.autostart === 'manual') {
    args.push('/LOGON_SERVICE=0');
  } else {
    args.push('/LOGON_SERVICE=1', `/SERVICE_MODE=${input.autostart}`);
  }
  return args;
}

/** The exit codes of the setup of the P23 that this step reads. */
export const SETUP_EXIT = {
  ok: 0,
  /** 20 + the code of the service with no login (24, 25, 26): the install is done, the boot service is not whole. */
  bootFirst: 24,
  bootLast: 26,
} as const;

/** The codes the script of the update itself ends with (the setup never returns them). */
export const SCRIPT_EXIT = {
  /** The copy of the setup in the administrator's folder could not be made, or it is not the checked file. */
  verify: 1240,
  /** The request was abandoned (the daemon gave up waiting) before the setup ran. */
  abandoned: 1241,
} as const;

export type SetupExitClass = 'ok' | 'warning' | 'verify_failed' | 'abandoned' | 'setup_failed';

/**
 * What the exit code means. `warning` is a setup that finished with the boot service not whole
 * (20 + 4 to 6): the new version is in place, so it counts as applied, with a notice.
 */
export function classifySetupExit(code: number): SetupExitClass {
  if (code === SETUP_EXIT.ok) return 'ok';
  if (code >= SETUP_EXIT.bootFirst && code <= SETUP_EXIT.bootLast) return 'warning';
  if (code === SCRIPT_EXIT.verify) return 'verify_failed';
  if (code === SCRIPT_EXIT.abandoned) return 'abandoned';
  return 'setup_failed';
}
