// SPDX-License-Identifier: MPL-2.0
import type { ApiSecurityStatus } from '@otheater/protocol';
import type { SecurityBannerMode } from '../settings.js';

/**
 * The two notices the top of an interface shows about the daemon, as pure functions both the TUI and
 * the web read: the new version (Phase 10, P7) and the protection missing (N334). Each interface
 * fetches the status (`GET /v1/updates`, `GET /v1/status`) and refreshes it at the events
 * `daemon.update` and `daemon.notice`.
 */

/**
 * What the top row says about a new version. [proposta] `found` is a version the daemon saw; `ready`
 * is one it already downloaded and checked. `apply` is true in the mode `notify`, where the person
 * will be able to say "apply"; the action itself is P8, so today it is only a label.
 */
export interface UpdateHint {
  readonly version: string;
  readonly ready: boolean;
  readonly apply: boolean;
}

/** What the header needs from `GET /v1/updates`. */
export interface UpdateStatusLike {
  readonly mode: string;
  readonly effectiveMode: string;
  readonly found: string | null;
  readonly ready: string | null;
}

export function hintOf(status: UpdateStatusLike | undefined): UpdateHint | undefined {
  if (status === undefined || status.effectiveMode === 'off') return undefined;
  const version = status.ready ?? status.found;
  if (version === null) return undefined;
  return {
    version,
    ready: status.ready !== null,
    apply: status.ready !== null && status.effectiveMode === 'notify',
  };
}

/**
 * The fixed row about the protection (N334, 2026-11-26; [proposta]). It says one of two things, and
 * only when layer 3 (the sandbox) is missing:
 * - `refuse`: `security.unenforced` is `refuse`, so the Director does not open here;
 * - `reduced`: it is `warn` or `allow`, so the Director opens with the protection reduced.
 * With layer 3 there is no row. `ui.security.banner: off` turns the row off.
 */
export interface SecurityBanner {
  readonly kind: 'refuse' | 'reduced';
  readonly value: string;
}

export function bannerOf(
  status: ApiSecurityStatus | undefined,
  mode: SecurityBannerMode,
): SecurityBanner | undefined {
  if (mode === 'off' || status === undefined || status.layer3) return undefined;
  return { kind: status.unenforced === 'refuse' ? 'refuse' : 'reduced', value: status.unenforced };
}
