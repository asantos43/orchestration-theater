// SPDX-License-Identifier: MPL-2.0
import {
  FORBIDDEN_RULE_FAMILIES,
  RULE_KEY_PATTERN,
  type JsonObject,
  type ScenarioTemplate,
  type ScenarioTemplateField,
} from '@otheater/core';

/**
 * The rules about what a scenario template may say, shared by the `scenarios` section of a bundle
 * (it refuses a bad template at install) and by the service that applies one (it checks again
 * when it creates the scenario, because the world changes after the install). Phase 11c, P8.
 */

/** Why a key of `configOverride` is not allowed, or `undefined` when it is. */
export function overrideKeyProblem(key: string): string | undefined {
  if (!RULE_KEY_PATTERN.test(key)) {
    return `${key} is not a dotted configuration key (two or more lowercase segments joined by dots)`;
  }
  const family = key.split('.')[0] ?? '';
  if ((FORBIDDEN_RULE_FAMILIES as readonly string[]).includes(family)) {
    return `${key} is in the ${family} family, which a template never changes`;
  }
  return undefined;
}

/** The scenario types a template may start from: a project profile only makes sense for a project. */
export function templateProblems(
  template: ScenarioTemplate,
  officialTypes: readonly string[],
): string[] {
  const problems: string[] = [];
  if (!officialTypes.includes(template.base)) {
    problems.push(
      `${template.id}: the base type ${template.base} does not exist (the types are ${officialTypes.join(', ')}; a template never adds a type)`,
    );
  }
  if (template.profile !== undefined && template.base !== 'project') {
    problems.push(`${template.id}: only a template over project has a profile`);
  }
  for (const key of Object.keys(template.config_override)) {
    const problem = overrideKeyProblem(key);
    if (problem !== undefined) problems.push(`${template.id}: config_override: ${problem}`);
  }
  const seen = new Set<string>();
  for (const field of template.fields) {
    if (seen.has(field.id)) problems.push(`${template.id}: the field ${field.id} is listed twice`);
    seen.add(field.id);
    problems.push(...fieldProblems(template, field));
  }
  if (template.delivery !== undefined && 'delivery.mode' in template.config_override) {
    problems.push(
      `${template.id}: delivery and config_override["delivery.mode"] say the same thing`,
    );
  }
  return problems;
}

function fieldProblems(template: ScenarioTemplate, field: ScenarioTemplateField): string[] {
  const where = `${template.id}: field ${field.id}`;
  if ((field.into === 'repo' || field.into === 'base') && template.base !== 'project') {
    return [`${where}: only a template over project has a ${field.into} field`];
  }
  if (field.into === 'config' && field.key !== undefined) {
    const problem = overrideKeyProblem(field.key);
    return problem === undefined ? [] : [`${where}: ${problem}`];
  }
  return [];
}

/**
 * The `configOverride` a template gives a scenario: its own keys, then `delivery`, then what the
 * fields wrote (the user's value wins, so it comes last).
 */
export function templateOverride(
  template: ScenarioTemplate,
  values: Readonly<Record<string, string>>,
): JsonObject {
  const override: JsonObject = { ...template.config_override };
  if (template.delivery !== undefined) override['delivery.mode'] = template.delivery;
  for (const field of template.fields) {
    const value = values[field.id];
    if (field.into === 'config' && field.key !== undefined && value !== undefined) {
      override[field.key] = coerce(value);
    }
  }
  return override;
}

/** A value typed in a field: `true`, `false` and numbers keep their type; anything else is text. */
function coerce(value: string): boolean | number | string {
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
  return value;
}
