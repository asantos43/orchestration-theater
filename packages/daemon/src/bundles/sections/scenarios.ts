// SPDX-License-Identifier: MPL-2.0
import {
  isKnownRole,
  ROLE_NAME_PATTERN,
  ScenarioSectionFileSchema,
  type ScenarioSectionFile,
} from '@otheater/core';
import { parseWorkflowYaml } from '@otheater/workflows';
import { z } from 'zod';
import { ScenarioCatalog } from '../../scenarios/catalog.js';
import { templateProblems } from '../../scenarios/template-rules.js';
import { SOFTWARE_PROFILE_ID } from '../../project/profiles.js';
import { BundleRejection } from '../errors.js';
import { BUNDLE_MANIFEST_FILE, BundleFileEntrySchema, describeIssue } from '../manifest.js';
import { NO_PERMISSIONS } from '../permissions.js';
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
 * The `scenarios` section of a bundle (plan of Phase 11c, P8). In `bundle.yaml`:
 *
 * ```yaml
 * scenarios:
 *   - path: scenarios/docs-site.yaml      # kind: scenario_template
 *     sha256: "..."
 *   - path: scenarios/docs-profile.yaml   # kind: project_profile
 *     sha256: "..."
 * ```
 *
 * A file is a scenario template or a project profile (`ScenarioSectionFileSchema`, in
 * `@otheater/core`, told apart by `kind`); both are data, never code. They are saved in the
 * registry of `scenarios/catalog.ts` under the name `<bundle>/<id>`. The rules that are not in the
 * plan are [proposta]:
 * - a template is over one of the official types and never adds one (`templateProblems`);
 * - a role a template cites is valid when the role registry knows it, or when it is one of the
 *   bundle's own (`<bundle>/<role>`, which the `roles` section of the same bundle registers; P3);
 *   it is checked again when a scenario is made (`scenarios.templates.roles`);
 * - the workflow a template names is checked when a scenario is made, not here: the installer
 *   prepares every section before it saves any, so the workflow of the same bundle is not in the
 *   library yet;
 * - `bundles.sections.scenarios.max_templates` and `max_profiles` limit what one bundle brings;
 * - what is saved is one entry of the catalog per bundle; installing the bundle again replaces it.
 */

export const SCENARIOS_SECTION = 'scenarios';

const SCENARIO_FILE = /\.ya?ml$/iu;

const ScenariosValueSchema = z
  .array(
    BundleFileEntrySchema.refine((entry) => SCENARIO_FILE.test(entry.path), {
      path: ['path'],
      message: 'a scenario file ends in .yaml or .yml',
    }),
  )
  .min(1);

export interface ScenariosSectionDeps {
  readonly catalog: ScenarioCatalog;
  /** The ids of the official scenario types (`OFFICIAL_SCENARIO_TYPES`). */
  readonly baseTypes: () => readonly string[];
}

interface PreparedFile {
  readonly path: string;
  readonly file: ScenarioSectionFile;
}

function refOf(file: ScenarioSectionFile): string {
  return `${file.kind === 'scenario_template' ? 'template' : 'profile'}:${file.id}`;
}

export function createScenariosSection(deps: ScenariosSectionDeps): BundleSection {
  const { catalog } = deps;

  const states = async (
    bundleId: string,
    prepared: readonly PreparedFile[],
  ): Promise<SavedItem[]> => {
    const saved = await catalog.bundle(bundleId);
    return prepared.map((entry) => ({
      ref: refOf(entry.file),
      active: saved?.enabled === true,
    }));
  };

  const commit = async (
    prepared: readonly PreparedFile[],
    bundleId: string,
    context: CommitContext,
  ): Promise<CommittedSection> => {
    const before = await catalog.bundle(bundleId);
    const enabled =
      context.activate === 'always' ||
      (context.activate === 'when_none' && (before === undefined || before.enabled));
    await catalog.putBundle(bundleId, { enabled, files: prepared.map((entry) => entry.file) });
    return {
      saved: await states(bundleId, prepared),
      undo: async () => {
        try {
          if (before === undefined) await catalog.removeBundle(bundleId);
          else await catalog.putBundle(bundleId, before);
        } catch {
          // `undo` does its best and does not throw; the catalog is read at each use.
        }
      },
    };
  };

  return {
    name: SCENARIOS_SECTION,

    files(value, settings) {
      const path = `${BUNDLE_MANIFEST_FILE}: ${SCENARIOS_SECTION}`;
      const result = ScenariosValueSchema.safeParse(value);
      if (!result.success) {
        const shown = result.error.issues.slice(0, 5).map(describeIssue).join('; ');
        throw new BundleRejection(
          'section_invalid',
          path,
          `${path} is not a list of scenario files: ${shown}`,
        );
      }
      const { max_templates: maxTemplates, max_profiles: maxProfiles } =
        settings.sections.scenarios;
      const max = maxTemplates + maxProfiles;
      if (result.data.length > max) {
        throw new BundleRejection(
          'limits',
          path,
          `${path} lists ${String(result.data.length)} files; bundles.sections.scenarios allows ${String(max)} (max_templates ${String(maxTemplates)} + max_profiles ${String(maxProfiles)})`,
        );
      }
      return result.data;
    },

    async prepare(files: readonly LoadedBundleFile[], context: PrepareContext) {
      const { bundleId, settings } = context;
      const problems: { path: string; text: string }[] = [];
      const prepared: PreparedFile[] = [];
      const seen = new Set<string>();
      for (const file of files) {
        const text = decodeUtf8(file.bytes, file.path);
        const parsed = parseWorkflowYaml(text, { maxBytes: 512 * 1024, maxAliases: 10 });
        if (!parsed.ok) {
          problems.push({
            path: file.path,
            text: `${file.path}: ${parsed.errors.map((error) => error.message).join('; ')}`,
          });
          continue;
        }
        const result = ScenarioSectionFileSchema.safeParse(parsed.value);
        if (!result.success) {
          const shown = result.error.issues.slice(0, 5).map(describeIssue).join('; ');
          problems.push({ path: file.path, text: `${file.path}: ${shown}` });
          continue;
        }
        const ref = refOf(result.data);
        if (seen.has(ref)) {
          problems.push({ path: file.path, text: `${file.path}: ${ref} is already in the bundle` });
          continue;
        }
        seen.add(ref);
        prepared.push({ path: file.path, file: result.data });
      }

      const templates = prepared.filter((entry) => entry.file.kind === 'scenario_template');
      const profiles = prepared.filter((entry) => entry.file.kind === 'project_profile');
      const limits = settings.sections.scenarios;
      if (templates.length > limits.max_templates) {
        throw new BundleRejection(
          'limits',
          `${BUNDLE_MANIFEST_FILE}: ${SCENARIOS_SECTION}`,
          `the bundle ${bundleId} has ${String(templates.length)} templates; bundles.sections.scenarios.max_templates is ${String(limits.max_templates)}`,
        );
      }
      if (profiles.length > limits.max_profiles) {
        throw new BundleRejection(
          'limits',
          `${BUNDLE_MANIFEST_FILE}: ${SCENARIOS_SECTION}`,
          `the bundle ${bundleId} has ${String(profiles.length)} profiles; bundles.sections.scenarios.max_profiles is ${String(limits.max_profiles)}`,
        );
      }

      const profileIds = new Set(profiles.map((entry) => entry.file.id));
      const baseTypes = deps.baseTypes();
      for (const entry of prepared) {
        if (entry.file.kind !== 'scenario_template') continue;
        const template = entry.file;
        for (const text of templateProblems(template, baseTypes)) {
          problems.push({ path: entry.path, text: `${entry.path}: ${text}` });
        }
        for (const role of template.roles) {
          const own = role.startsWith(`${bundleId}/`) && ROLE_NAME_PATTERN.test(role);
          if (!own && !isKnownRole(role)) {
            problems.push({
              path: entry.path,
              text: `${entry.path}: the role ${role} is not known (the role registry has no such role and it is not of this bundle)`,
            });
          }
        }
        if (template.profile !== undefined) {
          const ref = template.profile;
          const ok =
            ref === SOFTWARE_PROFILE_ID ||
            profileIds.has(ref) ||
            (ref.includes('/') && (await catalog.profile(ref)) !== undefined) ||
            (ref.startsWith(`${bundleId}/`) && profileIds.has(ref.slice(bundleId.length + 1)));
          if (!ok) {
            problems.push({
              path: entry.path,
              text: `${entry.path}: the profile ${ref} is neither ${SOFTWARE_PROFILE_ID}, a profile of this bundle nor an installed one`,
            });
          }
        }
      }

      const first = problems[0];
      if (first !== undefined) {
        throw new BundleRejection(
          'section_invalid',
          first.path,
          `the scenarios of the bundle ${bundleId} are not valid: ${problems.map((problem) => problem.text).join(' | ')}`,
        );
      }

      const items: BundleItem[] = prepared.map((entry) => ({
        ref: refOf(entry.file),
        path: entry.path,
        description: entry.file.description ?? entry.file.title,
      }));
      const section: PreparedSection = {
        items,
        // A template asks for nothing by itself: its workflow and its roles are the permissions of
        // the sections that bring them.
        permissions: NO_PERMISSIONS,
        commit: (commitContext) => commit(prepared, bundleId, commitContext),
        states: () => states(bundleId, prepared),
      };
      return section;
    },

    async checkRemovable() {
      // A scenario made from a template keeps its own record (the `configOverride`, the binding),
      // so nothing is in use because of the template.
    },

    async remove(context: InstalledSectionContext, removed: (ref: string) => void) {
      await catalog.removeBundle(context.bundleId);
      for (const ref of context.refs) removed(ref);
    },

    async enable(context: InstalledSectionContext) {
      await catalog.setEnabled(context.bundleId, true);
    },

    async disable(context: InstalledSectionContext) {
      await catalog.setEnabled(context.bundleId, false);
    },
  };
}
