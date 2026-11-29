// SPDX-License-Identifier: MPL-2.0
import { InvalidInput, type ToolEffectClass } from '@otheater/core';
import type { BundleActivateMode, BundlesSettings } from './config.js';
import type { BundleFileEntry } from './manifest.js';
import type { BundlePermissions } from './permissions.js';

/**
 * The sections of a bundle (plan of Phase 11c, P5). A bundle is a folder with `bundle.yaml`; every
 * top-level key of it that is not the header is a section, and each section is something the
 * daemon knows how to install. This is the extension point of the phase: the section registry has
 * the name of a section, how to read what the manifest says about it, what installing it would do
 * and what it asks for (the preview), how to install it, and how to remove, enable and disable it.
 *
 * `workflows` (`sections/workflows.ts`) and `plugins` (`sections/plugins.ts`, P6) exist so far. The
 * next steps add theirs by registering it in `BundleSectionRegistry` where the daemon is composed
 * (`workflows/compose.ts`): `scenarios` (P8), `docs` (P10), `presets` (P11), `roles` (P2 and P3) and
 * `prompts` (P4). A section the registry does not have refuses the bundle, with the path of the
 * key (`bundle.yaml: roles`): no bundle half-installs a section it does not understand.
 */

/** A file of a bundle after it was read: its path in the bundle and its bytes, already checked against the sha256. */
export interface LoadedBundleFile {
  readonly path: string;
  readonly bytes: Buffer;
}

/** One thing a section brings, as the preview shows it. `ref` is `id@version` for a workflow. */
export interface BundleItem {
  readonly ref: string;
  /** The file in the bundle that it comes from. */
  readonly path: string;
  readonly description: string | null;
  /**
   * The hash of the manifest of a plugin (the `plugins` section only; P16c [proposta]): what the
   * approval of the bundle records, the same as `manifestHash` of `bundle.plugin.installed`.
   */
  readonly manifestHash?: string | undefined;
  /**
   * The ceiling of a role (the `roles` section only; P17c [proposta]), `read` included: the
   * `max_effect` the role will have once registered.
   */
  readonly maxEffect?: ToolEffectClass | undefined;
  /** The official role a role extends (the `roles` section only; P17c): `null` for a new role. */
  readonly extends?: string | null | undefined;
}

/** What a section saved. `active` is whether the thing is in use (a workflow: its version is the active one). */
export interface SavedItem {
  readonly ref: string;
  readonly active: boolean;
}

export interface PrepareContext {
  /** The id of the bundle (what the section records as the owner of what it saves). */
  readonly bundleId: string;
  /**
   * The version of the bundle (for the section that binds what it keeps to it: the approval of a
   * preset is for one version). Optional so that a caller that does not have one still works.
   */
  readonly version?: string | undefined;
  readonly settings: BundlesSettings;
  /**
   * What `bundle.yaml` says under the key of the section, as `files` received it (P6 [proposta]).
   * A section whose manifest has more than a list of files (the plugins it cites, not embeds) reads
   * the rest from here; the files are in `files`.
   */
  readonly value: unknown;
}

export interface CommitContext {
  readonly activate: BundleActivateMode;
}

export interface CommittedSection {
  readonly saved: readonly SavedItem[];
  /**
   * Puts the world back as it was before the commit. Called when a later part of the install
   * fails, so the install is all or nothing. It does its best and does not throw.
   */
  undo(): Promise<void>;
  /**
   * Called once the whole install is recorded (the registry of bundles has the entry): what a
   * section does only when nothing can fail any more, such as its events (P6 [proposta]). It does
   * not throw: a failure is logged.
   */
  finish?(): Promise<void>;
}

/** A section read and checked, ready to be shown and then installed. Nothing was saved yet. */
export interface PreparedSection {
  readonly items: readonly BundleItem[];
  readonly permissions: BundlePermissions;
  /** Saves it. It is atomic by itself: when it throws, it already undid what it saved. */
  commit(context: CommitContext): Promise<CommittedSection>;
  /**
   * Lets go of what `prepare` held without committing (a folder fetched to staging, P6 [proposta]).
   * Called when the install ends before the commit (a preview, a refusal, no approval, a failure)
   * and after a commit. It may be called more than once and does not throw.
   */
  discard?(): Promise<void>;
  /** What is saved now for these items (used when the same bundle is installed again and nothing changes). */
  states(): Promise<readonly SavedItem[]>;
}

/** What the section is asked about a bundle that is already installed. */
export interface InstalledSectionContext {
  readonly bundleId: string;
  /** What the section saved for this bundle, as the registry recorded it. */
  readonly refs: readonly string[];
}

export interface BundleSection {
  /** The key of the section in `bundle.yaml`: lowercase, with `_`. */
  readonly name: string;
  /**
   * Reads what `bundle.yaml` says about this section and returns the files it lists (each with its
   * sha256). Throws `BundleRejection` (`section_invalid`) with the path of the error.
   */
  files(value: unknown, settings: BundlesSettings): readonly BundleFileEntry[];
  /**
   * Checks the files (the content, what the section needs, what already exists) and says what
   * installing them would do. Saves nothing. Throws `BundleRejection` or `BundleConflict`.
   */
  prepare(files: readonly LoadedBundleFile[], context: PrepareContext): Promise<PreparedSection>;
  /** Throws `Conflict` when the section cannot remove what it saved right now (something of it is in use). */
  checkRemovable(context: InstalledSectionContext): Promise<void>;
  /**
   * Removes everything the section saved for the bundle. `removed` is called with each ref as it
   * goes, so a removal that stops halfway tells what is already gone.
   */
  remove(context: InstalledSectionContext, removed: (ref: string) => void): Promise<void>;
  /** Puts what the bundle brought in use. */
  enable(context: InstalledSectionContext): Promise<void>;
  /** Takes what the bundle brought out of use; it stays installed. */
  disable(context: InstalledSectionContext): Promise<void>;
}

const SECTION_NAME = /^[a-z][a-z0-9_]*$/;

/** The sections this daemon knows, by name. A section is registered once, where the daemon is composed. */
export class BundleSectionRegistry {
  readonly #sections = new Map<string, BundleSection>();

  register(section: BundleSection): this {
    if (!SECTION_NAME.test(section.name)) {
      throw new InvalidInput(`${section.name} is not a section name (lowercase, with _)`);
    }
    if (this.#sections.has(section.name)) {
      throw new InvalidInput(`the section ${section.name} is already registered`);
    }
    this.#sections.set(section.name, section);
    return this;
  }

  get(name: string): BundleSection | undefined {
    return this.#sections.get(name);
  }

  /** The names of the sections, in the order they were registered. */
  names(): readonly string[] {
    return [...this.#sections.keys()];
  }
}
