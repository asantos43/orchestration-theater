// SPDX-License-Identifier: MPL-2.0
/**
 * The names and defaults of the layered configuration (Phase 11c, P11). A leaf module: the
 * `DaemonConfigSchema` (`config.ts`) imports it for the keys `config.layers` and
 * `bundles.presets.*`, and `config-layers.ts` imports `config.ts`, so the constants cannot live in
 * `config-layers.ts` without a cycle.
 */

/**
 * The layers of the effective configuration, from the weakest to the strongest in the default
 * order: `defaults` (the defaults of the schema), `edition` (the `edition.yaml`, P12), `bundle`
 * (the presets of the enabled bundles) and `user` (the `config.yaml`, the only file the user edits).
 */
export const CONFIG_LAYER_NAMES = ['defaults', 'edition', 'bundle', 'user'] as const;
export type ConfigLayerName = (typeof CONFIG_LAYER_NAMES)[number];

/** The value of `config.layers` when the user says nothing (owner, 2026-11-28). */
export const DEFAULT_CONFIG_LAYERS: readonly ConfigLayerName[] = [
  'defaults',
  'edition',
  'bundle',
  'user',
];

/**
 * `bundles.presets.apply`: what happens to the presets of a bundle that is enabled. `ask` (default,
 * owner, 2026-11-28) waits for the user's approval (`ot config apply`, which writes
 * `bundles.presets.approved`); `on_enable` puts them in the `bundle` layer as soon as the bundle is
 * enabled; `off` never applies a preset.
 */
export const PRESET_APPLY_MODES = ['ask', 'on_enable', 'off'] as const;
export type PresetApplyMode = (typeof PRESET_APPLY_MODES)[number];

/**
 * The sections of the configuration a preset can never set, whatever `bundles.presets.deny` says:
 * the layers themselves and the trust of the bundles (a preset that turned them would widen its own
 * reach). [proposta]
 */
export const PRESET_FORBIDDEN_ROOTS: readonly string[] = ['config', 'bundles'];

/**
 * `bundles.presets.deny` by default [proposta]: the top-level sections a preset cannot set because
 * they hold security, the access to the daemon, the place of the data or what runs outside the
 * daemon. A preset is for tuning the behaviour (limits, roles, executors, the interface...).
 */
export const DEFAULT_PRESET_DENY: readonly string[] = [
  'security',
  'sandbox',
  'shell',
  'api',
  'vault',
  'plugins',
  'mcp',
  'adapters',
  'store',
  'service',
  'updates',
  'telemetry',
  'backup',
  'faults',
  // Phase 12, P4 [proposta]: who may sign in to the web interface and for how long.
  'web',
];

/** Default of `bundles.sections.presets.max_presets`: how many presets one bundle may bring. */
export const DEFAULT_MAX_PRESETS = 20;

/** `<bundle id>/<preset id>@<version>`: how `bundles.presets.approved` names a preset. */
export function presetApprovalKey(bundleId: string, presetId: string, version: string): string {
  return `${bundleId}/${presetId}@${version}`;
}

/** What a preset id looks like (the name of its file without the extension). */
export const PRESET_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;

/** The shape of an entry of `bundles.presets.approved`. */
export const PRESET_APPROVAL_PATTERN = /^[a-z0-9][a-z0-9_-]*\/[a-z][a-z0-9_-]*@\S+$/;
