// SPDX-License-Identifier: MPL-2.0
import {
  SCENARIO_RECORD_KINDS,
  SCENARIO_STATES,
  JsonObjectSchema,
  ScenarioRecordSchema,
  ScenarioRepoRecordSchema,
} from '@otheater/core';
import { z } from 'zod';
import { FolderInitChoiceSchema } from './folders.js';
import { ScenarioIdSchema } from './ids.js';
import { IdempotencyHeadersSchema, PageQuerySchema, pageOf } from './page.js';
import { defineRoute, defineRoutes } from './route.js';

/**
 * The scenarios (projects, tasks and chats) as the REST API reads them (P5 of docs/17). [proposta]
 * Every shape is the record of the store without what a list does not need; the heavy and the
 * sensitive parts (`conventions`, `configOverride`) come only in the detail, and `configOverride`
 * comes with the values a secret could hold redacted.
 */

/** The `:scenarioId` of the routes of one scenario. */
export const ScenarioParamsSchema = z.strictObject({ scenarioId: ScenarioIdSchema });

/** A scenario in a list. */
export const ApiScenarioSchema = ScenarioRecordSchema.omit({
  conventions: true,
  configOverride: true,
});
export type ApiScenario = z.infer<typeof ApiScenarioSchema>;

/** A scenario with what the detail adds: the repositories, the overrides and the counts. */
export const ApiScenarioDetailSchema = z.strictObject({
  scenario: ApiScenarioSchema,
  conventions: JsonObjectSchema.nullable(),
  /** The keys this scenario overrides, with the values a secret could hold redacted. */
  configOverride: JsonObjectSchema,
  repos: z.array(ScenarioRepoRecordSchema),
  counts: z.strictObject({
    openPlays: z.int().min(0),
    pendingDecisions: z.int().min(0),
    attachments: z.int().min(0),
  }),
});
export type ApiScenarioDetail = z.infer<typeof ApiScenarioDetailSchema>;

export const ListScenariosQuerySchema = PageQuerySchema.extend({
  kind: z.enum(SCENARIO_RECORD_KINDS).optional(),
  state: z.enum(SCENARIO_STATES).optional(),
});
export type ListScenariosQuery = z.input<typeof ListScenariosQuerySchema>;

export const ApiScenarioPageSchema = pageOf(ApiScenarioSchema);

export const listScenarios = defineRoute({
  id: 'listScenarios',
  scope: 'use',
  method: 'GET',
  path: '/v1/scenarios',
  summary: 'Scenarios (projects, tasks, chats), oldest first, by cursor; filter by kind and state',
  query: ListScenariosQuerySchema,
  response: ApiScenarioPageSchema,
});

export const getScenario = defineRoute({
  id: 'getScenario',
  scope: 'use',
  method: 'GET',
  path: '/v1/scenarios/:scenarioId',
  summary: 'One scenario with its repositories, overrides and counts of open plays and decisions',
  params: ScenarioParamsSchema,
  response: ApiScenarioDetailSchema,
  errors: ['not_found'],
});

/**
 * Opens a scenario (the command of the Producer's `ot chat`, P6 of docs/17). [proposta] The body is
 * `OpenChatInput` of the daemon: the type (a key of the scenario type registry, default `project`),
 * the repository, the base branch, a name and `newProject`. It also wakes the Director of the
 * scenario, so the first reply is on its way when the answer arrives; `cursor` is where the replies
 * of the chat stand. `lastEventId` is the newest event of the log before the daemon did anything
 * for this call (N179, item 1): the chat socket opens with `resume` from it, so a reply the Director
 * produces before the socket is open still comes, once. [proposta]
 */
export const OpenScenarioBodySchema = z.strictObject({
  type: z.string().min(1).max(64).optional(),
  repo: z.string().min(1).max(4096).optional(),
  base: z.string().min(1).max(256).optional(),
  name: z.string().min(1).max(256).optional(),
  newProject: z.boolean().optional(),
  /**
   * [proposta] (N332) What to do with the folder when it is not a repository yet: `commit_all` and
   * `empty_commit` for a folder with files, `empty_repo` for an empty or missing one. Without it, a
   * folder with files follows `projects.init.mode` and an empty or missing one follows
   * `projects.init.empty_mode`; `ask` in either answers `invalid_input` with
   * `details: { reason: 'needs_init', choices, state }`. Neither key acts when `init` or
   * `newProject` is in the request. On a repository it is ignored (a notice says so);
   * with `newProject` it is `invalid_input`.
   */
  init: FolderInitChoiceSchema.optional(),
  /**
   * [proposta] (Phase 11c, P8) The project profile a new project is born with (`newProject`, or an
   * empty folder with `projects.init.empty_mode: software`): `software`, or `<bundle>/<id>` for a
   * profile a bundle brought. Default `projects.init.profile`. Ignored when the project is not new;
   * an unknown profile is `invalid_input`.
   */
  profile: z.string().min(1).max(160).optional(),
  /**
   * [proposta] (P8) Opens the scenario from a template of a bundle (`<bundle>/<id>`, see
   * `listScenarioTemplates`): the template says the type, the workflow bound to the scenario, the
   * roles, the delivery and the default overrides, and `fields` are the values of what it asks the
   * user. `type` may be left out; if it is given it must be the template's. An unknown or disabled
   * template, a missing required field and a role the registry does not know (with
   * `scenarios.templates.roles: strict`) are `invalid_input`. Reopening a scenario that exists
   * applies nothing and writes no event.
   */
  template: z.string().min(1).max(160).optional(),
  fields: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,31}$/), z.string().max(1024)).optional(),
});
export type OpenScenarioBody = z.input<typeof OpenScenarioBodySchema>;

export const OpenScenarioResultSchema = z.strictObject({
  scenario: ApiScenarioSchema,
  cursor: z.int().min(0),
  lastEventId: z.int().min(0),
});
export type OpenScenarioResult = z.infer<typeof OpenScenarioResultSchema>;

export const openScenario = defineRoute({
  id: 'openScenario',
  scope: 'operate', // [proposta] a project opens a path of the machine
  method: 'POST',
  path: '/v1/scenarios',
  summary: 'Opens a scenario (a project or a chat) and its Director; idempotent by Idempotency-Key',
  headers: IdempotencyHeadersSchema,
  body: OpenScenarioBodySchema,
  response: OpenScenarioResultSchema,
  errors: ['not_found', 'conflict', 'unavailable'],
});

/**
 * Renames, archives or reopens a scenario (P10 of docs/32; keymap actions `scenarios.rename`,
 * `scenarios.archive` and `scenarios.reopen`). [proposta] At least one of the two fields. `state`
 * `archived` archives an active scenario (the daemon writes `scenario.archived`, as it does for any
 * writer) and `active` reopens an archived one; asking for the state the scenario already has
 * changes nothing. Archiving does not stop a Director that is awake and does not touch the plays.
 */
export const UpdateScenarioBodySchema = z
  .strictObject({
    name: z.string().trim().min(1).max(256).optional(),
    state: z.enum(SCENARIO_STATES).optional(),
  })
  .refine((body) => body.name !== undefined || body.state !== undefined, {
    message: 'Give at least one of `name` and `state`',
  });
export type UpdateScenarioBody = z.input<typeof UpdateScenarioBodySchema>;

export const UpdateScenarioResultSchema = z.strictObject({ scenario: ApiScenarioSchema });

export const updateScenario = defineRoute({
  id: 'updateScenario',
  scope: 'use', // [proposta] rename, archive and reopen only
  method: 'PATCH',
  path: '/v1/scenarios/:scenarioId',
  summary: 'Renames a scenario, archives it or reopens it; idempotent by Idempotency-Key',
  headers: IdempotencyHeadersSchema,
  params: ScenarioParamsSchema,
  body: UpdateScenarioBodySchema,
  response: UpdateScenarioResultSchema,
  errors: ['invalid_input', 'not_found'],
});

/**
 * The scenario types the daemon knows (architecture 5.20) and whether it can open a new scenario of
 * each one yet (2026-11-26, N329). [proposta] `creatable: false` is a type of the registry the daemon
 * cannot create yet (the task, until Phase 9b): an interface shows it turned off and turns it on by
 * itself when the daemon answers `true`.
 */
export const ApiScenarioTypeSchema = z.strictObject({
  id: z.string().min(1).max(64),
  creatable: z.boolean(),
});
export type ApiScenarioType = z.infer<typeof ApiScenarioTypeSchema>;

export const ApiScenarioTypeListSchema = z.strictObject({
  items: z.array(ApiScenarioTypeSchema),
});

export const listScenarioTypes = defineRoute({
  id: 'listScenarioTypes',
  scope: 'use',
  method: 'GET',
  path: '/v1/scenario-types',
  summary:
    'The scenario types (project, task, chat) and whether a new one of each can be opened yet',
  response: ApiScenarioTypeListSchema,
});

/**
 * A scenario template of an installed bundle, as an interface shows it (Phase 11c, P8). [proposta]
 * Only what is needed to choose it and to ask for its fields; the override and the text of the
 * profile stay on the daemon. `creatable` is whether the daemon can open its base type yet.
 */
export const ApiScenarioTemplateFieldSchema = z.strictObject({
  id: z.string().min(1).max(32),
  label: z.string().min(1).max(120),
  required: z.boolean(),
  default: z.string().max(1024).nullable(),
  into: z.enum(['name', 'repo', 'base', 'config']),
});
export type ApiScenarioTemplateField = z.infer<typeof ApiScenarioTemplateFieldSchema>;

export const ApiScenarioTemplateSchema = z.strictObject({
  /** `<bundle>/<id>`: what `openScenario.template` takes. */
  name: z.string().min(1).max(160),
  bundleId: z.string().min(1).max(160),
  title: z.string().min(1).max(120),
  description: z.string().max(1000).nullable(),
  base: z.string().min(1).max(64),
  workflow: z.string().min(1).max(64).nullable(),
  roles: z.array(z.string().min(1).max(160)),
  delivery: z.string().min(1).max(32).nullable(),
  profile: z.string().min(1).max(160).nullable(),
  fields: z.array(ApiScenarioTemplateFieldSchema),
  creatable: z.boolean(),
});
export type ApiScenarioTemplate = z.infer<typeof ApiScenarioTemplateSchema>;

export const ApiScenarioTemplateListSchema = z.strictObject({
  items: z.array(ApiScenarioTemplateSchema),
});
export type ApiScenarioTemplateList = z.infer<typeof ApiScenarioTemplateListSchema>;

export const listScenarioTemplates = defineRoute({
  id: 'listScenarioTemplates',
  scope: 'use',
  method: 'GET',
  path: '/v1/scenario-templates',
  summary:
    'The scenario templates the installed and enabled bundles brought, with the fields each asks for',
  response: ApiScenarioTemplateListSchema,
});

export const SCENARIO_ROUTES = defineRoutes(
  listScenarios,
  getScenario,
  openScenario,
  updateScenario,
  listScenarioTypes,
  listScenarioTemplates,
);
