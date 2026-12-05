// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { defineRoute, defineRoutes } from './route.js';

/**
 * Pairing of a device (Phase 12, P18a; docs/32, N398). `ot pair` asks the daemon, with the owner
 * token, for a code of six digits (`POST /v1/pair/codes`); the person types it on the device, which
 * trades it for a token of its own (`POST /v1/pair/redeem`, no `Authorization`: the code in the body
 * is the credential, over the TLS the device pinned). The token of a device is shown once and kept by
 * the daemon only as a hash. The owner lists the devices (`GET /v1/devices`) and revokes one
 * (`DELETE /v1/devices/:id`). [proposta] The names, the fields and the lengths. The routes that make
 * a code and list or revoke devices answer only to the owner token (or the web session on the
 * loopback), never to the token of a device: a device that is lost must not enroll others.
 */

/** The longest name of a device, in UTF-16 units. */
export const DEVICE_NAME_MAX = 64;

/** The six digits of a pairing code. */
export const PairCodeDigitsSchema = z.string().regex(/^\d{6}$/);

/**
 * What `POST /v1/pair/codes` answers. `url` is the address a device calls (`https://<vpn
 * address>:<port>` or the `api.proxy.public_url`), `fingerprint` the SHA-256 of the certificate the
 * device pins (lower-case hex, no colons; `null` for `proxy`, whose certificate is the proxy's).
 */
export const PairCodeSchema = z.strictObject({
  code: PairCodeDigitsSchema,
  /** Milliseconds the code is good for, from the answer (`api.pair.ttl`). */
  expiresInMs: z.int().min(1),
  mode: z.enum(['vpn', 'proxy']),
  url: z.string().min(1).max(512),
  fingerprint: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  daemonId: z.string().min(1).max(64),
});
export type PairCode = z.infer<typeof PairCodeSchema>;

export const createPairCode = defineRoute({
  id: 'createPairCode',
  scope: 'owner',
  method: 'POST',
  path: '/v1/pair/codes',
  summary: 'Code of six digits to pair a device (owner token only; a new one replaces the last)',
  response: PairCodeSchema,
  errors: ['not_found'],
});

/** The name a person gives the device, to tell the devices apart in the list. */
export const DeviceNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(DEVICE_NAME_MAX)
  // eslint-disable-next-line no-control-regex -- the point is to refuse control characters
  .regex(/^[^\u0000-\u001f\u007f]+$/);

/**
 * What the pairing routes take as a name before it is cleaned (P21c, A9, N439): any text up to four
 * times the length of a name, which `cleanPairName` then makes a `DeviceNameSchema`. The body is
 * loose on purpose: a name with an escape sequence is cleaned, not refused, so the code is not
 * spent on a name nobody can type.
 */
export const RawDeviceNameSchema = z
  .string()
  .min(1)
  .max(DEVICE_NAME_MAX * 4);

/** The body of `POST /v1/pair/redeem`. */
export const PairRedeemRequestSchema = z.strictObject({
  code: PairCodeDigitsSchema,
  name: RawDeviceNameSchema,
});
export type PairRedeemRequest = z.infer<typeof PairRedeemRequestSchema>;

/** What `POST /v1/pair/redeem` answers. `token` is shown once. */
export const PairRedeemedSchema = z.strictObject({
  deviceId: z.string().min(1).max(64),
  token: z.string().min(16).max(256),
  daemonId: z.string().min(1).max(64),
});
export type PairRedeemed = z.infer<typeof PairRedeemedSchema>;

/**
 * The route that needs no `Authorization`: the code in the body is the credential. A wrong, expired,
 * used or burned code is `unauthorized` (`details.reason` says which of the three kinds); a full list
 * of devices is `conflict`.
 */
export const redeemPairCode = defineRoute({
  id: 'redeemPairCode',
  scope: 'use', // [proposta] needs no token, so no device is ever checked on it
  method: 'POST',
  path: '/v1/pair/redeem',
  summary: 'Trade the code of six digits for the token of a device; needs no token',
  body: PairRedeemRequestSchema,
  response: PairRedeemedSchema,
  errors: ['conflict', 'not_found', 'rate_limited'],
});

/** One paired device. Never the token, nor its hash. */
export const DeviceSchema = z.strictObject({
  id: z.string().min(1).max(64),
  name: DeviceNameSchema,
  /** When it was paired (milliseconds since the epoch). */
  createdAt: z.int().min(0),
  /** The last request it made, or `null` if it made none yet (kept in memory, saved with the list). */
  lastSeenAt: z.int().min(0).nullable(),
});
export type Device = z.infer<typeof DeviceSchema>;

export const DeviceListSchema = z.strictObject({ devices: z.array(DeviceSchema) });
export type DeviceList = z.infer<typeof DeviceListSchema>;

export const listDevices = defineRoute({
  id: 'listDevices',
  scope: 'owner',
  method: 'GET',
  path: '/v1/devices',
  summary: 'The paired devices (owner token only)',
  response: DeviceListSchema,
  errors: ['not_found'],
});

export const DeviceRevokedSchema = z.strictObject({ revoked: z.literal(true) });
export type DeviceRevoked = z.infer<typeof DeviceRevokedSchema>;

export const revokeDevice = defineRoute({
  id: 'revokeDevice',
  scope: 'owner',
  method: 'DELETE',
  path: '/v1/devices/:id',
  summary: 'Revoke a device: its token stops working and its streams and sockets close',
  params: z.strictObject({ id: z.string().min(1).max(64) }),
  response: DeviceRevokedSchema,
  errors: ['not_found'],
});

export const PAIRING_ROUTES = defineRoutes(
  createPairCode,
  redeemPairCode,
  listDevices,
  revokeDevice,
);

// An escape sequence of a terminal: CSI (`ESC [ ... final`), OSC (`ESC ] ... BEL` or `ESC \`), the
// other two-character escapes, and the single-character C1 forms of CSI and OSC.
const ESCAPE_SEQUENCES =
  // eslint-disable-next-line no-control-regex -- the point is to find control characters
  /(?:\u001b\[[0-?]*[ -/]*[@-~])|(?:\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\|$))|(?:\u009b[0-?]*[ -/]*[@-~])|(?:\u009d[^\u0007\u009c]*(?:\u0007|\u009c|$))|(?:\u001b[@-Z\\-_])/g;

// The controls of C0, DEL and C1; the marks that reorder text (bidi) or hide it (zero width, the
// line and paragraph separators, the byte order mark).
const UNSAFE_CHARACTERS =
  // eslint-disable-next-line no-control-regex -- the point is to find control characters
  /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

/**
 * Cleans the name a client sends when it pairs, in ONE place for the three pairings (device,
 * extension and, if it ever takes a name, the web; P21c, A9, N439): the name goes to an event, a
 * log and a screen, so an escape sequence of a terminal, a control character or a mark that
 * reorders the text must not reach any of them. Strips the escape sequences, then the control,
 * bidi and zero-width characters, trims, folds the runs of spaces and cuts to `DEVICE_NAME_MAX`
 * without splitting a surrogate pair. Returns `undefined` when nothing is left, so the caller
 * answers `invalid_input` before it spends the code. [proposta] The set of characters.
 */
export function cleanPairName(raw: string): string | undefined {
  const cleaned = raw
    .normalize('NFC')
    .replace(ESCAPE_SEQUENCES, '')
    .replace(/[\t\n\r\v\f\u2028\u2029]+/g, ' ')
    .replace(UNSAFE_CHARACTERS, '')
    .replace(/\s+/g, ' ')
    .trim();
  let cut = cleaned.slice(0, DEVICE_NAME_MAX);
  // A cut in the middle of a surrogate pair leaves a lone high surrogate: drop it.
  if (cut.length < cleaned.length && /[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  cut = cut.trim();
  return cut.length === 0 ? undefined : cut;
}
