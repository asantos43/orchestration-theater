// SPDX-License-Identifier: MPL-2.0
import {
  DEFAULT_BUNDLE_PLUGIN_HASH,
  shortManifestHash,
  type ApiBundlePreview,
  type ApiInstalledBundle,
  type ApiPlugin,
  type BundlePluginHashSetting,
  type InstallBundleResult,
} from '@otheater/protocol';
import { safeText, stateOf, type Translate } from '../tabs/plugins/model.js';

/**
 * What the tab Bundles turns data into (P14 of Phase 11c), with no screen in it: the origin as the
 * Producer writes it, the state of a bundle in a project, the rows of a preview and of what an
 * update changes. Everything a bundle sends (its id, description, the refs and paths of its
 * sections) is untrusted text for the terminal of the Producer, so every string that came from it
 * goes through {@link safeText} before it is drawn.
 */

export type { Translate };

/** The sections of the tab, in the order they are drawn. The ids name the tab, so no other tab shares one. */
export const BUNDLES_SECTION_IDS = ['bundles.installed', 'bundles.detail'] as const;
export type BundlesSection = (typeof BUNDLES_SECTION_IDS)[number];

// ---- Origin ---------------------------------------------------------------------------------------------

/** The origin the way the Producer writes it (the same text `ot bundle update` reads back). */
export function originText(origin: ApiInstalledBundle['origin']): string {
  return origin.kind === 'file' ? origin.path : `git:${origin.url}#${origin.ref}`;
}

// ---- Plugins of a bundle -------------------------------------------------------------------------------

/** A plugin a bundle brought: the refs of its `plugins` section are `<id>@<version>`. */
export interface BundlePlugin {
  readonly id: string;
  readonly version: string;
}

export function pluginsOf(bundle: ApiInstalledBundle): readonly BundlePlugin[] {
  const found: BundlePlugin[] = [];
  for (const ref of bundle.sections.plugins ?? []) {
    const at = ref.lastIndexOf('@');
    if (at <= 0) continue;
    found.push({ id: ref.slice(0, at), version: ref.slice(at + 1) });
  }
  return found;
}

/**
 * The state of a bundle in a project, from the state of the plugins it brought: `none` (it brought
 * no plugin, so there is nothing to turn on per project), `on` (all of them), `partial` (some),
 * `needs_approval` (the manifest of one changed), `broken` (one is gone or cannot be used) and `off`.
 * `project` is `undefined` when none is selected in the side bar.
 */
export type ProjectState = 'none' | 'on' | 'partial' | 'needs_approval' | 'broken' | 'off';

export function projectStateOf(
  bundle: ApiInstalledBundle,
  plugins: readonly ApiPlugin[],
  project: string | undefined,
): ProjectState {
  const mine = pluginsOf(bundle);
  if (mine.length === 0) return 'none';
  const states = mine.map((entry) => {
    const found = plugins.find((plugin) => plugin.id === entry.id);
    return found === undefined ? ('broken' as const) : stateOf(found, project);
  });
  if (states.includes('broken')) return 'broken';
  if (states.every((state) => state === 'active')) return 'on';
  if (states.includes('needs_approval')) return 'needs_approval';
  if (states.includes('active')) return 'partial';
  return 'off';
}

/** The plugins of the bundle that are not on in the project yet: what turning it on has to approve. */
export function pluginsToTurnOn(
  bundle: ApiInstalledBundle,
  plugins: readonly ApiPlugin[],
  project: string,
): readonly ApiPlugin[] {
  const found: ApiPlugin[] = [];
  for (const entry of pluginsOf(bundle)) {
    const plugin = plugins.find((candidate) => candidate.id === entry.id);
    if (plugin !== undefined && stateOf(plugin, project) !== 'active') found.push(plugin);
  }
  return found;
}

/** The plugins of the bundle that are on in the project: what turning it off touches. */
export function pluginsToTurnOff(
  bundle: ApiInstalledBundle,
  plugins: readonly ApiPlugin[],
  project: string,
): readonly ApiPlugin[] {
  const found: ApiPlugin[] = [];
  for (const entry of pluginsOf(bundle)) {
    const plugin = plugins.find((candidate) => candidate.id === entry.id);
    if (plugin?.projects.some((state) => state.project === project) === true) {
      found.push(plugin);
    }
  }
  return found;
}

// ---- Rows of a preview ---------------------------------------------------------------------------------

export type BundlesRowTone = 'title' | 'text' | 'dim' | 'ok' | 'warn' | 'error';

export interface BundlesRow {
  readonly tone: BundlesRowTone;
  readonly text: string;
}

/** The most items of a section the preview lists before it says how many more there are. */
export const ITEMS_SHOWN = 8;

function listOrNone(list: readonly string[], none: string): string {
  return list.length === 0 ? none : list.map((item) => safeText(item)).join(', ');
}

/** What the daemon decided about the bundle, as the key the Producer approves with. */
export type Approval = 'enter' | 'yes' | 'refused';

/**
 * How the Producer approves a preview (the rule of the tab). `refused`: there is nothing to
 * approve. `enter`: nothing makes the approval more than a formality (a verified signature and no
 * new permission). `yes`: the daemon asks for a confirmation (an unsigned bundle, or permissions
 * the Producer had not approved), so the screen asks for a typed `y` instead of Enter.
 */
export function approvalOf(preview: ApiBundlePreview): Approval {
  if (preview.outcome.kind === 'refused') return 'refused';
  return preview.outcome.confirm.length === 0 ? 'enter' : 'yes';
}

/** The permissions of a preview, added up, one row per kind that is not empty. */
export function permissionRows(preview: ApiBundlePreview, tr: Translate): BundlesRow[] {
  const { tools, plugins, effects, publicWrites } = preview.permissions;
  const rows: BundlesRow[] = [];
  const kinds: readonly (readonly [string, readonly string[]])[] = [
    ['tools', tools],
    ['plugins', plugins],
    ['effects', effects],
    ['publicWrites', publicWrites],
  ];
  for (const [kind, list] of kinds) {
    if (list.length === 0) continue;
    rows.push({
      tone: kind === 'publicWrites' ? 'warn' : 'text',
      text: tr(`bundles.permission.${kind}`, { list: listOrNone(list, '') }),
    });
  }
  if (rows.length === 0) rows.push({ tone: 'dim', text: tr('bundles.permission.none') });
  return rows;
}

/**
 * The full preview of a bundle (P5): what it is, where it comes from, how its signature checked,
 * what each section brings, what it may do and what is new. A refused bundle ends with the reason.
 * `hashMode` is `ui.bundle_plugin_hash` (P16d [proposta]): how much of the manifest hash of a plugin
 * follows its ref, and with `off` no hash at all (the row has no gap).
 */
export function previewRows(
  preview: ApiBundlePreview,
  tr: Translate,
  hashMode: BundlePluginHashSetting = DEFAULT_BUNDLE_PLUGIN_HASH,
): BundlesRow[] {
  const rows: BundlesRow[] = [];
  rows.push({
    tone: 'title',
    text: tr('bundles.preview.title', {
      id: safeText(preview.bundleId),
      version: safeText(preview.version),
    }),
  });
  if (preview.description !== null && preview.description !== '') {
    rows.push({ tone: 'text', text: safeText(preview.description) });
  }
  rows.push({
    tone: 'text',
    text: tr('bundles.preview.origin', {
      origin: safeText(originText(preview.origin)),
    }),
  });
  if (preview.requires !== null) {
    rows.push({
      tone: 'text',
      text: tr('bundles.preview.requires', { version: safeText(preview.requires) }),
    });
  }
  rows.push({
    tone: preview.signature.state === 'verified' ? 'ok' : 'warn',
    text: signatureText(preview.signature.state, preview.signature.signer, tr),
  });
  if (preview.signature.detail !== '' && preview.signature.state !== 'verified') {
    rows.push({ tone: 'dim', text: `  ${safeText(preview.signature.detail)}` });
  }
  if (preview.previousVersion !== null) {
    rows.push({
      tone: 'text',
      text: tr('bundles.preview.replaces', { version: safeText(preview.previousVersion) }),
    });
  }
  rows.push({ tone: 'title', text: tr('bundles.preview.permissions') });
  for (const row of permissionRows(preview, tr)) rows.push({ ...row, text: `  ${row.text}` });
  if (preview.newPermissions.length > 0) {
    rows.push({
      tone: 'warn',
      text: tr('bundles.preview.newPermissions', {
        list: listOrNone(preview.newPermissions, ''),
      }),
    });
  }
  const outcome = preview.outcome;
  if (outcome.kind === 'refused') {
    rows.push({
      tone: 'error',
      text: tr('bundles.preview.refused', {
        reason: tr(`bundles.refused.${outcome.reason}`),
        detail: safeText(outcome.detail),
      }),
    });
  } else {
    for (const reason of outcome.confirm) {
      rows.push({ tone: 'warn', text: tr(`bundles.confirm.${reason}`) });
    }
  }
  // What the approval is about comes first and the lists of items last: a small terminal cuts the
  // least important rows, never the permissions or the outcome.
  for (const section of preview.sections) {
    rows.push({
      tone: 'text',
      text: tr('bundles.preview.section', {
        name: safeText(section.name),
        n: section.items.length,
      }),
    });
    for (const item of section.items.slice(0, ITEMS_SHOWN)) {
      const description = item.description === null ? '' : `  ${safeText(item.description)}`;
      const shown =
        item.manifestHash === undefined
          ? undefined
          : shortManifestHash(item.manifestHash, hashMode);
      const hash =
        shown === undefined ? '' : `  ${tr('bundles.preview.manifestHash', { hash: shown })}`;
      const role =
        item.maxEffect === undefined
          ? ''
          : `  ${
              item.extends === null || item.extends === undefined
                ? tr('bundles.preview.roleNew', { effect: item.maxEffect })
                : tr('bundles.preview.role', {
                    effect: item.maxEffect,
                    parent: safeText(item.extends),
                  })
            }`;
      rows.push({ tone: 'dim', text: `  ${safeText(item.ref)}${hash}${description}${role}` });
    }
    if (section.items.length > ITEMS_SHOWN) {
      rows.push({
        tone: 'dim',
        text: tr('bundles.preview.more', { n: section.items.length - ITEMS_SHOWN }),
      });
    }
  }
  return rows;
}

/** The signature of a bundle in one line: the state, and who signed when it checked. */
export function signatureText(
  state: ApiInstalledBundle['signature'],
  signer: string | null,
  tr: Translate,
): string {
  const label = tr(`bundles.signature.${state}`);
  return signer === null
    ? tr('bundles.preview.signature', { state: label })
    : tr('bundles.preview.signatureBy', { state: label, signer: safeText(signer) });
}

// ---- What an update changes ----------------------------------------------------------------------------

/** What an update does to the refs of the sections: added, removed and kept (the same ref). */
export interface RefsDiff {
  readonly section: string;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly kept: number;
}

/** The refs of the installed bundle against the ones of the preview, by section. */
export function diffSections(
  installed: ApiInstalledBundle,
  preview: ApiBundlePreview,
): readonly RefsDiff[] {
  const names = new Set<string>([
    ...Object.keys(installed.sections),
    ...preview.sections.map((section) => section.name),
  ]);
  const diffs: RefsDiff[] = [];
  for (const section of [...names].sort()) {
    const before = new Set(installed.sections[section] ?? []);
    const after = new Set(
      preview.sections.find((entry) => entry.name === section)?.items.map((item) => item.ref) ?? [],
    );
    diffs.push({
      section,
      added: [...after].filter((ref) => !before.has(ref)),
      removed: [...before].filter((ref) => !after.has(ref)),
      kept: [...after].filter((ref) => before.has(ref)).length,
    });
  }
  return diffs;
}

/**
 * The preview of an update, as what changed from the version installed: the versions, the refs
 * that come, go and stay, the permissions that are new. The full preview of the new version
 * follows it on the screen.
 */
export function changeRows(
  installed: ApiInstalledBundle,
  preview: ApiBundlePreview,
  tr: Translate,
): BundlesRow[] {
  const rows: BundlesRow[] = [];
  const same = installed.hash === preview.hash;
  rows.push({
    tone: 'title',
    text: tr('bundles.update.title', {
      id: safeText(installed.id),
      from: safeText(installed.version),
      to: safeText(preview.version),
    }),
  });
  if (same) {
    rows.push({ tone: 'dim', text: tr('bundles.update.same') });
    return rows;
  }
  for (const diff of diffSections(installed, preview)) {
    if (diff.added.length === 0 && diff.removed.length === 0) {
      rows.push({
        tone: 'dim',
        text: tr('bundles.update.unchanged', { name: safeText(diff.section), n: diff.kept }),
      });
      continue;
    }
    rows.push({
      tone: 'text',
      text: tr('bundles.update.section', { name: safeText(diff.section) }),
    });
    for (const ref of diff.added) rows.push({ tone: 'ok', text: `  + ${safeText(ref)}` });
    for (const ref of diff.removed) rows.push({ tone: 'warn', text: `  - ${safeText(ref)}` });
    if (diff.kept > 0) {
      rows.push({ tone: 'dim', text: tr('bundles.update.kept', { n: diff.kept }) });
    }
  }
  if (preview.newPermissions.length === 0) {
    rows.push({ tone: 'dim', text: tr('bundles.update.noNewPermissions') });
  }
  return rows;
}

/** The text of the result of an install or update, by the status the daemon answered. */
export function installedKey(result: InstallBundleResult): string {
  switch (result.status) {
    case 'installed':
      return 'bundles.result.installed';
    case 'updated':
      return 'bundles.result.updated';
    case 'unchanged':
      return 'bundles.result.unchanged';
    default:
      return 'bundles.result.previewOnly';
  }
}

// ---- The list --------------------------------------------------------------------------------------------

const PROJECT_TONE: Readonly<Record<ProjectState, BundlesRowTone>> = {
  none: 'dim',
  on: 'ok',
  partial: 'warn',
  needs_approval: 'warn',
  broken: 'error',
  off: 'text',
};

/** The detail rows of an installed bundle, below the list. */
export function bundlesDetailRows(
  bundle: ApiInstalledBundle,
  state: ProjectState,
  project: string | undefined,
  projectName: string | undefined,
  tr: Translate,
): BundlesRow[] {
  const rows: BundlesRow[] = [];
  rows.push({
    tone: 'text',
    text: tr('bundles.detail.origin', { origin: safeText(originText(bundle.origin)) }),
  });
  rows.push({
    tone: bundle.signature === 'verified' ? 'ok' : 'warn',
    text: signatureText(bundle.signature, bundle.signer, tr),
  });
  if (bundle.confirmedUnsigned) {
    rows.push({ tone: 'warn', text: tr('bundles.detail.confirmedUnsigned') });
  }
  rows.push({
    tone: 'text',
    text: tr('bundles.detail.hash', { hash: safeText(bundle.hash) }),
  });
  rows.push({
    tone: 'text',
    text: tr('bundles.detail.permissions', {
      list: listOrNone(bundle.permissions, tr('bundles.detail.none')),
    }),
  });
  for (const [name, refs] of Object.entries(bundle.sections)) {
    rows.push({
      tone: 'text',
      text: tr('bundles.detail.section', {
        name: safeText(name),
        list: listOrNone(refs, tr('bundles.detail.none')),
      }),
    });
  }
  rows.push({
    tone: PROJECT_TONE[state],
    text:
      project === undefined && state !== 'none'
        ? tr('bundles.detail.noProject')
        : tr(`bundles.projectState.${state}`, { project: safeText(projectName ?? project ?? '') }),
  });
  return rows;
}
