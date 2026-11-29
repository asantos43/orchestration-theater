// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payload of the event of the scenario templates (Phase 11c, P8). Registered in
 * `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; a strict object. [proposta] The name
 * and the fields.
 *
 * `scenario.template.applied` is written once, when a scenario is created from a template of a
 * bundle (not when an existing scenario is reopened). It says which template, which bundle, and
 * what the template put in the scenario: the workflow bound, the roles it cites, the delivery and
 * the keys of the override. Values of the override are not in it (a field may hold anything).
 */

const text = z.string().min(1).max(160);

export const ScenarioTemplateAppliedPayloadSchema = z.strictObject({
  scenarioId: z.string().min(1),
  /** The name in the registry of templates: `<bundle>/<id>`. */
  template: text,
  /** The bundle the template came with. */
  bundleId: text,
  /** The official type the template is over (`project`, `task` or `chat`). */
  base: z.string().min(1).max(64),
  /** The workflow bound to the scenario, or `null`. */
  workflow: text.nullable(),
  /** The id of the binding, when a workflow was bound. */
  bindingId: z.string().min(1).nullable(),
  /** The roles the template cites that the registry knows. */
  roles: z.array(text).max(32),
  /** The roles the template cites that the registry did not know (`scenarios.templates.roles: ignore`). */
  ignoredRoles: z.array(text).max(32),
  /** The delivery the template sets (`delivery.mode`), or `null`. */
  delivery: z.string().min(1).max(32).nullable(),
  /** The project profile the new project was made with, or `null`. */
  profile: text.nullable(),
  /** The keys of the `configOverride` the scenario was born with, sorted. */
  overrideKeys: z.array(z.string().min(1).max(160)).max(200),
});
export type ScenarioTemplateAppliedPayload = z.infer<typeof ScenarioTemplateAppliedPayloadSchema>;
