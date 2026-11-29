// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import { InvalidInput, type EventLog } from '@otheater/core';
import type { DaemonEventPayloads } from '@otheater/protocol';
import { parse as parseYaml, YAMLParseError } from 'yaml';
import { redactConfig } from './api/routes/redact.js';
import { deniedPresetRoots } from './bundles/sections/presets.js';
import { presetStorePath, PresetStore, type StoredBundlePresets } from './bundles/preset-store.js';
import { DaemonConfigSchema, describeZodError, parseConfig, type DaemonConfig } from './config.js';
import {
  presetApprovalKey,
  type ConfigLayerName,
  type PresetApplyMode,
} from './config-layers-keys.js';
import {
  editionFragment,
  editionName,
  loadEdition,
  NO_EDITION,
  type EditionLoad,
} from './edition.js';
import type { Env } from './paths.js';
import type { Logger } from './logger.js';
import { writeSituation } from './situations.js';

/**
 * The layered configuration (plan of Phase 11c, P11). The effective configuration comes, in the
 * order of `config.layers` (default `[defaults, edition, bundle, user]`), from
 * - `defaults`: the defaults of `DaemonConfigSchema` (always the base);
 * - `edition`: the fragment of the edition (`edition.yaml`, P12; empty when there is none);
 * - `bundle`: the presets of the enabled bundles (`bundles/sections/presets.ts`), the ones
 *   `bundles.presets.apply` lets in;
 * - `user`: the `config.yaml`, the only file the user edits.
 * A later layer covers the earlier ones key by key; objects are merged and a list is replaced as a
 * whole. The merge happens on the raw documents and the schema parses the result once, because the
 * schema has transforms (`10m` becomes milliseconds) that cannot run twice.
 *
 * The `config.yaml` is never written by the assembly. Removing or disabling a bundle takes its
 * presets out of the next assembly, and with them its values; the file keeps what the user wrote.
 * The control keys (`config.layers`, `bundles.presets.*`) are read from the edition and the user
 * only, and a preset cannot set them. Everything that is not in the plan is [proposta].
 */

export type PlainObject = Record<string, unknown>;

export function isPlainObject(value: unknown): value is PlainObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A key that must never be copied from a document into another (it would change a prototype). */
const UNSAFE_KEYS: ReadonlySet<string> = new Set(['__proto__']);

/** Merges documents, the last one winning: objects key by key, anything else replaced as a whole. */
export function deepMerge(...documents: readonly PlainObject[]): PlainObject {
  const merge = (target: PlainObject, source: PlainObject): PlainObject => {
    const out: PlainObject = { ...target };
    for (const [key, value] of Object.entries(source)) {
      if (UNSAFE_KEYS.has(key)) continue;
      const current = out[key];
      out[key] =
        isPlainObject(current) && isPlainObject(value)
          ? merge(current, value)
          : isPlainObject(value)
            ? merge({}, value)
            : value;
    }
    return out;
  };
  return documents.reduce<PlainObject>((all, document) => merge(all, document), {});
}

/**
 * The leaves of a document as `dotted.path` to value; a list is a leaf. An empty object has no
 * leaf unless `keepEmpty` (to show a section that is empty).
 */
export function flattenLeaves(
  value: unknown,
  options: { readonly keepEmpty?: boolean } = {},
  prefix = '',
  out = new Map<string, unknown>(),
): Map<string, unknown> {
  if (isPlainObject(value)) {
    const entries = Object.entries(value).filter(([key]) => !UNSAFE_KEYS.has(key));
    if (entries.length === 0) {
      if (options.keepEmpty === true && prefix !== '') out.set(prefix, value);
      return out;
    }
    for (const [key, child] of entries) {
      flattenLeaves(child, options, prefix === '' ? key : `${prefix}.${key}`, out);
    }
    return out;
  }
  if (prefix !== '') out.set(prefix, value);
  return out;
}

/** Where a value of the effective configuration came from. */
export interface ValueOrigin {
  readonly layer: ConfigLayerName;
  /** `defaults`, `edition`, `user`, or `<bundle>/<preset>@<version>` for a preset. */
  readonly source: string;
}

const DEFAULTS_ORIGIN: ValueOrigin = { layer: 'defaults', source: 'defaults' };

/** A user value (or a later layer) that covers a value of an earlier edition, bundle or user layer. */
export interface ShadowedValue {
  readonly path: string;
  readonly layer: ConfigLayerName;
  readonly source: string;
  readonly coveredLayer: ConfigLayerName;
  readonly coveredSource: string;
}

export type PresetStatus = 'applied' | 'pending' | 'rejected' | 'off' | 'disabled';

/** What the assembly decided about one preset of an installed bundle. */
export interface PresetState {
  readonly bundleId: string;
  readonly presetId: string;
  readonly version: string;
  readonly key: string;
  /**
   * `applied`: in the layer; `pending`: waits for the approval (`apply: ask`); `rejected`: it
   * would break the configuration or sets a denied key; `off`: `apply: off`; `disabled`: its bundle
   * is not enabled.
   */
  readonly status: PresetStatus;
  /** Why it was `rejected` (`denied_key`, `invalid`). */
  readonly reason?: 'denied_key' | 'invalid' | undefined;
  readonly detail?: string | undefined;
  /** The leaf keys the preset sets. */
  readonly paths: readonly string[];
  /** How it got in (`on_enable` or the user's approval); only for `applied`. */
  readonly mode?: 'on_enable' | 'approved' | undefined;
}

/** A fragment of the edition that was not used because it makes the configuration invalid. */
export interface EditionState {
  readonly status: 'applied' | 'rejected' | 'empty' | 'skipped';
  readonly detail?: string | undefined;
}

export interface AssembledConfig {
  /** The effective configuration, validated, with every default filled in. */
  readonly config: DaemonConfig;
  /** The merged documents the configuration was parsed from (no defaults): what the reload compares. */
  readonly raw: PlainObject;
  /** `config.layers` that was used. */
  readonly layers: readonly ConfigLayerName[];
  /** `bundles.presets.apply` that was used. */
  readonly apply: PresetApplyMode;
  /** The origin of every key the layers set, by dotted leaf path (what is not here is a default). */
  readonly origins: ReadonlyMap<string, ValueOrigin>;
  readonly presets: readonly PresetState[];
  readonly edition: EditionState;
  /** What was found of the `edition.yaml` (P12): the edition in use, an invalid file, or nothing. */
  readonly editionLoad: EditionLoad;
  readonly shadowed: readonly ShadowedValue[];
}

/** What {@link assembleConfig} reads. Every document is the raw object of its YAML. */
export interface ConfigLayersInput {
  /** The `config.yaml` as parsed (`{}` for a missing or empty file). */
  readonly user: PlainObject;
  /** The fragment of the edition (`{}` when there is none). */
  readonly edition?: PlainObject | undefined;
  /** What the loader found of the `edition.yaml` (P12); the fragment above is taken from it. */
  readonly editionLoad?: EditionLoad | undefined;
  /** What the `presets` section of the bundles saved. */
  readonly bundles?: Readonly<Record<string, StoredBundlePresets>> | undefined;
}

interface LayerItem {
  readonly layer: ConfigLayerName;
  readonly source: string;
  readonly raw: PlainObject;
}

function parseMerged(raw: PlainObject): DaemonConfig {
  const result = DaemonConfigSchema.safeParse(raw);
  if (!result.success) throw new InvalidInput(describeZodError(result.error));
  return result.data;
}

function tryParse(raw: PlainObject): { ok: true } | { ok: false; detail: string } {
  const result = DaemonConfigSchema.safeParse(raw);
  return result.success ? { ok: true } : { ok: false, detail: describeZodError(result.error) };
}

function cut(text: string, max = 300): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Builds the effective configuration. Pure: it reads nothing and writes nothing. Throws
 * `InvalidInput` only when the user's document is not valid by itself (the loader checks that first,
 * with the message of the file); a fragment of the edition or a preset that cannot be used is left
 * out and said in the result.
 */
export function assembleConfig(input: ConfigLayersInput): AssembledConfig {
  const user = input.user;
  const editionRaw = input.edition ?? {};
  const hasEdition = Object.keys(editionRaw).length > 0;

  // The control keys come from the edition and the user only.
  let editionState: EditionState = hasEdition ? { status: 'applied' } : { status: 'empty' };
  let usableEdition: PlainObject = editionRaw;
  let control: DaemonConfig;
  const merged = tryParseConfig(deepMerge(editionRaw, user));
  if (merged.ok) {
    control = merged.config;
  } else {
    if (!hasEdition) throw new InvalidInput(merged.detail);
    editionState = { status: 'rejected', detail: cut(merged.detail) };
    usableEdition = {};
    control = parseMerged(user);
  }
  const layers = control.config.layers as readonly ConfigLayerName[];
  const presetSettings = control.bundles.presets;
  const apply = presetSettings.apply;
  const approved = new Set(presetSettings.approved);

  const editionOn = layers.includes('edition') && Object.keys(usableEdition).length > 0;
  if (hasEdition && !layers.includes('edition') && editionState.status === 'applied') {
    editionState = { status: 'skipped' };
  }
  const fixed = (layer: ConfigLayerName): LayerItem[] => {
    if (layer === 'edition') {
      return editionOn ? [{ layer, source: 'edition', raw: usableEdition }] : [];
    }
    if (layer === 'user') return [{ layer, source: 'user', raw: user }];
    return [];
  };

  // The candidates of the `bundle` layer: the enabled bundles, by id, and their presets, by id.
  const states: PresetState[] = [];
  const candidates: (LayerItem & { state: PresetState })[] = [];
  const stored = input.bundles ?? {};
  for (const bundleId of Object.keys(stored).sort()) {
    const entry = stored[bundleId];
    if (entry === undefined) continue;
    for (const presetId of Object.keys(entry.presets).sort()) {
      const preset = entry.presets[presetId];
      if (preset === undefined) continue;
      const key = presetApprovalKey(bundleId, presetId, entry.version);
      const base = {
        bundleId,
        presetId,
        version: entry.version,
        key,
        paths: [...flattenLeaves(preset.config).keys()],
      };
      if (!entry.enabled) {
        states.push({ ...base, status: 'disabled' });
      } else if (apply === 'off') {
        states.push({ ...base, status: 'off' });
      } else if (apply === 'ask' && !approved.has(key)) {
        states.push({ ...base, status: 'pending' });
      } else {
        const denied = deniedPresetRoots(preset.config, presetSettings.deny);
        if (denied.length > 0) {
          states.push({
            ...base,
            status: 'rejected',
            reason: 'denied_key',
            detail: `a preset may not set ${denied.join(', ')}`,
          });
          continue;
        }
        const state: PresetState = {
          ...base,
          status: 'applied',
          mode: apply === 'on_enable' ? 'on_enable' : 'approved',
        };
        candidates.push({ layer: 'bundle', source: key, raw: preset.config, state });
      }
    }
  }

  // The sequence, from the weakest layer to the strongest. A preset joins only when the result
  // (with the layers that come after it) is still a valid configuration.
  const order = layers.filter((layer) => layer !== 'defaults');
  const accepted: LayerItem[] = [];
  const later = (from: number): PlainObject[] =>
    order
      .slice(from + 1)
      .flatMap((layer) => (layer === 'bundle' ? [] : fixed(layer)))
      .map((item) => item.raw);
  order.forEach((layer, index) => {
    if (layer !== 'bundle') {
      accepted.push(...fixed(layer));
      return;
    }
    for (const candidate of candidates) {
      const test = tryParse(
        deepMerge(...accepted.map((item) => item.raw), candidate.raw, ...later(index)),
      );
      if (test.ok) {
        accepted.push(candidate);
        states.push(candidate.state);
      } else {
        states.push({
          ...candidate.state,
          status: 'rejected',
          reason: 'invalid',
          mode: undefined,
          detail: cut(test.detail),
        });
      }
    }
  });
  if (!order.includes('bundle')) {
    for (const candidate of candidates)
      states.push({ ...candidate.state, status: 'off', mode: undefined });
  }

  const raw = deepMerge(...accepted.map((item) => item.raw));
  const config = parseMerged(raw);

  // Where each key came from, and what a later layer covered.
  const origins = new Map<string, ValueOrigin>();
  const shadowed: ShadowedValue[] = [];
  for (const item of accepted) {
    const origin: ValueOrigin = { layer: item.layer, source: item.source };
    for (const [path, value] of flattenLeaves(item.raw)) {
      const before = origins.get(path);
      if (before !== undefined) {
        const earlier = earlierValue(accepted, item, path);
        if (!sameValue(earlier, value)) {
          shadowed.push({
            path,
            layer: origin.layer,
            source: origin.source,
            coveredLayer: before.layer,
            coveredSource: before.source,
          });
        }
      }
      // A leaf replaces the leaves under it and the one above it (a list, an object).
      for (const key of [...origins.keys()]) {
        if (key.startsWith(`${path}.`) || path.startsWith(`${key}.`)) origins.delete(key);
      }
      origins.set(path, origin);
    }
  }

  return {
    config,
    raw,
    layers,
    apply,
    origins,
    presets: states,
    edition: editionState,
    editionLoad: input.editionLoad ?? NO_EDITION,
    shadowed,
  };
}

function tryParseConfig(
  raw: PlainObject,
): { ok: true; config: DaemonConfig } | { ok: false; detail: string } {
  const result = DaemonConfigSchema.safeParse(raw);
  return result.success
    ? { ok: true, config: result.data }
    : { ok: false, detail: describeZodError(result.error) };
}

/** The value `path` had in the layers before `item`, merged. */
function earlierValue(accepted: readonly LayerItem[], item: LayerItem, path: string): unknown {
  const before = accepted.slice(0, accepted.indexOf(item)).map((one) => one.raw);
  return flattenLeaves(deepMerge(...before)).get(path);
}

/** The origin of `path` (a leaf or a section of the effective configuration): its own, its parent's or the defaults. */
export function originOf(origins: ReadonlyMap<string, ValueOrigin>, path: string): ValueOrigin {
  let current = path;
  for (;;) {
    const found = origins.get(current);
    if (found !== undefined) return found;
    const cut = current.lastIndexOf('.');
    if (cut === -1) return DEFAULTS_ORIGIN;
    current = current.slice(0, cut);
  }
}

/** The origins found under `path` (a section): `path` itself counts when it is a leaf. */
export function originsUnder(
  origins: ReadonlyMap<string, ValueOrigin>,
  path: string,
): ReadonlyMap<string, ValueOrigin> {
  return new Map([...origins].filter(([key]) => key === path || key.startsWith(`${path}.`)));
}

/** Reads `config.yaml` as a raw object. A missing file is `{}`; text that is not a mapping is refused. */
export function parseUserDocument(text: string, source: string): PlainObject {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (error) {
    const detail = error instanceof YAMLParseError ? error.message : String(error);
    throw new InvalidInput(`${source}: not valid YAML: ${detail}`, { cause: error });
  }
  if (raw === null || raw === undefined) return {};
  if (!isPlainObject(raw)) throw new InvalidInput(`${source}: expected a mapping at the top level`);
  return raw;
}

export interface LoadLayeredConfigOptions {
  /** `<data>/config.yaml`. */
  readonly configPath: string;
  /** The data directory (`bundle-presets.json` is in it). */
  readonly dataDir: string;
  /**
   * The fragment of the edition, when the caller gives it (the tests); by default it is the one of
   * the `edition.yaml` that {@link loadEdition} finds (P12).
   */
  readonly edition?: (() => Promise<PlainObject> | PlainObject) | undefined;
  /** The environment the edition is looked for in (`OT_EDITION_FILE`). Default: `process.env`. */
  readonly env?: Env | undefined;
  /** The folder of the executable, where an `edition.yaml` may sit. Default: see `loadEdition`. */
  readonly execDir?: string | undefined;
}

/**
 * Reads the files and assembles the effective configuration. The `config.yaml` is checked first
 * by itself, so an error in it reads as it always did (`<path>: key: message`).
 */
export async function loadLayeredConfig(
  options: LoadLayeredConfigOptions,
): Promise<AssembledConfig> {
  let text: string;
  try {
    text = await readFile(options.configPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new InvalidInput(`Cannot read ${options.configPath}: ${String(error)}`, {
        cause: error,
      });
    }
    text = '';
  }
  const own = parseConfig(text, options.configPath);
  const user = parseUserDocument(text, options.configPath);
  const bundles = await new PresetStore(presetStorePath(options.dataDir)).read();
  if (options.edition !== undefined) {
    return assembleConfig({ user, edition: await options.edition(), bundles });
  }
  // `edition.file` is read from the user's document alone: the edition cannot move itself.
  const editionLoad = await loadEdition({
    setting: own.edition.file,
    dataDir: options.dataDir,
    env: options.env ?? process.env,
    execDir: options.execDir,
  });
  return assembleConfig({ user, edition: editionFragment(editionLoad), editionLoad, bundles });
}

/** The leaves of the effective configuration (redacted), each with its origin, sorted by path. */
export function describeLayers(
  assembled: AssembledConfig,
  path?: string,
): { readonly path: string; readonly value: unknown; readonly origin: ValueOrigin }[] {
  // What could be a secret is held back, as `GET /v1/config` does (`api/routes/redact.ts`).
  const leaves = flattenLeaves(redactConfig(assembled.config).value, { keepEmpty: true });
  return [...leaves]
    .filter(([key]) => path === undefined || key === path || key.startsWith(`${path}.`))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => ({ path: key, value, origin: originOf(assembled.origins, key) }));
}

type Announced = Pick<EventLog, 'append'>;

/**
 * Tells the event log what the assembly decided (`config.preset.applied`, `config.layer.shadowed`,
 * `config.layer.rejected`), once for each fact: what was already told is not told again until it
 * stops being true and comes back. The first assembly of a daemon (`first`) tells the shadowed
 * values and the rejections but not the presets that were already in use (a restart is not an
 * application). [proposta]
 */
export class ConfigLayerAnnouncer {
  readonly #events: Announced;
  readonly #logger: Logger;
  #told = new Set<string>();
  #seen = false;

  constructor(events: Announced, logger: Logger) {
    this.#events = events;
    this.#logger = logger;
  }

  async announce(assembled: AssembledConfig): Promise<void> {
    const first = !this.#seen;
    this.#seen = true;
    const now = new Set<string>();
    const fresh = (key: string): boolean => {
      now.add(key);
      return !this.#told.has(key);
    };
    const write = <T extends LayerEventType>(type: T, payload: DaemonEventPayloads[T]) =>
      writeSituation(this.#events, this.#logger, type, payload);

    for (const preset of assembled.presets) {
      if (preset.status === 'applied') {
        if (fresh(`applied|${preset.key}`) && !first) {
          await write('config.preset.applied', {
            bundleId: preset.bundleId,
            presetId: preset.presetId,
            version: preset.version,
            mode: preset.mode ?? 'approved',
            paths: preset.paths.slice(0, 100),
          });
        }
      } else if (preset.status === 'rejected' || preset.status === 'pending') {
        const reason = preset.status === 'pending' ? 'not_approved' : (preset.reason ?? 'invalid');
        if (fresh(`rejected|${preset.key}|${reason}`)) {
          const detail =
            preset.status === 'pending'
              ? `waits for the approval: ot config apply ${preset.bundleId}`
              : (preset.detail ?? 'the preset does not fit the configuration');
          if (preset.status === 'rejected') {
            this.#logger.warn(
              { preset: preset.key, reason },
              `config layer: preset not used: ${detail}`,
            );
          }
          await write('config.layer.rejected', {
            layer: 'bundle',
            source: preset.key,
            reason,
            detail,
          });
        }
      }
    }
    if (assembled.edition.status === 'rejected' && fresh('rejected|edition')) {
      await write('config.layer.rejected', {
        layer: 'edition',
        source: 'edition',
        reason: 'invalid',
        detail: assembled.edition.detail ?? 'the edition does not fit the configuration',
      });
    }
    await this.#announceEdition(assembled, fresh, write);
    for (const value of assembled.shadowed) {
      if (!fresh(`shadowed|${value.path}|${value.source}|${value.coveredSource}`)) continue;
      await write('config.layer.shadowed', { ...value });
    }
    this.#told = now;
  }

  /** `edition.loaded` once for each edition read, `edition.invalid` once for each fault of the file. */
  async #announceEdition(
    assembled: AssembledConfig,
    fresh: (key: string) => boolean,
    write: <T extends LayerEventType>(type: T, payload: DaemonEventPayloads[T]) => Promise<void>,
  ): Promise<void> {
    const load = assembled.editionLoad;
    if (load.status === 'loaded') {
      const { edition, source } = load;
      const state = assembled.edition.status;
      if (!fresh(`edition|${edition.id}|${source}|${state}|${String(edition.bundles.length)}`)) {
        return;
      }
      this.#logger.info(
        { edition: edition.id, source, config: state },
        'edition: loaded the edition.yaml',
      );
      await write('edition.loaded', {
        id: edition.id,
        name: editionName(edition.name, 'en'),
        shortName: edition.shortName,
        source,
        bundles: edition.bundles.length,
        config: state,
      });
    } else if (load.status === 'invalid') {
      if (!fresh(`edition-invalid|${load.source}|${load.reason}|${load.detail}`)) return;
      this.#logger.warn(
        { source: load.source, reason: load.reason },
        `edition: the edition.yaml is ignored: ${load.detail}`,
      );
      await write('edition.invalid', {
        source: load.source,
        reason: load.reason,
        detail: load.detail,
      });
    }
  }
}

/** The events the announcer writes (a slice of the catalog). */
type LayerEventType =
  | 'config.preset.applied'
  | 'config.layer.shadowed'
  | 'config.layer.rejected'
  | 'edition.loaded'
  | 'edition.invalid';
