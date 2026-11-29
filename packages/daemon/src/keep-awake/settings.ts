// SPDX-License-Identifier: MPL-2.0

/**
 * The keys of "keep the machine awake" (Phase 9b, P4; D6/N361; docs/30). The schema lives in
 * `config.ts`, which reads these lists and defaults, so a mode is written once.
 *
 * - `schedule.keep_awake` (D6, default `while_running`): `while_running` holds the machine awake
 *   only while a scheduled workflow runs and lets go at the end, also on failure and on cancel;
 *   `off` never asks the system for anything. A change applies to the next hold (the manager reads
 *   it at the moment of use); the holds in progress end as they were taken.
 * - `schedule.keep_awake_startup_check` ([proposta], default `500ms`): how long the daemon waits,
 *   after it starts the system command, to see that the command did not end at once (a refusal of
 *   the system shows up as a child that exits within a few milliseconds). `0` does not wait: a child
 *   that dies then is reported as lost, not as `exited_early`.
 * - `schedule.keep_awake_release_grace` ([proposta], default `5s`): the wait between the polite
 *   signal and the forced kill when a hold is given back (the `graceMs` of `killTree`).
 */
export const KEEP_AWAKE_MODES = ['while_running', 'off'] as const;
export type KeepAwakeMode = (typeof KEEP_AWAKE_MODES)[number];

export const DEFAULT_KEEP_AWAKE_MODE: KeepAwakeMode = 'while_running';
export const DEFAULT_KEEP_AWAKE_STARTUP_CHECK = '500ms';
export const DEFAULT_KEEP_AWAKE_RELEASE_GRACE = '5s';

/** The longest either wait may be: a hold that takes a minute to start is not one. */
export const KEEP_AWAKE_WAIT_MAX_MS = 60_000;
