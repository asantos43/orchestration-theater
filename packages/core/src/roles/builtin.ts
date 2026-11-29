// SPDX-License-Identifier: MPL-2.0
import { OFFICIAL_ROLES } from '../registries/roles.js';
import { OFFICIAL_TOOLS, TOOL_EFFECT_CLASSES } from '../registries/tools.js';
import type { RegisteredRole, RoleMaxEffect } from './contract.js';

/**
 * The highest effect among the tools of the official registry that name the role [proposta]. It
 * is what the role can already do, so describing it as the ceiling takes nothing from it; P3 is
 * the one that enforces the ceiling.
 */
export function maxEffectOf(role: string): RoleMaxEffect {
  let highest = 0;
  for (const tool of OFFICIAL_TOOLS) {
    if (tool.roles.includes(role)) {
      highest = Math.max(highest, TOOL_EFFECT_CLASSES.indexOf(tool.effect));
    }
  }
  return TOOL_EFFECT_CLASSES[highest] ?? 'read';
}

/** `author` becomes `Author`: the display name of an official role. */
function displayName(id: string): string {
  return id.charAt(0).toUpperCase() + id.slice(1);
}

/** The 7 official roles as `builtin` entries of the role registry (protected). */
export function officialRoleEntries(): readonly RegisteredRole[] {
  return OFFICIAL_ROLES.map((role) => ({
    id: role.id,
    name: displayName(role.id),
    summary: role.summary,
    origin: 'builtin',
    owner: null,
    extends: null,
    prompt: `prompts/${role.id}.md`,
    tools: [],
    plugins: [],
    executors: [],
    max_effect: maxEffectOf(role.id),
    specialties: [],
  }));
}
