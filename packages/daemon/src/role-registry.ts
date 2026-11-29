// SPDX-License-Identifier: MPL-2.0
import {
  clearActiveRoleRegistry,
  DEFAULT_ROLE_UNKNOWN_IN_CONFIG_MODE,
  InvalidInput,
  ROLE_NAME_PATTERN,
  RoleRegistry,
  setActiveRoleRegistry,
  USER_ROLE_OWNER,
  type RoleCheckOptions,
  type RoleCollisionMode,
  type RoleDefaultMaxEffect,
  type RoleRegistration,
  type RoleSource,
  type RoleUnknownInConfigMode,
} from '@otheater/core';
import type { Logger } from './logger.js';
import { situationText, type SituationSink } from './situations.js';

/**
 * The role registry of the daemon at run time (Phase 11c, P2, D3). The daemon makes one at
 * start-up, installs it as the registry the schemas check role ids against (the API, the
 * configuration, the plugin manifest, the `agent` step) and takes it out when it stops. The 7
 * official roles are in it from the start; the others come through {@link registerRole}.
 */

/**
 * Installs the registry (a new one, unless the caller gives its own). Called before the
 * configuration is read, so that a `roles.<role>` of a role that is not registered is refused like
 * a typo. The collision mode starts as `reject`; {@link applyRoleCollisionMode} sets the
 * configured one.
 */
export function installRoleRegistry(registry: RoleRegistry = new RoleRegistry()): RoleRegistry {
  setActiveRoleRegistry(registry);
  return registry;
}

/** Takes the registry out of the process (the daemon stopped); only if it is still the active one. */
export function uninstallRoleRegistry(registry: RoleRegistry): void {
  clearActiveRoleRegistry(registry);
}

/** `roles.bundle.on_collision` of the configuration. */
export function applyRoleCollisionMode(
  registry: RoleRegistry,
  config: {
    readonly roles: { readonly bundle?: { readonly on_collision: RoleCollisionMode } | undefined };
  },
): void {
  registry.setCollisionMode(config.roles.bundle?.on_collision ?? 'reject');
}

/** What the daemon reads of `roles` to set the registry and to register the roles of the user. */
export interface RolesSettingsView {
  readonly bundle?:
    | {
        readonly on_collision: RoleCollisionMode;
        readonly default_max_effect: RoleDefaultMaxEffect;
      }
    | undefined;
  readonly unknown_in_config?: RoleUnknownInConfigMode | undefined;
  readonly custom?: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined;
}

/**
 * `roles.bundle.on_collision` and `roles.bundle.default_max_effect` (P3) of the configuration, set
 * in the registry. The ceiling holds for the roles registered after it (a reload of the
 * configuration sets it again, and the roles already in keep theirs).
 */
export function applyRoleSettings(
  registry: RoleRegistry,
  config: { readonly roles: RolesSettingsView },
): void {
  applyRoleCollisionMode(registry, {
    roles: config.roles.bundle === undefined ? {} : { bundle: config.roles.bundle },
  });
  registry.setDefaultMaxEffect(config.roles.bundle?.default_max_effect ?? 'read');
}

/**
 * Registers the roles of `roles.custom` (P3, N337) as `user/<name>`, with the origin `user`. A
 * contract that does not fit is rejected like any other (`role.rejected`) and the rest go on.
 * Returns the names registered.
 */
export function registerCustomRoles(
  deps: RegisterRoleDeps,
  roles: Pick<RolesSettingsView, 'custom'>,
): readonly string[] {
  const registered: string[] = [];
  for (const [name, contract] of Object.entries(roles.custom ?? {})) {
    const result = registerRole(
      deps,
      { ...contract, id: name },
      { origin: 'user', owner: USER_ROLE_OWNER },
    );
    if (result.ok) registered.push(result.role.id);
  }
  return registered;
}

/**
 * `roles.unknown_in_config` (P3) [proposta]: a `roles.<bundle>/<role>` of a role that is not in the
 * registry (its bundle left, or it was never installed). `warn` (default) ignores the key and
 * records `role.config_unknown`; `reject` records it and stops the start-up. A key that is not a
 * qualified name was already refused by the schema.
 */
export function checkRolesInConfig(
  deps: RegisterRoleDeps,
  roles: Pick<RolesSettingsView, 'unknown_in_config'> & Readonly<Record<string, unknown>>,
): void {
  const mode = roles.unknown_in_config ?? DEFAULT_ROLE_UNKNOWN_IN_CONFIG_MODE;
  const unknown = Object.keys(roles).filter(
    (key) => key.includes('/') && ROLE_NAME_PATTERN.test(key) && !deps.registry.has(key),
  );
  for (const role of unknown) {
    deps.logger?.warn({ role, mode }, 'roles.<role> of a role that is not registered');
    deps.situations?.record('role.config_unknown', { role, mode });
  }
  if (mode === 'reject' && unknown.length > 0) {
    throw new InvalidInput(
      `roles.${unknown.join(', roles.')}: no such role (roles.unknown_in_config is reject)`,
    );
  }
}

export interface RegisterRoleDeps {
  readonly registry: RoleRegistry;
  readonly situations?: SituationSink | undefined;
  readonly logger?: Logger | undefined;
}

/**
 * Validates a contract, registers it and records `role.registered` or `role.rejected` (the rule
 * "situations become events"; the log line goes with it). A rejection never throws.
 */
export function registerRole(
  deps: RegisterRoleDeps,
  input: unknown,
  source: RoleSource,
  options: RoleCheckOptions = {},
): RoleRegistration {
  const result = deps.registry.register(input, source, options);
  if (result.ok) {
    deps.logger?.info(
      { role: result.role.id, origin: source.origin, owner: source.owner },
      'a role was registered',
    );
    deps.situations?.record('role.registered', {
      id: result.role.id,
      requested: result.requested,
      origin: source.origin,
      extends: result.role.extends,
    });
  } else {
    deps.logger?.warn(
      { role: result.id, origin: source.origin, reason: result.reason },
      'a role was rejected',
    );
    deps.situations?.record('role.rejected', {
      id: result.id,
      origin: source.origin,
      reason: result.reason,
      message: situationText(result.message, 512) ?? result.reason,
    });
  }
  return result;
}
