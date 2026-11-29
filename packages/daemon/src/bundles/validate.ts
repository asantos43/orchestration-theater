// SPDX-License-Identifier: MPL-2.0
import { resolve } from 'node:path';
import { InvalidInput } from '@otheater/core';
import semver from 'semver';
import type { BundlesSettings } from './config.js';
import { BundleRejection, describeRejection, type BundleRejectionReason } from './errors.js';
import type { PreviewSection } from './install.js';
import type { BundleHeader } from './manifest.js';
import { mergePermissions, type BundlePermissions } from './permissions.js';
import type { BundleSectionRegistry, PreparedSection } from './sections.js';
import { readBundle, type LoadedBundle } from './source.js';

/**
 * Validating a bundle without installing it (Phase 11c, P15). It is the same code the installer
 * runs before it shows the preview: `requires.otheater`, the section loop (each section checks its
 * own files and says what it brings) and the sum of the permissions. The installer calls
 * {@link checkRequires} and {@link prepareBundleSections}; `ot bundle validate` and the step
 * `validate_bundle` of the `bundle-author` workflow call {@link validateBundle}, which stops there:
 * no signature policy, no registry, no event, nothing saved (every section is told to discard what
 * it staged). [proposta] The signature is not part of validating: a draft has none.
 */

/** A section after `prepare`, with the name it came from. */
export interface PreparedBundleSection {
  readonly name: string;
  readonly prepared: PreparedSection;
}

/** Tells each prepared section to let go of what it staged. It never throws (a section's `discard` does not). */
export async function discardAll(sections: readonly PreparedBundleSection[]): Promise<void> {
  for (const { prepared } of sections) await prepared.discard?.();
}

/** Refuses a bundle that needs a newer OTheater than the one that runs (when this one knows its version). */
export function checkRequires(header: BundleHeader, running: string | undefined): void {
  const minimum = header.requires?.otheater;
  if (
    minimum !== undefined &&
    running !== undefined &&
    semver.valid(running) !== null &&
    semver.lt(running, minimum)
  ) {
    throw new BundleRejection(
      'requires',
      'bundle.yaml: requires',
      `the bundle ${header.id}@${header.version} needs OTheater ${minimum} or newer; this is ${running}`,
    );
  }
}

/**
 * Runs `prepare` of every section of a loaded bundle, in order. When one throws, the ones already
 * prepared are discarded before the error goes on; otherwise the caller owns them and must
 * {@link discardAll} (or commit) them.
 */
export async function prepareBundleSections(
  loaded: LoadedBundle,
  registry: BundleSectionRegistry,
  settings: BundlesSettings,
): Promise<{ sections: PreparedBundleSection[]; permissions: BundlePermissions }> {
  const sections: PreparedBundleSection[] = [];
  try {
    for (const loadedSection of loaded.sections) {
      const section = registry.get(loadedSection.name);
      if (section === undefined) continue; // `readBundle` refused it before.
      sections.push({
        name: loadedSection.name,
        prepared: await section.prepare(loadedSection.files, {
          bundleId: loaded.header.id,
          version: loaded.header.version,
          settings,
          value: loadedSection.value,
        }),
      });
    }
  } catch (error) {
    await discardAll(sections);
    throw error;
  }
  return {
    sections,
    permissions: mergePermissions(sections.map((section) => section.prepared.permissions)),
  };
}

export interface ValidateBundleDeps {
  readonly sections: BundleSectionRegistry;
  /** Read live: the configuration can be reloaded. */
  readonly settings: () => BundlesSettings;
  /** Where a relative folder is resolved from. */
  readonly cwd: string;
  /** The version of the OTheater that runs, for `requires.otheater`; absent: not checked. */
  readonly otheaterVersion?: string | undefined;
}

/** A bundle that passed: what installing it would bring, the way the preview shows it. */
export interface ValidBundle {
  readonly valid: true;
  readonly bundleId: string;
  readonly version: string;
  readonly description: string | null;
  readonly requires: string | null;
  /** `sha256:<hex>` of `bundle.yaml`. */
  readonly hash: string;
  readonly sections: readonly PreviewSection[];
  /** The permissions of every section, added up (the preview of permissions). */
  readonly permissions: BundlePermissions;
}

/** A bundle that did not pass, with the same `reason` and `path` of the event `bundle.rejected`. */
export interface InvalidBundle {
  readonly valid: false;
  readonly bundleId: string | null;
  readonly version: string | null;
  readonly reason: BundleRejectionReason;
  /** Where the problem is (`workflows/review.yaml`, `bundle.yaml: roles`), empty when it is the bundle as a whole. */
  readonly path: string;
  readonly message: string;
}

export type BundleValidation = ValidBundle | InvalidBundle;

/**
 * Reads the bundle in the folder `path` and runs the checks of the installer on it. A bundle that
 * is not valid is a result (`valid: false`), not an error; only a failure that is not about the
 * bundle (a bug, the disk) throws.
 */
export async function validateBundle(
  path: string,
  deps: ValidateBundleDeps,
): Promise<BundleValidation> {
  const settings = deps.settings();
  let bundleId: string | null = null;
  let version: string | null = null;
  try {
    const loaded = await readBundle(resolve(deps.cwd, path), deps.sections, settings);
    bundleId = loaded.header.id;
    version = loaded.header.version;
    checkRequires(loaded.header, deps.otheaterVersion);
    const prepared = await prepareBundleSections(loaded, deps.sections, settings);
    await discardAll(prepared.sections);
    return {
      valid: true,
      bundleId: loaded.header.id,
      version: loaded.header.version,
      description: loaded.header.description ?? null,
      requires: loaded.header.requires?.otheater ?? null,
      hash: loaded.hash,
      sections: prepared.sections.map((section) => ({
        name: section.name,
        items: section.prepared.items,
      })),
      permissions: prepared.permissions,
    };
  } catch (error) {
    const rejection = describeRejection(error);
    if (rejection !== undefined) {
      return {
        valid: false,
        bundleId,
        version,
        reason: rejection.reason,
        path: rejection.path,
        message: error instanceof Error && error.message !== '' ? error.message : 'rejected',
      };
    }
    // Any other `InvalidInput` of a section is a refusal of the bundle too (the installer shows it
    // as the error of the install).
    if (error instanceof InvalidInput) {
      return {
        valid: false,
        bundleId,
        version,
        reason: 'section_invalid',
        path: '',
        message: error.message,
      };
    }
    throw error;
  }
}
