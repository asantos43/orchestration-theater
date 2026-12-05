// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { defineRoute, defineRoutes } from './route.js';

/**
 * Autodiscovery of the daemons on the tailnet (Phase 12, P19; docs/32, N381). The daemon asks the
 * local Tailscale which nodes are on the network, probes the online ones for an OTheater daemon and
 * lists what it found. Finding is not trusting: a daemon that was found still has to be paired
 * (`ot pair`, N168) before a client keeps it in `client.daemons`. [proposta] The names and the fields.
 * No payload carries the login name of a Tailscale user: it is personal data and stays inside the
 * daemon, which uses it only to compare users by id.
 */

/** Why the daemon lists a node: it is of the same Tailscale user, it carries a tag asked for, or `owner: any`. */
export const DISCOVERY_OWNER_BASES = ['same_user', 'tag', 'any'] as const;
export const DiscoveryOwnerBaseSchema = z.enum(DISCOVERY_OWNER_BASES);
export type DiscoveryOwnerBase = z.infer<typeof DiscoveryOwnerBaseSchema>;

/** Why the local Tailscale could not be read. */
export const DISCOVERY_UNAVAILABLE_REASONS = [
  'no_socket',
  'refused',
  'timeout',
  'bad_response',
  'not_running',
] as const;
export const DiscoveryUnavailableReasonSchema = z.enum(DISCOVERY_UNAVAILABLE_REASONS);
export type DiscoveryUnavailableReason = z.infer<typeof DiscoveryUnavailableReasonSchema>;

/** The SHA-256 of a certificate: lower-case hex, no colons (what a device pins). */
export const DiscoveryFingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/);

/** What `GET /v1/discovery/beacon` answers: who is there, at which version, and the certificate it presents. */
export const DiscoveryBeaconSchema = z.strictObject({
  daemonId: z.string().min(1).max(64),
  version: z.string().min(1).max(64),
  fingerprint: DiscoveryFingerprintSchema,
});
export type DiscoveryBeacon = z.infer<typeof DiscoveryBeaconSchema>;

/** One daemon found on the tailnet. Never the login name of its user. */
export const DiscoveredDaemonSchema = z.strictObject({
  daemonId: z.string().min(1).max(64),
  version: z.string().min(1).max(64),
  /** The Tailscale host name of the node. */
  host: z.string().min(1).max(256),
  /** The tailnet address the daemon answered on. */
  address: z.string().min(1).max(64),
  port: z.int().min(1).max(65535),
  fingerprint: DiscoveryFingerprintSchema,
  owner: DiscoveryOwnerBaseSchema,
  /** When it was first seen answering (milliseconds since the epoch). */
  foundAt: z.int().min(0),
  /** The last scan that saw it answer. */
  seenAt: z.int().min(0),
});
export type DiscoveredDaemon = z.infer<typeof DiscoveredDaemonSchema>;

/**
 * What `GET /v1/discovery` answers. `state`: `off` (`discovery.mode: off`), `pending` (no scan ended yet), `ok` (the last scan read
 * the Tailscale) or `unavailable` (it could not; `reason` says why and `daemons` is empty). `nodes` is
 * how many nodes the last scan probed.
 */
export const DiscoveryStateSchema = z.strictObject({
  mode: z.enum(['off', 'tailnet']),
  state: z.enum(['off', 'pending', 'ok', 'unavailable']),
  reason: DiscoveryUnavailableReasonSchema.nullable(),
  lastScanAt: z.int().min(0).nullable(),
  nodes: z.int().min(0),
  daemons: z.array(DiscoveredDaemonSchema),
});
export type DiscoveryState = z.infer<typeof DiscoveryStateSchema>;

export const getDiscovery = defineRoute({
  id: 'getDiscovery',
  scope: 'owner',
  method: 'GET',
  path: '/v1/discovery',
  summary: 'The daemons the last scan found on the tailnet (discovery.mode: tailnet)',
  response: DiscoveryStateSchema,
  errors: ['not_found'],
});

/**
 * The probe: a light route a daemon answers to another one. [proposta] It is its own path (the
 * architecture names `GET /v1/discovery` for it): the list above needs the token, the probe cannot.
 * It is public only on the VPN channel and only while `discovery.beacon` allows it; it says nothing
 * a client could not read from the certificate except the id and the version.
 */
export const getDiscoveryBeacon = defineRoute({
  id: 'getDiscoveryBeacon',
  scope: 'use', // [proposta] needs no token, so no device is ever checked on it
  method: 'GET',
  path: '/v1/discovery/beacon',
  summary:
    'The probe of the autodiscovery: daemon id, version and fingerprint (no token on the VPN)',
  response: DiscoveryBeaconSchema,
  errors: ['not_found'],
});

export const DISCOVERY_ROUTES = defineRoutes(getDiscovery, getDiscoveryBeacon);
