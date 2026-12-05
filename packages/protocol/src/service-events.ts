// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the events of the service without a login (Phase 10b, P2; plan `docs/31`, "Eventos";
 * architecture 5.21). Registered in `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1;
 * strict objects. [proposta] The names, the fields and the values below.
 *
 * `ot service install` asks for the administrator when the system needs it (to turn `linger` on, to
 * write a LaunchDaemon, to create a task that runs at boot). These two events say that it asked and
 * what came of it. They never carry the command line, a path of the user's folder, a password or a
 * value of the environment: only the system, how it was asked, the purpose and a short reason.
 */

/** The system the request ran on. */
export const ELEVATION_PLATFORMS = ['linux', 'windows', 'macos'] as const;
export type ElevationPlatform = (typeof ELEVATION_PLATFORMS)[number];

/**
 * How the administrator was asked for: `pkexec` or `sudo` (Linux), `uac` (`Start-Process -Verb
 * RunAs`, Windows), `sudo` or `osascript` (macOS), or `print` (`service.elevate: print`: nothing
 * was run, the command was printed for the person to run).
 */
export const ELEVATION_METHODS = ['pkexec', 'sudo', 'uac', 'osascript', 'print'] as const;
export type ElevationMethod = (typeof ELEVATION_METHODS)[number];

/**
 * Why the request was made: the step of the service that needs the administrator, or, for
 * `update_setup` (Phase 12, P23b; N413; [proposta]), the update of an install for all users, which
 * runs the new `setup.exe` as the administrator (the only purpose that is not a step of the service).
 * `service_password` (Phase 12, P23c; [proposta]) is the change of the password the SCM keeps for the
 * account of the Windows service.
 */
export const ELEVATION_PURPOSES = [
  'service_install',
  'service_uninstall',
  'service_start',
  'service_stop',
  'linger',
  'update_setup',
  'service_password',
] as const;
export type ElevationPurpose = (typeof ELEVATION_PURPOSES)[number];

/**
 * `service.elevation_requested`: the install is about to ask for the administrator (`method`
 * `print`: it only printed the command). Written before the request, so a request that never
 * answers still leaves a trace.
 */
export const ServiceElevationRequestedPayloadSchema = z.strictObject({
  platform: z.enum(ELEVATION_PLATFORMS),
  method: z.enum(ELEVATION_METHODS),
  purpose: z.enum(ELEVATION_PURPOSES),
});
export type ServiceElevationRequestedPayload = z.infer<
  typeof ServiceElevationRequestedPayloadSchema
>;

/**
 * What can go wrong with a request for the administrator:
 * - `denied`: the person refused, the dialog was dismissed, or the password was wrong;
 * - `no_helper`: the program that asks (`pkexec`, `sudo`, `osascript`, PowerShell) is not there;
 * - `unsupported`: this system has no way to ask;
 * - `failed`: the command ran with the administrator and ended with an error (or did not answer in
 *   time; `service.elevate_timeout`).
 */
export const ELEVATION_FAILURE_REASONS = ['denied', 'no_helper', 'unsupported', 'failed'] as const;
export type ElevationFailureReason = (typeof ELEVATION_FAILURE_REASONS)[number];

/**
 * `service.elevation_failed`: the request for the administrator was denied or failed. `detail` is
 * what the system printed, masked and cut by the caller (never a secret).
 */
export const ServiceElevationFailedPayloadSchema = z.strictObject({
  platform: z.enum(ELEVATION_PLATFORMS),
  method: z.enum(ELEVATION_METHODS),
  purpose: z.enum(ELEVATION_PURPOSES),
  reason: z.enum(ELEVATION_FAILURE_REASONS),
  detail: z.string().min(1).max(512).optional(),
});
export type ServiceElevationFailedPayload = z.infer<typeof ServiceElevationFailedPayloadSchema>;

/**
 * The real Windows service (Phase 12, P23c; N413; architecture 5.21 and 10; docs/32). [proposta] The
 * names, the fields and the values below. `ot service` runs with no daemon, so the situations it
 * meets (and the ones the service host meets, which has no event bus either) are written as lines to
 * `<data-dir>/service/scm-pending.jsonl`, and the daemon records one event (and, for the situations
 * that went worse than planned, one `daemon.notice`) for each line at its next start. None of these
 * payloads carries a password, a command line, an account name or a path of the user's folder.
 */

/** The verbs of `ot service` that reach the SCM. */
export const SCM_ACTIONS = ['install', 'uninstall', 'start', 'stop', 'set_password'] as const;
export type ScmAction = (typeof SCM_ACTIONS)[number];

/** When the SCM starts the service: `delayed` (after the services of boot) or `immediate`. */
export const SCM_START_MODES = ['delayed', 'immediate'] as const;
export type ScmStartMode = (typeof SCM_START_MODES)[number];

/**
 * `service.scm_installed`: the service was created (or its definition was rewritten) in the SCM.
 * `restart` is `service.restart`; `start` is `service.windows_scm_start`.
 */
export const ServiceScmInstalledPayloadSchema = z.strictObject({
  restart: z.enum(['on_failure', 'always', 'never']),
  start: z.enum(SCM_START_MODES),
});
export type ServiceScmInstalledPayload = z.infer<typeof ServiceScmInstalledPayloadSchema>;

/** `service.scm_uninstalled`: the service was removed from the SCM (`wasInstalled: false`: it was not there). */
export const ServiceScmUninstalledPayloadSchema = z.strictObject({
  wasInstalled: z.boolean(),
});
export type ServiceScmUninstalledPayload = z.infer<typeof ServiceScmUninstalledPayloadSchema>;

/**
 * `service.scm_password_changed`: the password the SCM keeps for the account of the service was
 * changed. The payload never says what the password is, or where it came from.
 */
export const ServiceScmPasswordChangedPayloadSchema = z.strictObject({});
export type ServiceScmPasswordChangedPayload = z.infer<
  typeof ServiceScmPasswordChangedPayloadSchema
>;

/**
 * Why `service.windows_mode: auto` used the boot task instead of the SCM:
 * - `no_host`: `ot-service-host.exe` was not found (`service.windows_scm_host_path`, the folder of `ot.exe`);
 * - `no_password_source`: no password in the variable of `service.windows_scm_password_env` and no
 *   terminal to ask on (a silent install without the variable, a script, a CI);
 * - `host_failed`: the host ran and did not install the service (the task was used instead).
 */
export const SCM_FALLBACK_REASONS = ['no_host', 'no_password_source', 'host_failed'] as const;
export type ScmFallbackReason = (typeof SCM_FALLBACK_REASONS)[number];

/** `service.scm_fallback`: the install went to the boot task (`to` is always `task`). */
export const ServiceScmFallbackPayloadSchema = z.strictObject({
  reason: z.enum(SCM_FALLBACK_REASONS),
  to: z.literal('task'),
});
export type ServiceScmFallbackPayload = z.infer<typeof ServiceScmFallbackPayloadSchema>;

/**
 * What the host warned about while the step went on: the grant of the "log on as a service" right
 * (`logon_right`), the failure actions (restart), the delayed start, the description.
 */
export const SCM_WARNING_WHAT = [
  'logon_right',
  'failure_actions',
  'delayed_start',
  'description',
] as const;
export type ScmWarningWhat = (typeof SCM_WARNING_WHAT)[number];

/** `service.scm_warning`: the step finished, but one part of it did not (`win32` is the Windows error code). */
export const ServiceScmWarningPayloadSchema = z.strictObject({
  what: z.enum(SCM_WARNING_WHAT),
  win32: z.number().int().min(0).optional(),
});
export type ServiceScmWarningPayload = z.infer<typeof ServiceScmWarningPayloadSchema>;

/**
 * Why a step of the SCM failed (the exit code of the host, or a refusal of the manager):
 * `access_denied` (not the administrator), `exists`, `not_found`, `logon_failed` (Win32 1069: a
 * wrong password, or the account has no right to log on as a service), `password_missing` (no
 * variable and no terminal), `host_missing` (no `ot-service-host.exe`), `host_failed` (any other
 * failure; `win32` has the code when the host gave one).
 */
export const SCM_FAILURE_REASONS = [
  'access_denied',
  'exists',
  'not_found',
  'logon_failed',
  'password_missing',
  'host_missing',
  'host_failed',
] as const;
export type ScmFailureReason = (typeof SCM_FAILURE_REASONS)[number];

/** `service.scm_failed`: a step of the service in the SCM did not happen. */
export const ServiceScmFailedPayloadSchema = z.strictObject({
  action: z.enum(SCM_ACTIONS),
  reason: z.enum(SCM_FAILURE_REASONS),
  win32: z.number().int().min(0).optional(),
});
export type ServiceScmFailedPayload = z.infer<typeof ServiceScmFailedPayloadSchema>;

/**
 * What the service host itself met while it ran (the kinds of `scm-pending.jsonl` that the host
 * writes): `daemon_exited` (the daemon ended on its own), `stop_forced` (the stop ended it by
 * force), `stop_request_failed` (`POST /v1/daemon/stop` failed), `spawn_failed` (the daemon could
 * not be started).
 */
export const SCM_HOST_EVENT_KINDS = [
  'daemon_exited',
  'stop_forced',
  'stop_request_failed',
  'spawn_failed',
] as const;
export type ScmHostEventKind = (typeof SCM_HOST_EVENT_KINDS)[number];

/**
 * `service.scm_host_event`: one situation of the host. `atMs` is when the host met it (the event
 * itself is written at the next start of the daemon); `detail` is the short text the host wrote,
 * masked and cut by the daemon.
 */
export const ServiceScmHostEventPayloadSchema = z.strictObject({
  kind: z.enum(SCM_HOST_EVENT_KINDS),
  atMs: z.number().int().min(0),
  detail: z.string().min(1).max(512).optional(),
});
export type ServiceScmHostEventPayload = z.infer<typeof ServiceScmHostEventPayloadSchema>;
