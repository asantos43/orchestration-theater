// SPDX-License-Identifier: MPL-2.0
import { isOfficialRoleId, ROLE_NAME_PATTERN, SCENARIO_RECORD_KINDS } from '@otheater/core';
import { z } from 'zod';
import {
  DEFAULT_BUNDLE_DOCS_SECTION_SETTINGS,
  DEFAULT_BUNDLE_DOCS_SETTINGS,
  type BundlesSettings,
} from '../config.js';
import type { BundleDocFormat, BundleDocsStore, StoredDoc } from '../docs/store.js';
import { BundleRejection } from '../errors.js';
import {
  BUNDLE_MANIFEST_FILE,
  BundleFileEntrySchema,
  describeIssue,
  sha256Hex,
} from '../manifest.js';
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
 * The `docs` section of a bundle (plan of Phase 11c, P10, N327 and D10): the manuals, runbooks and
 * policies a bundle brings, as `.md` and `.txt` files. In `bundle.yaml`:
 *
 * ```yaml
 * docs:
 *   - path: docs/runbook.md
 *     sha256: "..."
 *     title: Deploy runbook        # optional; else the first heading, else the file name
 *     tags: [deploy, ops]          # optional
 *     roles: [actor, legal]        # the roles that may read it (bundles.docs.access: declared_roles)
 *     scenarios: [project, task]   # optional; the kinds of scenario that may read it; none: every kind
 * ```
 *
 * Every file is covered by the manifest hashes. The rules that are not in the plan are [proposta]:
 * - a `roles` entry is a role name: `legal` is the role `<bundle id>/legal` of the bundle itself,
 *   `acme/legal` is that role written in full and `actor` is an official role; a document that
 *   names no role is read by no role under `declared_roles` (the safe side), and by every role
 *   under `all_roles`;
 * - a document is UTF-8 text, not empty and at most `bundles.docs.max_file_bytes`; a bundle has at
 *   most `bundles.sections.docs.max_docs` of them; images, diagrams and PDF are not read (D10);
 * - the text is copied into the daemon's store when the bundle is installed (`bundle-docs.json`), so
 *   it does not depend on where the bundle came from;
 * - `enable` and `disable` put the documents of the bundle in and out of the index and the tools;
 *   `bundles.packages.activate` `never` installs them disabled;
 * - reading a document changes nothing, so the section asks for no permission.
 */

export const DOCS_SECTION = 'docs';

const DOC_FILE = /\.(md|txt)$/iu;
const TAG = /^[a-z0-9][a-z0-9_-]{0,39}$/u;
const HEADING = /^#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/mu;

/** An entry of the `docs` section: the file and what says who may read it. */
const DocEntrySchema = BundleFileEntrySchema.extend({
  title: z.string().trim().min(1).max(200).optional(),
  tags: z
    .array(z.string().trim().toLowerCase().regex(TAG, 'a tag is lowercase, with digits, _ and -'))
    .max(20)
    .optional(),
  roles: z.array(z.string().regex(ROLE_NAME_PATTERN, 'a role name')).max(50).optional(),
  scenarios: z.array(z.enum(SCENARIO_RECORD_KINDS)).max(SCENARIO_RECORD_KINDS.length).optional(),
}).refine((entry) => DOC_FILE.test(entry.path), {
  path: ['path'],
  message: 'a document file ends in .md or .txt',
});
type DocEntry = z.infer<typeof DocEntrySchema>;

const DocsValueSchema = z.array(DocEntrySchema).min(1);

export interface DocsSectionDeps {
  readonly store: BundleDocsStore;
}

/** The full name of a role a document cites: `legal` of the bundle `acme` is `acme/legal`; `actor` is `actor`. */
export function docRoleOf(bundleId: string, role: string): string {
  if (role.includes('/') || isOfficialRoleId(role)) return role;
  return `${bundleId}/${role}`;
}

/** The title of a document: the one the manifest gives, the first heading of a Markdown file, or the file name. */
export function docTitleOf(entry: Pick<DocEntry, 'path' | 'title'>, text: string): string {
  if (entry.title !== undefined) return entry.title;
  if (/\.md$/iu.test(entry.path)) {
    const heading = HEADING.exec(text)?.[1]?.trim();
    if (heading !== undefined && heading !== '') return heading.slice(0, 200);
  }
  const file = entry.path.slice(entry.path.lastIndexOf('/') + 1);
  return file.replace(DOC_FILE, '');
}

function docsSettingsOf(settings: BundlesSettings): {
  readonly maxDocs: number;
  readonly maxBytes: number;
} {
  return {
    maxDocs: (settings.sections.docs ?? DEFAULT_BUNDLE_DOCS_SECTION_SETTINGS).max_docs,
    maxBytes: (settings.docs ?? DEFAULT_BUNDLE_DOCS_SETTINGS).max_file_bytes,
  };
}

function parseValue(value: unknown): readonly DocEntry[] {
  const path = `${BUNDLE_MANIFEST_FILE}: ${DOCS_SECTION}`;
  const result = DocsValueSchema.safeParse(value);
  if (!result.success) {
    const shown = result.error.issues.slice(0, 5).map(describeIssue).join('; ');
    throw new BundleRejection(
      'section_invalid',
      path,
      `${path} is not a list of document files: ${shown}`,
    );
  }
  return result.data;
}

export function createDocsSection(deps: DocsSectionDeps): BundleSection {
  const { store } = deps;

  const states = async (bundleId: string, prepared: readonly StoredDoc[]) => {
    const enabled = (await store.get(bundleId))?.enabled === true;
    return prepared.map((doc): SavedItem => ({ ref: doc.path, active: enabled }));
  };

  const prepareFiles = (
    files: readonly LoadedBundleFile[],
    context: PrepareContext,
  ): PreparedSection => {
    const { bundleId } = context;
    const { maxBytes } = docsSettingsOf(context.settings);
    const entries = new Map(parseValue(context.value).map((entry) => [entry.path, entry]));
    const problems: { path: string; text: string; limit: boolean }[] = [];
    const prepared: StoredDoc[] = [];
    for (const file of files) {
      const entry = entries.get(file.path);
      if (entry === undefined) {
        problems.push({
          path: file.path,
          text: `${file.path}: not listed in the docs section`,
          limit: false,
        });
        continue;
      }
      if (file.bytes.length > maxBytes) {
        problems.push({
          path: file.path,
          text: `${file.path}: ${String(file.bytes.length)} bytes; bundles.docs.max_file_bytes is ${String(maxBytes)}`,
          limit: true,
        });
        continue;
      }
      const text = decodeUtf8(file.bytes, file.path);
      if (text.trim() === '') {
        problems.push({
          path: file.path,
          text: `${file.path}: the document is empty`,
          limit: false,
        });
        continue;
      }
      const format: BundleDocFormat = /\.md$/iu.test(file.path) ? 'md' : 'txt';
      prepared.push({
        path: file.path,
        sha256: sha256Hex(file.bytes),
        format,
        title: docTitleOf(entry, text),
        tags: [...new Set(entry.tags ?? [])],
        roles: [...new Set((entry.roles ?? []).map((role) => docRoleOf(bundleId, role)))],
        scenarios: [...new Set(entry.scenarios ?? [])],
        text,
      });
    }
    const first = problems[0];
    if (first !== undefined) {
      throw new BundleRejection(
        problems.every((problem) => problem.limit) ? 'limits' : 'section_invalid',
        first.path,
        `the documents of the bundle ${bundleId} are not valid: ${problems.map((problem) => problem.text).join(' | ')}`,
      );
    }

    const items: BundleItem[] = prepared.map((doc) => ({
      ref: doc.path,
      path: doc.path,
      description: `${doc.title}${
        doc.tags.length === 0 ? '' : ` [${doc.tags.join(', ')}]`
      }; read by ${doc.roles.length === 0 ? 'no declared role' : doc.roles.join(', ')}${
        doc.scenarios.length === 0 ? '' : `; only in ${doc.scenarios.join(', ')} scenarios`
      }`,
    }));

    const commit = async (commitContext: CommitContext): Promise<CommittedSection> => {
      const previous = await store.put({
        bundle: bundleId,
        enabled: commitContext.activate !== 'never',
        docs: prepared,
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
      permissions: NO_PERMISSIONS,
      commit,
      states: () => states(bundleId, prepared),
    };
  };

  return {
    name: DOCS_SECTION,

    files(value, settings) {
      const entries = parseValue(value);
      const { maxDocs } = docsSettingsOf(settings);
      if (entries.length > maxDocs) {
        const path = `${BUNDLE_MANIFEST_FILE}: ${DOCS_SECTION}`;
        throw new BundleRejection(
          'limits',
          path,
          `${path} lists ${String(entries.length)} documents; bundles.sections.docs.max_docs is ${String(maxDocs)}`,
        );
      }
      return entries.map(({ path, sha256 }) => ({ path, sha256 }));
    },

    prepare(files: readonly LoadedBundleFile[], context: PrepareContext): Promise<PreparedSection> {
      // A file that is not text throws while it is read: that is a rejection, not a throw.
      return new Promise((resolve) => {
        resolve(prepareFiles(files, context));
      });
    },

    // A document is text, never "in use" in a way that blocks removing it.
    checkRemovable() {
      return Promise.resolve();
    },

    async remove(context: InstalledSectionContext, removed: (ref: string) => void) {
      const entry = await store.get(context.bundleId);
      await store.remove(context.bundleId);
      for (const doc of entry?.docs ?? []) removed(doc.path);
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
