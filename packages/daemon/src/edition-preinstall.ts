// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writePrivateFileAtomic } from '@otheater/client/node';
import type { EventLog } from '@otheater/core';
import { z } from 'zod';
import type { BundleInstaller, BundlePreview } from './bundles/install.js';
import type { EditionLoad } from './edition.js';
import { EDITION_STATE_FILE, type EditionPreinstalledMode } from './edition-keys.js';
import { writeSituation, type SituationErrorLog } from './situations.js';

/**
 * The pre-installation of the bundles of an edition (Phase 11c, P12; D5/N343). At the first start
 * with an edition, each bundle it lists is installed through the installer of the bundles (P5), with
 * `activate: never`, so it stays installed and **disabled** until the user turns it on
 * (`ot bundle enable <id>`). The edition pins each bundle by its hash (`sha256:<64 hex>`): a bundle
 * that does not have it is not installed. [proposta] Everything below, but the plan's words.
 *
 * - `edition.preinstalled.enable`: `ask` (default; install them, disabled, and the user approves by
 *   enabling) or `off` (install nothing).
 * - `<data>/edition-state.json` remembers what was installed, by edition, origin and hash, so a
 *   bundle the user removed does not come back at the next start. A change of the origin or of the
 *   hash in the `edition.yaml` is a new entry and is installed.
 * - A bundle that fails is not recorded: it is tried again at the next start. Each failure is the
 *   event `edition.preinstall_failed` (and a log line); a bundle that is installed is
 *   `edition.preinstalled` (the installer writes `bundle.installed` as well).
 * - The hash pin stands for the confirmation of a bundle that is not signed: the edition is what
 *   the distributor wrote, and the bundle is disabled anyway.
 * - A bundle that is already installed in another version is left alone (it may be enabled).
 */

const StateSchema = z.strictObject({
  version: z.literal(1),
  done: z.array(
    z.strictObject({
      editionId: z.string(),
      origin: z.string(),
      hash: z.string(),
      bundleId: z.string(),
      version: z.string(),
    }),
  ),
});
type State = z.infer<typeof StateSchema>;

export interface PreinstallLogger extends SituationErrorLog {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
}

export interface PreinstallDeps {
  readonly load: EditionLoad;
  readonly mode: EditionPreinstalledMode;
  readonly dataDir: string;
  /** Absent when this daemon has no installer of bundles. */
  readonly installer: Pick<BundleInstaller, 'install'> | undefined;
  readonly events: Pick<EventLog, 'append'>;
  readonly logger: PreinstallLogger;
}

export interface PreinstallReport {
  /** The ids of the bundles installed now, disabled. */
  readonly installed: readonly string[];
  readonly failed: number;
  /** Bundles that were left out: tried before, or already there. */
  readonly skipped: number;
}

export function editionStatePath(dataDir: string): string {
  return join(dataDir, EDITION_STATE_FILE);
}

async function readState(file: string, logger: PreinstallLogger): Promise<State> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, done: [] };
    logger.warn({ file }, `edition: ${EDITION_STATE_FILE} cannot be read: ${String(error)}`);
    return { version: 1, done: [] };
  }
  try {
    const parsed = StateSchema.safeParse(JSON.parse(text));
    if (parsed.success) return parsed.data;
  } catch {
    // Falls through to the warning.
  }
  logger.warn({ file }, `edition: ${EDITION_STATE_FILE} is not valid; it is read as empty`);
  return { version: 1, done: [] };
}

function cut(text: string, max = 480): string {
  const line = text.replace(/\s+/g, ' ').trim() || 'no detail';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** Installs the bundles of the edition, disabled. Never throws: a failure is an event. */
export async function preinstallEdition(deps: PreinstallDeps): Promise<PreinstallReport> {
  const { load, logger } = deps;
  const none: PreinstallReport = { installed: [], failed: 0, skipped: 0 };
  if (load.status !== 'loaded' || deps.mode === 'off') return none;
  const { edition } = load;
  if (edition.bundles.length === 0) return none;

  const file = editionStatePath(deps.dataDir);
  const state = await readState(file, logger);
  const known = (origin: string, hash: string): boolean =>
    state.done.some(
      (entry) => entry.editionId === edition.id && entry.origin === origin && entry.hash === hash,
    );

  const installed: string[] = [];
  let failed = 0;
  let skipped = 0;
  const done = [...state.done];
  const fail = async (
    origin: string,
    reason: 'hash_mismatch' | 'install_failed' | 'no_installer',
    detail: string,
  ): Promise<void> => {
    failed += 1;
    logger.warn(
      { edition: edition.id, origin, reason },
      `edition: a bundle was not pre-installed: ${detail}`,
    );
    await writeSituation(deps.events, logger, 'edition.preinstall_failed', {
      editionId: edition.id,
      origin: cut(origin, 1024),
      reason,
      detail: cut(detail),
    });
  };

  for (const entry of edition.bundles) {
    if (known(entry.origin, entry.hash)) {
      skipped += 1;
      continue;
    }
    if (deps.installer === undefined) {
      await fail(entry.origin, 'no_installer', 'this daemon has no installer of bundles');
      continue;
    }
    const refusal: {
      current?: { reason: 'hash_mismatch' | 'install_failed'; detail: string };
    } = {};
    const approve = (preview: BundlePreview): boolean => {
      if (preview.hash !== entry.hash) {
        refusal.current = {
          reason: 'hash_mismatch',
          detail: `the bundle ${preview.bundleId} has ${preview.hash}, the edition pins ${entry.hash}`,
        };
        return false;
      }
      if (preview.previousVersion !== null) {
        refusal.current = {
          reason: 'install_failed',
          detail: `the bundle ${preview.bundleId} is already installed in version ${preview.previousVersion}; the edition does not change it`,
        };
        return false;
      }
      return true;
    };
    try {
      const result = await deps.installer.install(entry.origin, { approve, activate: 'never' });
      const { bundleId, version } = result.preview;
      done.push({
        editionId: edition.id,
        origin: entry.origin,
        hash: entry.hash,
        bundleId,
        version,
      });
      try {
        await writePrivateFileAtomic(
          file,
          `${JSON.stringify({ version: 1, done } satisfies State, null, 2)}\n`,
        );
      } catch (writeError) {
        logger.warn(
          { file },
          `edition: ${EDITION_STATE_FILE} was not saved: ${String(writeError)}`,
        );
      }
      if (result.status === 'unchanged') {
        skipped += 1;
        continue;
      }
      installed.push(bundleId);
      logger.info(
        { edition: edition.id, bundle: bundleId, version },
        'edition: bundle pre-installed, disabled until the user turns it on',
      );
      await writeSituation(deps.events, logger, 'edition.preinstalled', {
        editionId: edition.id,
        bundleId,
        version,
        origin: cut(entry.origin, 1024),
        hash: entry.hash,
        enabled: false,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await fail(
        entry.origin,
        refusal.current?.reason ?? 'install_failed',
        refusal.current?.detail ?? message,
      );
    }
  }
  return { installed, failed, skipped };
}
