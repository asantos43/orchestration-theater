// SPDX-License-Identifier: MPL-2.0
import { open, readFile, rename, rm } from 'node:fs/promises';
import { sweepTemporaries, temporaryPathOf } from '@otheater/client/node';
import { crashPoint } from '../../chaos/crash-points.js';
import { FS_RETRY_MODES, retryFs, type FsRetryPolicy } from './fs-retry.js';
import { UPDATE_REASONS, UPDATE_ROLLBACK_MODES } from '@otheater/protocol';
import { z } from 'zod';

/**
 * The journal of a swap (Phase 10, P8): `update-state.json`, written before each step so that an
 * applier that dies half way (power cut, kill) leaves a file that says where it stopped. The next
 * `ot` that starts reads it and finishes or undoes the swap ({@link recoverInterrupted}). It is
 * the only thing the applier and the recovery share. [proposta]
 *
 * Steps, in order of a good swap: `waiting` (the old daemon is going away), `linked` (the old
 * executable is also at `previous/`), `placed` (the new one is the executable), `starting` (the
 * daemon is being started), `checking` (waiting for `/v1/health`), `committed` (done). The others
 * end a swap that went back (`rolling_back`, `rolled_back`) or stopped with `rollback: off`
 * (`failed`). `committed`, `rolled_back` and `failed` are final: they stay in the file until the
 * daemon reports them (`reported`) and the next swap writes over them.
 */
export const JOURNAL_STEPS = [
  'waiting',
  'linked',
  'placed',
  'starting',
  'checking',
  'committed',
  'rolling_back',
  'rolled_back',
  'failed',
] as const;
export type JournalStep = (typeof JOURNAL_STEPS)[number];

/**
 * What the swap found out about the desktop app that the new daemon tells as an event (Phase 13, P8;
 * [proposta]): the applier is a process of its own with no event log, so it leaves the notes here.
 * - `missing`: the folder of the app was gone at the swap, so only the daemon was changed;
 * - `rollback_failed`: the rollback put the daemon back and could not put the app folder back;
 * - `relaunch_failed`: the app that was open could not be opened again.
 */
export const DESKTOP_NOTES = ['missing', 'rollback_failed', 'relaunch_failed'] as const;
export type DesktopNote = (typeof DESKTOP_NOTES)[number];

/**
 * The same for the web interface (Phase 13, P7b; [proposta]). The web never holds a swap: the daemon
 * runs without `web/`, so a failure here is a note and not a rollback.
 * - `not_placed`: the web could not be taken out of its archive or put in place, so the web that was
 *   there (if any) stays;
 * - `rollback_failed`: the rollback put the daemon back and could not put the old web folder back.
 */
export const WEB_NOTES = ['not_placed', 'rollback_failed'] as const;
export type WebNote = (typeof WEB_NOTES)[number];

export const FINAL_STEPS: readonly JournalStep[] = ['committed', 'rolled_back', 'failed'];

const version = z.string().min(1).max(64);

export const JournalSchema = z.strictObject({
  v: z.literal(1),
  from: version,
  to: version,
  /** SHA-256 of the new executable (the one the manifest signs). */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /**
   * SHA-256 of the signed manifest the daemon copied into `staging/` with its signature: the proof
   * that this journal asks for what the owner signed ({@link checkJournalTrust}, Phase 11 P8a).
   */
  manifestSha256: z.string().regex(/^[0-9a-f]{64}$/),
  step: z.enum(JOURNAL_STEPS),
  /** The daemon that went away (0: none was running). */
  oldPid: z.int().min(0),
  /** The pid of the applier; a swap whose applier is gone was interrupted. */
  applierPid: z.int().min(0),
  dataDir: z.string().min(1),
  /** The installed executable that is replaced (its folder holds this journal). */
  exe: z.string().min(1),
  rollback: z.enum(UPDATE_ROLLBACK_MODES),
  healthTimeoutMs: z.int().min(1),
  /** How long the new daemon must answer without a drop after its first good answer. */
  stableMs: z.int().min(0),
  /**
   * `updates.apply.fs_retry` and `updates.apply.fs_retry_timeout` (N305), in milliseconds. Absent in
   * a journal written before the keys existed: the applier then uses `auto` and 15 s.
   */
  fsRetry: z.enum(FS_RETRY_MODES).optional(),
  fsRetryTimeoutMs: z.int().min(1).optional(),
  /**
   * The desktop app is part of this swap (Phase 13, P8; absent: the daemon alone, as in a journal
   * from before the app). `archive` is the file in `staging/` (a name, not a path) and `sha256` its
   * hash, which the manifest signs and the applier checks again before it takes the folder out;
   * `reopen` is the file of the app, relative to `desktop/`, to run again when the swap ends (`null`:
   * the app was not open, so it is not opened).
   */
  desktop: z
    .strictObject({
      archive: z.string().regex(/^[A-Za-z0-9._+-]{1,128}$/),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      reopen: z.string().min(1).max(512).nullable(),
    })
    .optional(),
  /** What happened to the app that the new daemon has to tell (see {@link DESKTOP_NOTES}). */
  desktopNotes: z.array(z.enum(DESKTOP_NOTES)).max(DESKTOP_NOTES.length).optional(),
  /**
   * The web interface is part of this swap (Phase 13, P7b; absent: the manifest had none, or the
   * journal is from before it). `archive` is the file in `staging/` and `sha256` its hash, which the
   * manifest signs and the applier checks again before it takes the folder out.
   */
  web: z
    .strictObject({
      archive: z.string().regex(/^[A-Za-z0-9._+-]{1,128}$/),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .optional(),
  /** What happened to the web that the new daemon has to tell (see {@link WEB_NOTES}). */
  webNotes: z.array(z.enum(WEB_NOTES)).max(WEB_NOTES.length).optional(),
  /** The backup made before a migration (its folder), or `null` when none was made. */
  backup: z.string().min(1).nullable(),
  reason: z.enum(UPDATE_REASONS).nullable(),
  /** Whether the daemon already wrote the final state as `daemon.update` and told the chat. */
  reported: z.boolean(),
  startedAt: z.int().min(0),
  updatedAt: z.int().min(0),
});
export type UpdateJournal = z.infer<typeof JournalSchema>;

export type JournalReading =
  | { readonly kind: 'none' }
  | { readonly kind: 'corrupt' }
  | { readonly kind: 'ok'; readonly journal: UpdateJournal };

export async function readJournal(file: string, retry?: FsRetryPolicy): Promise<JournalReading> {
  let text: string;
  try {
    text = await retryFs('read journal', () => readFile(file, 'utf8'), retry);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'none' };
    return { kind: 'corrupt' };
  }
  try {
    return { kind: 'ok', journal: JournalSchema.parse(JSON.parse(text)) };
  } catch {
    return { kind: 'corrupt' };
  }
}

/** The chaos point between the journal being on the disk under a temporary name and the rename (Phase 11, P6). */
export const JOURNAL_CRASH_POINT = 'journal.before_rename';

/**
 * The shape of the temporary of the journal: `<file>.<pid>.tmp`. A applier killed between the write and
 * the rename leaves it (Phase 11, P6), and the next write removes the orphans (N306: the same cleaning
 * as every other atomic write, so the policy of `temporaries` applies; the applier is a process of its
 * own and uses the default, `pid`).
 */
const JOURNAL_TEMPORARY_SHAPE = { hexLength: 0 } as const;

/** Writes the journal whole and to the disk before the next step; a reader never sees half of it. */
export async function writeJournal(
  file: string,
  journal: UpdateJournal,
  retry?: FsRetryPolicy,
): Promise<void> {
  const temporary = temporaryPathOf(file, JOURNAL_TEMPORARY_SHAPE);
  const handle = await open(temporary, 'w', 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(JournalSchema.parse(journal), null, 2)}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await crashPoint(JOURNAL_CRASH_POINT);
  try {
    // On Windows a reader of the journal (the daemon, the interface, a scan) can hold it for a moment.
    await retryFs('rename journal', () => rename(temporary, file), retry);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  // Runs after a successful write, so the file that matters is already whole.
  await sweepTemporaries(file, JOURNAL_TEMPORARY_SHAPE);
}
