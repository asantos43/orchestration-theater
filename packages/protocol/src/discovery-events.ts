// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import {
  DiscoveryOwnerBaseSchema,
  DiscoveryUnavailableReasonSchema,
} from './api/tailnet-discovery.js';

/**
 * Payloads of the events of the autodiscovery on the tailnet (Phase 12, P19; docs/32, N381).
 * Registered in `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; strict objects.
 * [proposta] The names and the fields. Never the login name of a Tailscale user (personal data): the
 * host name of the node and the tailnet address are what a person needs to tell the daemons apart.
 */

/** `discovery.found`: a node answered the probe and its daemon was not on the list yet. */
export const DiscoveryFoundPayloadSchema = z.strictObject({
  daemonId: z.string().min(1).max(64),
  host: z.string().min(1).max(256),
  address: z.string().min(1).max(64),
  port: z.int().min(1).max(65535),
  version: z.string().min(1).max(64),
  owner: DiscoveryOwnerBaseSchema,
});

/**
 * Why a daemon left the list: its node went offline (`offline`), left the tailnet or stopped
 * matching `discovery.owner` and `discovery.tags` (`removed`), or the node is online and stopped
 * answering the probe (`unreachable`), or the local Tailscale could not be read (`unavailable`).
 */
export const DISCOVERY_LOST_REASONS = ['offline', 'removed', 'unreachable', 'unavailable'] as const;
export const DiscoveryLostReasonSchema = z.enum(DISCOVERY_LOST_REASONS);
export type DiscoveryLostReason = z.infer<typeof DiscoveryLostReasonSchema>;

/** `discovery.lost`: a daemon that was on the list is not any more. */
export const DiscoveryLostPayloadSchema = z.strictObject({
  daemonId: z.string().min(1).max(64),
  host: z.string().min(1).max(256),
  reason: DiscoveryLostReasonSchema,
});

/**
 * Why an answer to the probe was not taken: `fingerprint_mismatch` (the body says one certificate and
 * the TLS handshake presented another) or `bad_beacon` (the body is not what the probe answers).
 * Told once per node and reason, until the node answers well.
 */
export const DISCOVERY_REJECTED_REASONS = ['fingerprint_mismatch', 'bad_beacon'] as const;
export const DiscoveryRejectedReasonSchema = z.enum(DISCOVERY_REJECTED_REASONS);
export type DiscoveryRejectedReason = z.infer<typeof DiscoveryRejectedReasonSchema>;

/** `discovery.rejected`: a node answered the probe with something the daemon did not take. */
export const DiscoveryRejectedPayloadSchema = z.strictObject({
  host: z.string().min(1).max(256),
  reason: DiscoveryRejectedReasonSchema,
});

/**
 * `discovery.unavailable`: the local Tailscale could not be read, so the list is empty. Told once per
 * episode (not at each scan); `discovery.available` says it is back.
 */
export const DiscoveryUnavailablePayloadSchema = z.strictObject({
  reason: DiscoveryUnavailableReasonSchema,
});

/** `discovery.available`: the scan read the Tailscale again after `discovery.unavailable`. `nodes` is how many it probed. */
export const DiscoveryAvailablePayloadSchema = z.strictObject({
  nodes: z.int().min(0),
});
