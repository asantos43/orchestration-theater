// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { PERMISSION_SOURCES } from '../permission-events.js';
import { IdempotencyHeadersSchema } from './page.js';
import { defineRoute, defineRoutes } from './route.js';
import { ScenarioParamsSchema } from './scenarios.js';

/**
 * The asynchronous approval of permissions (Phase 12, P15, D6, N390; architecture 5.8, layer 2).
 * [proposta] With `permissions.async: on`, a session that asks for something no rule releases stops
 * and waits. A client lists the questions of a scenario here, draws the card, and answers with
 * `answerPermission`; the deadline (`permissions.deadline`) answers by itself when nobody does.
 * What happens is in the event log (`permission.requested`, `permission.granted`,
 * `permission.denied`, `permission.expired`).
 */

/** One question waiting for the Producer, as the card shows it. */
export const ApiPendingPermissionSchema = z.strictObject({
  id: z.string().min(1).max(256),
  scenarioId: z.string().min(1).max(256),
  source: z.enum(PERMISSION_SOURCES),
  sessionId: z.string().min(1).max(256),
  playId: z.string().min(1).max(256).optional(),
  demandId: z.string().min(1).max(256).optional(),
  attemptId: z.string().min(1).max(256).optional(),
  /** The line of the tool call, as the client wrote it. */
  title: z.string().max(1024),
  tool: z.string().min(1).max(256),
  kind: z.string().min(1).max(256).optional(),
  paths: z.array(z.string().min(1).max(1024)),
  pathCount: z.int().min(0),
  host: z.string().min(1).max(256).optional(),
  /** ISO 8601, UTC. */
  requestedAt: z.string().min(1).max(64),
  /** ISO 8601, UTC; `null` when `permissions.deadline` is `off`. */
  deadlineAt: z.string().min(1).max(64).nullable(),
});
export type ApiPendingPermission = z.infer<typeof ApiPendingPermissionSchema>;

export const ListPermissionsResultSchema = z.strictObject({
  /** `permissions.async`: whether a session stops to ask. */
  enabled: z.boolean(),
  permissions: z.array(ApiPendingPermissionSchema),
});
export type ListPermissionsResult = z.infer<typeof ListPermissionsResultSchema>;

export const listPermissions = defineRoute({
  id: 'listPermissions',
  scope: 'use',
  method: 'GET',
  path: '/v1/scenarios/:scenarioId/permissions',
  summary: 'The permission questions of a scenario that wait for the Producer, oldest first',
  params: ScenarioParamsSchema,
  response: ListPermissionsResultSchema,
  errors: ['not_found', 'unavailable'],
});

const PermissionParamsSchema = z.strictObject({ requestId: z.string().min(1).max(256) });

export const PERMISSION_PRODUCER_ANSWERS = ['allow', 'reject'] as const;

export const AnswerPermissionBodySchema = z.strictObject({
  answer: z.enum(PERMISSION_PRODUCER_ANSWERS),
});
export type AnswerPermissionBody = z.input<typeof AnswerPermissionBodySchema>;

export const AnswerPermissionResultSchema = z.strictObject({
  /** `granted` for `allow`, `denied` for `reject`. */
  verdict: z.enum(['granted', 'denied']),
  waitedMs: z.int().min(0),
});
export type AnswerPermissionResult = z.infer<typeof AnswerPermissionResultSchema>;

export const answerPermission = defineRoute({
  id: 'answerPermission',
  scope: 'use',
  method: 'POST',
  path: '/v1/permissions/:requestId/answer',
  summary:
    'The Producer answers a permission question: the session resumes with the request allowed once or refused; `not_found` when it is no longer waiting (answered, expired or ended)',
  params: PermissionParamsSchema,
  headers: IdempotencyHeadersSchema,
  body: AnswerPermissionBodySchema,
  response: AnswerPermissionResultSchema,
  errors: ['not_found', 'unavailable'],
});

export const PERMISSION_ROUTES = defineRoutes(listPermissions, answerPermission);
