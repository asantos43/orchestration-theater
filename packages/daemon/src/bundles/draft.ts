// SPDX-License-Identifier: MPL-2.0
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  BUNDLE_MANIFEST_FILE,
  BUNDLE_SIGNATURE_SUFFIX,
  buildBundleManifest,
  isBundleRelativePath,
  sha256Of,
} from './manifest.js';

/**
 * A bundle drafted by the `bundle-author` workflow (Phase 11c, P15, D13). The agent writes a list
 * of files (`{path, content}`); the daemon, not the agent, writes the `bundle.yaml` that lists
 * them with their SHA-256 ("sealing" the draft). Doing it in code keeps the hashes right, and means
 * the one thing the model must get right is the content of each section file. [proposta]
 *
 * The draft is never signed (a signature is the author's own act, with their key) and never
 * installed: `validate_bundle` reads it back with the installer's validator and `deliver_bundle`
 * puts it in a folder or a branch.
 */

/** One file of a draft: the path inside the bundle and its text. */
export interface DraftFile {
  readonly path: string;
  readonly content: string;
}

export interface DraftInput {
  readonly id: string;
  readonly version: string;
  readonly description?: string | undefined;
  readonly files: readonly DraftFile[];
}

/**
 * The order the sections are written in `bundle.yaml`: the one the installer registers them in
 * (the installer reads them in the order of the manifest). A name that is not here goes last, so
 * the validator reports it as `unknown_section`.
 */
export const DRAFT_SECTION_ORDER = [
  'workflows',
  'roles',
  'prompts',
  'docs',
  'plugins',
  'scenarios',
  'presets',
] as const;

/** Where a draft's plugin code lives: the section whose paths `generate_plugin_code: off` refuses. */
export const DRAFT_PLUGIN_SECTION = 'plugins';

const SECTION_NAME = /^[a-z][a-z0-9_]*$/;
const HEADER_KEYS: ReadonlySet<string> = new Set([
  'manifest_version',
  'id',
  'version',
  'description',
  'requires',
]);

/** A draft sealed: the files as bytes, the text of `bundle.yaml` and its hash. */
export interface SealedDraft {
  readonly manifest: string;
  /** Every file but `bundle.yaml`, in the order of the manifest. */
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  /** `sha256:<hex>` of `bundle.yaml`, the same the validator reads back. */
  readonly hash: string;
  /** The draft carries the code of a plugin (a `plugins/` file). */
  readonly plugin: boolean;
}

/** The list of files is not a bundle (reason `draft_files` of `bundle.draft.invalid`). */
export interface DraftFilesProblem {
  readonly ok: false;
  readonly path: string;
  readonly message: string;
}

export type SealResult = ({ readonly ok: true } & SealedDraft) | DraftFilesProblem;

function problem(path: string, message: string): DraftFilesProblem {
  return { ok: false, path, message };
}

/**
 * Checks the list of files of a draft and writes its `bundle.yaml`. Refuses (a {@link
 * DraftFilesProblem}, not a throw): an empty list; a path that is not relative or leaves the
 * folder; the same path twice; `bundle.yaml` or a signature among the files (the daemon writes the
 * first and the author makes the second); a file at the root (it belongs to no section); a first
 * folder that cannot be the name of a section; and, with `allowPlugin: false`
 * (`bundle_author.generate_plugin_code: off`), any file of `plugins/`.
 */
export function sealDraft(
  input: DraftInput,
  options: { readonly allowPlugin: boolean },
): SealResult {
  if (input.files.length === 0) return problem('', 'the draft has no file');
  const seen = new Set<string>();
  const bySection = new Map<string, { path: string; bytes: Uint8Array }[]>();
  const encoder = new TextEncoder();
  for (const file of input.files) {
    const { path } = file;
    if (path === BUNDLE_MANIFEST_FILE || path.endsWith(BUNDLE_SIGNATURE_SUFFIX)) {
      return problem(
        path,
        `${path}: the manifest and the signature are not part of a draft (the daemon writes bundle.yaml; the signature is the author's)`,
      );
    }
    if (!isBundleRelativePath(path)) {
      return problem(path, `${path}: not a relative path written with / inside the bundle`);
    }
    if (seen.has(path)) return problem(path, `${path}: listed twice`);
    seen.add(path);
    const slash = path.indexOf('/');
    if (slash === -1) {
      return problem(path, `${path}: a file at the root belongs to no section`);
    }
    const section = path.slice(0, slash);
    if (!SECTION_NAME.test(section) || HEADER_KEYS.has(section)) {
      return problem(path, `${path}: ${section} cannot be the name of a section`);
    }
    if (section === DRAFT_PLUGIN_SECTION && !options.allowPlugin) {
      return problem(
        path,
        `${path}: the code of a plugin is off (bundle_author.generate_plugin_code)`,
      );
    }
    const list = bySection.get(section) ?? [];
    list.push({ path, bytes: encoder.encode(file.content) });
    bySection.set(section, list);
  }
  const known = DRAFT_SECTION_ORDER.filter((name) => bySection.has(name));
  const unknown = [...bySection.keys()].filter(
    (name) => !(DRAFT_SECTION_ORDER as readonly string[]).includes(name),
  );
  const names = [...known, ...unknown.sort()];
  const sections = names.map((name) => ({ name, files: bySection.get(name) ?? [] }));
  const manifest = buildBundleManifest({
    id: input.id,
    version: input.version,
    description: input.description,
    sections,
  });
  return {
    ok: true,
    manifest,
    files: sections.flatMap((section) => section.files),
    hash: sha256Of(encoder.encode(manifest)),
    plugin: bySection.has(DRAFT_PLUGIN_SECTION),
  };
}

/** Writes a sealed draft in `dir` (`bundle.yaml` and the files, with their folders). */
export async function writeDraft(dir: string, draft: SealedDraft): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, BUNDLE_MANIFEST_FILE), draft.manifest);
  for (const file of draft.files) {
    const target = join(dir, ...file.path.split('/'));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.bytes);
  }
}
