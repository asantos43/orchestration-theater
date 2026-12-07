// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * The `daemon.update` event (Phase 10, P7; architecture 5.21, "Atualização automática", N73). One
 * event per step of the search for a new version of OTheater: found, downloaded, verified,
 * rejected, skipped or failed. Every payload is a strict object. [proposta] The names, the phases,
 * the reasons and the fields below; the architecture only asks for "the version found, the download,
 * the check, the application and the return".
 *
 * The apply steps (`applying`, `applied`, `rolled_back`) joined the phases in P8; the schema version
 * stays 1 because a phase and some reasons were added, and nothing that reads the event today reads
 * a phase it does not know.
 */

/** Where the search is. */
export const UPDATE_PHASES = [
  /** A newer version is in a manifest whose signature checked. */
  'found',
  /** The executable of the platform came down to a partial file (not trusted yet). */
  'downloaded',
  /** Size and SHA-256 checked: the file is stored and the version is ready to apply. */
  'verified',
  /** The version was refused; `reason` says why. Nothing of it stays on disk. */
  'rejected',
  /** Nothing was done and nothing is wrong (`reason` says why: no key, no file for this platform). */
  'skipped',
  /**
   * The search could not be made (`reason`: no network, an answer the origin should not give), or
   * the version could not be applied and `updates.rollback` is `off`, so it was left as it is.
   */
  'failed',
  /**
   * P8: the daemon that runs the old version handed the swap over to the applier and is stopping.
   * Written before the stop; `version` is the new one.
   */
  'applying',
  /** P8: the new version came up, answered the health check and stayed up. Written by the new daemon. */
  'applied',
  /**
   * P8: the new version did not come up (or failed the health check) and the old one is back;
   * `reason` says why. Written by the daemon that is running again.
   */
  'rolled_back',
] as const;
export type UpdatePhase = (typeof UPDATE_PHASES)[number];

/**
 * The parts of an installation an update brings (Phase 13, P8; docs/33; [proposta]): `daemon` is the
 * executable `ot`, `desktop` the folder of the desktop app (`desktop/` beside it), which the manifest
 * lists as one more component with a SHA-256 of its own, under the same signature. An installation
 * without the app only ever has `daemon`.
 */
export const UPDATE_COMPONENTS = ['daemon', 'desktop'] as const;
export type UpdateComponent = (typeof UPDATE_COMPONENTS)[number];

/** The modes of `updates.mode`; `off` never searches, so it is not a mode an event is written in. */
export const UPDATE_EVENT_MODES = ['auto', 'notify', 'check'] as const;

/** The channels of `updates.channel`. */
export const UPDATE_CHANNELS = ['stable', 'beta'] as const;
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];

/**
 * Why a version was refused, skipped or not searched for. The codes are the ones of the
 * architecture (signature, SHA-256, size, version that is not newer, wrong channel, no network) and
 * the ones the same checks need.
 * - `signature`: the Ed25519 signature of the manifest did not check with the embedded key;
 * - `sha256`, `size`: the file is not the one the (signed) manifest describes;
 * - `version_not_newer`: the manifest is of an older version (a replayed manifest);
 * - `wrong_channel`: the manifest is of another channel than `updates.channel`;
 * - `bad_manifest`: the signature checked and the content is not a manifest of this format;
 * - `no_network`: the origin could not be reached (or took too long);
 * - `bad_response`: the origin answered what it should not (a status, a size, a redirect to plain
 *   HTTP, an unknown release);
 * - `no_public_key`: the build has no valid public key (the placeholder), so nothing can be checked;
 * - `no_asset`: the manifest has no executable for this platform;
 * - `below_min_version`: the installed version is older than `minVersion`, the direct update is not
 *   supported from it;
 * - `storage`: the file could not be written to (or read from) the staging folder.
 *
 * The reasons below are the ones of the apply step (P8; [proposta] the names):
 * - `not_started`: the new daemon did not come up (no `api.json`, or the process ended);
 * - `health`: the new daemon came up and `GET /v1/health` did not answer well in
 *   `updates.health_timeout`;
 * - `unstable`: it answered, and went down again before the extra 30 s were over;
 * - `swap_failed`: the executable could not be put in place (a file in use, a full disk);
 * - `backup_failed`: the backup before a migration could not be made, so nothing was applied;
 * - `interrupted`: the applier died half-way and the next start of `ot` finished or undid the swap;
 * - `hash_changed`: the file in the staging folder is not the one that was checked (it changed on
 *   disk after the download), so nothing was applied.
 *
 * The reason below is the one of the desktop app in the swap (Phase 13, P8; [proposta]):
 * - `desktop_busy`: the app is open and did not quit in the time asked (`desktop.update.quit_requested`),
 *   so nothing was applied and the version stays ready for the next try. A swap that moved the
 *   daemon and could not move the app folder is `swap_failed` and goes back whole.
 *
 * The reasons below are the ones of the install for all users on Windows, where the update runs
 * the new `setup.exe` as the administrator (P23b; N413; [proposta] the names):
 * - `elevation_denied`: the person refused the UAC (or the dialog was dismissed), so nothing was
 *   done and the version stays ready for the next try;
 * - `elevation_failed`: the request for the administrator could not be made (no PowerShell, no
 *   answer in `updates.elevation_timeout`, an error of the system), so nothing was done;
 * - `setup_failed`: the setup ran as the administrator and ended with an error code, or its copy
 *   did not match the checked file; what it left is told by the daemon that comes back.
 */
export const UPDATE_REASONS = [
  'signature',
  'sha256',
  'size',
  'version_not_newer',
  'wrong_channel',
  'bad_manifest',
  'no_network',
  'bad_response',
  'no_public_key',
  'no_asset',
  'below_min_version',
  'storage',
  'not_started',
  'health',
  'unstable',
  'swap_failed',
  'backup_failed',
  'interrupted',
  'hash_changed',
  'elevation_denied',
  'elevation_failed',
  'setup_failed',
  'desktop_busy',
] as const;
export type UpdateReason = (typeof UPDATE_REASONS)[number];

const version = z.string().min(1).max(64);

/** `daemon.update`. */
export const DaemonUpdatePayloadSchema = z.strictObject({
  phase: z.enum(UPDATE_PHASES),
  /** The version the step is about; `null` when the search did not get as far as reading one. */
  version: version.nullable(),
  /** The version installed. */
  current: version,
  channel: z.enum(UPDATE_CHANNELS),
  /** `updates.mode`, as written. */
  mode: z.enum(UPDATE_EVENT_MODES),
  /**
   * The mode the daemon acted in. It differs from `mode` when the daemon cannot do what the mode
   * says: an installation that is not the daemon's own (a checkout, run by Node), or a build with
   * no valid public key, acts as `check`.
   */
  effectiveMode: z.enum(UPDATE_EVENT_MODES),
  /** For `rejected`, `skipped`, `failed` and `rolled_back`; `null` for the other phases. */
  reason: z.enum(UPDATE_REASONS).nullable(),
  /**
   * Phase 13, P8 [proposta]: the components the step is about. Absent where the step does not say
   * (a refusal before the manifest was read, an event of an earlier version); `['daemon']` is an
   * installation with no app, or a manifest with no app in it.
   */
  components: z.array(z.enum(UPDATE_COMPONENTS)).min(1).max(UPDATE_COMPONENTS.length).optional(),
});
export type DaemonUpdatePayload = z.infer<typeof DaemonUpdatePayloadSchema>;
