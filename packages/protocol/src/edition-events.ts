// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the events of the edition (Phase 11c, P12; D5/N343). Registered in
 * `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; strict objects. `edition.loaded` and
 * `edition.invalid` are the plan's; the two of the pre-installation are [proposta], and so are the
 * names of the fields and of the reasons. `source` is where the file was found (`env`: the
 * variable `OT_EDITION_FILE`; `path`: `edition.file` named it; `data`: the data folder; `binary`:
 * next to the executable). The path of the file is not in the payloads.
 */

const SourceSchema = z.enum(['env', 'path', 'data', 'binary']);
const OriginSchema = z.string().min(1).max(1024);
const DetailSchema = z.string().min(1).max(512);

/**
 * `edition.loaded`: the daemon read an `edition.yaml` and runs with it. `name` is the name in
 * English (or the first language written), `bundles` how many bundles the edition lists, and
 * `config` what became of its fragment of configuration: `applied` (it is in the `edition` layer),
 * `empty` (it sets nothing), `rejected` (with the layers around it the configuration is not valid:
 * `config.layer.rejected` says why) or `skipped` (`config.layers` leaves the `edition` layer out).
 * Written once for each edition that is read, not at every reload.
 */
export const EditionLoadedPayloadSchema = z.strictObject({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(60),
  shortName: z.string().min(1).max(12),
  source: SourceSchema,
  bundles: z.int().min(0),
  config: z.enum(['applied', 'empty', 'rejected', 'skipped']),
});

/**
 * `edition.invalid`: there is an `edition.yaml` and it was ignored, so the stock OTheater runs.
 * `reason`: `unreadable` (the file is missing where it was named, is not a file, is too big or cannot
 * be read), `not_yaml`, `schema` (a field that is missing or wrong), `bundle` (an origin that is not a
 * folder or `git:<url>#<ref>`) or `fragment` (the `config` part is not a valid configuration or sets
 * `edition.*`).
 */
export const EditionInvalidPayloadSchema = z.strictObject({
  source: SourceSchema,
  reason: z.enum(['unreadable', 'not_yaml', 'schema', 'bundle', 'fragment']),
  detail: DetailSchema,
});

/**
 * `edition.preinstalled`: at the first start the daemon installed a bundle of the edition. It stays
 * disabled (`enabled` is always `false`) until the user turns it on; `bundle.installed` is written
 * as well, by the installer.
 */
export const EditionPreinstalledPayloadSchema = z.strictObject({
  editionId: z.string().min(1).max(64),
  bundleId: z.string().min(1),
  version: z.string().min(1),
  origin: OriginSchema,
  hash: z.string().min(1),
  enabled: z.literal(false),
});

/**
 * `edition.preinstall_failed`: a bundle of the edition was not installed. `reason`: `hash_mismatch`
 * (the bundle read does not have the hash the edition pins), `install_failed` (the installer refused
 * or could not read it) or `no_installer` (this daemon has no installer of bundles). A bundle that
 * failed is tried again at the next start.
 */
export const EditionPreinstallFailedPayloadSchema = z.strictObject({
  editionId: z.string().min(1).max(64),
  origin: OriginSchema,
  reason: z.enum(['hash_mismatch', 'install_failed', 'no_installer']),
  detail: DetailSchema,
});
