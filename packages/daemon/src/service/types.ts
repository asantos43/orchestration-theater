// SPDX-License-Identifier: MPL-2.0
import type { ElevatorPort } from './elevator-port.js';

/**
 * The service of the daemon (Phase 10, P3; architecture 5.21 and 10). One port, three adapters
 * picked by `process.platform` (systemd --user, launchd, the Windows Task Scheduler) and a fake for
 * tests. The service is the USER's. Until Phase 10b it runs only while the user is logged on
 * (`autostart: logon`); the mode `boot` (Phase 10b, docs/31) starts it with nobody logged in, and
 * each system brings it in its own step (P2a to P2c).
 */

export const SERVICE_KINDS = ['systemd', 'launchd', 'task', 'fake'] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

/** A program and its arguments; `command` is an absolute path (a service has no `PATH` to search). */
export interface ServiceCommand {
  readonly command: string;
  readonly args: readonly string[];
}

/**
 * Where the service lives (Phase 10b, P2; [proposta] one value for the three systems, resolved by
 * the command from `service.linux_scope` and `service.macos_scope`): `user` is the service of the
 * user (the `systemd --user` unit, the LaunchAgent, the task of the user); `system` is the one the
 * machine starts for the user (a unit in `/etc/systemd/system` with `User=`, a LaunchDaemon with
 * `UserName`). Windows has no scope: its task is always the user's, and `logon` says how.
 */
export type ServiceScope = 'user' | 'system';

/** How the boot task of Windows logs the user on (`service.windows_logon`, N369). */
export type ServiceWindowsLogon = 's4u' | 'password';

/**
 * What the command gives a manager with a call (Phase 10b, P2a and P2b): `install` and `uninstall`,
 * and `start` and `stop` (a unit of the system needs the administrator to be started). `elevator`
 * asks the system for the administrator (`service.elevate`); a manager that never needs it ignores
 * the context. Absent, a manager runs the step as it is (the tests, a runner that is the
 * administrator), or, where the step cannot run without it, fails with {@link ServiceError}
 * `command_failed`.
 */
export interface ServiceInstallContext {
  readonly elevator?: ElevatorPort | undefined;
}

/** What a manager writes into the definition it registers. */
export interface ServiceSpec {
  /** `com.otheater.daemon` on macOS, `otheater-daemon` elsewhere (see `serviceIdOf`). */
  readonly id: string;
  /** What the service runs, with the arguments of `daemon` already in (see `daemonCommandOf`). */
  readonly command: ServiceCommand;
  /** The data folder: where the logs of the service go (launchd has no journal). */
  readonly dataDir: string;
  /** `service.restart` of the configuration. */
  readonly restart: 'on_failure' | 'always' | 'never';
  /**
   * `service.autostart`: `manual` registers the service without a trigger; `boot` (Phase 10b)
   * starts it with the machine. [proposta] Linux (P2a: `user_linger` and `system`) and the Windows
   * task (P2b) read `boot`; `ot service install` still refuses it on macOS until P2c brings it.
   */
  readonly autostart: 'logon' | 'boot' | 'manual';
  /**
   * Where the service lives (Phase 10b). Absent means `user`. [proposta] The command gives `system`
   * only with `autostart: boot` and a scope key that asks for it: the scope changes nothing in the
   * `logon` mode.
   */
  readonly scope?: ServiceScope | undefined;
  /**
   * The sealed password of the vault that the unit of the system hands the daemon (Phase 10b, P3a;
   * [proposta]): `LoadCredentialEncrypted=<name>:<path>`, so `systemd` decrypts the blob (the host
   * key is readable only by root) and the daemon finds it in `$CREDENTIALS_DIRECTORY`. Only the
   * systemd unit of the system reads it; the command sets it when the blob exists.
   */
  readonly credential?: { readonly name: string; readonly path: string } | undefined;
  /** `service.windows_logon`: only the Windows task in `boot` mode reads it (Phase 10b). */
  readonly logon?: ServiceWindowsLogon | undefined;
  /** `service.console`: only the Windows task reads it. */
  readonly console: 'hidden' | 'visible';
  /**
   * `DOMAIN\user` of the person on Windows (the task is theirs); the user name on macOS, for the
   * `UserName` of a LaunchDaemon (Phase 10b, P2c); unknown on Linux.
   */
  readonly userId?: string | undefined;
  /**
   * The `PATH` of the shell that ran `ot service install`. A user service starts with a minimal
   * `PATH` (systemd, launchd), and the daemon finds `claude` and `codex` through it, so it is
   * written into the definition. The Windows task keeps the one of the user's logon.
   */
  readonly path?: string | undefined;
}

/** What `status` found. `active` and `enabled` are `undefined` when the manager cannot tell. */
export interface ServiceStatus {
  readonly installed: boolean;
  /** The definition file (or the task name on Windows). */
  readonly location: string;
  readonly enabled?: boolean | undefined;
  readonly active?: boolean | undefined;
  /** Something the person should know (for example, that the manager has no user session). */
  readonly note?: 'no_session' | undefined;
  /** Phase 10b, P2a: which definition was found (a unit of `systemd --user` or one of the system). */
  readonly scope?: ServiceScope | undefined;
  /** Phase 10b, P2a (Linux, user scope): whether `linger` is on for the user; `undefined` if unknown. */
  readonly linger?: boolean | undefined;
  /** Phase 10b, P2a (Linux, user scope): `linger` was turned on by the install (and the uninstall undoes it). */
  readonly lingerByInstall?: boolean | undefined;
}

/** What `install` did, for the message and for the notes of the limits of the platform. */
export interface InstallResult {
  readonly location: string;
  /** Limits of the platform that changed what the person asked for (shown after the install). */
  readonly notes: readonly ServiceInstallNote[];
}

export type ServiceInstallNote =
  | 'restart_always_is_on_failure'
  | 'no_restart_when_manual'
  /** The definition on disk (or in the Task Scheduler) was already the same: it was not rewritten. */
  | 'unchanged'
  /** Phase 10b: the install needed the administrator and asked for it (`service.elevate`). */
  | 'needs_administrator'
  /** Phase 10b, P2a: this install turned `linger` on for the user (the uninstall turns it off). */
  | 'linger_enabled';

export type ServiceErrorCode = 'command_failed' | 'unavailable' | 'not_installed';

/** A failure of the service manager of the system; `detail` is what it printed (never a secret). */
export class ServiceError extends Error {
  override name = 'ServiceError';
  readonly code: ServiceErrorCode;
  readonly detail: string;

  constructor(code: ServiceErrorCode, message: string, detail = '') {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

/**
 * [proposta] The exit codes of `ot service` beyond 0, 1 (failed) and 2 (usage): their own, so a
 * script (the installer, the setup.exe) can tell them from a plain failure.
 * - `boot_unavailable`: `service.autostart: boot` was asked and this build has no `boot` for the
 *   system yet (the steps P2a to P2c take this out);
 * - `elevation_printed`: `service.elevate: print`: the command that needs the administrator was
 *   printed and nothing was run; the person runs it and then the install is complete;
 * - `elevation_failed`: the request for the administrator was denied or failed.
 */
export const SERVICE_EXIT = {
  boot_unavailable: 10,
  elevation_printed: 11,
  elevation_failed: 12,
} as const;

/** The port. Every method is idempotent: installing twice rewrites, uninstalling twice is a no-op. */
export interface ServiceManager {
  readonly kind: ServiceKind;
  /** The id the service is registered with (see `serviceIdOf`). */
  readonly id: string;
  /** Writes the definition and registers it (with the logon trigger when `autostart: logon`). Does not start the daemon. */
  install(spec: ServiceSpec, context?: ServiceInstallContext): Promise<InstallResult>;
  /** Stops the service and removes the definition. Never touches the data of the daemon. */
  uninstall(context?: ServiceInstallContext): Promise<void>;
  status(): Promise<ServiceStatus>;
  /** Starts the daemon now through the service. Rejects with {@link ServiceError} `not_installed` if there is none. */
  start(context?: ServiceInstallContext): Promise<void>;
  /** Stops the daemon through the service (the manager sends the signal of a clean stop where it can). */
  stop(context?: ServiceInstallContext): Promise<void>;
}
