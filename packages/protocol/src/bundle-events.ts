// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the events of the bundles (Phase 11c, P5; they replace the `workflow.package.*` of
 * Phase 11b, D1/N339). Registered in `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1;
 * strict objects. [proposta] The names of the fields and of the reasons. The signature states
 * mirror `BUNDLE_SIGNATURE_STATES` of the daemon (the protocol does not import it).
 */

const BundleIdSchema = z.string().min(1);
const SignatureStateSchema = z.enum(['verified', 'invalid', 'unverified', 'absent', 'skipped']);

/** Where a bundle came from: a local folder, or a git repository pinned to a commit. */
export const BundleOriginSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('file'), path: z.string().min(1) }),
  z.strictObject({
    kind: z.literal('git'),
    url: z.string().min(1),
    /** What the Producer wrote after `#`: a branch, a tag or a commit. */
    ref: z.string().min(1),
    /** The commit the ref resolved to at the install; the bundle never follows the ref again. */
    commit: z.string().regex(/^[0-9a-f]{40,64}$/),
  }),
]);

export type BundleOrigin = z.infer<typeof BundleOriginSchema>;

/** What each section of a bundle saved: the name of the section and the refs it saved (`id@version` for workflows). */
const SectionItemsSchema = z.record(z.string().min(1), z.array(z.string().min(1)));

const BundleInstalledFields = {
  bundleId: BundleIdSchema,
  version: z.string().min(1),
  hash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  origin: BundleOriginSchema,
  sections: SectionItemsSchema,
  signature: SignatureStateSchema,
  /** The fingerprint of the key that signed it (`SHA256:...`), when the signature checked. */
  signer: z.string().min(1).nullable(),
  /** The Producer approved a bundle that was not verified (`bundles.packages.unsigned: confirm`). */
  confirmedUnsigned: z.boolean(),
  /** The permissions the update added to the ones the Producer had approved, as `kind:name`. */
  newPermissions: z.array(z.string().min(1)),
};

/** `bundle.installed`: a bundle was installed for the first time. */
export const BundleInstalledPayloadSchema = z.strictObject(BundleInstalledFields);

/**
 * `bundle.updated`: a bundle that was installed got another version (the same version with the
 * same content is never rewritten). `previousVersion` is the version it replaced.
 */
export const BundleUpdatedPayloadSchema = z.strictObject({
  ...BundleInstalledFields,
  previousVersion: z.string().min(1),
});

/** `bundle.removed`: a bundle and everything its sections saved were removed. */
export const BundleRemovedPayloadSchema = z.strictObject({
  bundleId: BundleIdSchema,
  version: z.string().min(1),
  sections: SectionItemsSchema,
});

/**
 * `bundle.rejected`: a bundle was refused because of what it holds, not because of its signature
 * (that one is `bundle.signature_failed`). `reason`:
 * - `manifest`: `bundle.yaml` or a file it lists does not read, does not match its sha256 or leaves
 *   the folder;
 * - `unknown_section`: the manifest has a section this daemon does not know;
 * - `section_invalid`: a section does not pass its own checks (for `workflows`, the validator);
 * - `requires`: the bundle needs a newer OTheater than the one running;
 * - `limits`: more files or more bytes than `bundles.packages.max_files` and `max_bytes`;
 * - `source_not_allowed`: the origin is not one of `bundles.packages.sources`;
 * - `conflict`: a version it brings already exists with another content, or belongs to another bundle.
 * `path` says where the problem is: `bundle.yaml: roles`, `workflows/review.yaml`... (empty when
 * the bundle as a whole is the problem). `bundleId` and `version` are `null` when the manifest
 * could not be read.
 */
export const BundleRejectedPayloadSchema = z.strictObject({
  bundleId: BundleIdSchema.nullable(),
  version: z.string().min(1).nullable(),
  origin: z.string().min(1),
  reason: z.enum([
    'manifest',
    'unknown_section',
    'section_invalid',
    'requires',
    'limits',
    'source_not_allowed',
    'conflict',
  ]),
  path: z.string(),
  detail: z.string().min(1),
});

/**
 * `bundle.signature_failed`: an install was refused because of the signature (the policy of
 * `bundles.packages.signature` and `.unsigned`). `reason`:
 * - `invalid`: the signature is malformed, was made for another namespace, or does not match the
 *   content (the key is trusted but the check failed);
 * - `not_signed`: no signature, and the mode (`require`, or `unsigned: reject`) does not accept it;
 * - `not_verified`: a signature that could not be checked (the key is not in `trusted_keys`, or
 *   there is no usable `ssh-keygen`), and the mode does not accept it.
 * `detail` is a short text for the Producer.
 */
export const BundleSignatureFailedPayloadSchema = z.strictObject({
  bundleId: BundleIdSchema,
  version: z.string().min(1),
  origin: BundleOriginSchema,
  mode: z.enum(['verify_if_present', 'require']),
  unsigned: z.enum(['confirm', 'reject']),
  reason: z.enum(['invalid', 'not_signed', 'not_verified']),
  detail: z.string().min(1),
});

/** The hash of the `plugin.yaml` of a plugin (sha256, hexadecimal): the one `plugins.json` records. */
export const ManifestHashSchema = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * `bundle.plugin.installed` (Phase 11c, P6, [proposta] the fields): the `plugins` section of a bundle
 * installed one plugin. `source` is where its folder came from: `embedded` (a folder of the bundle),
 * `git` or `npm` (cited; `reference` is what the bundle wrote, `git:<url>#<commit>` or
 * `npm:<name>@<version>`, and `null` for an embedded one). `manifestHash` is the hash of its
 * `plugin.yaml` that the approval of the bundle recorded in `plugins.json`. `enabledProjects` are the
 * projects (scenarios) that have it on after the install (`bundles.plugins.enable: on_install`;
 * empty with `ask`). `update` is true when the plugin of this bundle was already installed.
 */
export const BundlePluginInstalledPayloadSchema = z.strictObject({
  bundleId: BundleIdSchema,
  plugin: z.string().min(1),
  version: z.string().min(1),
  source: z.enum(['embedded', 'git', 'npm']),
  reference: z.string().min(1).nullable(),
  manifestHash: ManifestHashSchema,
  enabledProjects: z.array(z.string().min(1)),
  update: z.boolean(),
});

/**
 * `bundle.plugin.hash_changed` (P6, [proposta] the fields): the `plugin.yaml` of a plugin that a bundle
 * installed is not the one the approval of the bundle recorded (a folder edited, or an update by
 * another way). The plugin is off in every project until it is approved again (`ot plugin enable`);
 * `projects` are the ones that had it on and are off now (empty when none had).
 */
export const BundlePluginHashChangedPayloadSchema = z.strictObject({
  bundleId: BundleIdSchema,
  plugin: z.string().min(1),
  approvedHash: ManifestHashSchema,
  currentHash: ManifestHashSchema,
  projects: z.array(z.string().min(1)),
});

/** How `bundle-author` delivered a draft (`bundle_author.delivery`). */
export const BUNDLE_DRAFT_DELIVERIES = ['folder', 'pr'] as const;

/**
 * `bundle.draft.created` (Phase 11c, P15, D13; the fields are [proposta]): the `bundle-author`
 * workflow delivered a bundle it drafted. `delivery` is `folder` (`location` is the folder inside
 * `bundle_author.output_dir`) or `pr` (`location` is the address of the pull request, or the branch
 * when the code host gave none). `files` counts the files of the bundle, `bundle.yaml` included;
 * `plugin` says the draft carries the code of a plugin. `hash` is `sha256:<hex>` of `bundle.yaml`.
 * The draft is not installed and not signed: installing it goes through the preview and the approval
 * of `ot bundle install`, like any other bundle.
 */
export const BundleDraftCreatedPayloadSchema = z.strictObject({
  bundleId: BundleIdSchema,
  version: z.string().min(1),
  delivery: z.enum(BUNDLE_DRAFT_DELIVERIES),
  location: z.string().min(1),
  files: z.int().min(1),
  plugin: z.boolean(),
  hash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});

/**
 * `bundle.draft.invalid` (Phase 11c, P15; the fields are [proposta]): the step `validate_bundle`
 * refused what the workflow drafted. `reason` is one of `bundle.rejected` (`manifest`,
 * `unknown_section`, `section_invalid`, `requires`, `limits`, `source_not_allowed`, `conflict`) or
 * `draft_files`: the list of files itself is not a bundle (an empty list, a path that leaves the
 * folder, `bundle.yaml` among the files). `path` says where the problem is, as in
 * `bundle.rejected`; `detail` is the text of the validator. `bundleId` and `version` are `null` when
 * the draft had no readable header.
 */
export const BundleDraftInvalidPayloadSchema = z.strictObject({
  bundleId: BundleIdSchema.nullable(),
  version: z.string().min(1).nullable(),
  reason: z.enum([
    'manifest',
    'unknown_section',
    'section_invalid',
    'requires',
    'limits',
    'source_not_allowed',
    'conflict',
    'draft_files',
  ]),
  path: z.string(),
  detail: z.string().min(1),
});
