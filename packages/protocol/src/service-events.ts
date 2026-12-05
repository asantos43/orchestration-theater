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
 */
export const ELEVATION_PURPOSES = [
  'service_install',
  'service_uninstall',
  'service_start',
  'service_stop',
  'linger',
  'update_setup',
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
