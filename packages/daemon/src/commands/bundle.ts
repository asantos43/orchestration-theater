// SPDX-License-Identifier: MPL-2.0
import { resolve } from 'node:path';
import { ApiRequestError, type ApiClient } from '@otheater/client';
import {
  DEFAULT_BUNDLE_PLUGIN_HASH,
  shortManifestHash,
  type ApiBundlePreview,
  type ApiInstalledBundle,
  type BundlePluginHashSetting,
  type ValidateBundleResult,
} from '@otheater/protocol';
import { connectLocal } from '../chat-command.js';
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE, type CommandContext } from '../commands.js';
import { loadConfig } from '../config.js';
import { dataPaths } from '../paths.js';
import { runBundleNew } from './bundle-new.js';

/**
 * `ot bundle <action>` (Phase 11c, P5 of docs/28): the bundles over the API of the running daemon,
 * on the methods of `@otheater/client`. The plan fixes `install|list|show|update|remove|enable|disable`;
 * what each takes is [proposta]:
 * - `install <origin>` previews the bundle (a folder with `bundle.yaml`, or `git:<url>#<ref>`), and
 *   installs it when run again with `--approve <hash>` (the hash of the preview);
 * - `update <id> [origin]` is an install of the same id, from the origin the bundle was installed
 *   from unless one is given (a git origin is read again at its ref, so it can bring a new commit);
 * - `show`, `remove`, `enable` and `disable` take the id.
 * Phase 11c, P15 adds the author's side: `new <folder>` writes the skeleton of a bundle (locally, with no
 * daemon; `--id` names it, `--plugin` adds a plugin) and `validate <folder>` runs the checks of the
 * installer and shows the permissions preview, without installing or signing anything.
 * `ot flow install` is a shortcut of `ot bundle install` ({@link runBundleInstall}).
 */

export const BUNDLE_ACTIONS = [
  'install',
  'list',
  'show',
  'update',
  'remove',
  'enable',
  'disable',
  'new',
  'validate',
] as const;
export type BundleAction = (typeof BUNDLE_ACTIONS)[number];

export function isBundleAction(name: string): name is BundleAction {
  return (BUNDLE_ACTIONS as readonly string[]).includes(name);
}

/** What `ot bundle` takes from the command line (parsed by `cli.ts`). */
export interface BundleOptions {
  readonly json: boolean;
  /** `install`, `update`: the hash of the preview the Producer approved. */
  readonly approve?: string | undefined;
  /** `new`: the id of the bundle; by default, the name of the folder. */
  readonly id?: string | undefined;
  /** `new`: add the skeleton of a plugin. */
  readonly plugin?: boolean | undefined;
}

/** What the command needs from the outside; tests give a client. */
export interface BundleDeps {
  /** The client of the daemon; without it the command connects to the daemon of the data folder. */
  readonly client?: ApiClient | undefined;
  readonly signal?: AbortSignal | undefined;
}

function expectArgs(action: BundleAction): { min: number; max: number; shape: string } {
  switch (action) {
    case 'install':
      return { min: 1, max: 1, shape: '<origin>' };
    case 'list':
      return { min: 0, max: 0, shape: '' };
    case 'update':
      return { min: 1, max: 2, shape: '<id> [origin]' };
    case 'new':
    case 'validate':
      return { min: 1, max: 1, shape: '<folder>' };
    case 'show':
    case 'remove':
    case 'enable':
    case 'disable':
      return { min: 1, max: 1, shape: '<id>' };
  }
}

/** The origin the way the Producer writes it, from the one the daemon recorded. */
function originText(origin: ApiInstalledBundle['origin']): string {
  return origin.kind === 'file' ? origin.path : `git:${origin.url}#${origin.ref}`;
}

function issuesOf(error: ApiRequestError): { path: string; message: string }[] {
  const issues = (error.details as { issues?: unknown } | undefined)?.issues;
  if (!Array.isArray(issues)) return [];
  const found: { path: string; message: string }[] = [];
  for (const issue of issues as unknown[]) {
    if (typeof issue !== 'object' || issue === null) continue;
    const { path, message } = issue as { path?: unknown; message?: unknown };
    if (typeof path === 'string' && typeof message === 'string') found.push({ path, message });
  }
  return found;
}

function permissionsOf(preview: ApiBundlePreview): string[] {
  return [
    ...preview.permissions.tools,
    ...preview.permissions.plugins,
    ...preview.permissions.effects,
    ...preview.permissions.publicWrites,
  ];
}

/**
 * `ui.bundle_plugin_hash` (P16d [proposta]) from the configuration of the data folder: the default
 * when there is no file or it cannot be read (a broken config must not stop a preview; the daemon
 * says so itself).
 */
async function pluginHashSettingOf(context: CommandContext): Promise<BundlePluginHashSetting> {
  try {
    return (await loadConfig(dataPaths(context.dataDir).config)).ui.bundle_plugin_hash;
  } catch {
    return DEFAULT_BUNDLE_PLUGIN_HASH;
  }
}

/**
 * One item of a preview: its ref, and for a plugin the start of the hash of its manifest (P16c
 * [proposta]; `ot plugin show` has the whole one), so the Producer sees what the approval records.
 * A role shows its ceiling (`max_effect`, `read` too) and the role it extends (P17c [proposta]).
 * `mode` is `ui.bundle_plugin_hash` (P16d): `off` leaves the hash out.
 */
function itemLabel(
  { t }: CommandContext,
  item: {
    readonly ref: string;
    readonly manifestHash?: string | undefined;
    readonly maxEffect?: string | undefined;
    readonly extends?: string | null | undefined;
  },
  mode: BundlePluginHashSetting,
): string {
  if (item.maxEffect !== undefined) {
    const parent = item.extends ?? undefined;
    return parent === undefined
      ? t('bundle.install.itemRoleNew', { ref: item.ref, effect: item.maxEffect })
      : t('bundle.install.itemRole', { ref: item.ref, effect: item.maxEffect, parent });
  }
  const hash =
    item.manifestHash === undefined ? undefined : shortManifestHash(item.manifestHash, mode);
  return hash === undefined ? item.ref : t('bundle.install.itemHash', { ref: item.ref, hash });
}

/** Prints the preview of a bundle: what it brings, its permissions, signature and how to approve it. */
function printPreview(
  context: CommandContext,
  preview: ApiBundlePreview,
  mode: BundlePluginHashSetting,
): void {
  const { t, out, err } = context;
  const count = preview.sections.reduce((sum, section) => sum + section.items.length, 0);
  out(
    t('bundle.install.bundle', {
      id: preview.bundleId,
      version: preview.version,
      count,
      hash: preview.hash,
    }),
  );
  for (const section of preview.sections) {
    out(
      t('bundle.install.section', {
        name: section.name,
        list: section.items.map((item) => itemLabel(context, item, mode)).join(', '),
      }),
    );
  }
  const permissions = permissionsOf(preview);
  out(
    t('bundle.install.permissions', {
      list: permissions.length === 0 ? t('bundle.none') : permissions.join(', '),
    }),
  );
  if (preview.newPermissions.length > 0)
    out(t('bundle.install.newPermissions', { list: preview.newPermissions.join(', ') }));
  out(
    t('bundle.install.signature', {
      state: preview.signature.state,
      detail: preview.signature.detail,
    }),
  );
  if (preview.outcome.kind === 'refused') {
    err(
      t('bundle.install.refused', {
        reason: preview.outcome.reason,
        detail: preview.outcome.detail,
      }),
    );
    return;
  }
  if (preview.outcome.confirm.length > 0)
    out(t('bundle.install.confirm', { list: preview.outcome.confirm.join(', ') }));
  out(t('bundle.install.approve', { hash: preview.hash }));
}

/**
 * The install (and the update) of a bundle: a preview without `--approve`, the install with it.
 * `ot flow install` runs this too, so both commands answer the same.
 */
export async function runBundleInstall(
  context: CommandContext,
  client: ApiClient,
  origin: string,
  options: BundleOptions,
): Promise<number> {
  const { t, out } = context;
  const result = await client.installBundle({
    origin,
    ...(options.approve === undefined ? {} : { approvedHash: options.approve }),
  });
  if (options.json) {
    out(JSON.stringify(result, null, 2));
  } else if (result.status === 'preview') {
    printPreview(context, result.preview, await pluginHashSettingOf(context));
  } else {
    out(
      t('bundle.install.done', {
        id: result.preview.bundleId,
        version: result.preview.version,
        status: result.status,
      }),
    );
    for (const item of result.saved) {
      out(
        t('bundle.install.saved', {
          section: item.section,
          ref: item.ref,
          state: item.active ? 'active' : 'inactive',
        }),
      );
    }
  }
  const refused = result.preview.outcome.kind === 'refused';
  return refused && result.status === 'preview' ? EXIT_FAILED : EXIT_OK;
}

/** Prints the result of `validate`: what the bundle brings and asks, or why it is not valid. */
function printValidation(
  context: CommandContext,
  result: ValidateBundleResult,
  mode: BundlePluginHashSetting,
): void {
  const { t, out, err } = context;
  if (!result.valid) {
    err(
      t('bundle.validate.invalid', {
        reason: result.reason,
        path: result.path === '' ? '-' : result.path,
        message: result.message,
      }),
    );
    return;
  }
  const count = result.sections.reduce((sum, section) => sum + section.items.length, 0);
  out(
    t('bundle.validate.valid', {
      id: result.bundleId,
      version: result.version,
      count,
      hash: result.hash,
    }),
  );
  for (const section of result.sections) {
    out(
      t('bundle.install.section', {
        name: section.name,
        list: section.items.map((item) => itemLabel(context, item, mode)).join(', '),
      }),
    );
  }
  const permissions = [
    ...result.permissions.tools,
    ...result.permissions.plugins,
    ...result.permissions.effects,
    ...result.permissions.publicWrites,
  ];
  out(
    t('bundle.install.permissions', {
      list: permissions.length === 0 ? t('bundle.none') : permissions.join(', '),
    }),
  );
  out(t('bundle.validate.notInstalled'));
}

function printBundle(context: CommandContext, bundle: ApiInstalledBundle): void {
  const { t, out } = context;
  out(
    t('bundle.show.head', {
      id: bundle.id,
      version: bundle.version,
      state: bundle.enabled ? 'enabled' : 'disabled',
    }),
  );
  out(t('bundle.show.origin', { origin: originText(bundle.origin) }));
  out(t('bundle.show.hash', { hash: bundle.hash }));
  out(
    t('bundle.show.signature', {
      state: bundle.signature,
      signer: bundle.signer ?? t('bundle.none'),
    }),
  );
  out(
    t('bundle.show.permissions', {
      list: bundle.permissions.length === 0 ? t('bundle.none') : bundle.permissions.join(', '),
    }),
  );
  for (const [name, refs] of Object.entries(bundle.sections)) {
    out(t('bundle.show.section', { name, list: refs.join(', ') }));
  }
}

export async function runBundleCommand(
  context: CommandContext,
  deps: BundleDeps,
  action: BundleAction,
  args: readonly string[],
  options: BundleOptions,
): Promise<number> {
  const { t, out, err } = context;
  const expected = expectArgs(action);
  if (args.length < expected.min || args.length > expected.max) {
    err(t('usage.bundleArguments', { action, shape: expected.shape }));
    err(t('usage.hint'));
    return EXIT_USAGE;
  }
  const [first = '', second] = args;
  // `new` is the author's local act: it writes a folder and needs no daemon.
  if (action === 'new') {
    return await runBundleNew(context, args, {
      id: options.id,
      plugin: options.plugin === true,
      json: options.json,
    });
  }

  const client = deps.client ?? (await connectLocal(context, deps.signal))?.client;
  if (client === undefined) return EXIT_FAILED;
  const show = (value: unknown): void => {
    out(JSON.stringify(value, null, 2));
  };

  try {
    switch (action) {
      case 'install':
        return await runBundleInstall(context, client, first, options);

      case 'update': {
        let origin = second;
        if (origin === undefined) {
          const { bundle } = await client.getBundle(first);
          origin = originText(bundle.origin);
        }
        return await runBundleInstall(context, client, origin, options);
      }

      case 'validate': {
        const result = await client.validateBundle({ path: resolve(first) });
        if (options.json) show(result);
        else printValidation(context, result, await pluginHashSettingOf(context));
        return result.valid ? EXIT_OK : EXIT_FAILED;
      }

      case 'list': {
        const { items } = await client.listBundles();
        if (options.json) show(items);
        else if (items.length === 0) out(t('bundle.list.none'));
        else {
          for (const item of items) {
            out(
              t('bundle.list.item', {
                id: item.id,
                version: item.version,
                state: item.enabled ? 'enabled' : 'disabled',
                sections: Object.entries(item.sections)
                  .map(([name, refs]) => `${name}: ${refs.join(', ')}`)
                  .join('; '),
                signature: item.signature,
              }),
            );
          }
        }
        return EXIT_OK;
      }

      case 'show': {
        const { bundle } = await client.getBundle(first);
        if (options.json) show(bundle);
        else printBundle(context, bundle);
        return EXIT_OK;
      }

      case 'remove': {
        const result = await client.removeBundle(first);
        if (options.json) show(result);
        else out(t('bundle.removed', { id: result.removed }));
        return EXIT_OK;
      }

      case 'enable':
      case 'disable': {
        const { bundle } =
          action === 'enable'
            ? await client.enableBundle(first)
            : await client.disableBundle(first);
        if (options.json) show(bundle);
        else out(t(action === 'enable' ? 'bundle.enabled' : 'bundle.disabled', { id: bundle.id }));
        return EXIT_OK;
      }
    }
  } catch (error) {
    if (!(error instanceof ApiRequestError)) throw error;
    err(
      t('bundle.refused', {
        code: error.code,
        message: error.message.replace(/^[^:]*: \w+ \(HTTP \d+\): /, ''),
      }),
    );
    for (const issue of issuesOf(error)) {
      err(
        `  ${t('bundle.issue', { path: issue.path === '' ? '-' : issue.path, message: issue.message })}`,
      );
    }
    return EXIT_FAILED;
  }
}
