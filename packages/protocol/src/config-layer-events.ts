// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the events of the layered configuration (Phase 11c, P11). Registered in
 * `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; strict objects. [proposta] The names
 * of the fields and of the reasons. The layers mirror `CONFIG_LAYER_NAMES` of the daemon (the
 * protocol does not import it). `source` names what the layer got the value from: `edition`,
 * `user`, or `<bundle>/<preset>@<version>` for a preset of a bundle.
 */

const ConfigLayerSchema = z.enum(['defaults', 'edition', 'bundle', 'user']);
const SourceSchema = z.string().min(1).max(300);

/**
 * `config.preset.applied`: a preset of a bundle entered the `bundle` layer of the configuration:
 * the bundle was enabled with `bundles.presets.apply: on_enable`, or the user approved the preset
 * (`mode: approved`, `bundles.presets.apply: ask`). Not written for the presets that were already
 * in use when the daemon started. `paths` are the keys the preset sets (at most 100).
 */
export const ConfigPresetAppliedPayloadSchema = z.strictObject({
  bundleId: z.string().min(1),
  presetId: z.string().min(1),
  version: z.string().min(1),
  mode: z.enum(['on_enable', 'approved']),
  paths: z.array(z.string().min(1)).max(100),
});

/**
 * `config.layer.shadowed`: a value of a layer covers the value of an earlier one that is not the
 * defaults: the typical case is a key of the user's `config.yaml` that hides the one of a preset or
 * of the edition. `layer` and `source` are the one that wins, `coveredLayer` and `coveredSource` the
 * one that lost.
 */
export const ConfigLayerShadowedPayloadSchema = z.strictObject({
  path: z.string().min(1),
  layer: ConfigLayerSchema,
  source: SourceSchema,
  coveredLayer: ConfigLayerSchema,
  coveredSource: SourceSchema,
});

/**
 * `config.layer.rejected`: a fragment of a layer is not in the effective configuration. `reason`:
 * - `denied_key`: a preset sets a section it may not (`bundles.presets.deny`, `config`, `bundles`);
 * - `invalid`: the fragment, with the layers around it, is not a valid configuration;
 * - `not_approved`: `bundles.presets.apply` is `ask` and the user did not approve the preset yet.
 */
export const ConfigLayerRejectedPayloadSchema = z.strictObject({
  layer: z.enum(['edition', 'bundle']),
  source: SourceSchema,
  reason: z.enum(['denied_key', 'invalid', 'not_approved']),
  detail: z.string().min(1).max(512),
});

/**
 * `config.layer.remount_failed`: the presets of a bundle changed (installed, enabled, disabled,
 * removed or an install undone) but the daemon could not assemble the layers of the configuration
 * again, so the running configuration may not show the change until the next reload or start.
 * [proposta] `bundleId` is the bundle whose presets changed; `detail` is the reason, cut at 512.
 */
export const ConfigLayerRemountFailedPayloadSchema = z.strictObject({
  bundleId: z.string().min(1),
  detail: z.string().min(1).max(512),
});
