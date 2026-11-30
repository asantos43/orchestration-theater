// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { relativePathProblem } from './code-path.js';
import { compareVersions, WorkflowDefinitionSchema } from './definition.js';
import {
  validateWorkflow,
  type ValidateOptions,
  type ValidationIssue,
  type ValidWorkflow,
  type WarningCode,
} from './validate.js';

/**
 * The definition of a task (Phase 9b, P8; architecture 5.20, D1/N356). [proposta] A task is a
 * workflow of the engine of Phase 11b with a face for the Producer: what it is for (`objective`)
 * and the file it produces (`artifact`). The document keeps the two beside the workflow, in their
 * own keys, because the schema of the workflow is strict and the engine never sees the rest:
 *
 * ```yaml
 * objective: Weekly summary of the open issues
 * artifact: { path: summary.md }
 * workflow: { id: task-weekly, version: 1.0.0, engine: ">=1 <2", nodes: ..., edges: ... }
 * ```
 *
 * - `workflow.id` is the id of the task (`task-<slug>`, the name of its folder), so the engine finds
 *   the version of a run again by the id and the version it was born in.
 * - `artifact.path` is relative to the folder of the run (`runs/<n>/`), and never leaves it.
 * - A new version is saved only if it is newer than the last one ({@link compareVersions}).
 */

/** The id of a task starts with this, and so does the id of its workflow (they are the same). */
export const TASK_ID_PREFIX = 'task-';

/** The id of the scenario of a task, from a slug (`weekly` gives `task-weekly`). */
export function taskIdOf(slug: string): string {
  return `${TASK_ID_PREFIX}${slug}`;
}

/** Whether an id (of a scenario or of a workflow) is the one of a task. */
export function isTaskId(id: string): boolean {
  return id.startsWith(TASK_ID_PREFIX) && id.length > TASK_ID_PREFIX.length;
}

export const TaskArtifactSchema = z.strictObject({
  /** Relative to the folder of the run. */
  path: z.string().min(1).max(256),
  description: z.string().max(500).optional(),
});

export const TaskDefinitionSchema = z.strictObject({
  objective: z.string().trim().min(1).max(2000),
  artifact: TaskArtifactSchema,
  workflow: WorkflowDefinitionSchema,
});

/** A definition of a task as written (the workflow with its edges in any form). */
export type TaskDefinition = z.infer<typeof TaskDefinitionSchema>;

export type TaskDefinitionCode = 'task_schema' | 'task_artifact_path' | 'task_workflow_id';

export type TaskDefinitionIssue = ValidationIssue<string>;

export type TaskDefinitionResult =
  | {
      readonly ok: true;
      readonly definition: TaskDefinition;
      readonly workflow: ValidWorkflow;
      readonly warnings: readonly ValidationIssue<WarningCode>[];
    }
  | { readonly ok: false; readonly errors: readonly TaskDefinitionIssue[] };

export interface ValidateTaskOptions extends ValidateOptions {
  /** The workflow id the definition must carry (the id of the task), when known. */
  readonly expectedId?: string | undefined;
}

function issue(
  code: TaskDefinitionCode,
  segments: readonly (string | number)[],
  message: string,
): TaskDefinitionIssue {
  return { path: segments.join('.'), segments, code, message };
}

/** Whether a version is newer than another, for the rule "a new version must go up". */
export function isNewerVersion(candidate: string, than: string | undefined): boolean {
  return than === undefined || compareVersions(candidate, than) > 0;
}

/**
 * Checks a definition of a task: the shape (strict), the artifact path, the id of the workflow,
 * and then the workflow itself with the validator of the engine. Nothing is run.
 */
export function validateTaskDefinition(
  input: unknown,
  options: ValidateTaskOptions = {},
): TaskDefinitionResult {
  const parsed = TaskDefinitionSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((found) =>
        issue(
          'task_schema',
          found.path.filter((part): part is string | number => typeof part !== 'symbol'),
          found.message,
        ),
      ),
    };
  }
  const definition = parsed.data;
  const errors: TaskDefinitionIssue[] = [];
  const problem = relativePathProblem(definition.artifact.path);
  if (problem !== null) errors.push(issue('task_artifact_path', ['artifact', 'path'], problem));
  if (options.expectedId !== undefined && definition.workflow.id !== options.expectedId) {
    errors.push(
      issue(
        'task_workflow_id',
        ['workflow', 'id'],
        `the workflow of this task is named ${options.expectedId}`,
      ),
    );
  }
  const engineOptions: ValidateOptions = { ...options };
  delete (engineOptions as { expectedId?: string }).expectedId;
  const checked = validateWorkflow(definition.workflow, engineOptions);
  if (!checked.ok) {
    for (const found of checked.errors) {
      errors.push({
        ...found,
        path: found.path === '' ? 'workflow' : `workflow.${found.path}`,
        segments: ['workflow', ...found.segments],
      });
    }
  }
  if (errors.length > 0 || !checked.ok) return { ok: false, errors };
  return { ok: true, definition, workflow: checked.workflow, warnings: checked.warnings };
}
