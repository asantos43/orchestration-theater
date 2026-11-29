// SPDX-License-Identifier: MPL-2.0
import {
  ROLE_ESCALATION_MODES,
  ROLE_MAX_EFFECTS,
  ROLE_ORIGINS,
  ROLE_REJECTION_REASONS,
  ROLE_UNKNOWN_IN_CONFIG_MODES,
  TOOL_EFFECT_CLASSES,
} from '@otheater/core';
import { z } from 'zod';

/**
 * Payloads of the events of the role registry and of the behavior of the roles (Phase 11c, P2 and
 * P3, D3). Registered in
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

/** Where the call that the ceiling stopped happened; every field is optional (a chat has no play). */
const attemptFields = {
  playId: z.string().min(1).max(256).optional(),
  demandId: z.string().min(1).max(256).optional(),
  attemptId: z.string().min(1).max(256).optional(),
};

/** The call of a tool above the ceiling of the role: who, what, and how far above. */
const ceilingFields = {
  role: roleName,
  tool: z.string().min(1).max(128),
  effect: z.enum(TOOL_EFFECT_CLASSES),
  ceiling: z.enum(ROLE_MAX_EFFECTS),
  ...attemptFields,
};

/** Why a call above the ceiling was refused (`role.effect_denied`). */
export const ROLE_EFFECT_DENIED_REASONS = [
  /** `roles.bundle.escalation` is `deny`. */
  'above_ceiling',
  /** The Producer was asked and said no. */
  'escalation_denied',
  /** Nobody could be asked, or the question ended with no answer. */
  'escalation_unavailable',
] as const;

/** `role.effect_denied` (P3): a tool whose effect is above the `max_effect` of the role was refused. */
export const RoleEffectDeniedPayloadSchema = z.strictObject({
  ...ceilingFields,
  reason: z.enum(ROLE_EFFECT_DENIED_REASONS),
});
export type RoleEffectDeniedPayload = z.infer<typeof RoleEffectDeniedPayloadSchema>;

/** `role.escalation_requested` (P3): the call above the ceiling goes to the Producer. */
export const RoleEscalationRequestedPayloadSchema = z.strictObject({
  ...ceilingFields,
  /** The role the contract names in `escalates_to`; `null`: the Producer. */
  escalatesTo: roleName.nullable(),
  mode: z.enum(ROLE_ESCALATION_MODES),
});
export type RoleEscalationRequestedPayload = z.infer<typeof RoleEscalationRequestedPayloadSchema>;

/** How the question of an escalation ended. */
export const ROLE_ESCALATION_ANSWERS = ['approved', 'denied', 'unavailable', 'cancelled'] as const;

/** `role.escalation_answered` [proposta] (P3): what the Producer answered; `approved` runs the call once. */
export const RoleEscalationAnsweredPayloadSchema = z.strictObject({
  ...ceilingFields,
  answer: z.enum(ROLE_ESCALATION_ANSWERS),
});
export type RoleEscalationAnsweredPayload = z.infer<typeof RoleEscalationAnsweredPayloadSchema>;

/**
 * `role.config_unknown` [proposta] (P3): `roles.<role>` of the configuration names a role that is
 * not in the registry (a bundle that left); `mode` is `roles.unknown_in_config` and `reject`
 * stops the start-up after the event.
 */
export const RoleConfigUnknownPayloadSchema = z.strictObject({
  role: roleName,
  mode: z.enum(ROLE_UNKNOWN_IN_CONFIG_MODES),
});
export type RoleConfigUnknownPayload = z.infer<typeof RoleConfigUnknownPayloadSchema>;
