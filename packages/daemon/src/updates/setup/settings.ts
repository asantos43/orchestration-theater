// SPDX-License-Identifier: MPL-2.0

/**
 * The keys of the update of an install for all users on Windows (Phase 12, P23b; N413). The file
 * holds only constants, so that `config.ts` can import it without a cycle (the same as
 * `apply/fs-retry.ts`).
 *
 * `updates.elevation` ([proposta], default `prompt`):
 * - `auto`: the new setup.exe is run as the administrator (UAC) when the version is applied by
 *   itself, at the moment `updates.apply_when` says;
 * - `prompt`: the UAC is asked only when the Producer asks (`POST /v1/updates/apply`); until then the
 *   daemon only tells (`daemon.notice` `update_needs_elevation`);
 * - `never`: the UAC is never asked; the daemon tells and the person runs the new setup by hand.
 */
export const UPDATE_ELEVATION_MODES = ['auto', 'prompt', 'never'] as const;
export type UpdateElevationMode = (typeof UPDATE_ELEVATION_MODES)[number];

/** The bounds of `updates.elevation_timeout`: the wait for the person to answer the UAC. */
export const ELEVATION_TIMEOUT_MIN_MS = 10_000;
export const ELEVATION_TIMEOUT_MAX_MS = 30 * 60_000;
