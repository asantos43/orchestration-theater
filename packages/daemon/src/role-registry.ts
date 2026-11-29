// SPDX-License-Identifier: MPL-2.0
import {
  clearActiveRoleRegistry,
  RoleRegistry,
  setActiveRoleRegistry,
  type RoleCollisionMode,
  type RoleRegistration,
  type RoleSource,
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
): RoleRegistration {
  const result = deps.registry.register(input, source);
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
