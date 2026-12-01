// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the web session events (Phase 12, P4; docs/32, D4, N388). Registered in
 * `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; strict objects. [proposta] The names
 * and the fields. No payload (and no log line) carries a code or a cookie: both are secrets, kept
 * by the daemon only as a hash.
 */

/** `web.session.opened`: a code was traded for a cookie. `active` counts the sessions after it. */
export const WebSessionOpenedPayloadSchema = z.strictObject({
  ttlMs: z.int().min(1),
  active: z.int().min(1),
});

/**
 * Why a web session ended: `logout` (`DELETE /v1/web/session`), `expired` (its time ran out: the
 * daemon sweeps at the time, and the connections opened with the cookie close with it), `rotated` (`ot api rotate-token` closes the web sessions that the old
 * token opened), `replaced` (the oldest session left room for a new one, `web.session.max`). A
 * daemon that stops ends no session by event: they live in memory and die with it.
 */
export const WEB_SESSION_END_REASONS = ['logout', 'expired', 'rotated', 'replaced'] as const;
export type WebSessionEndReason = (typeof WEB_SESSION_END_REASONS)[number];

/** `web.session.closed`: `count` sessions ended for `reason`. */
export const WebSessionClosedPayloadSchema = z.strictObject({
  reason: z.enum(WEB_SESSION_END_REASONS),
  count: z.int().min(1),
});

/**
 * Why a web sign-in or a cookie request was refused. `code_expired`, `code_reused` and
 * `code_unknown` are the failures of `POST /v1/web/session`; `bad_origin` is a request with the
 * cookie and an `Origin` that is not the daemon's own (the CSRF defence).
 */
export const WEB_SESSION_REJECT_REASONS = [
  'code_expired',
  'code_reused',
  'code_unknown',
  'bad_origin',
] as const;
export type WebSessionRejectReason = (typeof WEB_SESSION_REJECT_REASONS)[number];

/**
 * `web.session.rejected`: told at most once per reason in a window of the daemon, so a loop of
 * wrong requests does not fill the log; `suppressed` is how many of the same reason came in
 * between and were not told.
 */
export const WebSessionRejectedPayloadSchema = z.strictObject({
  reason: z.enum(WEB_SESSION_REJECT_REASONS),
  suppressed: z.int().min(0),
});
