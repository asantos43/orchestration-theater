// SPDX-License-Identifier: MPL-2.0
import { isOfficialRoleId, OFFICIAL_ROLE_IDS, ROLE_NAME_PATTERN } from '../registries/roles.js';
import type { RoleRegistry } from './registry.js';

/**
 * The role registry the schemas check against (Phase 11c, P2, D3). The schemas of the API, of the
 * configuration, of the plugin manifest and of the `agent` step of the workflows are values built
 * once, when the module loads, so they cannot hold the registry: they ask for it here, at each
 * parse.
 *
 * - The daemon installs its registry at start-up ({@link setActiveRoleRegistry}); from then on a
 *   role id is valid only if the registry has it.
 * - A process with no registry (the client, the TUI, a tool) cannot know the roles of a daemon, so
 *   it accepts the 7 official ids and any well-formed `<owner>/<role>` name [proposta]: the
 *   daemon is the one that checks a request, and a response comes from the daemon.
 *
 * One registry per process: a test that registers a role takes it out with
 * {@link clearActiveRoleRegistry} (or `unregister`).
 */
let active: RoleRegistry | null = null;

export function setActiveRoleRegistry(registry: RoleRegistry): void {
  active = registry;
}

/** Takes the registry out; with `only`, only when it is still that one (a stop never clears another's). */
export function clearActiveRoleRegistry(only?: RoleRegistry): void {
  if (only === undefined || active === only) active = null;
}

/** The installed registry; `null` in a process that has none. */
export function activeRoleRegistry(): RoleRegistry | null {
  return active;
}

/** Whether `id` is a valid role id in this process (see above). */
export function isKnownRole(id: string): boolean {
  if (active !== null) return active.has(id);
  return isOfficialRoleId(id) || (id.includes('/') && ROLE_NAME_PATTERN.test(id));
}

/** Every role id the process knows: the registry's, or the 7 official ones with no registry. */
export function knownRoleIds(): readonly string[] {
  return active === null ? OFFICIAL_ROLE_IDS : active.ids();
}
