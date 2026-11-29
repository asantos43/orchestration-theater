// SPDX-License-Identifier: MPL-2.0
import { isOfficialRoleId } from '@otheater/core';
import { z } from 'zod';
import { BundleRejection } from '../errors.js';
import {
  BUNDLE_MANIFEST_FILE,
  BundleFileEntrySchema,
  describeIssue,
  sha256Hex,
} from '../manifest.js';
import { DEFAULT_BUNDLE_PROMPTS_SETTINGS } from '../config.js';
import { NO_PERMISSIONS, type BundlePermissions } from '../permissions.js';
import type { BundlePromptStore } from '../prompts-store.js';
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
 * The `prompts` section of a bundle (plan of Phase 11c, P4): the role prompts a bundle brings. In
 * `bundle.yaml`:
 *
 * ```yaml
 * prompts:
 *   - path: prompts/legal.md
 *     sha256: "..."
 * ```
 *
 * Every file is covered by the manifest hashes, like the files of any other section. The rules
 * that are not in the plan are [proposta]:
 * - the role comes from the file name: `prompts/legal.md` is the prompt of `<bundle id>/legal` (a
 *   role the bundle's own `roles` section registers); a file named as an official role
 *   (`prompts/actor.md`) is a prompt for that official role, in the `bundle` layer, and is refused
 *   unless `prompts.bundle.official_roles` is `allow`;
 * - a prompt is plain Markdown text, not empty and at most `bundles.sections.prompts.max_prompt_bytes`;
 *   a bundle has at most `max_prompts` of them;
 * - the text is copied into the daemon's store when the bundle is installed, so it does not depend
 *   on where the bundle came from. A prompt for a role the registry does not have is kept but not
 *   read (the role may be registered later);
 * - `enable` and `disable` put the prompts of the bundle in and out of the `bundle` layer;
 *   `bundles.packages.activate` `never` installs them disabled.
 */

export const PROMPTS_SECTION = 'prompts';

const PROMPT_FILE = /\.md$/iu;
/** The part of the file name that names the role: a role id (lowercase, digits and `_`). */
const PROMPT_STEM = /^[a-z][a-z0-9_]*$/u;

const PromptsValueSchema = z
  .array(
    BundleFileEntrySchema.refine((entry) => PROMPT_FILE.test(entry.path), {
      path: ['path'],
      message: 'a prompt file ends in .md',
    }),
  )
  .min(1);

export interface PromptsSectionDeps {
  readonly store: BundlePromptStore;
  /** `prompts.bundle.official_roles` is `allow`, asked when a bundle is prepared. */
  readonly allowOfficial?: (() => boolean) | undefined;
}

/** The role a prompt file is for: `legal.md` of the bundle `acme` is `acme/legal`; `actor.md` is `actor`. */
export function promptRoleOf(bundleId: string, path: string): string | null {
  const file = path.slice(path.lastIndexOf('/') + 1);
  const stem = file.replace(PROMPT_FILE, '');
  if (!PROMPT_STEM.test(stem)) return null;
  return isOfficialRoleId(stem) ? stem : `${bundleId}/${stem}`;
}

/** [proposta] A prompt for an official role asks for the effect `prompt_override`, shown in the preview. */
const OVERRIDE_PERMISSIONS: BundlePermissions = { ...NO_PERMISSIONS, effects: ['prompt_override'] };

interface PreparedPrompt {
  readonly role: string;
  readonly path: string;
  readonly sha256: string;
  readonly text: string;
}

export function createPromptsSection(deps: PromptsSectionDeps): BundleSection {
  const { store } = deps;

  const states = async (bundleId: string, prepared: readonly PreparedPrompt[]) => {
    const enabled = (await store.get(bundleId))?.enabled === true;
    return prepared.map((prompt): SavedItem => ({ ref: prompt.role, active: enabled }));
  };

  const prepareFiles = (
    files: readonly LoadedBundleFile[],
    context: PrepareContext,
  ): PreparedSection => {
    const { bundleId } = context;
    const maxBytes = (context.settings.sections.prompts ?? DEFAULT_BUNDLE_PROMPTS_SETTINGS)
      .max_prompt_bytes;
    const problems: { path: string; text: string }[] = [];
    const prepared: PreparedPrompt[] = [];
    const seen = new Map<string, string>();
    for (const file of files) {
      const role = promptRoleOf(bundleId, file.path);
      if (role === null) {
        problems.push({
          path: file.path,
          text: `${file.path}: the file name is not a role name (lowercase letters, digits and _, starting with a letter)`,
        });
        continue;
      }
      if (isOfficialRoleId(role) && deps.allowOfficial?.() !== true) {
        problems.push({
          path: file.path,
          text: `${file.path}: it is a prompt for the official role ${role}, and prompts.bundle.official_roles is "deny"`,
        });
        continue;
      }
      const before = seen.get(role);
      if (before !== undefined) {
        problems.push({
          path: file.path,
          text: `${file.path}: ${before} already is the prompt of ${role}`,
        });
        continue;
      }
      if (file.bytes.length > maxBytes) {
        problems.push({
          path: file.path,
          text: `${file.path}: ${String(file.bytes.length)} bytes; bundles.sections.prompts.max_prompt_bytes is ${String(maxBytes)}`,
        });
        continue;
      }
      const text = decodeUtf8(file.bytes, file.path);
      if (text.trim() === '') {
        problems.push({ path: file.path, text: `${file.path}: the prompt is empty` });
        continue;
      }
      seen.set(role, file.path);
      prepared.push({ role, path: file.path, sha256: sha256Hex(file.bytes), text });
    }
    const first = problems[0];
    if (first !== undefined) {
      throw new BundleRejection(
        'section_invalid',
        first.path,
        `the prompts of the bundle ${bundleId} are not valid: ${problems.map((problem) => problem.text).join(' | ')}`,
      );
    }

    const items: BundleItem[] = prepared.map((prompt) => ({
      ref: prompt.role,
      path: prompt.path,
      description: isOfficialRoleId(prompt.role)
        ? `a prompt for the official role ${prompt.role}, in the bundle layer`
        : `the prompt of the role ${prompt.role}`,
    }));

    const commit = async (commitContext: CommitContext): Promise<CommittedSection> => {
      const previous = await store.put({
        bundle: bundleId,
        enabled: commitContext.activate !== 'never',
        prompts: prepared.map(({ role, path, sha256, text }) => ({ role, path, sha256, text })),
      });
      return {
        saved: await states(bundleId, prepared),
        undo: async () => {
          try {
            await store.restore(bundleId, previous);
          } catch {
            // best effort: the contract of `undo` is that it does not throw
          }
        },
      };
    };

    return {
      items,
      permissions: prepared.some((prompt) => isOfficialRoleId(prompt.role))
        ? OVERRIDE_PERMISSIONS
        : NO_PERMISSIONS,
      commit,
      states: () => states(bundleId, prepared),
    };
  };

  return {
    name: PROMPTS_SECTION,

    files(value, settings) {
      const path = `${BUNDLE_MANIFEST_FILE}: ${PROMPTS_SECTION}`;
      const result = PromptsValueSchema.safeParse(value);
      if (!result.success) {
        const shown = result.error.issues.slice(0, 5).map(describeIssue).join('; ');
        throw new BundleRejection(
          'section_invalid',
          path,
          `${path} is not a list of prompt files: ${shown}`,
        );
      }
      const max = (settings.sections.prompts ?? DEFAULT_BUNDLE_PROMPTS_SETTINGS).max_prompts;
      if (result.data.length > max) {
        throw new BundleRejection(
          'limits',
          path,
          `${path} lists ${String(result.data.length)} prompts; bundles.sections.prompts.max_prompts is ${String(max)}`,
        );
      }
      return result.data;
    },

    prepare(files: readonly LoadedBundleFile[], context: PrepareContext): Promise<PreparedSection> {
      // A file that is not text throws while it is read: that is a rejection, not a throw.
      return new Promise((resolve) => {
        resolve(prepareFiles(files, context));
      });
    },

    // A prompt is text, never "in use" in a way that blocks removing it.
    checkRemovable() {
      return Promise.resolve();
    },

    async remove(context: InstalledSectionContext, removed: (ref: string) => void) {
      const entry = await store.get(context.bundleId);
      await store.remove(context.bundleId);
      for (const prompt of entry?.prompts ?? []) removed(prompt.role);
    },

    async enable(context: InstalledSectionContext) {
      if ((await store.get(context.bundleId)) !== undefined) {
        await store.setEnabled(context.bundleId, true);
      }
    },

    async disable(context: InstalledSectionContext) {
      if ((await store.get(context.bundleId)) !== undefined) {
        await store.setEnabled(context.bundleId, false);
      }
    },
  };
}
