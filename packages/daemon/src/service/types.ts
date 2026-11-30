// SPDX-License-Identifier: MPL-2.0
import type {
  ElevationFailureReason,
  ElevationMethod,
  ElevationPlatform,
  ElevationPurpose,
} from '@otheater/protocol';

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
   * starts it with the machine. [proposta] Linux reads it since P2a (`user_linger` and `system`);
   * `ot service install` still refuses it on Windows and macOS until P2b and P2c bring it.
   */
  readonly autostart: 'logon' | 'boot' | 'manual';
  /**
   * Where the service lives (Phase 10b). Absent means `user`. [proposta] The command gives `system`
   * only with `autostart: boot` and a scope key that asks for it: the scope changes nothing in the
   * `logon` mode.
   */
  readonly scope?: ServiceScope | undefined;
  /** `service.windows_logon`: only the Windows task in `boot` mode reads it (Phase 10b). */
  readonly logon?: ServiceWindowsLogon | undefined;
  /** `service.console`: only the Windows task reads it. */
  readonly console: 'hidden' | 'visible';
  /** `DOMAIN\user` of the person (the Windows task is theirs); unknown outside Windows. */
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
 * script (the installer, the MSI) can tell them from a plain failure.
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

// --- the elevator (its implementation is in elevate.ts; the types are here so the port does not import it) ---

/** What must run as the administrator. */
export interface ElevationRequest {
  readonly command: string;
  readonly args: readonly string[];
  readonly purpose: ElevationPurpose;
}

export type ElevationResult =
  /** The command ran as the administrator and ended with 0. */
  | { readonly kind: 'done'; readonly method: ElevationMethod }
  /** `print` mode: nothing ran; `line` is what the person runs (as the administrator). */
  | {
      readonly kind: 'printed';
      readonly line: string;
      readonly exitCode: number;
    }
  | {
      readonly kind: 'failed';
      readonly reason: ElevationFailureReason;
      readonly method: ElevationMethod;
      readonly detail: string | undefined;
      readonly exitCode: number;
    };

/** The elevator of the service, as the adapters see it (see `createServiceElevator`). */
export interface ServiceElevator {
  /** The system the elevator speaks for, or `undefined` on a system with no way to ask. */
  readonly platform: ElevationPlatform | undefined;
  /** How `request` would ask on this system (`print` in print mode). */
  readonly method: ElevationMethod | undefined;
  request(request: ElevationRequest): Promise<ElevationResult>;
}

/**
 * What a call of the port may be given (Phase 10b, P2a). [proposta] The elevator is built by the
 * command from `service.elevate`, which the manager does not read: it arrives with each call and
 * only the steps that need the administrator (`linger`, a unit of the system) use it. Without it
 * such a step fails with {@link ServiceError} `command_failed`.
 */
export interface ServiceCallOptions {
  readonly elevator?: ServiceElevator | undefined;
}

/** The port. Every method is idempotent: installing twice rewrites, uninstalling twice is a no-op. */
export interface ServiceManager {
  readonly kind: ServiceKind;
  /** The id the service is registered with (see `serviceIdOf`). */
  readonly id: string;
  /** Writes the definition and registers it (with the logon trigger when `autostart: logon`). Does not start the daemon. */
  install(spec: ServiceSpec, options?: ServiceCallOptions): Promise<InstallResult>;
  /** Stops the service and removes the definition. Never touches the data of the daemon. */
  uninstall(options?: ServiceCallOptions): Promise<void>;
  status(): Promise<ServiceStatus>;
  /** Starts the daemon now through the service. Rejects with {@link ServiceError} `not_installed` if there is none. */
  start(options?: ServiceCallOptions): Promise<void>;
  /** Stops the daemon through the service (the manager sends the signal of a clean stop where it can). */
  stop(options?: ServiceCallOptions): Promise<void>;
}
