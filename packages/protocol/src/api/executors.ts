// SPDX-License-Identifier: MPL-2.0
import {
  CAPABILITY_CHECK_MODES,
  NOTE_CODES,
  PRESET_OMISSION_REASONS,
  roleIdSchema,
  ROLE_ORIGINS,
  ROLE_PRESET_NAMES,
  WHEN_EXHAUSTED_MODES,
} from '@otheater/core';
import { z } from 'zod';
import { IdempotencyHeadersSchema, PageQuerySchema, pageOf } from './page.js';
import { defineRoute, defineRoutes } from './route.js';

/**
 * The Executors (model + effort + account) and the lists of the roles (P5 of docs/17). [proposta]
 * `GET /v1/roles` answers the ordered list of each role and what the selection would do now: the
 * `next` Executor (the first valid one with quota and money) and the rule `whenExhausted` (`next`:
 * go on down the list; `wait`: hold the demand until one is free).
 */

export const ApiExecutorSchema = z.strictObject({
  id: z.string().min(1),
  profileId: z.string().min(1),
  client: z.string().min(1),
  profile: z.string().min(1),
  model: z.string().min(1),
  effort: z.string().min(1).nullable(),
  provider: z.string().min(1),
  validity: z.enum(['valid', 'invalid']),
  invalidReason: z.string().nullable(),
  /** Written in `executors.<id>` of the configuration. */
  configured: z.boolean(),
  /** The roles whose list holds it now. */
  roles: z.array(roleIdSchema()),
});
export type ApiExecutor = z.infer<typeof ApiExecutorSchema>;

export const ListExecutorsQuerySchema = PageQuerySchema.extend({
  profileId: z.string().min(1).max(256).optional(),
  validity: z.enum(['valid', 'invalid']).optional(),
});
export type ListExecutorsQuery = z.input<typeof ListExecutorsQuerySchema>;

export const listExecutors = defineRoute({
  id: 'listExecutors',
  scope: 'use',
  method: 'GET',
  path: '/v1/executors',
  summary: 'Executors of the configuration and of the table, by id, by cursor',
  query: ListExecutorsQuerySchema,
  response: pageOf(ApiExecutorSchema),
});

/** Why an Executor of a role list would not take the next demand now. */
export const EXECUTOR_BLOCKS = ['invalid', 'quota', 'budget'] as const;

export const ApiRoleExecutorSchema = z.strictObject({
  id: z.string().min(1),
  profileId: z.string().min(1),
  model: z.string().min(1),
  effort: z.string().min(1).nullable(),
  provider: z.string().min(1),
  validity: z.enum(['valid', 'invalid']),
  invalidReason: z.string().nullable(),
  /** Where the item of the list came from. */
  origin: z.enum(['preset', 'api_fallback', 'config', 'legacy']),
  /** Null when it could take a demand now. */
  blockedBy: z.enum(EXECUTOR_BLOCKS).nullable(),
  /** What the role asks and the Executor lacks (`context`, `reasoning`). */
  shortfalls: z.array(z.enum(['context', 'reasoning'])),
});
export type ApiRoleExecutor = z.infer<typeof ApiRoleExecutorSchema>;

export const ApiRoleSchema = z.strictObject({
  role: roleIdSchema(),
  /** Where the role comes from: the framework, a bundle, the user or a package of workflows (P3). */
  origin: z.enum(ROLE_ORIGINS),
  /** The role it extends (its preset and minimums are the parent's); null: none. */
  extends: roleIdSchema().nullable(),
  /** `preset`: expanded; `config`: a list somebody wrote; `legacy`: the old fixed Executor. */
  source: z.enum(['preset', 'config', 'legacy']),
  whenExhausted: z.enum(WHEN_EXHAUSTED_MODES),
  /** The list, in the order the selection tries it. */
  executors: z.array(ApiRoleExecutorSchema),
  /** The first Executor of the list that could take a demand now; null when none can. */
  next: z.string().min(1).nullable(),
});
export type ApiRole = z.infer<typeof ApiRoleSchema>;

export const ApiRolesSchema = z.strictObject({
  preset: z.enum(ROLE_PRESET_NAMES),
  capabilityCheck: z.enum(CAPABILITY_CHECK_MODES),
  /** `roles.allowed_profiles` in force; null: every account. */
  allowedProfiles: z.array(z.string().min(1)).nullable(),
  roles: z.array(ApiRoleSchema),
  notes: z.array(
    z.strictObject({
      severity: z.enum(['info', 'warning']),
      code: z.enum(NOTE_CODES),
      role: roleIdSchema(),
      executorId: z.string().nullable(),
      /** The `<model>-<effort>` of the preset a `no_account` note is about (N324). */
      head: z.string().optional(),
      /** N447: the preset and why a `no_account` note leaves the head out. */
      preset: z.enum(ROLE_PRESET_NAMES).optional(),
      reason: z.enum(PRESET_OMISSION_REASONS).optional(),
      message: z.string(),
    }),
  ),
});
export type ApiRoles = z.infer<typeof ApiRolesSchema>;

export const listRoles = defineRoute({
  id: 'listRoles',
  scope: 'use',
  method: 'GET',
  path: '/v1/roles',
  summary: 'The ordered Executor list of each role, with the next Executor and the exhaustion rule',
  response: ApiRolesSchema,
});

/**
 * Changes the effort of an Executor (N446; the owner on 2026-12-06). [proposta] The id of an
 * Executor carries its effort (`<alias>-<effort>@<client>/<profile>`), so the change registers the
 * Executor with the new effort, puts it in the place of the old one in each role list (the same
 * position) and takes the old one out. When the new Executor already exists, only the lists are
 * swapped and the old one leaves. The id goes in the body, not in the path, because it holds `/` and
 * `@`. Errors: `not_found` (no such Executor), `invalid_input` (an effort the client does not
 * accept), `conflict` (a scenario is running, as for the removal of an account).
 */
export const ChangeExecutorEffortBodySchema = z.strictObject({
  executorId: z.string().min(1).max(256),
  effort: z.string().min(1).max(64),
});
export type ChangeExecutorEffortBody = z.input<typeof ChangeExecutorEffortBodySchema>;

export const ChangeExecutorEffortResultSchema = z.strictObject({
  /** The id that left. */
  from: z.string().min(1),
  /** The id that took its place. */
  to: z.string().min(1),
  effort: z.string().min(1),
  /** The roles whose list now holds `to` where `from` was. */
  roles: z.array(roleIdSchema()),
  /** True when `to` already existed: only the lists were swapped. */
  merged: z.boolean(),
});
export type ChangeExecutorEffortResult = z.infer<typeof ChangeExecutorEffortResultSchema>;

export const changeExecutorEffort = defineRoute({
  id: 'changeExecutorEffort',
  scope: 'admin',
  method: 'POST',
  path: '/v1/executors/effort',
  summary:
    'Changes the effort of an Executor: the new one takes the old one place in each role list and the old one leaves',
  headers: IdempotencyHeadersSchema,
  body: ChangeExecutorEffortBodySchema,
  response: ChangeExecutorEffortResultSchema,
  errors: ['not_found', 'conflict', 'unavailable'],
});

/**
 * Registers an Executor without placing it in any role list (N448; the owner on 2026-12-06).
 * [proposta] The role editor of the Roles tab creates the Executors its list names that do not exist
 * yet (a model and an effort of an account) and then writes the list through the configuration route;
 * this route only creates the Executor (`executors.<id>`) and announces it (`executor.changed`).
 * `presetExpand: false` keeps it out of the roles that have no list of their own. Errors:
 * `invalid_input` (the cadastro refused: unknown account or model, an effort the client does not
 * accept), `conflict` (the Executor already exists), `unavailable`.
 */
export const AddExecutorBodySchema = z.strictObject({
  profileId: z.string().min(1).max(256),
  /** The model id as the catalog of the account lists it. */
  model: z.string().min(1).max(256),
  effort: z.string().min(1).max(64).optional(),
  presetExpand: z.boolean().optional(),
});
export type AddExecutorBody = z.input<typeof AddExecutorBodySchema>;

export const AddExecutorResultSchema = z.strictObject({
  /** The id of the Executor registered (`<alias>-<effort>@<client>/<profile>`). */
  id: z.string().min(1),
  /** What the cadastro said that is not an error (a model below the minimum of a role, and so on). */
  warnings: z.array(z.string()),
});
export type AddExecutorResult = z.infer<typeof AddExecutorResultSchema>;

export const addExecutor = defineRoute({
  id: 'addExecutor',
  scope: 'admin',
  method: 'POST',
  path: '/v1/executors',
  summary: 'Registers an Executor (model, effort and account) without placing it in a role list',
  headers: IdempotencyHeadersSchema,
  body: AddExecutorBodySchema,
  response: AddExecutorResultSchema,
  errors: ['invalid_input', 'conflict', 'unavailable'],
});

export const EXECUTOR_ROUTES = defineRoutes(
  listExecutors,
  listRoles,
  changeExecutorEffort,
  addExecutor,
);
