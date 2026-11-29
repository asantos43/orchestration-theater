// SPDX-License-Identifier: MPL-2.0
import { readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { InvalidInput } from '@otheater/core';
import { isSeaProcess } from '@otheater/client/node';
import { parse as parseYaml, YAMLParseError } from 'yaml';
import { z } from 'zod';
import { DaemonConfigSchema, describeZodError } from './config.js';
import {
  EDITION_FILE_AUTO,
  EDITION_FILE_ENV,
  EDITION_FILE_NAME,
  EDITION_FILE_OFF,
  EDITION_MAX_BUNDLES,
  EDITION_MAX_BYTES,
} from './edition-keys.js';
import { LOCALES, type Locale } from './i18n.js';
import type { Env } from './paths.js';
import { parseOrigin } from './plugins/sources.js';

/** The same shape as `PlainObject` of `config-layers.ts`, kept here so the two files do not import each other. */
type PlainObject = Record<string, unknown>;

/**
 * The edition of a distribution (Phase 11c, P12; owner's decision D5/N343: only data). An
 * `edition.yaml` holds
 * - `id` and `name` (a text, or a text per language: `{ en: ..., pt-BR: ... }`) and `short_name`,
 *   the mark that stands for the product in the header of the TUI;
 * - `colors`: the colours of the brand in the TUI (`primary`, `accent`, as `#rrggbb`);
 * - `bundles`: the bundles to pre-install, each with its `origin` (a folder, relative to the file,
 *   or `git:<url>#<ref>`) and the `hash` the bundle must have (`sha256:<64 hex>`);
 * - `config`: a fragment of the configuration, which becomes the `edition` layer of the layered
 *   configuration (`config-layers.ts`). The fragment cannot set `edition.*`.
 *
 * Nothing of the binaries, of the data folders or of the installer changes with an edition. An
 * edition that cannot be used is ignored (`status: 'invalid'`; the daemon says it with the event
 * `edition.invalid`) and the stock OTheater runs. [proposta] Every choice here, but the contents
 * the plan lists.
 */

/** A bundle the edition installs at the first start. */
export interface EditionBundle {
  /** A folder (absolute) or `git:<url>#<ref>`, as the installer reads it. */
  readonly origin: string;
  /** `sha256:<64 hex>`: the hash the bundle has to have for the pre-installation to go on. */
  readonly hash: string;
}

/** The name of an edition: a text, or a text per language (the TUI and the CLI pick the one they speak). */
export type EditionName = string | Readonly<Partial<Record<Locale, string>>>;

/** The colours of the brand in the TUI. */
export interface EditionColors {
  readonly primary?: string | undefined;
  readonly accent?: string | undefined;
}

/** What the TUI needs of an edition (it travels in `OT_TUI_EDITION`, as JSON). */
export interface EditionBrand {
  readonly id: string;
  readonly name: EditionName;
  readonly shortName: string;
  readonly colors: EditionColors;
}

export interface Edition extends EditionBrand {
  readonly bundles: readonly EditionBundle[];
  /** The `edition` layer of the configuration. */
  readonly config: PlainObject;
}

/** Where the file was found. */
export type EditionSource = 'env' | 'path' | 'data' | 'binary';

export const EDITION_INVALID_REASONS = [
  'unreadable',
  'not_yaml',
  'schema',
  'bundle',
  'fragment',
] as const;
export type EditionInvalidReason = (typeof EDITION_INVALID_REASONS)[number];

export type EditionLoad =
  /** No edition file anywhere: the stock OTheater. */
  | { readonly status: 'none' }
  /** `edition.file: off`. */
  | { readonly status: 'off' }
  | {
      readonly status: 'loaded';
      readonly edition: Edition;
      readonly file: string;
      readonly source: EditionSource;
    }
  | {
      readonly status: 'invalid';
      readonly file: string;
      readonly source: EditionSource;
      readonly reason: EditionInvalidReason;
      readonly detail: string;
    };

/** The load of a missing edition. */
export const NO_EDITION: EditionLoad = { status: 'none' };

const BUNDLE_HASH = /^sha256:[0-9a-f]{64}$/;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !CONTROL.test(value), { message: 'no control characters' });

const NameSchema = z.union([
  text(60),
  z
    .strictObject(Object.fromEntries(LOCALES.map((locale) => [locale, text(60).optional()])))
    .refine((value) => Object.values(value).some((entry) => entry !== undefined), {
      message: 'name: write at least one language',
    }),
]);

const ColorSchema = z.string().regex(HEX_COLOR, { message: 'a colour is #rrggbb' });

const EditionFileSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/, {
    message: 'id: lowercase letters, digits, - and _, starting with a letter',
  }),
  name: NameSchema,
  short_name: text(12),
  colors: z
    .strictObject({
      primary: ColorSchema.optional(),
      accent: ColorSchema.optional(),
    })
    .default({}),
  bundles: z
    .array(
      z.strictObject({
        origin: z.string().min(1).max(1024),
        hash: z.string().regex(BUNDLE_HASH, { message: 'hash: sha256:<64 hex digits>' }),
      }),
    )
    .max(EDITION_MAX_BUNDLES)
    .default([]),
  config: z.record(z.string(), z.unknown()).default({}),
});

export interface LoadEditionOptions {
  /** `edition.file` of the user's configuration (`auto`, `off` or a path). */
  readonly setting: string;
  readonly dataDir: string;
  readonly env: Env;
  /**
   * The folder of the executable, where an `edition.yaml` may sit next to it. Default: the one of
   * the single executable when this process is one, none otherwise.
   */
  readonly execDir?: string | undefined;
}

interface Candidate {
  readonly file: string;
  readonly source: EditionSource;
  /** An explicit place: a file missing there is an error and not "no edition". */
  readonly explicit: boolean;
}

function candidatesOf(options: LoadEditionOptions): Candidate[] {
  const { setting, dataDir, env } = options;
  if (setting !== EDITION_FILE_AUTO) {
    return [{ file: resolve(dataDir, setting), source: 'path', explicit: true }];
  }
  const fromEnv = env[EDITION_FILE_ENV];
  const found: Candidate[] = [];
  if (fromEnv !== undefined && fromEnv !== '') {
    found.push({ file: resolve(fromEnv), source: 'env', explicit: true });
  }
  found.push({ file: join(dataDir, EDITION_FILE_NAME), source: 'data', explicit: false });
  const execDir = options.execDir ?? (isSeaProcess() ? dirname(process.execPath) : undefined);
  if (execDir !== undefined) {
    found.push({ file: join(execDir, EDITION_FILE_NAME), source: 'binary', explicit: false });
  }
  return found;
}

function invalid(
  candidate: Candidate,
  reason: EditionInvalidReason,
  detail: string,
): Extract<EditionLoad, { status: 'invalid' }> {
  return {
    status: 'invalid',
    file: candidate.file,
    source: candidate.source,
    reason,
    detail: detail.length > 480 ? `${detail.slice(0, 479)}…` : detail,
  };
}

/**
 * Finds and reads the edition. It never throws: what cannot be used comes back as `invalid` with the
 * reason, and a missing file in a place nobody named is `none`. The places, in order (`auto`):
 * `OT_EDITION_FILE`, `<data>/edition.yaml`, `edition.yaml` next to the executable. [proposta]
 */
export async function loadEdition(options: LoadEditionOptions): Promise<EditionLoad> {
  if (options.setting === EDITION_FILE_OFF) return { status: 'off' };
  for (const candidate of candidatesOf(options)) {
    const read = await readEditionFile(candidate);
    if (read === undefined) continue;
    return read;
  }
  return NO_EDITION;
}

/** `undefined`: the file is not there and nobody asked for it. */
async function readEditionFile(candidate: Candidate): Promise<EditionLoad | undefined> {
  let content: string;
  try {
    const info = await stat(candidate.file);
    if (!info.isFile()) {
      return invalid(candidate, 'unreadable', `${EDITION_FILE_NAME}: not a file`);
    }
    if (info.size > EDITION_MAX_BYTES) {
      return invalid(
        candidate,
        'unreadable',
        `${EDITION_FILE_NAME}: bigger than ${String(EDITION_MAX_BYTES)} bytes`,
      );
    }
    content = await readFile(candidate.file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !candidate.explicit) {
      return undefined;
    }
    const code = (error as NodeJS.ErrnoException).code ?? 'error';
    return invalid(candidate, 'unreadable', `${EDITION_FILE_NAME} cannot be read (${code})`);
  }
  let raw: unknown;
  try {
    raw = parseYaml(content);
  } catch (error) {
    const detail = error instanceof YAMLParseError ? error.message : String(error);
    return invalid(candidate, 'not_yaml', `${EDITION_FILE_NAME}: not valid YAML: ${detail}`);
  }
  const parsed = EditionFileSchema.safeParse(raw);
  if (!parsed.success) return invalid(candidate, 'schema', describeZodError(parsed.error));
  const file = parsed.data;

  const folder = dirname(candidate.file);
  const bundles: EditionBundle[] = [];
  for (const [index, entry] of file.bundles.entries()) {
    try {
      bundles.push({ origin: bundleOrigin(entry.origin, folder), hash: entry.hash });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return invalid(candidate, 'bundle', `bundles.${String(index)}.origin: ${message}`);
    }
  }
  if (new Set(bundles.map((bundle) => bundle.origin)).size !== bundles.length) {
    return invalid(candidate, 'bundle', 'bundles: an origin is listed twice');
  }

  const config = file.config as PlainObject;
  if ('edition' in config) {
    return invalid(candidate, 'fragment', 'config: the edition cannot set edition.*');
  }
  const fragment = DaemonConfigSchema.safeParse(config);
  if (!fragment.success) {
    return invalid(candidate, 'fragment', `config: ${describeZodError(fragment.error)}`);
  }

  return {
    status: 'loaded',
    file: candidate.file,
    source: candidate.source,
    edition: {
      id: file.id,
      name: file.name,
      shortName: file.short_name,
      colors: { primary: file.colors.primary, accent: file.colors.accent },
      bundles,
      config,
    },
  };
}

/**
 * The origin the installer reads: a folder made absolute against the folder of the `edition.yaml`,
 * or `git:<url>#<ref>` with the ref written (a bundle that follows a moving branch would not match
 * its hash). Throws `InvalidInput`.
 */
function bundleOrigin(origin: string, folder: string): string {
  const spec = parseOrigin(origin, folder);
  if (spec.source === 'npm') {
    throw new InvalidInput('a bundle is a folder or git:<url>#<ref>, not npm');
  }
  if (spec.source === 'git') {
    if (spec.ref === undefined) throw new InvalidInput('git:<url>#<ref>: write the ref');
    return `git:${spec.url}#${spec.ref}`;
  }
  return isAbsolute(spec.path) ? spec.path : resolve(folder, spec.path);
}

/** What the TUI and the CLI show of an edition, or `undefined` when there is none in use. */
export function editionBrandOf(load: EditionLoad): EditionBrand | undefined {
  if (load.status !== 'loaded') return undefined;
  const { id, name, shortName, colors } = load.edition;
  return { id, name, shortName, colors };
}

/** The name in `locale`: that language, else English, else the first one written. */
export function editionName(name: EditionName, locale: string): string {
  if (typeof name === 'string') return name;
  const exact = (name as Readonly<Record<string, string | undefined>>)[locale];
  if (exact !== undefined) return exact;
  const english = name.en;
  if (english !== undefined) return english;
  return Object.values(name)[0] ?? '';
}

/** The fragment of an edition, or `{}` when there is none in use. */
export function editionFragment(load: EditionLoad): PlainObject {
  return load.status === 'loaded' ? load.edition.config : {};
}
