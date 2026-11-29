// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { isKnownRole, knownRoleIds } from './active.js';

/**
 * The zod schemas that check a role id against the role registry (Phase 11c, P2, D3). They take
 * the place of `z.enum(ROLE_IDS)`. Each call returns a NEW schema, as `z.enum(...)` did at each
 * use, so the JSON Schema of a route or of a manifest does not fold two uses into one `$ref`.
 * The result type is `string` ({@link import('../registries/roles.js').RoleId}).
 */

const DESCRIPTION =
  'A role of the role registry: one of the 7 official roles, or <bundle>/<role> or user/<role>.';

function unknownRole(input: unknown): string {
  const known = knownRoleIds();
  const shown = known.length > 12 ? `${known.slice(0, 12).join(', ')}, ...` : known.join(', ');
  return `unknown role ${JSON.stringify(input)}; the registry has: ${shown}`;
}

/** Any role of the registry, the Director included. */
export function roleIdSchema(): z.ZodString {
  return z
    .string()
    .describe(DESCRIPTION)
    .refine(isKnownRole, { error: (issue) => unknownRole(issue.input) });
}

/** A role that runs as an Executor: any role of the registry except the Director. */
export function executorRoleIdSchema(): z.ZodString {
  return z
    .string()
    .describe(`${DESCRIPTION} The Director is not one: it does not run as an Executor.`)
    .refine((id) => id !== 'director' && isKnownRole(id), {
      error: (issue) =>
        issue.input === 'director'
          ? 'the Director does not run as an Executor'
          : unknownRole(issue.input),
    });
}
