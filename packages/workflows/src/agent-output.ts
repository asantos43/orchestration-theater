// SPDX-License-Identifier: MPL-2.0
import { isEnumType, isListType, isObjectType, type FieldType } from './field-types.js';

/**
 * What an `agent` node must answer (P10f-a, decision N337): the fields of its `output` schema.
 * The check lives here, next to the field types, so the validator of the definition and the runtime
 * of the daemon read the same rule. [proposta]
 */

/** The text of a type for a prompt or a message: `one of "a" | "b"`, `list of string`. */
export function describeTypeDeep(type: FieldType): string {
  if (typeof type === 'string') return type;
  if (isEnumType(type)) return `one of ${type.enum.map((v) => JSON.stringify(v)).join(' | ')}`;
  if (isListType(type)) return `list of ${describeTypeDeep(type.list)}`;
  const fields = Object.entries(type.object).map(([k, t]) => `${k}: ${describeTypeDeep(t)}`);
  return `object { ${fields.join(', ')} }`;
}

/** One line per field, for the instructions the agent receives. */
export function describeSchemaLines(fields: Readonly<Record<string, FieldType>>): string[] {
  return Object.entries(fields).map(([name, type]) => `- ${name}: ${describeTypeDeep(type)}`);
}

/** A value that fits `type`, for the example an agent is shown (`one of` takes its first value). */
export function exampleOfType(type: FieldType): unknown {
  if (type === 'string') return 'text';
  if (type === 'number') return 0;
  if (type === 'boolean') return true;
  if (type === 'unknown') return null;
  if (isEnumType(type)) return type.enum[0];
  if (isListType(type)) return [exampleOfType(type.list)];
  return Object.fromEntries(Object.entries(type.object).map(([k, t]) => [k, exampleOfType(t)]));
}

function kindOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'list';
  return typeof value;
}

/** The problems of `value` against `type`, each starting with its `path`; empty when it fits. */
export function checkValueAgainstType(value: unknown, type: FieldType, path: string): string[] {
  if (value === undefined) return [`${path} is missing`];
  if (type === 'unknown') return [];
  if (type === 'string' || type === 'boolean') {
    return typeof value === type ? [] : [`${path} must be ${type}, got ${kindOf(value)}`];
  }
  if (type === 'number') {
    return typeof value === 'number' && Number.isFinite(value)
      ? []
      : [`${path} must be number, got ${kindOf(value)}`];
  }
  if (isEnumType(type)) {
    return typeof value === 'string' && type.enum.includes(value)
      ? []
      : [`${path} must be ${describeTypeDeep(type)}, got ${JSON.stringify(value)}`];
  }
  if (isListType(type)) {
    if (!Array.isArray(value)) return [`${path} must be a list, got ${kindOf(value)}`];
    return value.flatMap((item: unknown, i) =>
      checkValueAgainstType(item, type.list, `${path}[${String(i)}]`),
    );
  }
  if (isObjectType(type)) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return [`${path} must be an object, got ${kindOf(value)}`];
    }
    const record = value as Record<string, unknown>;
    return Object.entries(type.object).flatMap(([name, inner]) =>
      checkValueAgainstType(
        Object.hasOwn(record, name) ? record[name] : undefined,
        inner,
        `${path}.${name}`,
      ),
    );
  }
  return [];
}

export type AgentOutputCheck =
  | { readonly ok: true; readonly values: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly problems: readonly string[] };

/**
 * Checks the answer of the agent against the schema of the node. A field outside the schema is
 * dropped, not an error (the agent may add notes); a missing or mistyped field is a problem.
 */
export function checkAgentOutput(
  fields: Readonly<Record<string, FieldType>>,
  answer: unknown,
): AgentOutputCheck {
  if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) {
    return { ok: false, problems: [`the answer must be an object, got ${kindOf(answer)}`] };
  }
  const record = answer as Record<string, unknown>;
  const problems: string[] = [];
  const values: Record<string, unknown> = {};
  for (const [name, type] of Object.entries(fields)) {
    const value = Object.hasOwn(record, name) ? record[name] : undefined;
    problems.push(...checkValueAgainstType(value, type, name));
    if (value !== undefined) values[name] = value;
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, values };
}
