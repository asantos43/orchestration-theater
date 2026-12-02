// SPDX-License-Identifier: MPL-2.0
import { DEFAULT_LIMITS, LIMIT_PRESETS, type Limits } from './kind.js';
import type { ZoomMode } from './zoom.js';

/**
 * What a viewer does with a file outside the worktree (key `app.files.external`) [proposta]:
 * - `frame`: shown in an isolated frame (`SandboxFrame`): no script, no network, a CSP of its own (the default);
 * - `block`: not shown at all, only offered with Save As;
 * - `inline`: shown like a file of the worktree, with no isolation. Only for a host that trusts every file it opens.
 */
export type ExternalMode = 'frame' | 'block' | 'inline';
/** Whether the password of a PDF is kept in memory while the page is open (`app.files.pdf_passwords`) [proposta]. */
export type PdfPasswordMode = 'session' | 'never';
/** How a Markdown file opens (`app.files.markdown`) [proposta]. */
export type MarkdownMode = 'formatted' | 'source';
/** Whether long lines wrap in the text viewer (`app.files.wrap`) [proposta]. */
export type WrapMode = 'off' | 'on';
/** How a picture or a PDF is first fitted (`app.files.zoom`) [proposta]. */
export type ZoomPreset = 'auto' | 'fit-width' | 'actual';
/** The set of size limits (`app.files.limits`) [proposta]; see `LIMIT_PRESETS`. */
export type LimitMode = keyof typeof LIMIT_PRESETS;

export interface ViewerSettings {
  external: ExternalMode;
  limits: LimitMode;
  pdfPasswords: PdfPasswordMode;
  markdown: MarkdownMode;
  wrap: WrapMode;
  zoom: ZoomPreset;
}

/** The defaults: every one of them is a key of the daemon's configuration, with these modes (`FILE_VIEWER_KEYS`). */
export const DEFAULT_SETTINGS: ViewerSettings = {
  external: 'frame',
  limits: 'standard',
  pdfPasswords: 'session',
  markdown: 'formatted',
  wrap: 'off',
  zoom: 'auto',
};

export interface ConfigKeyDef {
  /** The key in the daemon's configuration. */
  key: string;
  /** The field of `ViewerSettings` it fills. */
  setting: keyof ViewerSettings;
  /** The modes, the default first. */
  modes: readonly string[];
}

/**
 * The configuration keys this package needs the daemon to have (the daemon's `config.ts` is another step's: they are
 * listed in the report of P12a, not added there). All of them are [proposta].
 */
export const FILE_VIEWER_KEYS: readonly ConfigKeyDef[] = [
  { key: 'app.files.external', setting: 'external', modes: ['frame', 'block', 'inline'] },
  { key: 'app.files.limits', setting: 'limits', modes: ['standard', 'strict', 'generous'] },
  { key: 'app.files.pdf_passwords', setting: 'pdfPasswords', modes: ['session', 'never'] },
  { key: 'app.files.markdown', setting: 'markdown', modes: ['formatted', 'source'] },
  { key: 'app.files.wrap', setting: 'wrap', modes: ['off', 'on'] },
  { key: 'app.files.zoom', setting: 'zoom', modes: ['auto', 'fit-width', 'actual'] },
];

export interface ResolvedConfig {
  settings: ViewerSettings;
  /** Keys that had a value outside their modes: the default was used. The host reports each one (a protocol event, not only the log). */
  invalid: { key: string; value: unknown }[];
}

/** The settings from the daemon's configuration values (`{ 'app.files.external': 'block' }`). A missing key is the default; an unknown mode is the default and is listed in `invalid`. */
export function settingsFromConfig(values: Readonly<Record<string, unknown>>): ResolvedConfig {
  const settings: ViewerSettings = { ...DEFAULT_SETTINGS };
  const invalid: ResolvedConfig['invalid'] = [];
  for (const def of FILE_VIEWER_KEYS) {
    const value = values[def.key];
    if (value === undefined) continue;
    if (typeof value === 'string' && def.modes.includes(value)) {
      (settings as unknown as Record<string, string>)[def.setting] = value;
    } else {
      invalid.push({ key: def.key, value });
    }
  }
  return { settings, invalid };
}

/** The defaults with the host's values over them. */
export const resolveSettings = (given?: Partial<ViewerSettings>): ViewerSettings => ({
  ...DEFAULT_SETTINGS,
  ...given,
});

/** The size limits a setting means. */
export const limitsOf = (settings: Pick<ViewerSettings, 'limits'>): Limits =>
  Object.hasOwn(LIMIT_PRESETS, settings.limits) ? LIMIT_PRESETS[settings.limits] : DEFAULT_LIMITS;

/** The first zoom a picture or a PDF has. */
export function initialZoom(preset: ZoomPreset): ZoomMode {
  return preset === 'actual' ? 1 : preset;
}
