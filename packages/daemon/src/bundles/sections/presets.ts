// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import type { EventLog } from '@otheater/core';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { DaemonConfigSchema, describeZodError } from '../../config.js';
import {
  DEFAULT_MAX_PRESETS,
  DEFAULT_PRESET_DENY,
  PRESET_FORBIDDEN_ROOTS,
  PRESET_ID_PATTERN,
} from '../../config-layers-keys.js';
import { writeSituation, type SituationErrorLog } from '../../situations.js';
import { BundleRejection } from '../errors.js';
import { BUNDLE_MANIFEST_FILE, BundleFileEntrySchema, describeIssue } from '../manifest.js';
import { NO_PERMISSIONS } from '../permissions.js';
import type { PresetStore, StoredBundlePresets } from '../preset-store.js';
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
 * The `presets` section of a bundle (plan of Phase 11c, P11). In `bundle.yaml`:
 *
 * ```yaml
 * presets:
 *   - path: presets/strict.yaml
 *     sha256: "..."
 * ```
 *
 * A preset is a fragment of `config.yaml`: the same keys, validated by the same schema
 * (`DaemonConfigSchema`; every key has a default, so a fragment is a valid document by itself).
 * The id of a preset is the name of its file without the extension. What a preset does is not here:
 * the section only reads, checks and keeps the fragments (`preset-store.ts`); `config-layers.ts`
 * decides, by `bundles.presets.apply`, when a fragment enters the `bundle` layer of the effective
 * configuration. The rules that are not in the plan are [proposta]:
 * - a fragment may not set `config` or `bundles` (the layers and the trust of the bundles), nor a
 *   section of `bundles.presets.deny` (security, access to the daemon, what runs outside it);
 * - a fragment must set at least one key, and a bundle brings at most
 *   `bundles.sections.presets.max_presets` presets;
 * - the presets of a bundle are in use while the bundle is enabled; disabling the bundle takes them
 *   out of the configuration, removing the bundle forgets them; the `config.yaml` is not touched;
 * - `onChange` is called after every change of what is in use, so the daemon assembles the layers
 *   again; a failure of it is only logged (the install is already done).
 */

export const PRESETS_SECTION = 'presets';

const PRESET_FILE = /\.ya?ml$/iu;

const PresetsValueSchema = z
  .array(
    BundleFileEntrySchema.refine((entry) => PRESET_FILE.test(entry.path), {
      path: ['path'],
      message: 'a preset file ends in .yaml or .yml',
    }),
  )
  .min(1);

export interface PresetsSectionDeps {
  readonly store: PresetStore;
  /** Runs after what is in use changed (the daemon assembles the layers again). */
  readonly onChange?: (() => Promise<void> | void) | undefined;
  /** Where the failure of `onChange` is also written as `config.layer.remount_failed`. */
  readonly events?: Pick<EventLog, 'append'> | undefined;
  readonly logger: SituationErrorLog;
}

/** The id of a preset: the name of its file, without the extension. */
export function presetIdOfPath(path: string): string {
  return basename(path).replace(PRESET_FILE, '');
}

/** `<preset>@<version>`: the ref the registry of the bundles keeps for a preset. */
export function presetRef(presetId: string, version: string): string {
  return `${presetId}@${version}`;
}

/**
 * The top-level sections of `fragment` that a preset may not set: the ones of
 * {@link PRESET_FORBIDDEN_ROOTS} and the ones in `deny`.
 */
export function deniedPresetRoots(
  fragment: Readonly<Record<string, unknown>>,
  deny: readonly string[],
): string[] {
  const refused = new Set([...PRESET_FORBIDDEN_ROOTS, ...deny]);
  return Object.keys(fragment).filter((key) => refused.has(key));
}

/**
 * Reads the text of a preset: YAML with a mapping at the root, at least one key, no denied section
 * and valid for the schema of the configuration. Throws `Error` with the reason (no path: the
 * caller adds it).
 */
export function checkPresetText(text: string, deny: readonly string[]): Record<string, unknown> {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (error) {
    throw new Error(`not valid YAML: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
  if (
    typeof raw !== 'object' ||
    raw === null ||
    Array.isArray(raw) ||
    Object.keys(raw).length === 0
  ) {
    throw new Error('a preset is a mapping with at least one key of config.yaml');
  }
  const fragment = raw as Record<string, unknown>;
  const denied = deniedPresetRoots(fragment, deny);
  if (denied.length > 0) {
    throw new Error(`a preset may not set ${denied.join(', ')}`);
  }
  const result = DaemonConfigSchema.safeParse(fragment);
  if (!result.success) throw new Error(describeZodError(result.error));
  return fragment;
}

interface PreparedPreset {
  readonly id: string;
  readonly path: string;
  readonly sha256: string;
  readonly config: Record<string, unknown>;
}

export function createPresetsSection(deps: PresetsSectionDeps): BundleSection {
  const { store, logger } = deps;

  const changed = async (bundleId: string): Promise<void> => {
    try {
      await deps.onChange?.();
    } catch (error) {
      const detail = (error instanceof Error ? error.message : String(error)).slice(0, 512);
      logger.error(
        { err: detail },
        'the presets of a bundle changed but the layers of the configuration were not assembled again',
      );
      // The owner's order: what goes to the log also becomes an event, for hooks and plugins.
      if (deps.events !== undefined) {
        await writeSituation(deps.events, logger, 'config.layer.remount_failed', {
          bundleId,
          detail: detail === '' ? 'unknown' : detail,
        });
      }
    }
  };

  const savedOf = (entry: StoredBundlePresets | undefined, version: string): SavedItem[] =>
    Object.keys(entry?.presets ?? {}).map((id) => ({
      ref: presetRef(id, version),
      active: entry?.enabled === true,
    }));

  const commit = async (
    prepared: readonly PreparedPreset[],
    bundleId: string,
    version: string,
    context: CommitContext,
  ): Promise<CommittedSection> => {
    const before = await store.get(bundleId);
    const enabled = context.activate === 'never' ? (before?.enabled ?? false) : true;
    const entry: StoredBundlePresets = {
      version,
      enabled,
      presets: Object.fromEntries(
        prepared.map((preset) => [preset.id, { sha256: preset.sha256, config: preset.config }]),
      ),
    };
    await store.put(bundleId, entry);
    await changed(bundleId);
    return {
      saved: savedOf(entry, version),
      undo: async () => {
        try {
          if (before === undefined) await store.remove(bundleId);
          else await store.put(bundleId, before);
          await changed(bundleId);
        } catch (error) {
          logger.error(
            { err: error instanceof Error ? error.message : String(error) },
            'a bundle install was not fully undone: the presets',
          );
        }
      },
    };
  };

  return {
    name: PRESETS_SECTION,

    files(value, settings) {
      const path = `${BUNDLE_MANIFEST_FILE}: ${PRESETS_SECTION}`;
      const result = PresetsValueSchema.safeParse(value);
      if (!result.success) {
        const shown = result.error.issues.slice(0, 5).map(describeIssue).join('; ');
        throw new BundleRejection(
          'section_invalid',
          path,
          `${path} is not a list of preset files: ${shown}`,
        );
      }
      const max = settings.sections.presets?.max_presets ?? DEFAULT_MAX_PRESETS;
      if (result.data.length > max) {
        throw new BundleRejection(
          'limits',
          path,
          `${path} lists ${String(result.data.length)} presets; bundles.sections.presets.max_presets is ${String(max)}`,
        );
      }
      return result.data;
    },

    prepare(files: readonly LoadedBundleFile[], context: PrepareContext): Promise<PreparedSection> {
      const deny = context.settings.presets?.deny ?? DEFAULT_PRESET_DENY;
      const version = context.version ?? '0.0.0';
      const problems: { path: string; text: string }[] = [];
      const prepared: PreparedPreset[] = [];
      const seen = new Set<string>();
      for (const file of files) {
        const id = presetIdOfPath(file.path);
        if (!PRESET_ID_PATTERN.test(id)) {
          problems.push({
            path: file.path,
            text: `${file.path}: the name of a preset is lowercase, with _ or -, and starts with a letter`,
          });
          continue;
        }
        if (seen.has(id)) {
          problems.push({
            path: file.path,
            text: `${file.path}: the preset ${id} is already in the bundle`,
          });
          continue;
        }
        seen.add(id);
        try {
          const config = checkPresetText(decodeUtf8(file.bytes, file.path), deny);
          prepared.push({
            id,
            path: file.path,
            sha256: createHash('sha256').update(file.bytes).digest('hex'),
            config,
          });
        } catch (error) {
          if (error instanceof BundleRejection) throw error;
          problems.push({
            path: file.path,
            text: `${file.path}: ${error instanceof Error ? error.message : String(error)}`,
          });
        }
      }
      const first = problems[0];
      if (first !== undefined) {
        throw new BundleRejection(
          'section_invalid',
          first.path,
          `the presets of the bundle ${context.bundleId} are not valid: ${problems.map((problem) => problem.text).join(' | ')}`,
        );
      }
      const items: BundleItem[] = prepared.map((preset) => ({
        ref: preset.id,
        path: preset.path,
        description: `sets ${Object.keys(preset.config).sort().join(', ')}`,
      }));
      const section: PreparedSection = {
        items,
        permissions: NO_PERMISSIONS,
        commit: (commitContext) => commit(prepared, context.bundleId, version, commitContext),
        states: async () => savedOf(await store.get(context.bundleId), version),
      };
      return Promise.resolve(section);
    },

    checkRemovable() {
      return Promise.resolve();
    },

    async remove(context: InstalledSectionContext, removed: (ref: string) => void) {
      await store.remove(context.bundleId);
      for (const ref of context.refs) removed(ref);
      await changed(context.bundleId);
    },

    async enable(context: InstalledSectionContext) {
      await store.setEnabled(context.bundleId, true);
      await changed(context.bundleId);
    },

    async disable(context: InstalledSectionContext) {
      await store.setEnabled(context.bundleId, false);
      await changed(context.bundleId);
    },
  };
}
