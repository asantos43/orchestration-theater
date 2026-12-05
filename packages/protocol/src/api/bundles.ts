// SPDX-License-Identifier: MPL-2.0
import { TOOL_EFFECT_CLASSES, WORKFLOW_HASH_PATTERN } from '@otheater/core';
import { z } from 'zod';
import { BundleOriginSchema, ManifestHashSchema } from '../bundle-events.js';
import { IdempotencyHeadersSchema } from './page.js';
import { defineRoute, defineRoutes } from './route.js';

/**
 * The bundles over REST (Phase 11c, P5; they replace the `/v1/workflow-packages` routes of Phase
 * 11b, D1/N339). A bundle is a folder with a `bundle.yaml` that lists the files of its sections;
 * this step has the `workflows` section only. Every route and every shape here is [proposta]; the
 * plan fixes the routes (`install`, list, get, remove, `enable` and `disable`) and that installing
 * without `approvedHash` is a preview.
 */

const SignatureStateSchema = z.enum(['verified', 'invalid', 'unverified', 'absent', 'skipped']);

/** The characters of a plugin manifest hash (sha256, hexadecimal): the most a preview can show. */
export const PLUGIN_HASH_LENGTH = 64;

/** The characters the `short` mode shows (Phase 11c, P16c [proposta]); the one place for this number. */
export const PLUGIN_HASH_SHORT_LENGTH = 12;

/** The fewest characters a number of `ui.bundle_plugin_hash` may ask for (P16d [proposta]). */
export const PLUGIN_HASH_MIN_LENGTH = 8;

/** The named modes of `ui.bundle_plugin_hash`; a number of characters is the fourth mode. */
export const BUNDLE_PLUGIN_HASH_MODES = ['short', 'full', 'off'] as const;

/**
 * `ui.bundle_plugin_hash` (Phase 11c, P16d [proposta]): how much of the manifest hash of a plugin the
 * preview of a bundle shows. `short` (the default) is the first {@link PLUGIN_HASH_SHORT_LENGTH}
 * characters, `full` the whole hash, `off` none (the line has no hash), and a number is that many
 * characters (from {@link PLUGIN_HASH_MIN_LENGTH} to {@link PLUGIN_HASH_LENGTH}). Only the
 * presentation changes: the API and `--json` always carry the whole `manifestHash`.
 */
export const BundlePluginHashSettingSchema = z.union([
  z.enum(BUNDLE_PLUGIN_HASH_MODES),
  z.number().int().min(PLUGIN_HASH_MIN_LENGTH).max(PLUGIN_HASH_LENGTH),
]);
export type BundlePluginHashSetting = z.infer<typeof BundlePluginHashSettingSchema>;

/** The value of `ui.bundle_plugin_hash` when the key is not written. */
export const DEFAULT_BUNDLE_PLUGIN_HASH: BundlePluginHashSetting = 'short';

/**
 * The hash of a plugin manifest as a preview shows it under `mode`, or `undefined` for `off` (the
 * preview shows no hash). A number longer than the hash shows all of it.
 */
export function shortManifestHash(hash: string, mode: BundlePluginHashSetting): string | undefined {
  if (mode === 'off') return undefined;
  if (mode === 'full') return hash;
  return hash.slice(0, mode === 'short' ? PLUGIN_HASH_SHORT_LENGTH : mode);
}

/**
 * One thing a section brings, as the preview shows it: `ref` is `id@version` for a workflow.
 * `manifestHash` (Phase 11c, P16c [proposta]) is only in the items of the `plugins` section: the hash
 * of the `plugin.yaml` of the plugin, embedded or cited, that the approval of the bundle records in
 * `plugins.json` (the same one `bundle.plugin.installed` carries after the install).
 * `maxEffect` and `extends` (P17c [proposta]) are only in the items of the `roles` section: the
 * ceiling of the role (`max_effect`, `read` too) and the official role it extends (`null` for a new
 * role), so the Producer sees the ceiling of every new role and not only the ones above `read`.
 */
const ApiBundleItemSchema = z.strictObject({
  ref: z.string().min(1),
  path: z.string(),
  description: z.string().nullable(),
  manifestHash: ManifestHashSchema.optional(),
  maxEffect: z.enum(TOOL_EFFECT_CLASSES).optional(),
  extends: z.string().min(1).nullable().optional(),
});

/** What the Producer sees before a bundle is installed. */
export const ApiBundlePreviewSchema = z.strictObject({
  bundleId: z.string().min(1),
  version: z.string().min(1),
  description: z.string().nullable(),
  /** The oldest OTheater the bundle runs on (`requires.otheater`), or `null` when it names none. */
  requires: z.string().nullable(),
  origin: BundleOriginSchema,
  hash: z.string().regex(WORKFLOW_HASH_PATTERN),
  /** What each section brings, by the name of the section. */
  sections: z.array(
    z.strictObject({ name: z.string().min(1), items: z.array(ApiBundleItemSchema) }),
  ),
  /** The permissions of every section, added up. */
  permissions: z.strictObject({
    tools: z.array(z.string()),
    plugins: z.array(z.string()),
    effects: z.array(z.string()),
    publicWrites: z.array(z.string()),
  }),
  /** The permission keys the Producer had not approved before (all of them in a first install). */
  newPermissions: z.array(z.string()),
  previousVersion: z.string().nullable(),
  signature: z.strictObject({
    state: SignatureStateSchema,
    signer: z.string().nullable(),
    detail: z.string(),
  }),
  outcome: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('refused'),
      reason: z.enum(['invalid', 'not_signed', 'not_verified']),
      detail: z.string(),
    }),
    z.strictObject({
      kind: z.literal('ready'),
      /** Why the approval cannot be a formality. */
      confirm: z.array(z.enum(['unsigned', 'new_permissions'])),
    }),
  ]),
});
export type ApiBundlePreview = z.infer<typeof ApiBundlePreviewSchema>;

export const InstallBundleBodySchema = z.strictObject({
  /** A folder with `bundle.yaml`, or `git:<url>#<ref>`. */
  origin: z.string().min(1).max(4096),
  /**
   * The `hash` of the preview the Producer approved. Without it the route only previews
   * (`status: preview`); with it, the bundle is installed when its hash is still that one, and
   * 409 `conflict` otherwise (the bundle changed between the preview and the approval).
   */
  approvedHash: z.string().regex(WORKFLOW_HASH_PATTERN).optional(),
});
export type InstallBundleBody = z.infer<typeof InstallBundleBodySchema>;

export const InstallBundleResultSchema = z.strictObject({
  /** `preview`: nothing was saved. `unchanged`: the same version with the same content was already there. */
  status: z.enum(['preview', 'installed', 'updated', 'unchanged']),
  preview: ApiBundlePreviewSchema,
  /** What the install saved, by section; `active` is whether the thing is in use (a workflow: its version is the active one). */
  saved: z.array(
    z.strictObject({ section: z.string().min(1), ref: z.string().min(1), active: z.boolean() }),
  ),
});
export type InstallBundleResult = z.infer<typeof InstallBundleResultSchema>;

export const BundleParamsSchema = z.strictObject({ bundleId: z.string().min(1).max(64) });

export const installBundle = defineRoute({
  id: 'installBundle',
  scope: 'admin',
  method: 'POST',
  path: '/v1/bundles/install',
  summary:
    'Reads and checks a bundle (a folder with bundle.yaml, or git:<url>#<ref>) and answers its preview; with `approvedHash` equal to the preview it installs it, all or nothing. The permissions of every section are always in the preview; a section this daemon does not know refuses the bundle with the path of the error',
  body: InstallBundleBodySchema,
  response: InstallBundleResultSchema,
  errors: ['conflict', 'unavailable'],
});

export const ValidateBundleBodySchema = z.strictObject({
  /** The folder of the bundle (absolute, or relative to where the daemon runs); `git:` origins are not read. */
  path: z.string().min(1).max(4096),
});
export type ValidateBundleBody = z.infer<typeof ValidateBundleBodySchema>;

/**
 * What the validator of the installer says about a folder (Phase 11c, P15; every field is
 * [proposta]): a bundle that passed, with what installing it would bring and ask, or one that did
 * not, with the same `reason` and `path` of `bundle.rejected`. Nothing is installed, signed or
 * recorded.
 */
export const ValidateBundleResultSchema = z.discriminatedUnion('valid', [
  z.strictObject({
    valid: z.literal(true),
    bundleId: z.string().min(1),
    version: z.string().min(1),
    description: z.string().nullable(),
    requires: z.string().nullable(),
    hash: z.string().regex(WORKFLOW_HASH_PATTERN),
    sections: z.array(
      z.strictObject({ name: z.string().min(1), items: z.array(ApiBundleItemSchema) }),
    ),
    permissions: z.strictObject({
      tools: z.array(z.string()),
      plugins: z.array(z.string()),
      effects: z.array(z.string()),
      publicWrites: z.array(z.string()),
    }),
  }),
  z.strictObject({
    valid: z.literal(false),
    bundleId: z.string().nullable(),
    version: z.string().nullable(),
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
    message: z.string(),
  }),
]);
export type ValidateBundleResult = z.infer<typeof ValidateBundleResultSchema>;

export const validateBundle = defineRoute({
  id: 'validateBundle',
  scope: 'admin', // [proposta] reads a bundle folder by path
  method: 'POST',
  path: '/v1/bundles/validate',
  summary:
    'Runs the checks of the installer on a bundle folder and answers what it would bring and which permissions it would ask for, or why it is not valid; installs, signs and records nothing',
  body: ValidateBundleBodySchema,
  response: ValidateBundleResultSchema,
  errors: ['unavailable'],
});

export const ApiInstalledBundleSchema = z.strictObject({
  id: z.string(),
  version: z.string(),
  hash: z.string().regex(WORKFLOW_HASH_PATTERN),
  origin: BundleOriginSchema,
  /** What each section saved: the refs it brought (`id@version` for workflows). */
  sections: z.record(z.string(), z.array(z.string())),
  /** Whether what the bundle brought is in use (`disable` turns it off; `enable` turns it on). */
  enabled: z.boolean(),
  signature: SignatureStateSchema,
  signer: z.string().nullable(),
  confirmedUnsigned: z.boolean(),
  permissions: z.array(z.string()),
  installedAt: z.int().min(0),
  updatedAt: z.int().min(0),
});
export type ApiInstalledBundle = z.infer<typeof ApiInstalledBundleSchema>;

export const listBundles = defineRoute({
  id: 'listBundles',
  scope: 'use',
  method: 'GET',
  path: '/v1/bundles',
  summary: 'The installed bundles, by id',
  response: z.strictObject({ items: z.array(ApiInstalledBundleSchema) }),
  errors: ['unavailable'],
});

export const getBundle = defineRoute({
  id: 'getBundle',
  scope: 'use',
  method: 'GET',
  path: '/v1/bundles/:bundleId',
  summary:
    'One installed bundle: its origin, hash, signature, permissions and what each section saved',
  params: BundleParamsSchema,
  response: z.strictObject({ bundle: ApiInstalledBundleSchema }),
  errors: ['not_found', 'unavailable'],
});

export const removeBundle = defineRoute({
  id: 'removeBundle',
  scope: 'admin',
  method: 'DELETE',
  path: '/v1/bundles/:bundleId',
  summary:
    'Removes a bundle and everything its sections saved; 409 `conflict` while something of it is in use (disable it first) or a live run is in it',
  headers: IdempotencyHeadersSchema,
  params: BundleParamsSchema,
  response: z.strictObject({ removed: z.string() }),
  errors: ['not_found', 'conflict', 'unavailable'],
});

export const enableBundle = defineRoute({
  id: 'enableBundle',
  scope: 'admin',
  method: 'POST',
  path: '/v1/bundles/:bundleId/enable',
  summary:
    'Turns a bundle on: what it brought is put in use (for workflows, the newest version of each is made the active one); nothing is installed again',
  headers: IdempotencyHeadersSchema,
  params: BundleParamsSchema,
  response: z.strictObject({ bundle: ApiInstalledBundleSchema }),
  errors: ['not_found', 'conflict', 'unavailable'],
});

export const disableBundle = defineRoute({
  id: 'disableBundle',
  scope: 'admin',
  method: 'POST',
  path: '/v1/bundles/:bundleId/disable',
  summary:
    'Turns a bundle off: what it brought leaves use (for workflows, its active versions are deactivated; the open runs keep their version) and stays installed',
  headers: IdempotencyHeadersSchema,
  params: BundleParamsSchema,
  response: z.strictObject({ bundle: ApiInstalledBundleSchema }),
  errors: ['not_found', 'unavailable'],
});

export const BUNDLE_ROUTES = defineRoutes(
  installBundle,
  validateBundle,
  listBundles,
  getBundle,
  removeBundle,
  enableBundle,
  disableBundle,
);
