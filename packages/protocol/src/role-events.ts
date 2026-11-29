// SPDX-License-Identifier: MPL-2.0
import { ROLE_ORIGINS, ROLE_REJECTION_REASONS } from '@otheater/core';
import { z } from 'zod';

/**
 * Payloads of the events of the role registry (Phase 11c, P2, D3). Registered in
 * `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; strict objects. [proposta] The names
 * and the fields.
 *
 * The 7 official roles are in the registry from the start and write nothing: an event is the fact
 * that a role from outside came in or was refused. The text of a contract (prompt, tools) is not
 * in them: they carry the name, the origin and the reason.
 */

const roleName = z.string().min(1).max(160);

/** `role.registered`: a role of a bundle, of a package of workflows or of the user entered. */
export const RoleRegisteredPayloadSchema = z.strictObject({
  /** The name in the registry (it differs from `requested` after a `prefix` collision). */
  id: roleName,
  /** The name the contract asked for. */
  requested: roleName,
  origin: z.enum(ROLE_ORIGINS),
  /** One of the 7 official roles, or `null`. */
  extends: z.string().min(1).max(64).nullable(),
});
export type RoleRegisteredPayload = z.infer<typeof RoleRegisteredPayloadSchema>;

/** `role.rejected`: a role was not registered; `reason` says why (see `ROLE_REJECTION_REASONS`). */
export const RoleRejectedPayloadSchema = z.strictObject({
  /** The name the contract asked for; `null` when the contract has none that can be read. */
  id: roleName.nullable(),
  origin: z.enum(ROLE_ORIGINS),
  reason: z.enum(ROLE_REJECTION_REASONS),
  /** What the registry said, cut. */
  message: z.string().min(1).max(512),
});
export type RoleRejectedPayload = z.infer<typeof RoleRejectedPayloadSchema>;
