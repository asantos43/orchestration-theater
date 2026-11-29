// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import { WORKFLOW_ID_PATTERN, WORKFLOW_VERSION_PATTERN } from '@otheater/core';
import { parseWorkflowYaml } from '@otheater/workflows';
import { z } from 'zod';
import { BundleRejection } from './errors.js';

/**
 * The manifest of a bundle, `bundle.yaml` (plan of Phase 11c, P5; it replaces the `package.yaml` of
 * Phase 11b, D1/N339, with no compatibility). Every name here is [proposta] but the ones the plan
 * fixes (`manifest_version`, `id`, `version`, `description`, `requires`, the sections, the `sha256`
 * of each file, the signature `bundle.yaml.sshsig` and its namespace `otheater-bundle`):
 *
 * - a bundle folder holds `bundle.yaml` and the files its sections list; the signature is
 *   `bundle.yaml.sshsig`, made over the exact bytes of `bundle.yaml`;
 * - the header is `manifest_version` (1), `id`, `version`, `description` and `requires` (the oldest
 *   OTheater it runs on); every other top-level key is a section, and the section registry
 *   (`sections.ts`) decides which ones the daemon knows;
 * - a section lists its files, each with the SHA-256 of its bytes, so the one signature over the
 *   manifest covers every file: a file changed after signing no longer matches its hash and the
 *   bundle is refused.
 */

export const BUNDLE_MANIFEST_FILE = 'bundle.yaml';
export const BUNDLE_SIGNATURE_SUFFIX = '.sshsig';
export const BUNDLE_MANIFEST_MAX_BYTES = 64 * 1024;
/** The only `manifest_version` this daemon reads. */
export const BUNDLE_MANIFEST_VERSION = 1;

const SHA256_HEX = /^[0-9a-f]{64}$/;
const PATH_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** The keys of the header; every other key of `bundle.yaml` is the name of a section. */
const HEADER_KEYS = ['manifest_version', 'id', 'version', 'description', 'requires'] as const;
const SECTION_NAME = /^[a-z][a-z0-9_]*$/;

/**
 * A path inside the bundle: written with `/`, relative, no `.` or `..`. It is checked as text,
 * before any file is touched; reading it also checks what is on disk.
 */
export function isBundleRelativePath(path: string): boolean {
  if (path.length > 200) return false;
  const segments = path.split('/');
  return segments.every((segment) => PATH_SEGMENT.test(segment) && segment !== '..');
}

/** A file a section lists: where it is in the bundle and the SHA-256 of its bytes. */
export const BundleFileEntrySchema = z.strictObject({
  path: z.string().refine(isBundleRelativePath, 'a relative path written with /'),
  sha256: z.string().regex(SHA256_HEX, 'the SHA-256 of the file, in lowercase hexadecimal'),
});
export type BundleFileEntry = z.infer<typeof BundleFileEntrySchema>;

export const BundleHeaderSchema = z.strictObject({
  manifest_version: z.literal(BUNDLE_MANIFEST_VERSION),
  id: z.string().regex(WORKFLOW_ID_PATTERN, 'an id is lowercase, with _ or -'),
  version: z.string().regex(WORKFLOW_VERSION_PATTERN, 'a version is semver (1.0.0)'),
  description: z.string().max(2000).optional(),
  /** The oldest versions of what the bundle needs; only `otheater` is read in this step. */
  requires: z
    .strictObject({
      otheater: z.string().regex(WORKFLOW_VERSION_PATTERN, 'a version is semver (0.5.0)'),
    })
    .optional(),
});
export type BundleHeader = z.infer<typeof BundleHeaderSchema>;

/** A manifest as read: the validated header and the raw value of each section (a section checks its own). */
export interface ParsedBundleManifest {
  readonly header: BundleHeader;
  /** By the name of the section, in the order of the file. */
  readonly sections: ReadonlyMap<string, unknown>;
}

/** `sha256:<hex>` of some bytes: the hash recorded for a bundle and for its manifest. */
export function sha256Of(bytes: Uint8Array): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

/** The bare hexadecimal SHA-256 of some bytes, as a manifest writes it. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function describeIssue(issue: { path: PropertyKey[]; message: string }): string {
  const where = issue.path.map(String).join('.');
  return `${where === '' ? '(root)' : where}: ${issue.message}`;
}

/**
 * Reads the text of `bundle.yaml`. Throws `BundleRejection` (`manifest`) saying what is wrong and
 * where. Which sections exist is not decided here: the caller asks the section registry.
 */
export function parseBundleManifest(text: string): ParsedBundleManifest {
  const parsed = parseWorkflowYaml(text, { maxBytes: BUNDLE_MANIFEST_MAX_BYTES, maxAliases: 10 });
  if (!parsed.ok) {
    throw new BundleRejection(
      'manifest',
      BUNDLE_MANIFEST_FILE,
      `${BUNDLE_MANIFEST_FILE} is not valid YAML: ${parsed.errors.map((error) => error.message).join('; ')}`,
    );
  }
  const value = parsed.value;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BundleRejection(
      'manifest',
      BUNDLE_MANIFEST_FILE,
      `${BUNDLE_MANIFEST_FILE} is not a map of keys`,
    );
  }
  const record = value as Record<string, unknown>;
  const headerInput: Record<string, unknown> = {};
  const sections = new Map<string, unknown>();
  for (const [key, entry] of Object.entries(record)) {
    if ((HEADER_KEYS as readonly string[]).includes(key)) {
      headerInput[key] = entry;
    } else if (SECTION_NAME.test(key)) {
      sections.set(key, entry);
    } else {
      throw new BundleRejection(
        'manifest',
        `${BUNDLE_MANIFEST_FILE}: ${key}`,
        `${BUNDLE_MANIFEST_FILE}: ${key} is not a header key or the name of a section (a section is lowercase, with _)`,
      );
    }
  }
  if (typeof headerInput.manifest_version === 'number' && headerInput.manifest_version !== 1) {
    throw new BundleRejection(
      'manifest',
      `${BUNDLE_MANIFEST_FILE}: manifest_version`,
      `${BUNDLE_MANIFEST_FILE}: manifest_version ${String(headerInput.manifest_version)} is not supported (this daemon reads ${String(BUNDLE_MANIFEST_VERSION)})`,
    );
  }
  const result = BundleHeaderSchema.safeParse(headerInput);
  if (!result.success) {
    const shown = result.error.issues.slice(0, 5).map(describeIssue).join('; ');
    const first = result.error.issues[0]?.path.map(String).join('.') ?? '';
    throw new BundleRejection(
      'manifest',
      first === '' ? BUNDLE_MANIFEST_FILE : `${BUNDLE_MANIFEST_FILE}: ${first}`,
      `${BUNDLE_MANIFEST_FILE} is not valid: ${shown}`,
    );
  }
  if (sections.size === 0) {
    throw new BundleRejection(
      'manifest',
      BUNDLE_MANIFEST_FILE,
      `${BUNDLE_MANIFEST_FILE} has no section: a bundle brings something`,
    );
  }
  return { header: result.data, sections };
}

/**
 * One section of a manifest to write: the name, the files it lists and, for a section that can cite
 * what it does not carry (the `plugins` one), the refs it cites.
 */
export interface BundleSectionToWrite {
  readonly name: string;
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  readonly refs?: readonly string[] | undefined;
}

/**
 * The text of a `bundle.yaml` for some files: what an author signs. Strings are written as JSON,
 * which is also valid YAML. The order of the sections and of their files is the one given.
 */
export function buildBundleManifest(input: {
  readonly id: string;
  readonly version: string;
  readonly description?: string | undefined;
  readonly requires?: { readonly otheater: string } | undefined;
  readonly sections: readonly BundleSectionToWrite[];
}): string {
  const lines = [
    `manifest_version: ${String(BUNDLE_MANIFEST_VERSION)}`,
    `id: ${JSON.stringify(input.id)}`,
    `version: ${JSON.stringify(input.version)}`,
  ];
  if (input.description !== undefined)
    lines.push(`description: ${JSON.stringify(input.description)}`);
  if (input.requires !== undefined) {
    lines.push('requires:', `  otheater: ${JSON.stringify(input.requires.otheater)}`);
  }
  for (const section of input.sections) {
    lines.push(`${section.name}:`);
    for (const file of section.files) {
      lines.push(
        `  - path: ${JSON.stringify(file.path)}`,
        `    sha256: ${JSON.stringify(sha256Hex(file.bytes))}`,
      );
    }
    for (const ref of section.refs ?? []) lines.push(`  - ref: ${JSON.stringify(ref)}`);
  }
  return `${lines.join('\n')}\n`;
}
