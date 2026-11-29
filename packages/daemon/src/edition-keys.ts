// SPDX-License-Identifier: MPL-2.0
/**
 * The names and defaults of the edition (Phase 11c, P12, D5/N343). A leaf module: the
 * `DaemonConfigSchema` (`config.ts`) imports it for the keys `edition.*`, and `edition.ts` imports
 * `config.ts`, so the constants cannot live in `edition.ts` without a cycle.
 */

/** `edition.file`: look for the `edition.yaml` in the places of {@link EDITION_FILE_NAME}. */
export const EDITION_FILE_AUTO = 'auto';

/** `edition.file`: do not read an edition at all (the stock OTheater). [proposta] */
export const EDITION_FILE_OFF = 'off';

/** The name of the file of an edition, in the data folder or next to the executable. */
export const EDITION_FILE_NAME = 'edition.yaml';

/** The environment variable that names the file of the edition (a path, not a secret). [proposta] */
export const EDITION_FILE_ENV = 'OT_EDITION_FILE';

/** The file where the first start remembers which pre-installed bundles it already tried. */
export const EDITION_STATE_FILE = 'edition-state.json';

/**
 * `edition.preinstalled.enable`: what the first start does with the bundles the edition lists.
 * `ask` (default, owner, 2026-11-28) installs them and leaves them disabled until the user turns
 * them on (`ot bundle enable <id>`); `off` installs nothing.
 */
export const EDITION_PREINSTALLED_MODES = ['ask', 'off'] as const;
export type EditionPreinstalledMode = (typeof EDITION_PREINSTALLED_MODES)[number];

/** The most bundles an edition may list. [proposta] */
export const EDITION_MAX_BUNDLES = 20;

/** The biggest `edition.yaml` that is read (bytes). [proposta] */
export const EDITION_MAX_BYTES = 256 * 1024;
