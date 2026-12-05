// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the events of the remote API (Phase 12, P18a; docs/32, N396, N398). Registered in
 * `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; strict objects. [proposta] The names and
 * the fields. No payload (and no log line) carries a pairing code, a device token, the owner token or
 * the private key of the certificate: the code and the tokens are kept by the daemon only as a hash
 * (the code only in memory), and the key never leaves its file. The fingerprint is public by design:
 * it is what the device pins.
 */

/** The remote modes that open something (`api.remote: off` has no event). */
export const API_REMOTE_EVENT_MODES = ['vpn', 'proxy'] as const;
export const ApiRemoteEventModeSchema = z.enum(API_REMOTE_EVENT_MODES);

/**
 * `api.remote.started`: the remote side of the API is up. `vpn`: `address` is the `host:port` the
 * daemon listens on (the address of the VPN interface), `interface` its name and `fingerprint` the
 * SHA-256 of the certificate (lower-case hex, no colons). `proxy`: `address` is the host of
 * `api.proxy.public_url`, and `interface` and `fingerprint` are `null`; `proxyPort` (Phase 12, P21a
 * [proposta]) is the loopback port of the dedicated listener the proxy must call (absent with
 * `api.proxy.listener: shared`, where the proxy calls the main port).
 */
export const ApiRemoteStartedPayloadSchema = z.strictObject({
  mode: ApiRemoteEventModeSchema,
  address: z.string().min(1).max(300),
  interface: z.string().min(1).max(64).nullable(),
  fingerprint: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  proxyPort: z.int().min(1).max(65535).optional(),
});

/**
 * Why the remote side of the API could not come up, so the daemon went on with the loopback only
 * (the safe side): `no_interface` (`api.vpn_interface` names none that exists, or `auto` found no VPN
 * interface), `bind_failed` (the address or the port could not be taken), `tls_failed` (the
 * certificate could not be made, read or written) and `no_public_url` (`proxy` without
 * `api.proxy.public_url`, which the configuration also refuses).
 */
export const API_REMOTE_DEGRADED_REASONS = [
  'no_interface',
  'bind_failed',
  'tls_failed',
  'no_public_url',
] as const;
export const ApiRemoteDegradedReasonSchema = z.enum(API_REMOTE_DEGRADED_REASONS);
export type ApiRemoteDegradedReason = z.infer<typeof ApiRemoteDegradedReasonSchema>;

/** `api.remote.degraded`: the remote side did not start; the API is on the loopback only. */
export const ApiRemoteDegradedPayloadSchema = z.strictObject({
  mode: ApiRemoteEventModeSchema,
  reason: ApiRemoteDegradedReasonSchema,
});

/** Why the daemon made a certificate: the first start, or the old one ran out of time or was unreadable. */
export const API_TLS_GENERATED_REASONS = ['first', 'expired', 'unreadable'] as const;
export type ApiTlsGeneratedReason = (typeof API_TLS_GENERATED_REASONS)[number];

/**
 * `api.tls.generated`: a new self-signed certificate was made and stored in the data folder. Its
 * fingerprint changed, so a device that pinned the old one must be paired again.
 */
export const ApiTlsGeneratedPayloadSchema = z.strictObject({
  reason: z.enum(API_TLS_GENERATED_REASONS),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  /** When the certificate stops being valid (milliseconds since the epoch). */
  notAfter: z.int().min(0),
});

/** `api.pair.issued`: `ot pair` asked for a code. Another one replaces it. */
export const ApiPairIssuedPayloadSchema = z.strictObject({
  ttlMs: z.int().min(1),
});

/** `api.pair.completed`: a code was traded for a token of a new device. `devices` counts them after it. */
export const ApiPairCompletedPayloadSchema = z.strictObject({
  deviceId: z.string().min(1).max(64),
  devices: z.int().min(1),
});

/**
 * Why a pairing was refused. `wrong_code`: no code is open or the digits do not match. `expired`
 * and `used`: the code that was open ran out of time or was already traded. `too_many_attempts`:
 * the code was tried wrong `api.pair.max_attempts` times, so it was burned (the next try, even with
 * the right digits, finds no code). `devices_full`: `api.pair.max_devices` devices are paired.
 */
export const API_PAIR_REJECT_REASONS = [
  'wrong_code',
  'expired',
  'used',
  'too_many_attempts',
  'devices_full',
] as const;
export const ApiPairRejectReasonSchema = z.enum(API_PAIR_REJECT_REASONS);
export type ApiPairRejectReason = z.infer<typeof ApiPairRejectReasonSchema>;

/**
 * `api.pair.rejected`: told at most once per reason in a window of the daemon (the same rule as
 * `api.client_rejected`); `suppressed` is how many of the same reason came in between and were not
 * told. Never the code that was sent.
 */
export const ApiPairRejectedPayloadSchema = z.strictObject({
  reason: ApiPairRejectReasonSchema,
  suppressed: z.int().min(0),
});

/**
 * Which pairing was throttled (P21c, A5, N439): `device` (`POST /v1/pair/redeem`), `web` (`POST
 * /v1/web/session`) or `extension` (`POST /v1/extension/pair`). The three share one window.
 */
export const API_PAIR_THROTTLE_SURFACES = ['device', 'web', 'extension'] as const;
export const ApiPairThrottleSurfaceSchema = z.enum(API_PAIR_THROTTLE_SURFACES);
export type ApiPairThrottleSurface = z.infer<typeof ApiPairThrottleSurfaceSchema>;

/**
 * `api.pair.throttled` (P21c, A5, N439): a try to redeem a code was refused with 429 because too
 * many redeems failed in the last `api.pair.throttle_window`. Told at most once per window (the
 * same rule as `api.pair.rejected`); `suppressed` is how many refusals came in between and were not
 * told. `retryAfterMs` is the wait the answer gave in `Retry-After`. Never the code that was sent.
 */
export const ApiPairThrottledPayloadSchema = z.strictObject({
  surface: ApiPairThrottleSurfaceSchema,
  retryAfterMs: z.int().min(0),
  suppressed: z.int().min(0),
});

/**
 * `api.device.revoked`: the token of a device stopped working, and what it had open was closed.
 * `reason` is left out when the owner revoked it, and is `idle` when the daemon removed a device
 * whose token was not used for `api.remote_device_idle_expiry` (P21c, A7, N439).
 */
export const ApiDeviceRevokedPayloadSchema = z.strictObject({
  deviceId: z.string().min(1).max(64),
  devices: z.int().min(0),
  reason: z.enum(['idle']).optional(),
});
