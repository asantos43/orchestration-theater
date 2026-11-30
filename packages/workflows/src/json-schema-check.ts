// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Checks a value against a JSON Schema (Phase 9b, P2: the `model` step). [proposta] It uses
 * `z.fromJSONSchema` of zod, which the package already has, so there is no second validator. What
 * zod does not take (an external `$ref`, a keyword it does not know how to turn into a check) is
 * refused when the schema is compiled, never silently skipped: a schema the step cannot enforce is
 * an error of the definition.
 */

/** The most problems one check reports, so an event and a prompt stay short. */
const MAX_PROBLEMS = 20;

export type CompiledJsonSchema =
  | { readonly ok: true; readonly check: (value: unknown) => readonly string[] }
  | { readonly ok: false; readonly error: string };

/** The path of a problem as the model reads it: `$`, `$.name`, `$.items.0`. */
function pathText(path: readonly PropertyKey[]): string {
  return path.length === 0 ? '$' : `$.${path.map((part) => String(part)).join('.')}`;
}

/**
 * Compiles a JSON Schema to a checker. `check` returns the problems found (empty: the value fits).
 * Never throws: a schema that cannot be compiled is `{ok: false, error}`.
 */
export function compileJsonSchema(schema: unknown): CompiledJsonSchema {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) {
    return { ok: false, error: 'a JSON Schema is an object' };
  }
  let compiled: z.ZodType;
  try {
    compiled = z.fromJSONSchema(schema as Parameters<typeof z.fromJSONSchema>[0]);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  return {
    ok: true,
    check(value) {
      const parsed = compiled.safeParse(value);
      if (parsed.success) return [];
      return parsed.error.issues
        .slice(0, MAX_PROBLEMS)
        .map((issue) => `${pathText(issue.path)}: ${issue.message}`);
    },
  };
}

/** The problems of a value against a schema, compiling it first; a bad schema is one problem. */
export function checkJsonSchema(schema: unknown, value: unknown): readonly string[] {
  const compiled = compileJsonSchema(schema);
  return compiled.ok ? compiled.check(value) : [`the schema is not usable: ${compiled.error}`];
}
