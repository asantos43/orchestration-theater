// SPDX-License-Identifier: MPL-2.0
import { appendFile, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  SCM_HOST_EVENT_KINDS,
  ServiceScmFailedPayloadSchema,
  ServiceScmFallbackPayloadSchema,
  ServiceScmHostEventPayloadSchema,
  ServiceScmInstalledPayloadSchema,
  ServiceScmPasswordChangedPayloadSchema,
  ServiceScmUninstalledPayloadSchema,
  ServiceScmWarningPayloadSchema,
  type DaemonNoticeKind,
  type ScmHostEventKind,
  type ServiceScmFailedPayload,
  type ServiceScmFallbackPayload,
  type ServiceScmInstalledPayload,
  type ServiceScmUninstalledPayload,
  type ServiceScmWarningPayload,
} from '@otheater/protocol';
import type { Logger } from '../logger.js';
import { situationText, type SituationSink } from '../situations.js';

/**
 * The hand-off of the situations of the real Windows service (Phase 12, P23c; N413; [proposta]).
 * `ot service` runs with no daemon and the service host has no event bus, so both append one JSON
 * line per situation to `<data-dir>/service/scm-pending.jsonl`; the daemon, at its next start, reads
 * the file, records one event (and, when the situation went worse than planned, one `daemon.notice`)
 * for each line and removes the file. The same idea as `result.json` of the updater (P23b).
 *
 * Two shapes, told apart by `kind`:
 * - the host writes `{"kind","atMs","detail"}` with a kind of `SCM_HOST_EVENT_KINDS`;
 * - `ot service` writes `{"kind","atMs","payload"}` with a kind of {@link ScmCommandKind}, and the
 *   payload is the one of the matching event.
 * A line that is not JSON, has an unknown kind or whose payload does not fit its schema is dropped
 * and counted in one warning. No line holds a password (the payloads have no field for one).
 */

export const SCM_PENDING_DIR = 'service';
export const SCM_PENDING_FILE = 'scm-pending.jsonl';

/** Where the file is for a data folder. */
export function scmPendingPath(dataDir: string): string {
  return join(dataDir, SCM_PENDING_DIR, SCM_PENDING_FILE);
}

/** What `ot service` hands over, with the payload of the event of the same name. */
export type ScmPendingLine =
  | { readonly kind: 'installed'; readonly payload: ServiceScmInstalledPayload }
  | { readonly kind: 'uninstalled'; readonly payload: ServiceScmUninstalledPayload }
  | { readonly kind: 'password_changed'; readonly payload: Record<string, never> }
  | { readonly kind: 'fallback'; readonly payload: ServiceScmFallbackPayload }
  | { readonly kind: 'warning'; readonly payload: ServiceScmWarningPayload }
  | { readonly kind: 'failed'; readonly payload: ServiceScmFailedPayload };

export type ScmCommandKind = ScmPendingLine['kind'];

/**
 * Appends one situation of `ot service`. Never throws: a note that cannot be written must not turn a
 * step that worked into a failure. Returns whether it was written.
 */
export async function appendScmPending(
  dataDir: string,
  line: ScmPendingLine,
  now: () => number = Date.now,
): Promise<boolean> {
  try {
    await mkdir(join(dataDir, SCM_PENDING_DIR), { recursive: true });
    await appendFile(
      scmPendingPath(dataDir),
      `${JSON.stringify({ kind: line.kind, atMs: now(), payload: line.payload })}\n`,
      'utf8',
    );
    return true;
  } catch {
    return false;
  }
}

const HOST_KINDS: readonly string[] = SCM_HOST_EVENT_KINDS;

function noticeKindOfHost(kind: ScmHostEventKind): DaemonNoticeKind {
  return `scm_${kind}` as DaemonNoticeKind;
}

/**
 * Records the situations in the pending file (one event, and one notice where it applies, for each)
 * and removes the file. Returns how many events were recorded. It never throws: the daemon must
 * start whatever the file holds.
 */
export async function drainScmPending(
  dataDir: string,
  logger: Logger,
  situations: SituationSink,
): Promise<number> {
  const path = scmPendingPath(dataDir);
  // The file is moved aside first, so a line the host appends meanwhile goes to a new file.
  const taken = `${path}.${String(process.pid)}.taken`;
  let text: string;
  try {
    await rename(path, taken);
    text = await readFile(taken, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn({ err: error }, 'the pending situations of the Windows service were not read');
    }
    return 0;
  }
  let recorded = 0;
  let dropped = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === '') continue;
    if (recordLine(raw, situations)) recorded += 1;
    else dropped += 1;
  }
  await rm(taken, { force: true }).catch(() => undefined);
  if (dropped > 0) {
    logger.warn({ dropped }, 'lines of the pending situations of the Windows service were dropped');
  }
  return recorded;
}

/** Records one line; `false` when it is not a valid line. */
function recordLine(raw: string, situations: SituationSink): boolean {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return false;
  }
  if (typeof value !== 'object' || value === null) return false;
  const { kind, atMs, detail, payload } = value as Record<string, unknown>;
  if (typeof kind !== 'string') return false;

  if (HOST_KINDS.includes(kind)) {
    const text = situationText(detail);
    const event = ServiceScmHostEventPayloadSchema.safeParse({
      kind,
      atMs,
      ...(text === null ? {} : { detail: text }),
    });
    if (!event.success) return false;
    situations.record('service.scm_host_event', event.data);
    situations.record('daemon.notice', {
      kind: noticeKindOfHost(event.data.kind),
      subject: null,
      detail: text,
    });
    return true;
  }

  switch (kind) {
    case 'installed': {
      const parsed = ServiceScmInstalledPayloadSchema.safeParse(payload);
      if (!parsed.success) return false;
      situations.record('service.scm_installed', parsed.data);
      return true;
    }
    case 'uninstalled': {
      const parsed = ServiceScmUninstalledPayloadSchema.safeParse(payload);
      if (!parsed.success) return false;
      situations.record('service.scm_uninstalled', parsed.data);
      return true;
    }
    case 'password_changed': {
      const parsed = ServiceScmPasswordChangedPayloadSchema.safeParse(payload ?? {});
      if (!parsed.success) return false;
      situations.record('service.scm_password_changed', parsed.data);
      situations.record('daemon.notice', {
        kind: 'scm_password_changed',
        subject: null,
        detail: 'the password the SCM keeps for the account of the service was changed',
      });
      return true;
    }
    case 'fallback': {
      const parsed = ServiceScmFallbackPayloadSchema.safeParse(payload);
      if (!parsed.success) return false;
      situations.record('service.scm_fallback', parsed.data);
      situations.record('daemon.notice', {
        kind: 'scm_fallback',
        subject: parsed.data.reason,
        detail: 'service.windows_mode: auto used the boot task instead of the real service',
      });
      return true;
    }
    case 'warning': {
      const parsed = ServiceScmWarningPayloadSchema.safeParse(payload);
      if (!parsed.success) return false;
      situations.record('service.scm_warning', parsed.data);
      situations.record('daemon.notice', {
        kind: 'scm_warning',
        subject: parsed.data.what,
        detail:
          parsed.data.win32 === undefined
            ? 'a part of the step of the real service did not happen'
            : `a part of the step of the real service did not happen (Win32 error ${String(parsed.data.win32)})`,
      });
      return true;
    }
    case 'failed': {
      const parsed = ServiceScmFailedPayloadSchema.safeParse(payload);
      if (!parsed.success) return false;
      situations.record('service.scm_failed', parsed.data);
      situations.record('daemon.notice', {
        kind: 'scm_failed',
        subject: `${parsed.data.action}:${parsed.data.reason}`,
        detail:
          parsed.data.win32 === undefined
            ? 'a step of the real Windows service failed'
            : `a step of the real Windows service failed (Win32 error ${String(parsed.data.win32)})`,
      });
      return true;
    }
    default:
      return false;
  }
}
