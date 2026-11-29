// SPDX-License-Identifier: MPL-2.0
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ApiRequestError, type ApiClient } from '@otheater/client';
import { createNodeDaemonDirectory } from '@otheater/client/node';
import { API_ROUTES, IDEMPOTENCY_KEY_HEADER } from '@otheater/protocol';
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE, type CommandContext } from '../commands.js';
import { editConfigFile } from '../config-edit.js';
import {
  describeLayers,
  isPlainObject,
  loadLayeredConfig,
  parseUserDocument,
  type AssembledConfig,
  type PresetState,
  type ValueOrigin,
} from '../config-layers.js';
import { dataPaths } from '../paths.js';

/**
 * `ot config get|presets|apply|revoke` (Phase 11c, P11 of docs/28). The layers of the configuration
 * are `config-layers.ts`; this command shows them and takes the user's decisions about presets.
 * [proposta] The shape:
 * - `get [path]` prints the effective values and the layer each one came from (`defaults`,
 *   `edition`, a preset of a bundle, `user`). With no path it prints the values the layers set (the
 *   defaults are left out); with a path (a key or a section) it prints every value under it, the
 *   defaults too. It reads the files, so it works with the daemon stopped;
 * - `presets` lists the presets of the installed bundles and what became of each;
 * - `apply <bundle>[/<preset>]` approves the presets (`bundles.presets.approved` of `config.yaml`,
 *   bound to the version of the bundle); `revoke` takes the approval back. They go through
 *   `PUT /v1/config` when the daemon runs (so it takes effect at once), and edit the file otherwise.
 * `config.yaml` stays the only file the user edits: nothing here writes to the bundles.
 */

export const CONFIG_ACTIONS = ['get', 'presets', 'apply', 'revoke'] as const;
export type ConfigAction = (typeof CONFIG_ACTIONS)[number];

export function isConfigAction(name: string): name is ConfigAction {
  return (CONFIG_ACTIONS as readonly string[]).includes(name);
}

export interface ConfigCommandOptions {
  readonly json: boolean;
}

/** What the command needs from the outside; tests give a client (or `null`: no daemon). */
export interface ConfigCommandDeps {
  readonly client?: ApiClient | null | undefined;
  readonly signal?: AbortSignal | undefined;
}

function expectArgs(action: ConfigAction): { min: number; max: number; shape: string } {
  switch (action) {
    case 'get':
      return { min: 0, max: 1, shape: '[path]' };
    case 'presets':
      return { min: 0, max: 0, shape: '' };
    case 'apply':
    case 'revoke':
      return { min: 1, max: 1, shape: '<bundle>[/<preset>]' };
  }
}

function originText(origin: ValueOrigin): string {
  return origin.layer === 'bundle' ? `bundle ${origin.source}` : origin.layer;
}

async function readUserDocument(path: string): Promise<Record<string, unknown>> {
  try {
    return parseUserDocument(await readFile(path, 'utf8'), path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
}

/** The approvals the user wrote in `config.yaml` (`bundles.presets.approved`). */
function approvedOf(document: Record<string, unknown>): string[] {
  const bundles = document.bundles;
  const presets = isPlainObject(bundles) ? bundles.presets : undefined;
  const approved = isPlainObject(presets) ? presets.approved : undefined;
  return Array.isArray(approved)
    ? approved.filter((item): item is string => typeof item === 'string')
    : [];
}

/** The client of the daemon of the data folder, or `undefined` when none answers (nothing is printed). */
async function quietClient(
  context: CommandContext,
  deps: ConfigCommandDeps,
): Promise<ApiClient | undefined> {
  if (deps.client !== undefined) return deps.client ?? undefined;
  try {
    const connected = await createNodeDaemonDirectory({ dataDir: context.dataDir }).connect(
      'local',
      deps.signal === undefined ? {} : { signal: deps.signal },
    );
    return connected.client;
  } catch {
    return undefined;
  }
}

function presetLine(context: CommandContext, preset: PresetState): string {
  const { t } = context;
  const sets = preset.paths.length === 0 ? t('config.none') : preset.paths.join(', ');
  const why = preset.detail === undefined ? '' : ` (${preset.detail})`;
  return t('config.presets.line', {
    key: preset.key,
    status: t(`config.status.${preset.status}`),
    sets,
    why,
  });
}

function runGet(
  context: CommandContext,
  assembled: AssembledConfig,
  path: string | undefined,
  options: ConfigCommandOptions,
): number {
  const { t, out, err } = context;
  let rows = describeLayers(assembled, path);
  if (path === undefined) rows = rows.filter((row) => row.origin.layer !== 'defaults');
  if (rows.length === 0) {
    err(t('config.get.unknown', { path: path ?? '' }));
    return path === undefined ? EXIT_OK : EXIT_FAILED;
  }
  if (options.json) {
    out(
      JSON.stringify(
        rows.map((row) => ({
          path: row.path,
          value: row.value,
          layer: row.origin.layer,
          source: row.origin.source,
        })),
        null,
        2,
      ),
    );
    return EXIT_OK;
  }
  for (const row of rows) {
    out(
      t('config.get.line', {
        path: row.path,
        value: JSON.stringify(row.value),
        origin: originText(row.origin),
      }),
    );
  }
  return EXIT_OK;
}

function runPresets(
  context: CommandContext,
  assembled: AssembledConfig,
  options: ConfigCommandOptions,
): number {
  const { t, out } = context;
  const presets = assembled.presets;
  if (options.json) {
    out(JSON.stringify({ apply: assembled.apply, presets }, null, 2));
    return EXIT_OK;
  }
  out(t('config.presets.mode', { mode: assembled.apply }));
  if (presets.length === 0) {
    out(t('config.presets.none'));
    return EXIT_OK;
  }
  for (const preset of presets) out(presetLine(context, preset));
  if (presets.some((preset) => preset.status === 'pending')) out(t('config.presets.pendingHint'));
  return EXIT_OK;
}

/** `<bundle>` or `<bundle>/<preset>`. */
function selectPresets(presets: readonly PresetState[], selector: string): readonly PresetState[] {
  const cut = selector.indexOf('/');
  const bundleId = cut === -1 ? selector : selector.slice(0, cut);
  const presetId = cut === -1 ? undefined : selector.slice(cut + 1);
  return presets.filter(
    (preset) =>
      preset.bundleId === bundleId && (presetId === undefined || preset.presetId === presetId),
  );
}

async function writeApproved(
  context: CommandContext,
  deps: ConfigCommandDeps,
  next: readonly string[],
): Promise<{ via: 'daemon' | 'file'; applied: 'hot' | 'restart' | 'mixed' | undefined }> {
  const client = await quietClient(context, deps);
  if (client !== undefined) {
    const path = ['bundles', 'presets', 'approved'];
    const result = await client.call(API_ROUTES.putConfig, {
      body: next.length === 0 ? { remove: [path] } : { set: [{ path, value: [...next] }] },
      headers: { [IDEMPOTENCY_KEY_HEADER]: randomUUID() },
    });
    return { via: 'daemon', applied: result.appliesOn };
  }
  await editConfigFile(dataPaths(context.dataDir).config, (editor) => {
    const path = ['bundles', 'presets', 'approved'];
    if (next.length === 0) editor.remove(path);
    else editor.set(path, [...next]);
  });
  return { via: 'file', applied: undefined };
}

async function runApproval(
  context: CommandContext,
  deps: ConfigCommandDeps,
  assembled: AssembledConfig,
  action: 'apply' | 'revoke',
  selector: string,
): Promise<number> {
  const { t, out, err } = context;
  const matched = selectPresets(assembled.presets, selector);
  if (matched.length === 0) {
    err(t('config.approval.unknown', { selector }));
    return EXIT_FAILED;
  }
  const document = await readUserDocument(dataPaths(context.dataDir).config);
  const approved = approvedOf(document);
  const keys = matched.map((preset) => preset.key);
  const next =
    action === 'apply'
      ? [...approved, ...keys.filter((key) => !approved.includes(key))]
      : approved.filter((key) => !keys.includes(key));
  if (next.length === approved.length && next.every((key, index) => key === approved[index])) {
    out(
      t(action === 'apply' ? 'config.approval.alreadyApplied' : 'config.approval.notApproved', {
        list: keys.join(', '),
      }),
    );
    return EXIT_OK;
  }
  const { via, applied } = await writeApproved(context, deps, next);
  out(
    t(action === 'apply' ? 'config.approval.applied' : 'config.approval.revoked', {
      list: keys.join(', '),
    }),
  );
  if (action === 'apply' && assembled.apply !== 'ask') {
    out(t('config.approval.modeNote', { mode: assembled.apply }));
  }
  out(
    via === 'daemon'
      ? t('config.approval.viaDaemon', { applies: applied ?? 'hot' })
      : t('config.approval.viaFile', { path: dataPaths(context.dataDir).config }),
  );
  return EXIT_OK;
}

export async function runConfigCommand(
  context: CommandContext,
  deps: ConfigCommandDeps,
  action: ConfigAction,
  args: readonly string[],
  options: ConfigCommandOptions,
): Promise<number> {
  const { t, err } = context;
  const expected = expectArgs(action);
  if (args.length < expected.min || args.length > expected.max) {
    err(t('usage.configArguments', { action, shape: expected.shape }));
    err(t('usage.hint'));
    return EXIT_USAGE;
  }
  const [first] = args;
  let assembled: AssembledConfig;
  try {
    assembled = await loadLayeredConfig({
      configPath: dataPaths(context.dataDir).config,
      dataDir: dataPaths(context.dataDir).dataDir,
    });
  } catch (error) {
    err(t('config.loadFailed', { reason: error instanceof Error ? error.message : String(error) }));
    return EXIT_FAILED;
  }
  try {
    switch (action) {
      case 'get':
        return runGet(context, assembled, first, options);
      case 'presets':
        return runPresets(context, assembled, options);
      case 'apply':
      case 'revoke':
        return await runApproval(context, deps, assembled, action, first ?? '');
    }
  } catch (error) {
    if (error instanceof ApiRequestError) {
      err(t('config.refused', { code: error.code, message: error.message }));
      return EXIT_FAILED;
    }
    err(
      t('config.writeFailed', {
        reason: error instanceof Error ? error.message : String(error),
      }),
    );
    return EXIT_FAILED;
  }
}
