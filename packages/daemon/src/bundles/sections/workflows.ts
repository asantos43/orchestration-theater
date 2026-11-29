// SPDX-License-Identifier: MPL-2.0
import { Conflict, NotFound, type WorkflowDefinitionRecord } from '@otheater/core';
import {
  parseWorkflowYaml,
  validateWorkflow,
  workflowHash,
  type ValidateOptions,
  type ValidWorkflow,
} from '@otheater/workflows';
import semver from 'semver';
import { z } from 'zod';
import type { SituationErrorLog } from '../../situations.js';
import { describeIssues, type WorkflowLibrary } from '../../workflows/library.js';
import { BundleConflict, BundleRejection } from '../errors.js';
import { BUNDLE_MANIFEST_FILE, BundleFileEntrySchema, describeIssue } from '../manifest.js';
import { describeWorkflowPermissions } from '../permissions.js';
import type {
  BundleItem,
  BundleSection,
  CommittedSection,
  CommitContext,
  InstalledSectionContext,
  LoadedBundleFile,
  PrepareContext,
  PreparedSection,
  SavedItem,
} from '../sections.js';
import { decodeUtf8 } from '../source.js';

/**
 * The `workflows` section of a bundle (plan of Phase 11c, P5): the logic of the workflow packages
 * of Phase 11b (N298, D5; plan P9), as the first section of the registry. In `bundle.yaml`:
 *
 * ```yaml
 * workflows:
 *   - path: workflows/review.yaml
 *     sha256: "..."
 * ```
 *
 * The rules that are not in the plan are [proposta]:
 * - every workflow is validated by the validator of the library, so a bundle that needs a plugin
 *   that is not installed is refused; all the problems of the section are collected before it
 *   refuses;
 * - a version never changes: a version the library already has with another content, or that
 *   belongs to another bundle, is a conflict;
 * - what is saved is all or nothing: every workflow is saved inactive first and only then the
 *   active versions are chosen (`bundles.packages.activate`); a failure puts the active versions
 *   back and removes the versions it created;
 * - the library keeps what it kept in Phase 11b (`source: package` and `packageId`, which is the
 *   bundle id), so no store migration is needed;
 * - `bundles.sections.workflows.max_workflows` limits how many workflows one bundle brings.
 */

export const WORKFLOWS_SECTION = 'workflows';

const WORKFLOW_FILE = /\.ya?ml$/iu;

const WorkflowsValueSchema = z
  .array(
    BundleFileEntrySchema.refine((entry) => WORKFLOW_FILE.test(entry.path), {
      path: ['path'],
      message: 'a workflow file ends in .yaml or .yml',
    }),
  )
  .min(1);

export interface WorkflowsSectionDeps {
  readonly library: Pick<
    WorkflowLibrary,
    'install' | 'get' | 'active' | 'list' | 'activate' | 'deactivate' | 'remove'
  >;
  /** The registries the validator checks against (the same as the library's). */
  readonly validateOptions?: (() => ValidateOptions) | undefined;
  /** Where a rollback that could not finish is told. */
  readonly logger: SituationErrorLog;
}

interface PreparedWorkflow {
  readonly path: string;
  readonly valid: ValidWorkflow;
  /** The parsed document, which is what the library validates again and saves. */
  readonly document: unknown;
  readonly hash: string;
}

/** `id@version` of a workflow version. */
export function workflowRef(workflow: { id: string; version: string }): string {
  return `${workflow.id}@${workflow.version}`;
}

function splitRef(ref: string): { id: string; version: string } {
  const at = ref.lastIndexOf('@');
  return { id: ref.slice(0, at), version: ref.slice(at + 1) };
}

export function createWorkflowsSection(deps: WorkflowsSectionDeps): BundleSection {
  const { library, logger } = deps;

  const attempt = async (what: string, run: () => Promise<unknown>): Promise<void> => {
    try {
      await run();
    } catch (error) {
      logger.error(
        { err: error instanceof Error ? error.message : String(error) },
        `a bundle install was not fully undone: ${what}`,
      );
    }
  };

  const bundleRecords = async (bundleId: string): Promise<WorkflowDefinitionRecord[]> =>
    (await library.list({ source: 'package' }))
      .filter((record) => record.packageId === bundleId)
      .sort((a, b) => b.seq - a.seq);

  const states = async (prepared: readonly PreparedWorkflow[]): Promise<SavedItem[]> => {
    const saved: SavedItem[] = [];
    for (const workflow of prepared) {
      const record = await library.get(workflow.valid.id, workflow.valid.version);
      saved.push({ ref: workflowRef(workflow.valid), active: record?.state === 'active' });
    }
    return saved;
  };

  const commit = async (
    prepared: readonly PreparedWorkflow[],
    bundleId: string,
    context: CommitContext,
  ): Promise<CommittedSection> => {
    const created: { id: string; version: string }[] = [];
    const wasActive = new Map<string, string | undefined>();
    const activated = new Map<string, string>();
    const undo = async (): Promise<void> => {
      for (const [id, version] of activated) {
        const before = wasActive.get(id);
        if (before !== undefined) {
          await attempt(`activate ${id}@${before}`, () => library.activate(id, before));
        } else {
          await attempt(`deactivate ${id}@${version}`, () => library.deactivate(id, version));
        }
      }
      for (const { id, version } of [...created].reverse()) {
        await attempt(`remove ${id}@${version}`, () => library.remove(id, version));
      }
    };
    try {
      for (const workflow of prepared) {
        const { id, version } = workflow.valid;
        if (!wasActive.has(id)) wasActive.set(id, (await library.active(id))?.version);
        const existed = (await library.get(id, version)) !== undefined;
        await library.install(workflow.document, {
          source: 'package',
          packageId: bundleId,
          activate: false,
        });
        if (!existed) created.push({ id, version });
      }
      for (const [id, before] of wasActive) {
        const best = prepared
          .filter((workflow) => workflow.valid.id === id)
          .map((workflow) => workflow.valid.version)
          .sort(semver.rcompare)[0];
        if (best === undefined) continue;
        if (
          context.activate === 'always' ||
          (context.activate === 'when_none' && before === undefined)
        ) {
          await library.activate(id, best);
          activated.set(id, best);
        }
      }
    } catch (error) {
      await undo();
      throw error;
    }
    return { saved: await states(prepared), undo };
  };

  return {
    name: WORKFLOWS_SECTION,

    files(value, settings) {
      const path = `${BUNDLE_MANIFEST_FILE}: ${WORKFLOWS_SECTION}`;
      const result = WorkflowsValueSchema.safeParse(value);
      if (!result.success) {
        const shown = result.error.issues.slice(0, 5).map(describeIssue).join('; ');
        throw new BundleRejection(
          'section_invalid',
          path,
          `${path} is not a list of workflow files: ${shown}`,
        );
      }
      const max = settings.sections.workflows.max_workflows;
      if (result.data.length > max) {
        throw new BundleRejection(
          'limits',
          path,
          `${path} lists ${String(result.data.length)} workflows; bundles.sections.workflows.max_workflows is ${String(max)}`,
        );
      }
      return result.data;
    },

    async prepare(files: readonly LoadedBundleFile[], context: PrepareContext) {
      const options = deps.validateOptions?.() ?? {};
      const problems: { path: string; text: string }[] = [];
      const prepared: PreparedWorkflow[] = [];
      const seen = new Set<string>();
      for (const file of files) {
        const text = decodeUtf8(file.bytes, file.path);
        const parsed = parseWorkflowYaml(text);
        if (!parsed.ok) {
          problems.push({
            path: file.path,
            text: `${file.path}: ${parsed.errors.map((error) => error.message).join('; ')}`,
          });
          continue;
        }
        const result = validateWorkflow(parsed.value, options);
        if (!result.ok) {
          problems.push({
            path: file.path,
            text: `${file.path}: ${describeIssues(result.errors)}`,
          });
          continue;
        }
        const name = workflowRef(result.workflow);
        if (seen.has(name)) {
          problems.push({
            path: file.path,
            text: `${file.path}: ${name} is already in the bundle`,
          });
          continue;
        }
        seen.add(name);
        prepared.push({
          path: file.path,
          valid: result.workflow,
          document: parsed.value,
          hash: await workflowHash(result.workflow.definition),
        });
      }
      const first = problems[0];
      if (first !== undefined) {
        throw new BundleRejection(
          'section_invalid',
          first.path,
          `the workflows of the bundle ${context.bundleId} are not valid: ${problems.map((problem) => problem.text).join(' | ')}`,
        );
      }
      for (const workflow of prepared) {
        const existing = await library.get(workflow.valid.id, workflow.valid.version);
        if (existing === undefined) continue;
        const name = workflowRef(workflow.valid);
        if (existing.hash !== workflow.hash) {
          throw new BundleConflict(
            workflow.path,
            `${name} already exists with other content: a version never changes, so raise its version`,
          );
        }
        if (existing.source !== 'package' || existing.packageId !== context.bundleId) {
          throw new BundleConflict(
            workflow.path,
            `${name} already exists and does not belong to the bundle ${context.bundleId}`,
          );
        }
      }
      const items: BundleItem[] = prepared.map((workflow) => ({
        ref: workflowRef(workflow.valid),
        path: workflow.path,
        description: workflow.valid.definition.description ?? null,
      }));
      const section: PreparedSection = {
        items,
        permissions: describeWorkflowPermissions(
          prepared.map((workflow) => workflow.valid),
          deps.validateOptions?.().stepTypes,
        ),
        commit: (commitContext) => commit(prepared, context.bundleId, commitContext),
        states: () => states(prepared),
      };
      return section;
    },

    async checkRemovable(context: InstalledSectionContext) {
      const active = (await bundleRecords(context.bundleId)).filter(
        (record) => record.state === 'active',
      );
      if (active.length > 0) {
        throw new Conflict(
          `${active.map((record) => workflowRef({ id: record.workflowId, version: record.version })).join(', ')} is the active version of its workflow; disable the bundle (or activate another version) first`,
        );
      }
    },

    async remove(context: InstalledSectionContext, removed: (ref: string) => void) {
      for (const record of await bundleRecords(context.bundleId)) {
        await library.remove(record.workflowId, record.version);
        removed(workflowRef({ id: record.workflowId, version: record.version }));
      }
    },

    async enable(context: InstalledSectionContext) {
      for (const ref of context.refs) {
        const { id, version } = splitRef(ref);
        if ((await library.get(id, version)) === undefined) {
          throw new NotFound(`the workflow ${ref} of the bundle ${context.bundleId} is gone`);
        }
        await library.activate(id, version);
      }
    },

    async disable(context: InstalledSectionContext) {
      for (const record of await bundleRecords(context.bundleId)) {
        if (record.state === 'active') await library.deactivate(record.workflowId, record.version);
      }
    },
  };
}
