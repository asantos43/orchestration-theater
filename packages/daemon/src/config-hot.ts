// SPDX-License-Identifier: MPL-2.0
import type { DaemonConfig } from './config.js';

/**
 * The hot reload of the configuration (P16 of Phase 7, N188). [proposta] The daemon keeps the
 * configuration it started with, and `PUT /v1/config` edits the file. The sections below can change
 * with the daemon running, because everything that reads them reads at the moment of use (or
 * through a getter the daemon wires for the few values it copies): `ui.*`, `chat.*`, `limits.*` and
 * `roles.*`. Every other key (adapters, pool, store, api...) shapes something built at the start,
 * so it keeps the old value until a restart and the answer says so.
 *
 * P23 of Phase 7 (N208 item 3, N202 (c)): the setup assistant and the cadastro of an Executor write
 * the file too, and they go through the same reload ({@link createConfigReloader}). What they write
 * besides `roles.*` is `executors.*` and, in `profiles.<id>`, the `budget` and the `local` blocks:
 * all of them are read at the moment of use (the catalog of the Executors, the lists, the usage
 * routes) or handed to the one service that copies them (the spending caps), so they join the hot
 * paths. `profiles.<id>.codex_link` and the fixed keys of `profiles` (`drain`, `shims`...) shape
 * what the start builds and stay for the restart. Editing the file by hand stays a restart.
 *
 * P11 of Phase 11c [proposta]: the layered configuration (`config-layers.ts`) is assembled again at
 * run time, so its control keys are hot: `config.*` (the order of the layers) and
 * `bundles.presets.*` (how the presets of the bundles come in, and which the user approved). The
 * values that a layer brings are as hot as their own paths: a preset that sets `limits.preset`
 * changes it at once, one that sets `pool.max_sessions` waits for the restart.
 *
 * N405 (2026-12-01): `security.unenforced` is the one key of `security` that is hot. The adapters
 * read it through a getter at each session open, so a write of the file (the setup assistant, the
 * edition of the configuration) reaches the next session at once; a session already open keeps
 * what it got. The rest of `security` shapes the adapters at the start and waits for a restart.
 *
 * Phase 13, P8b [proposta]: the four keys of `app.desktop` that the update coordinator reads
 * (`update_restart`, `update_quit_timeout`, `update_ask_timeout`, `update_poll`) are hot. The daemon
 * hands the coordinator a route whose fields read `config.app.desktop` at the moment of the update
 * (`desktopRouteFromConfig`), so a change of the file reaches the next update with no restart. The
 * other keys of `app.desktop` are read by the app, which asks `GET /v1/config` when it starts.
 *
 * The reload replaces the sections IN PLACE, so every service that holds the `config` object sees
 * the new values without being told. A play already open keeps the limits it opened with (the play
 * copies `limits.*` when it opens), which is how `limits` always worked.
 */

/** The sections of `DaemonConfig` that a running daemon takes in without a restart. */
export const HOT_CONFIG_SECTIONS = ['ui', 'chat', 'limits', 'roles', 'config'] as const;
export type HotConfigSection = (typeof HOT_CONFIG_SECTIONS)[number];

/** The blocks of `profiles.<id>` that a running daemon takes in (the other one, `codex_link`, wires the quota at the start). */
const HOT_PROFILE_BLOCKS: readonly string[] = ['budget', 'local'];

/** The keys of `app.desktop` that a running daemon takes in (the ones of the update of the app, P8b). */
export const HOT_APP_DESKTOP_KEYS: readonly string[] = [
  'update_restart',
  'update_quit_timeout',
  'update_ask_timeout',
  'update_poll',
];

/**
 * Whether the dotted key path applies without a restart: the sections of {@link HOT_CONFIG_SECTIONS},
 * `executors.*`, `bundles.presets.*`, `security.unenforced` (N405), the update keys of `app.desktop` (P8b), and the `budget` and `local` blocks of a profile (`profiles.<client>/<name>.budget...`). A profile name
 * with a dot cannot be told from a deeper key, so its path is the conservative answer (restart).
 */
export function isHotPath(path: string): boolean {
  const [head = '', second, third] = path.split('.');
  // Phase 11c, P3: the roles of the user are registered at the start, and so is the check of the
  // keys of roles that are not there (`roles.unknown_in_config`).
  if (head === 'roles' && (second === 'custom' || second === 'unknown_in_config')) return false;
  if ((HOT_CONFIG_SECTIONS as readonly string[]).includes(head)) return true;
  if (head === 'executors') return true;
  // N405: only this key of `security`; the layers and the rest are built at the start.
  if (head === 'security' && second === 'unenforced' && third === undefined) return true;
  // P8b: only the keys of the update of the app; the rest of `app` is read at the start.
  if (head === 'app' && second === 'desktop' && third !== undefined) {
    return HOT_APP_DESKTOP_KEYS.includes(third);
  }
  if (head === 'bundles' && second === 'presets') return true;
  if (head === 'profiles' && second?.includes('/') === true) {
    return third === undefined || HOT_PROFILE_BLOCKS.includes(third);
  }
  return false;
}

/** The dotted paths split into the ones that apply at once and the ones that wait for a restart. */
export function splitByReload(paths: readonly string[]): { hot: string[]; restart: string[] } {
  const hot: string[] = [];
  const restart: string[] = [];
  for (const path of paths) (isHotPath(path) ? hot : restart).push(path);
  return { hot, restart };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Makes `target` equal to `source`, keeping the identity of every object that exists in both. */
function syncInPlace(target: Record<string, unknown>, source: Record<string, unknown>): void {
  for (const key of Object.keys(target)) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- the live object must lose the keys the file no longer has
    if (!(key in source)) delete target[key];
  }
  for (const [key, value] of Object.entries(source)) {
    const current = target[key];
    if (isPlainObject(current) && isPlainObject(value)) syncInPlace(current, value);
    else target[key] = value;
  }
}

function syncSection(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  key: string,
) {
  const current = target[key];
  const value = source[key];
  if (isPlainObject(current) && isPlainObject(value)) syncInPlace(current, value);
  else target[key] = value;
}

/** Makes the hot blocks of every profile of `live` equal to the ones of `next`; the rest of `profiles` is left alone. */
function syncProfileEntries(live: DaemonConfig, next: DaemonConfig): void {
  const target = live.profiles.entries as Record<string, Record<string, unknown>>;
  const source = next.profiles.entries as Record<string, Record<string, unknown>>;
  for (const id of Object.keys(target)) {
    if (id in source) continue;
    // A profile the file no longer has keeps only what the restart owns (`codex_link`).
    const entry = target[id];
    if (entry === undefined) continue;
    for (const block of HOT_PROFILE_BLOCKS) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- the live object must lose the blocks the file no longer has
      delete entry[block];
    }
    if (Object.keys(entry).length === 0) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- same: the profile block is gone from the file
      delete target[id];
    }
  }
  for (const [id, entry] of Object.entries(source)) {
    const current = (target[id] ??= {});
    for (const block of HOT_PROFILE_BLOCKS) {
      if (block in entry) current[block] = entry[block];
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- the live object must lose the blocks the file no longer has
      else delete current[block];
    }
  }
}

/**
 * Copies the hot parts of `next` (the validated result of an edit) into `live`, the object the
 * daemon runs with: the sections of {@link HOT_CONFIG_SECTIONS}, plus `executors`, `bundles.presets`
 * and the `budget` and `local` blocks of the profiles when `hot` (the paths that changed) says one
 * of them did, or always when `hot` is left out. Nothing else is touched.
 */
export function applyHotSections(
  live: DaemonConfig,
  next: DaemonConfig,
  hot?: readonly string[],
): void {
  const target = live as unknown as Record<string, unknown>;
  const source = next as unknown as Record<string, unknown>;
  const touches = (head: string): boolean =>
    hot === undefined || hot.some((path) => path.split('.')[0] === head);
  for (const section of HOT_CONFIG_SECTIONS) syncSection(target, source, section);
  if (touches('executors')) syncSection(target, source, 'executors');
  if (touches('bundles')) {
    const current = target.bundles;
    const value = source.bundles;
    if (isPlainObject(current) && isPlainObject(value)) syncSection(current, value, 'presets');
  }
  if (touches('security')) {
    // N405: the mode is copied alone; the other keys of `security` stay as the start built them.
    live.security.unenforced = next.security.unenforced;
  }
  if (touches('app')) {
    // P8b: the update keys are copied alone; the rest of `app.desktop` is read by the app at its start.
    for (const key of HOT_APP_DESKTOP_KEYS) {
      (live.app.desktop as Record<string, unknown>)[key] = (
        next.app.desktop as Record<string, unknown>
      )[key];
    }
  }
  if (touches('profiles')) syncProfileEntries(live, next);
}
