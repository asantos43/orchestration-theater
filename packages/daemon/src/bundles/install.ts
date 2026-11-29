// SPDX-License-Identifier: MPL-2.0
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { InvalidInput, NotFound, type Clock, type EventLog } from '@otheater/core';
import type { BundleOrigin } from '@otheater/protocol';
import semver from 'semver';
import type { Env } from '../paths.js';
import { execRunner, parseOrigin, type CommandRunner } from '../plugins/sources.js';
import { writeSituation, type SituationErrorLog } from '../situations.js';
import type { BundlesSettings } from './config.js';
import { BundleConflict, BundleRejection, describeRejection } from './errors.js';
import { fetchBundleFromGit } from './git-source.js';
import {
  addedPermissions,
  mergePermissions,
  permissionKeys,
  type BundlePermissions,
} from './permissions.js';
import type { BundleRegistry, InstalledBundle } from './registry.js';
import type { BundleItem, BundleSectionRegistry, PreparedSection } from './sections.js';
import { readBundle, type LoadedBundle } from './source.js';
import { verifySshsig, type KeygenRunner, type SignatureCheck } from './sshsig.js';

/**
 * Installing bundles (N298, D5; docs/24 section 9; plans of Phase 11b P9 and 11c P5). The rules
 * that are not in the plans are [proposta]:
 *
 * - a bundle is read whole and checked before anything is saved: the signature, every section
 *   (each one validates its own files; a section the registry does not know refuses the bundle),
 *   the versions it would add against what already exists, and its permissions. Then the Producer
 *   is shown a {@link BundlePreview} and approves it, or not (`approve`);
 * - the signature policy is {@link decidePolicy}: `invalid` is always refused; what is not
 *   verified follows `bundles.packages.unsigned` (`confirm` makes the approval mandatory and
 *   records it, `reject` refuses it), and `signature: require` refuses it whatever `unsigned` says;
 * - an update (the same bundle id, another version) that brings a permission the Producer had not
 *   approved needs the approval again (docs/24 section 9);
 * - what is saved is all or nothing: the sections are committed one after the other and each one
 *   is atomic; when a later section (or the registry) fails, the sections already committed are
 *   undone;
 * - a git bundle is pinned to the commit its ref resolved to at the install, and that commit is
 *   recorded; what was installed does not change when the ref moves;
 * - the OTheater that runs must be at least `requires.otheater` (when the installer knows its
 *   version).
 *
 * Events: a signature that is refused writes `bundle.signature_failed`; a bundle refused for what
 * it holds writes `bundle.rejected` (in a preview too); an install writes `bundle.installed` (the
 * first time) or `bundle.updated` (another version of a bundle that was there); a removal writes
 * `bundle.removed`.
 */

export type BundleConfirmation = 'unsigned' | 'new_permissions';

export type BundleOutcome =
  | {
      readonly kind: 'refused';
      readonly reason: 'invalid' | 'not_signed' | 'not_verified';
      readonly detail: string;
    }
  | {
      readonly kind: 'ready';
      /** Why the approval is mandatory (it is always asked; these are the reasons it cannot be skipped). */
      readonly confirm: readonly BundleConfirmation[];
    };

/** What one section brings, as the preview shows it. */
export interface PreviewSection {
  readonly name: string;
  readonly items: readonly BundleItem[];
}

/** What the Producer sees before a bundle is installed. */
export interface BundlePreview {
  readonly bundleId: string;
  readonly version: string;
  readonly description: string | null;
  /** The oldest OTheater the bundle runs on, or `null` when it names none. */
  readonly requires: string | null;
  readonly origin: BundleOrigin;
  readonly hash: string;
  readonly sections: readonly PreviewSection[];
  /** The permissions of every section, added up. */
  readonly permissions: BundlePermissions;
  /** The permission keys not approved before (all of them in a first install). */
  readonly newPermissions: readonly string[];
  /** The version installed now, when the bundle is an update. */
  readonly previousVersion: string | null;
  readonly signature: SignatureCheck;
  readonly outcome: BundleOutcome;
}

export interface InstallOptions {
  /**
   * Called with the preview of every bundle that may be installed (never for a refused one).
   * It resolves `true` to install. [proposta] It is always called, so the permissions are always
   * shown; `preview.outcome.confirm` lists the cases where the approval cannot be a formality.
   */
  readonly approve: (preview: BundlePreview) => boolean | Promise<boolean>;
  /**
   * The activation of this install, in place of `bundles.packages.activate`. The pre-installation of
   * an edition (P12) gives `never`, so the bundle waits, disabled, for the user. [proposta]
   */
  readonly activate?: BundlesSettings['packages']['activate'] | undefined;
}

export interface BundleInstallResult {
  /** `unchanged`: the same version with the same content was already installed; nothing was written. */
  readonly status: 'installed' | 'updated' | 'unchanged';
  readonly preview: BundlePreview;
  /** What the sections saved, by section; `active` is whether the thing is in use. */
  readonly saved: readonly {
    readonly section: string;
    readonly ref: string;
    readonly active: boolean;
  }[];
}

export interface BundleInstallerDeps {
  /** The sections this daemon knows (see `sections.ts`). */
  readonly sections: BundleSectionRegistry;
  readonly registry: BundleRegistry;
  /** Read live: the configuration can be reloaded. */
  readonly settings: () => BundlesSettings;
  /** The folder installs are staged in (`bundlePaths(dataDir).staging`). */
  readonly stagingDir: string;
  readonly events: Pick<EventLog, 'append'>;
  readonly logger: SituationErrorLog;
  readonly clock: Pick<Clock, 'now'>;
  readonly env: Env;
  /** Where a relative folder of an origin is resolved from. */
  readonly cwd: string;
  /** The version of the OTheater that runs, for `requires.otheater`; absent: the requirement is not checked. */
  readonly otheaterVersion?: string | undefined;
  /** Runs `git`; default `execRunner`. A test gives its own. */
  readonly commandRunner?: CommandRunner | undefined;
  /** Runs `ssh-keygen`; default the real program. A test gives its own. */
  readonly keygenRunner?: KeygenRunner | undefined;
}

/**
 * The policy of the signature: what a check means for the install (`signature` is
 * `bundles.packages.signature`, `unsigned` is `bundles.packages.unsigned`).
 */
export function decidePolicy(
  settings: {
    readonly signature: 'verify_if_present' | 'require' | 'off';
    readonly unsigned: 'confirm' | 'reject';
  },
  signature: SignatureCheck,
): BundleOutcome {
  switch (signature.state) {
    case 'skipped':
    case 'verified':
      return { kind: 'ready', confirm: [] };
    case 'invalid':
      return { kind: 'refused', reason: 'invalid', detail: signature.detail };
    case 'absent':
    case 'unverified': {
      const reason = signature.state === 'absent' ? 'not_signed' : 'not_verified';
      if (settings.signature === 'require') {
        return {
          kind: 'refused',
          reason,
          detail: `bundles.packages.signature is require: ${signature.detail}`,
        };
      }
      if (settings.unsigned === 'reject') {
        return {
          kind: 'refused',
          reason,
          detail: `bundles.packages.unsigned is reject: ${signature.detail}`,
        };
      }
      return { kind: 'ready', confirm: ['unsigned'] };
    }
  }
}

/** The origin as the Producer writes it (`ot bundle install <origin>`), from the one recorded. */
export function originText(origin: BundleOrigin): string {
  return origin.kind === 'file' ? origin.path : `git:${origin.url}#${origin.ref}`;
}

interface PreparedBundleSection {
  readonly name: string;
  readonly prepared: PreparedSection;
}

interface Prepared {
  readonly loaded: LoadedBundle;
  readonly preview: BundlePreview;
  readonly sections: readonly PreparedBundleSection[];
  readonly previous: InstalledBundle | undefined;
  readonly unchanged: boolean;
}

/** What is known of a bundle while it is read, for the event of a rejection. */
interface Known {
  bundleId: string | null;
  version: string | null;
}

export class BundleInstaller {
  readonly #deps: BundleInstallerDeps;
  #lock: Promise<unknown> = Promise.resolve();

  constructor(deps: BundleInstallerDeps) {
    this.#deps = deps;
  }

  /** Reads and checks a bundle and says what installing it would do. Saves nothing. */
  preview(origin: string): Promise<BundlePreview> {
    return this.#exclusive(async () => {
      const prepared = await this.#prepare(origin);
      await discardAll(prepared.sections);
      return prepared.preview;
    });
  }

  /**
   * Installs the bundle at `origin` (a folder, or `git:<url>#<ref>`). Throws `InvalidInput` when
   * the bundle is not valid, when the signature is refused and when the Producer does not approve,
   * and `Conflict` when a version it brings already exists with another content (a version never
   * changes) or belongs to another bundle.
   */
  install(origin: string, options: InstallOptions): Promise<BundleInstallResult> {
    return this.#exclusive(async () => {
      const prepared = await this.#prepare(origin);
      const { preview } = prepared;
      try {
        if (preview.outcome.kind === 'refused') {
          await this.#signatureFailed(preview, preview.outcome);
          throw new InvalidInput(
            `the bundle ${preview.bundleId} was refused: ${preview.outcome.detail}`,
          );
        }
        if (prepared.unchanged) {
          return { status: 'unchanged', preview, saved: await this.#states(prepared) };
        }
        if (!(await options.approve(preview))) {
          throw new InvalidInput(
            `the installation of ${preview.bundleId}@${preview.version} was not approved`,
          );
        }
        return await this.#commit(prepared, preview.outcome.confirm, options.activate);
      } finally {
        await discardAll(prepared.sections);
      }
    });
  }

  /**
   * Removes a bundle: everything its sections saved, and its registry entry. Nothing is removed
   * when a section says something of it is in use (`Conflict`: disable it first); a thing that a
   * live run still uses (`Conflict` from the section) stops the removal there, and what was
   * removed before it stays removed (the registry keeps the rest).
   */
  remove(bundleId: string): Promise<void> {
    return this.#exclusive(async () => {
      const { registry } = this.#deps;
      const entry = await registry.get(bundleId);
      if (entry === undefined) throw new NotFound(`the bundle ${bundleId} is not installed`);
      const owned = this.#sectionsOf(entry);
      for (const { section, refs } of owned) await section.checkRemovable({ bundleId, refs });
      const removed = new Map<string, string[]>();
      for (const { section, refs } of owned) {
        const gone: string[] = [];
        removed.set(section.name, gone);
        try {
          await section.remove({ bundleId, refs }, (ref) => gone.push(ref));
        } catch (error) {
          const left = Object.fromEntries(
            Object.entries(entry.sections).map(([name, all]) => [
              name,
              all.filter((ref) => !(removed.get(name) ?? []).includes(ref)),
            ]),
          );
          await registry.put({ ...entry, sections: left });
          throw error;
        }
      }
      await registry.remove(bundleId);
      await writeSituation(this.#deps.events, this.#deps.logger, 'bundle.removed', {
        bundleId,
        version: entry.version,
        sections: Object.fromEntries(removed),
      });
    });
  }

  /** Puts what an installed bundle brought in use (for workflows: the version it brought becomes the active one). */
  enable(bundleId: string): Promise<InstalledBundle> {
    return this.#exclusive(async () => {
      const entry = await this.#entry(bundleId);
      for (const { section, refs } of this.#sectionsOf(entry)) {
        await section.enable({ bundleId, refs });
      }
      const next = { ...entry, enabled: true };
      await this.#deps.registry.put(next);
      return next;
    });
  }

  /** Takes what an installed bundle brought out of use; it stays installed. */
  disable(bundleId: string): Promise<InstalledBundle> {
    return this.#exclusive(async () => {
      const entry = await this.#entry(bundleId);
      for (const { section, refs } of this.#sectionsOf(entry)) {
        await section.disable({ bundleId, refs });
      }
      const next = { ...entry, enabled: false };
      await this.#deps.registry.put(next);
      return next;
    });
  }

  list(): Promise<readonly InstalledBundle[]> {
    return this.#deps.registry.list();
  }

  get(bundleId: string): Promise<InstalledBundle | undefined> {
    return this.#deps.registry.get(bundleId);
  }

  #exclusive<T>(run: () => Promise<T>): Promise<T> {
    const result = this.#lock.then(run, run);
    this.#lock = result.catch(() => undefined);
    return result;
  }

  async #entry(bundleId: string): Promise<InstalledBundle> {
    const entry = await this.#deps.registry.get(bundleId);
    if (entry === undefined) throw new NotFound(`the bundle ${bundleId} is not installed`);
    return entry;
  }

  /** The sections of an installed bundle with what each saved; a section this daemon does not know is an error. */
  #sectionsOf(entry: InstalledBundle): {
    section: NonNullable<ReturnType<BundleSectionRegistry['get']>>;
    refs: readonly string[];
  }[] {
    return Object.entries(entry.sections).map(([name, refs]) => {
      const section = this.#deps.sections.get(name);
      if (section === undefined) {
        throw new InvalidInput(
          `the bundle ${entry.id} has the section ${name}, which this OTheater does not know`,
        );
      }
      return { section, refs };
    });
  }

  async #prepare(originText: string): Promise<Prepared> {
    const known: Known = { bundleId: null, version: null };
    try {
      return await this.#prepareChecked(originText, known);
    } catch (error) {
      const rejection = describeRejection(error);
      if (rejection !== undefined) {
        await writeSituation(this.#deps.events, this.#deps.logger, 'bundle.rejected', {
          bundleId: known.bundleId,
          version: known.version,
          origin: originText,
          reason: rejection.reason,
          path: rejection.path,
          detail: error instanceof Error && error.message !== '' ? error.message : 'rejected',
        });
      }
      throw error;
    }
  }

  async #prepareChecked(originText: string, known: Known): Promise<Prepared> {
    const { settings: read } = this.#deps;
    const settings = read();
    const spec = parseOrigin(originText, this.#deps.cwd);
    if (spec.source === 'npm') {
      throw new BundleRejection(
        'source_not_allowed',
        '',
        'a bundle is a folder or git:<url>#<ref>, not npm',
      );
    }
    const kind = spec.source === 'path' ? 'file' : 'git';
    if (!settings.packages.sources.includes(kind)) {
      throw new BundleRejection(
        'source_not_allowed',
        '',
        `bundles.packages.sources does not allow ${kind} (it allows ${settings.packages.sources.join(', ')})`,
      );
    }

    await mkdir(this.#deps.stagingDir, { recursive: true });
    const stage = await mkdtemp(join(this.#deps.stagingDir, 'install-'));
    let origin: BundleOrigin;
    let loaded: LoadedBundle;
    let signature: SignatureCheck;
    try {
      if (spec.source === 'path') {
        origin = { kind: 'file', path: spec.path };
        loaded = await readBundle(spec.path, this.#deps.sections, settings);
      } else {
        const fetched = await fetchBundleFromGit(
          { url: spec.url, ref: spec.ref },
          {
            runner: this.#deps.commandRunner ?? execRunner,
            env: this.#deps.env,
            timeoutMs: settings.packages.fetch_timeout,
            stage,
          },
        );
        origin = fetched.origin;
        loaded = await readBundle(fetched.root, this.#deps.sections, settings);
      }
      known.bundleId = loaded.header.id;
      known.version = loaded.header.version;
      signature = await this.#checkSignature(loaded, settings, stage);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }

    const header = loaded.header;
    const minimum = header.requires?.otheater;
    const running = this.#deps.otheaterVersion;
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

    const sections: PreparedBundleSection[] = [];
    try {
      return await this.#prepareSections(loaded, sections, settings, signature, origin);
    } catch (error) {
      await discardAll(sections);
      throw error;
    }
  }

  /** The part of the preparation that holds something (a section may have staged a folder). */
  async #prepareSections(
    loaded: LoadedBundle,
    sections: PreparedBundleSection[],
    settings: BundlesSettings,
    signature: SignatureCheck,
    origin: BundleOrigin,
  ): Promise<Prepared> {
    const { registry } = this.#deps;
    const header = loaded.header;
    const minimum = header.requires?.otheater;
    for (const loadedSection of loaded.sections) {
      const section = this.#deps.sections.get(loadedSection.name);
      if (section === undefined) continue; // `readBundle` refused it before.
      sections.push({
        name: loadedSection.name,
        prepared: await section.prepare(loadedSection.files, {
          bundleId: header.id,
          version: header.version,
          settings,
          value: loadedSection.value,
        }),
      });
    }
    const permissions = mergePermissions(sections.map((section) => section.prepared.permissions));

    const previous = await registry.get(header.id);
    if (previous?.version === header.version && previous.hash !== loaded.hash) {
      throw new BundleConflict(
        'bundle.yaml',
        `the bundle ${header.id}@${header.version} is installed with other content: a version never changes, so raise its version`,
      );
    }
    const newPermissions = addedPermissions(previous?.permissions ?? [], permissions);
    const outcome = decidePolicy(settings.packages, signature);
    const finalOutcome: BundleOutcome =
      outcome.kind === 'ready' && previous !== undefined && newPermissions.length > 0
        ? { kind: 'ready', confirm: [...outcome.confirm, 'new_permissions'] }
        : outcome;

    const preview: BundlePreview = {
      bundleId: header.id,
      version: header.version,
      description: header.description ?? null,
      requires: minimum ?? null,
      origin,
      hash: loaded.hash,
      sections: sections.map((section) => ({
        name: section.name,
        items: section.prepared.items,
      })),
      permissions,
      newPermissions,
      previousVersion: previous?.version ?? null,
      signature,
      outcome: finalOutcome,
    };
    const unchanged = previous?.version === header.version && previous.hash === loaded.hash;
    return { loaded, preview, sections, previous, unchanged };
  }

  async #checkSignature(
    loaded: LoadedBundle,
    settings: BundlesSettings,
    tempRoot: string,
  ): Promise<SignatureCheck> {
    const { packages } = settings;
    if (packages.signature === 'off') {
      return { state: 'skipped', signer: null, detail: 'bundles.packages.signature is off' };
    }
    if (loaded.signatureText === null) {
      return { state: 'absent', signer: null, detail: 'the bundle has no signature' };
    }
    return verifySshsig(loaded.signedBytes, loaded.signatureText, {
      trustedKeys: packages.trusted_keys,
      sshKeygen: packages.ssh_keygen,
      timeoutMs: packages.verify_timeout,
      env: this.#deps.env,
      tempRoot,
      runner: this.#deps.keygenRunner,
    });
  }

  async #states(
    prepared: Prepared,
  ): Promise<readonly { section: string; ref: string; active: boolean }[]> {
    const saved = [];
    for (const section of prepared.sections) {
      for (const item of await section.prepared.states()) {
        saved.push({ section: section.name, ref: item.ref, active: item.active });
      }
    }
    return saved;
  }

  async #commit(
    prepared: Prepared,
    confirm: readonly BundleConfirmation[],
    activate?: BundlesSettings['packages']['activate'],
  ): Promise<BundleInstallResult> {
    const { registry, clock } = this.#deps;
    const { loaded, preview, previous } = prepared;
    const mode = activate ?? this.#deps.settings().packages.activate;
    const committed: { name: string; undo: () => Promise<void>; finish?: () => Promise<void> }[] =
      [];
    const saved: { section: string; ref: string; active: boolean }[] = [];
    const refs: Record<string, string[]> = {};
    try {
      for (const section of prepared.sections) {
        const result = await section.prepared.commit({ activate: mode });
        committed.push({
          name: section.name,
          undo: () => result.undo(),
          ...(result.finish === undefined
            ? {}
            : { finish: () => result.finish?.() ?? Promise.resolve() }),
        });
        refs[section.name] = result.saved.map((item) => item.ref);
        for (const item of result.saved) {
          saved.push({ section: section.name, ref: item.ref, active: item.active });
        }
      }
      const now = clock.now();
      await registry.put({
        id: loaded.header.id,
        version: loaded.header.version,
        hash: loaded.hash,
        origin: preview.origin,
        sections: refs,
        enabled: mode === 'never' ? (previous?.enabled ?? false) : true,
        signature: preview.signature.state,
        signer: preview.signature.signer,
        confirmedUnsigned: confirm.includes('unsigned'),
        permissions: permissionKeys(preview.permissions),
        installedAt: previous?.installedAt ?? now,
        updatedAt: now,
      });
    } catch (error) {
      for (const { undo } of [...committed].reverse()) await undo();
      throw error;
    }
    for (const { finish } of committed) await finish?.();
    const payload = {
      bundleId: loaded.header.id,
      version: loaded.header.version,
      hash: loaded.hash,
      origin: preview.origin,
      sections: refs,
      signature: preview.signature.state,
      signer: preview.signature.signer,
      confirmedUnsigned: confirm.includes('unsigned'),
      newPermissions: [...preview.newPermissions],
    };
    if (previous === undefined) {
      await writeSituation(this.#deps.events, this.#deps.logger, 'bundle.installed', payload);
    } else {
      await writeSituation(this.#deps.events, this.#deps.logger, 'bundle.updated', {
        ...payload,
        previousVersion: previous.version,
      });
    }
    return { status: previous === undefined ? 'installed' : 'updated', preview, saved };
  }

  async #signatureFailed(
    preview: BundlePreview,
    outcome: Extract<BundleOutcome, { kind: 'refused' }>,
  ): Promise<void> {
    const { packages } = this.#deps.settings();
    await writeSituation(this.#deps.events, this.#deps.logger, 'bundle.signature_failed', {
      bundleId: preview.bundleId,
      version: preview.version,
      origin: preview.origin,
      mode: packages.signature === 'require' ? 'require' : 'verify_if_present',
      unsigned: packages.unsigned,
      reason: outcome.reason,
      detail: outcome.detail,
    });
  }
}

/** Tells each prepared section to let go of what it staged. It never throws (a section's `discard` does not). */
async function discardAll(sections: readonly PreparedBundleSection[]): Promise<void> {
  for (const { prepared } of sections) await prepared.discard?.();
}
