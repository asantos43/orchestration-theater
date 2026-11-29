// SPDX-License-Identifier: MPL-2.0
import { NotFound } from '../errors.js';
import type { PromptSource } from '../ports/prompt-source.js';
import { isOfficialRoleId } from '../registries/roles.js';
import { activeRoleRegistry } from '../roles/active.js';
import { baseRoleOf } from '../roles/behavior.js';

/**
 * The prompt of a role of the registry from a plain `PromptSource` (Phase 11c, P3) [proposta]: what
 * `rolePromptOf` gives when the source does not resolve layers, and for a new role that no layer of
 * the layered source (P4) has a prompt for:
 *
 * - an official role: its prompt, as before;
 * - a derived role (`extends`): the prompt of its parent, then what the contract says of the role;
 * - a new role: what the contract says of the role (name and summary).
 *
 * The result is never empty, so a session of a role of a bundle always has a role section.
 */
export async function registryRolePromptOf(
  source: Pick<PromptSource, 'get'>,
  role: string,
): Promise<string> {
  if (isOfficialRoleId(role)) return await source.get(role);
  const entry = activeRoleRegistry()?.get(role);
  const parts: string[] = [];
  const base = baseRoleOf(role);
  if (base !== undefined) {
    try {
      parts.push((await source.get(base)).trim());
    } catch (error) {
      if (!(error instanceof NotFound)) throw error;
    }
  }
  if (entry === undefined) {
    parts.push(`You act as the role ${role}.`);
  } else {
    parts.push(`You act as the role ${entry.name} (${entry.id}). ${entry.summary}`);
  }
  return parts.join('\n\n');
}
