// SPDX-License-Identifier: MPL-2.0
import { isOfficialRoleId, type OfficialRoleId } from '../registries/roles.js';
import {
  TOOL_EFFECT_CLASSES,
  type ToolDefinition,
  type ToolEffectClass,
} from '../registries/tools.js';
import { activeRoleRegistry } from './active.js';
import { maxEffectOf } from './builtin.js';
import type { RegisteredRole, RoleLookup, RoleMaxEffect, RoleOrigin } from './contract.js';

/**
 * What a role DOES, from its registry entry (Phase 11c, P3, D3): the part that the registry of P2
 * only described. The rules [proposta, except where the plan fixes them]:
 *
 * - a role with `extends` inherits the Executor preset, the requirements, the policy and the
 *   tools of its parent, and can only restrict: its ceiling is the lower of the parent's and the
 *   declared one;
 * - a role without `extends` gets the common read tools plus the tools it declares; its ceiling
 *   is the declared `max_effect`, or `roles.bundle.default_max_effect`;
 * - a call of a tool whose effect is above the ceiling of the role is refused (`role.effect_denied`)
 *   and, in the mode `ask_producer` of `roles.bundle.escalation`, goes to the Producer
 *   (`role.escalation_requested`).
 */

/** `roles.bundle.default_max_effect`: the ceiling of a role that declares none and has no parent. */
export const ROLE_DEFAULT_MAX_EFFECTS = [
  'read',
  'local_write',
] as const satisfies readonly RoleMaxEffect[];
export type RoleDefaultMaxEffect = (typeof ROLE_DEFAULT_MAX_EFFECTS)[number];
export const DEFAULT_ROLE_MAX_EFFECT: RoleDefaultMaxEffect = 'read';

/** `roles.bundle.escalation`: what a call above the ceiling does [proposta, modes; N299]. */
export const ROLE_ESCALATION_MODES = ['ask_producer', 'deny'] as const;
export type RoleEscalationMode = (typeof ROLE_ESCALATION_MODES)[number];
export const DEFAULT_ROLE_ESCALATION_MODE: RoleEscalationMode = 'ask_producer';

/**
 * `roles.plugin_ceiling` (P17c) [proposta, modes; owner 2026-11-29]: who the ceiling (`max_effect`)
 * of the role also holds back in the tools of a plugin. `bundle` (default): only the roles that do
 * not come with the framework; `all`: the official roles too, by `roleBehaviorOf(...).ceiling`;
 * `off`: nobody (as before P17c).
 */
export const ROLE_PLUGIN_CEILING_MODES = ['bundle', 'all', 'off'] as const;
export type RolePluginCeilingMode = (typeof ROLE_PLUGIN_CEILING_MODES)[number];
export const DEFAULT_ROLE_PLUGIN_CEILING_MODE: RolePluginCeilingMode = 'bundle';

/** `roles.unknown_in_config`: what a `roles.<role>` of a role that no longer exists does. */
export const ROLE_UNKNOWN_IN_CONFIG_MODES = ['warn', 'reject'] as const;
export type RoleUnknownInConfigMode = (typeof ROLE_UNKNOWN_IN_CONFIG_MODES)[number];
export const DEFAULT_ROLE_UNKNOWN_IN_CONFIG_MODE: RoleUnknownInConfigMode = 'warn';

/** The position of an effect class in the order `read` < `local_write` < `network` < `external_write`. */
export function effectRank(effect: ToolEffectClass): number {
  return TOOL_EFFECT_CLASSES.indexOf(effect);
}

/** Whether a tool of `effect` fits under `ceiling`. */
export function effectFits(effect: ToolEffectClass, ceiling: RoleMaxEffect): boolean {
  return effectRank(effect) <= effectRank(ceiling);
}

/** The lower of two ceilings. */
export function lowerEffect(a: RoleMaxEffect, b: RoleMaxEffect): RoleMaxEffect {
  return effectRank(a) <= effectRank(b) ? a : b;
}

/** The resolved behavior of a role. */
export interface RoleBehavior {
  readonly id: string;
  readonly origin: RoleOrigin;
  /**
   * The official role the policy, the Executor preset and the requirements come from: the role
   * itself when it is official, its `extends` when it has one, `null` for a new role.
   */
  readonly base: OfficialRoleId | null;
  /** The ceiling of the effect of its tools. */
  readonly ceiling: RoleMaxEffect;
  /** The tools it declares (an official role: none, the registry of tools says them). */
  readonly declaredTools: readonly string[];
  /** The role a request above the ceiling goes to; `undefined`: the Producer. */
  readonly escalatesTo?: string | undefined;
}

function behaviorOfEntry(entry: RegisteredRole): RoleBehavior {
  let base: OfficialRoleId | null = null;
  if (entry.origin === 'builtin') {
    base = isOfficialRoleId(entry.id) ? entry.id : null;
  } else if (entry.extends !== null && isOfficialRoleId(entry.extends)) {
    base = entry.extends;
  }
  return {
    id: entry.id,
    origin: entry.origin,
    base,
    ceiling: entry.max_effect,
    declaredTools: entry.tools,
    escalatesTo: entry.escalates_to,
  };
}

/**
 * The behavior of `role`. Without a registry (the client, a tool) only the 7 official roles are
 * known, with the ceiling of their tools. `undefined`: the registry does not have the role.
 */
export function roleBehaviorOf(
  role: string,
  registry: Pick<RoleLookup, 'get'> | null = activeRoleRegistry(),
): RoleBehavior | undefined {
  const entry = registry?.get(role);
  if (entry !== undefined) return behaviorOfEntry(entry);
  if (registry === null && isOfficialRoleId(role)) {
    return {
      id: role,
      origin: 'builtin',
      base: role,
      ceiling: maxEffectOf(role),
      declaredTools: [],
    };
  }
  return undefined;
}

/**
 * The official role whose tables (preset, requirements, default policy) a role uses: itself for
 * an official role, the parent for a derived role, `undefined` for a new role.
 */
export function baseRoleOf(
  role: string,
  registry: Pick<RoleLookup, 'get'> | null = activeRoleRegistry(),
): OfficialRoleId | undefined {
  return roleBehaviorOf(role, registry)?.base ?? undefined;
}

/**
 * The roles of the registry that are not one of the 7 official ones, as the selection of Executors
 * wants them (`ExtraRole`): the parent whose preset and minimums they take (`null`: a new role) and
 * the Executors their contract declares.
 */
export function extraRolesOf(
  registry: Pick<RoleLookup, 'list'> | null = activeRoleRegistry(),
): readonly { id: string; base: OfficialRoleId | null; executors: readonly string[] }[] {
  if (registry === null) return [];
  return registry
    .list()
    .filter((entry) => entry.origin !== 'builtin')
    .map((entry) => ({
      id: entry.id,
      base: behaviorOfEntry(entry).base,
      executors: entry.executors,
    }));
}

const EXECUTOR_ROLES: readonly string[] = [
  'consultant',
  'author',
  'reviewer',
  'scriptwriter',
  'actor',
  'critic',
];

/** A tool every Executor role has: the common ones, which only read the framework's own state. */
export function isCommonTool(tool: Pick<ToolDefinition, 'roles' | 'effect'>): boolean {
  return tool.effect === 'read' && EXECUTOR_ROLES.every((role) => tool.roles.includes(role));
}

/**
 * Whether the framework server lists `tool` for `role`: the tools the registry names for the
 * role; for a derived role also the ones of its parent and the declared ones; for a new role the
 * common read tools and the declared ones. The ceiling is NOT applied here: a tool above it is
 * listed and refused at the call, so the refusal and the escalation can happen.
 */
export function toolVisibleToRole(
  tool: Pick<ToolDefinition, 'name' | 'roles' | 'effect'>,
  role: string,
  registry: Pick<RoleLookup, 'get'> | null = activeRoleRegistry(),
): boolean {
  if (tool.roles.includes(role)) return true;
  const entry = registry?.get(role);
  if (entry === undefined || entry.origin === 'builtin') return false;
  if (entry.tools.includes(tool.name)) return true;
  if (entry.extends !== null) return tool.roles.includes(entry.extends);
  return isCommonTool(tool);
}
