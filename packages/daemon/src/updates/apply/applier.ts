// SPDX-License-Identifier: MPL-2.0
import type { Clock } from '@otheater/core';
import type { UpdateReason } from '@otheater/protocol';
import { crashPoint } from '../../chaos/crash-points.js';
import type { Logger } from '../../logger.js';
import type { HealthProbe, HealthReading } from './health.js';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { extractTarGz, isInside } from './archive.js';
import {
  FINAL_STEPS,
  readJournal,
  writeJournal,
  type DesktopNote,
  type UpdateJournal,
  type WebNote,
} from './journal.js';
import type { FsRetryPolicy } from './fs-retry.js';
import type { InstallLayout } from './layout.js';
import type { JournalTrust } from './trust.js';
import {
  clearStaging,
  desktopHalfSwapped,
  exists,
  linkPrevious,
  movePreviousDesktop,
  placeDesktop,
  placeStaged,
  restoreDesktop,
  restorePrevious,
  undoLink,
  undoMoveDesktop,
} from './swap.js';
import { placeWeb, restoreWeb, undoMoveWeb } from './web.js';

/**
 * The applier (Phase 10, P8; architecture 5.21): the process that swaps the executable. The old
 * daemon starts it (from the new executable, in the internal mode `apply-update`), detached, and
 * shuts down; the applier waits for it to end, then walks the steps of the journal:
 *
 *   waiting -> linked -> placed -> starting -> checking -> committed
 *
 * If the new daemon does not start or does not hold, `rollback: auto` takes the old one back (and
 * the backup made before a migration), and the journal ends in `rolled_back`; `rollback: off`
 * ends in `failed` and leaves what is there. A failure before the new executable is in place
 * (the old daemon does not end, the staged file changed) moves nothing, so it is always
 * `rolled_back` and the old daemon is started again.
 *
 * The desktop app (Phase 13, P8; [proposta]) is one more component of the same swap, when the journal
 * names it: the applier checks the archive again, takes the new folder out of it, moves the old
 * `desktop/` to `previous/desktop/` and, after the executable, puts the new one in place. The two go
 * in or go back together: a rollback restores the executable and the folder, and what it could not
 * restore is left as a note in the journal for the daemon to tell (`desktopNotes`). An app that was
 * open (the daemon asked it to quit before it launched the applier) is opened again at the end.
 *
 * The web interface (Phase 13, P7b; [proposta]) goes the same way when the journal names it, but it never
 * holds the swap: it is taken out of its archive before anything moves, put in place after the executable
 * and the app, and put back by a rollback. What fails with it (the archive, the rename, the way back) is a
 * note in the journal (`webNotes`) for the daemon to tell, because the daemon runs without `web/`.
 *
 * Every effect goes through a port, so the tests run it over a temporary folder with fake scripts
 * for executables and the real file moves. The applier never throws for a failed version: it
 * returns the outcome. It throws only when it cannot even write the journal.
 */

export interface ApplyPorts {
  readonly clock: Pick<Clock, 'now' | 'sleep'>;
  readonly isAlive: (pid: number) => boolean;
  /** Starts the daemon of the installed executable (the service, or a detached child). */
  readonly startDaemon: () => Promise<
    { readonly ok: true } | { readonly ok: false; readonly detail: string }
  >;
  /** Stops the daemon that is running and waits for it to end. Never throws. */
  readonly stopDaemon: () => Promise<void>;
  readonly probe: HealthProbe;
  /** Puts the backup made before the migration back. Called with no daemon running. */
  readonly restoreBackup: (backupDir: string) => Promise<void>;
  readonly sha256: (file: string) => Promise<string>;
  /**
   * Opens the desktop app again (Phase 13, P8): a detached process of `file`, which is inside
   * `desktop/`. Absent in the tests that do not care and in a recovery that leaves it to the person.
   */
  readonly launchDesktop?:
    | ((
        file: string,
      ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly detail: string }>)
    | undefined;
  readonly logger: Pick<Logger, 'info' | 'warn' | 'error'>;
  /** How long to wait for the old daemon to end. Default 60 s. */
  readonly oldExitTimeoutMs?: number | undefined;
  /** The time between two looks. Default 500 ms. */
  readonly pollMs?: number | undefined;
  /** How the file calls of the swap and of the journal repeat after a refusal that passes (Windows). */
  readonly fsRetry?: FsRetryPolicy | undefined;
}

export type ApplyOutcome =
  | { readonly kind: 'committed' }
  | { readonly kind: 'rolled_back'; readonly reason: UpdateReason }
  | { readonly kind: 'failed'; readonly reason: UpdateReason };

/**
 * The named points of the applier where the chaos tests kill it (Phase 11, P6; docs/23). Each is one
 * `crashPoint` call, free while no plan is armed; `detail` is the step of the journal. The points of
 * the file moves are in `swap.ts` ({@link SWAP_CRASH_POINTS}).
 */
export const APPLY_CRASH_POINTS = {
  /** The step is decided, the journal still says the one before. `detail`: the step about to be written. */
  beforeJournal: 'apply.before_journal',
  /** The journal says the step and nothing of it has run yet. `detail`: the step. */
  afterJournal: 'apply.after_journal',
  /** The daemon was started and the journal still says `starting`. */
  afterStartDaemon: 'apply.after_start_daemon',
  /** The new daemon held and the journal still says `checking`; the version is not committed yet. */
  beforeCommit: 'apply.before_commit',
} as const;

const OLD_EXIT_TIMEOUT_MS = 60_000;
const POLL_MS = 500;

/** The policy of the ports, with each repeated call told in the log: a step that took long says why. */
function retryOf(ports: ApplyPorts): FsRetryPolicy {
  return {
    ...ports.fsRetry,
    onRetry: (info) => {
      ports.fsRetry?.onRetry?.(info);
      ports.logger.warn(info, 'update: a file call was refused; trying again');
    },
  };
}

async function save(
  layout: InstallLayout,
  ports: ApplyPorts,
  journal: UpdateJournal,
  patch: Partial<UpdateJournal>,
): Promise<UpdateJournal> {
  const next = { ...journal, ...patch, updatedAt: ports.clock.now() };
  await crashPoint(APPLY_CRASH_POINTS.beforeJournal, next.step);
  await writeJournal(layout.journal, next, retryOf(ports));
  ports.logger.info({ step: next.step, reason: next.reason }, 'update: journal');
  await crashPoint(APPLY_CRASH_POINTS.afterJournal, next.step);
  return next;
}

async function waitFor(
  ports: ApplyPorts,
  timeoutMs: number,
  done: () => boolean | Promise<boolean>,
): Promise<boolean> {
  const deadline = ports.clock.now() + timeoutMs;
  for (;;) {
    if (await done()) return true;
    if (ports.clock.now() >= deadline) return false;
    await ports.clock.sleep(ports.pollMs ?? POLL_MS);
  }
}

/** Whether the app folder is part of this swap (the journal names it, and it was there at the swap). */
function desktopInSwap(journal: UpdateJournal): boolean {
  return journal.desktop !== undefined && journal.desktopNotes?.includes('missing') !== true;
}

/** Whether the web folder is part of this swap (the journal names it, and it was not given up). */
function webInSwap(journal: UpdateJournal): boolean {
  return journal.web !== undefined && journal.webNotes?.includes('not_placed') !== true;
}

function withWebNote(journal: UpdateJournal, note: WebNote): UpdateJournal {
  const notes = journal.webNotes ?? [];
  return notes.includes(note) ? journal : { ...journal, webNotes: [...notes, note] };
}

function withNote(journal: UpdateJournal, note: DesktopNote): UpdateJournal {
  const notes = journal.desktopNotes ?? [];
  return notes.includes(note) ? journal : { ...journal, desktopNotes: [...notes, note] };
}

/**
 * Opens the app again when the daemon had asked it to quit (`desktop.reopen`). A failure is a note in
 * the journal (`relaunch_failed`) and not a failed swap: the daemon is in place, the person opens the app.
 */
async function reopenDesktop(
  layout: InstallLayout,
  ports: ApplyPorts,
  journal: UpdateJournal,
): Promise<UpdateJournal> {
  const reopen = journal.desktop?.reopen ?? null;
  if (reopen === null || ports.launchDesktop === undefined || !desktopInSwap(journal)) {
    return journal;
  }
  const file = join(layout.desktopDir, reopen);
  if (!isInside(layout.desktopDir, file) || !(await exists(file))) {
    ports.logger.warn({ reopen }, 'update: the desktop app to open again is not in the folder');
    return withNote(journal, 'relaunch_failed');
  }
  const opened = await ports.launchDesktop(file);
  if (!opened.ok) {
    ports.logger.warn(
      { detail: opened.detail },
      'update: the desktop app could not be opened again',
    );
    return withNote(journal, 'relaunch_failed');
  }
  return journal;
}

/** Nothing was moved: the old version is still the executable. The old daemon is started again if it is gone. */
async function abortBeforeSwap(
  layout: InstallLayout,
  ports: ApplyPorts,
  journal: UpdateJournal,
  reason: UpdateReason,
): Promise<ApplyOutcome> {
  await undoLink(layout, retryOf(ports));
  let current = journal;
  if (desktopInSwap(journal)) {
    try {
      await undoMoveDesktop(layout, retryOf(ports));
    } catch (error) {
      ports.logger.error({ err: error }, 'update: the old desktop app could not be put back');
      current = withNote(current, 'rollback_failed');
    }
  }
  ports.logger.warn(
    { reason, to: journal.to },
    'update: the swap did not start; nothing was changed',
  );
  if (journal.oldPid === 0 || !ports.isAlive(journal.oldPid)) {
    const started = await ports.startDaemon();
    if (!started.ok)
      ports.logger.error({ detail: started.detail }, 'update: the old daemon did not start again');
  }
  current = await reopenDesktop(layout, ports, current);
  await save(layout, ports, current, { step: 'rolled_back', reason, reported: false });
  return { kind: 'rolled_back', reason };
}

/**
 * The new executable is in place and the new app could not be: both go back (the executable and the
 * old app), without the backup of a migration (the new daemon never ran, so nothing was migrated).
 */
async function abortHalfSwapped(
  layout: InstallLayout,
  ports: ApplyPorts,
  journal: UpdateJournal,
  reason: UpdateReason,
): Promise<ApplyOutcome> {
  let current = journal;
  try {
    if (await exists(layout.previousExe)) await restorePrevious(layout, retryOf(ports));
  } catch (error) {
    ports.logger.error({ err: error }, 'update: the old executable could not be put back');
  }
  try {
    await undoMoveDesktop(layout, retryOf(ports));
  } catch (error) {
    ports.logger.error({ err: error }, 'update: the old desktop app could not be put back');
    current = withNote(current, 'rollback_failed');
  }
  ports.logger.warn(
    { reason, to: journal.to },
    'update: the app folder could not be placed; the swap went back',
  );
  if (journal.oldPid === 0 || !ports.isAlive(journal.oldPid)) {
    const started = await ports.startDaemon();
    if (!started.ok)
      ports.logger.error({ detail: started.detail }, 'update: the old daemon did not start again');
  }
  current = await reopenDesktop(layout, ports, current);
  await save(layout, ports, current, { step: 'rolled_back', reason, reported: false });
  return { kind: 'rolled_back', reason };
}

/**
 * Takes the old version back: stops the new daemon, puts the backup of the migration back (when
 * there is one), renames `previous/` over the executable and, with `restart`, starts the old
 * daemon. Safe to run again after a stop in the middle (every step looks at what is there).
 */
export async function rollBack(
  layout: InstallLayout,
  ports: ApplyPorts,
  journal: UpdateJournal,
  reason: UpdateReason,
  restart: boolean,
): Promise<ApplyOutcome> {
  let current = await save(layout, ports, journal, { step: 'rolling_back', reason });
  await ports.stopDaemon();
  if (current.backup !== null) {
    try {
      await ports.restoreBackup(current.backup);
    } catch (error) {
      // The old executable goes back all the same: the Producer is told, and the copy is still there.
      ports.logger.error(
        { err: error, backup: current.backup },
        'update: the backup could not be restored',
      );
    }
  }
  if (await exists(layout.previousExe)) await restorePrevious(layout, retryOf(ports));
  if (desktopInSwap(current)) {
    // Both or neither: the old app folder goes back with the executable. A folder that cannot be
    // restored is told (a note the new daemon turns into an event), and the daemon is still rolled back.
    try {
      await restoreDesktop(layout, retryOf(ports));
    } catch (error) {
      ports.logger.error({ err: error }, 'update: the old desktop app could not be put back');
      current = withNote(current, 'rollback_failed');
    }
  }
  if (webInSwap(current)) {
    // The old web goes back with the daemon; a failure to put it back is told and does not stop the rollback.
    try {
      await restoreWeb(layout, retryOf(ports));
    } catch (error) {
      ports.logger.error({ err: error }, 'update: the old web could not be put back');
      current = withWebNote(current, 'rollback_failed');
    }
  }
  if (restart) {
    const started = await ports.startDaemon();
    if (!started.ok)
      ports.logger.error({ detail: started.detail }, 'update: the old daemon did not start again');
    current = await reopenDesktop(layout, ports, current);
  }
  current = await save(layout, ports, current, { step: 'rolled_back', reason, reported: false });
  ports.logger.warn({ reason, from: current.from, to: current.to }, 'update: rolled back');
  return { kind: 'rolled_back', reason };
}

async function fail(
  layout: InstallLayout,
  ports: ApplyPorts,
  journal: UpdateJournal,
  reason: UpdateReason,
  restart: boolean,
): Promise<ApplyOutcome> {
  if (journal.rollback === 'auto') return await rollBack(layout, ports, journal, reason, restart);
  await save(layout, ports, journal, { step: 'failed', reason, reported: false });
  ports.logger.error(
    { reason, to: journal.to },
    'update: the new version failed and rollback is off; left as it is',
  );
  return { kind: 'failed', reason };
}

/** The wait for the first good answer, then for the daemon to hold. Returns the reason it did not. */
async function watch(
  ports: ApplyPorts,
  journal: UpdateJournal,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: UpdateReason }> {
  const expect = { version: journal.to, notPid: journal.oldPid };
  let seen = 'down' as HealthReading;
  const answered = await waitFor(ports, journal.healthTimeoutMs, async () => {
    seen = await ports.probe(expect);
    return seen === 'ok';
  });
  if (!answered) return { ok: false, reason: seen === 'unhealthy' ? 'health' : 'not_started' };
  const until = ports.clock.now() + journal.stableMs;
  while (ports.clock.now() < until) {
    await ports.clock.sleep(
      Math.min(ports.pollMs ?? POLL_MS, Math.max(1, until - ports.clock.now())),
    );
    if ((await ports.probe(expect)) !== 'ok') return { ok: false, reason: 'unstable' };
  }
  return { ok: true };
}

/** The whole swap, from the journal the old daemon wrote (step `waiting`). */
export async function runApply(
  layout: InstallLayout,
  ports: ApplyPorts,
  initial: UpdateJournal,
): Promise<ApplyOutcome> {
  let journal = await save(layout, ports, initial, { step: 'waiting', applierPid: process.pid });

  if (journal.oldPid > 0) {
    const gone = await waitFor(
      ports,
      ports.oldExitTimeoutMs ?? OLD_EXIT_TIMEOUT_MS,
      () => !ports.isAlive(journal.oldPid),
    );
    if (!gone) return await abortBeforeSwap(layout, ports, journal, 'swap_failed');
  }

  let staged: string | undefined;
  try {
    staged = (await exists(layout.stagingExe)) ? await ports.sha256(layout.stagingExe) : undefined;
  } catch {
    staged = undefined;
  }
  if (staged !== journal.sha256)
    return await abortBeforeSwap(layout, ports, journal, 'hash_changed');

  if (journal.desktop !== undefined) {
    const prepared = await prepareDesktop(layout, ports, journal);
    if ('abort' in prepared) return await abortBeforeSwap(layout, ports, journal, prepared.abort);
    journal = prepared.journal;
  }
  const withDesktop = desktopInSwap(journal);
  if (journal.web !== undefined) journal = await prepareWeb(layout, ports, journal);

  try {
    await linkPrevious(layout, retryOf(ports));
    if (withDesktop) await movePreviousDesktop(layout, retryOf(ports));
  } catch (error) {
    ports.logger.error({ err: error }, 'update: the old executable could not be kept');
    return await abortBeforeSwap(layout, ports, journal, 'swap_failed');
  }
  journal = await save(layout, ports, journal, { step: 'linked' });
  try {
    await placeStaged(layout, retryOf(ports));
  } catch (error) {
    ports.logger.error({ err: error }, 'update: the new executable could not be put in place');
    return await abortBeforeSwap(layout, ports, journal, 'swap_failed');
  }
  if (withDesktop) {
    try {
      await placeDesktop(layout, retryOf(ports));
    } catch (error) {
      ports.logger.error({ err: error }, 'update: the new desktop app could not be put in place');
      return await abortHalfSwapped(layout, ports, journal, 'swap_failed');
    }
  }
  if (webInSwap(journal)) journal = await placeWebOrNote(layout, ports, journal);
  journal = await save(layout, ports, journal, { step: 'placed' });
  return await startAndWatch(layout, ports, journal, true);
}

/**
 * The web of a swap that has one, before anything of the installation moves: the archive must be the one
 * the manifest signs and its folder is taken out into `staging/web/`. A stop here does not stop the swap:
 * the daemon is updated alone and the web that was there stays (`not_placed`).
 */
async function prepareWeb(
  layout: InstallLayout,
  ports: ApplyPorts,
  journal: UpdateJournal,
): Promise<UpdateJournal> {
  const web = journal.web;
  if (web === undefined) return journal;
  const archive = join(layout.stagingDir, web.archive);
  let sha: string | undefined;
  try {
    sha = (await exists(archive)) ? await ports.sha256(archive) : undefined;
  } catch {
    sha = undefined;
  }
  try {
    if (sha !== web.sha256) throw new Error('the web archive is not the one the manifest signs');
    // A `previous/web/` that an older swap left is not the old web of this one when there is no `web/`.
    if (!(await exists(layout.webDir))) {
      await rm(layout.previousWebDir, { recursive: true, force: true });
    }
    await rm(layout.stagingWebDir, { recursive: true, force: true });
    await extractTarGz(archive, layout.stagingWebDir);
    if (!(await exists(join(layout.stagingWebDir, 'index.html')))) {
      throw new Error('the web archive has no index.html');
    }
  } catch (error) {
    ports.logger.error(
      { err: error },
      'update: the web could not be taken out of its archive; only the daemon is updated',
    );
    await rm(layout.stagingWebDir, { recursive: true, force: true }).catch(() => undefined);
    return await save(layout, ports, withWebNote(journal, 'not_placed'), {});
  }
  return journal;
}

/** Puts the new web in place (after the executable). A web that cannot be placed is a note, never a rollback. */
async function placeWebOrNote(
  layout: InstallLayout,
  ports: ApplyPorts,
  journal: UpdateJournal,
): Promise<UpdateJournal> {
  try {
    await placeWeb(layout, retryOf(ports));
    return journal;
  } catch (error) {
    ports.logger.error({ err: error }, 'update: the new web could not be put in place');
    try {
      // Stopped half way: the old web goes back to where it was.
      await undoMoveWeb(layout, retryOf(ports));
    } catch (undoError) {
      ports.logger.error({ err: undoError }, 'update: the old web could not be put back');
    }
    return withWebNote(journal, 'not_placed');
  }
}

/**
 * The app of a swap that has one, before anything of the installation moves: the folder must still
 * be there (`missing` otherwise: only the daemon is changed, and the daemon says so), the archive must
 * be the one the manifest signs, and its folder is taken out into `staging/desktop/`. A stop here
 * moves nothing, so the whole swap is given up (`abort`).
 */
async function prepareDesktop(
  layout: InstallLayout,
  ports: ApplyPorts,
  journal: UpdateJournal,
): Promise<{ readonly journal: UpdateJournal } | { readonly abort: UpdateReason }> {
  const desktop = journal.desktop;
  if (desktop === undefined) return { journal };
  if (!(await exists(layout.desktopDir))) {
    ports.logger.warn(
      { folder: layout.desktopDir },
      'update: the desktop app folder is gone; only the daemon is updated',
    );
    return { journal: await save(layout, ports, withNote(journal, 'missing'), {}) };
  }
  const archive = join(layout.stagingDir, desktop.archive);
  let sha: string | undefined;
  try {
    sha = (await exists(archive)) ? await ports.sha256(archive) : undefined;
  } catch {
    sha = undefined;
  }
  if (sha !== desktop.sha256) return { abort: 'hash_changed' };
  try {
    await rm(layout.stagingDesktopDir, { recursive: true, force: true });
    await extractTarGz(archive, layout.stagingDesktopDir);
  } catch (error) {
    ports.logger.error(
      { err: error },
      'update: the desktop app could not be taken out of its archive',
    );
    await rm(layout.stagingDesktopDir, { recursive: true, force: true }).catch(() => undefined);
    return { abort: 'swap_failed' };
  }
  return { journal };
}

/** From `placed` on: start the daemon, wait for it, and keep or take back the version. */
async function startAndWatch(
  layout: InstallLayout,
  ports: ApplyPorts,
  initial: UpdateJournal,
  restart: boolean,
): Promise<ApplyOutcome> {
  let journal = await save(layout, ports, initial, { step: 'starting' });
  const started = await ports.startDaemon();
  if (!started.ok) {
    ports.logger.error({ detail: started.detail }, 'update: the new daemon could not be started');
    return await fail(layout, ports, journal, 'not_started', restart);
  }
  await crashPoint(APPLY_CRASH_POINTS.afterStartDaemon);
  journal = await save(layout, ports, journal, { step: 'checking' });
  const seen = await watch(ports, journal);
  if (!seen.ok) return await fail(layout, ports, journal, seen.reason, restart);
  return await commit(layout, ports, journal, restart);
}

async function commit(
  layout: InstallLayout,
  ports: ApplyPorts,
  initial: UpdateJournal,
  relaunch: boolean,
): Promise<ApplyOutcome> {
  await crashPoint(APPLY_CRASH_POINTS.beforeCommit);
  // The app that was open comes back now that the new daemon holds (a recovery leaves it to the person).
  const journal = relaunch ? await reopenDesktop(layout, ports, initial) : initial;
  // The journal first: while it still asks for something, the proof it rests on is beside it (P8a).
  await save(layout, ports, journal, { step: 'committed', reason: null, reported: false });
  await clearStaging(layout, retryOf(ports));
  ports.logger.info({ from: journal.from, to: journal.to }, 'update: applied');
  return { kind: 'committed' };
}

export type RecoveryResult =
  /** No journal, or a swap that already ended. */
  | { readonly kind: 'none' }
  /** The journal cannot be read: nothing is done, the file is left for the person. */
  | { readonly kind: 'corrupt' }
  /** The applier is still running: it is not interrupted. */
  | { readonly kind: 'running' }
  /** The journal asks for something no signed manifest backs (P8a): nothing is done. */
  | { readonly kind: 'untrusted'; readonly detail: string }
  | { readonly kind: 'finished'; readonly outcome: ApplyOutcome };

/**
 * What the next start of `ot` does with a swap whose applier died (a power cut, a kill):
 * - `waiting`: nothing was moved; the swap is undone;
 * - `linked`: if the new executable is already in place (the cut came between the rename and the
 *   journal), it goes on as `placed`; if not, the link is undone;
 * - `placed`, `starting`, `checking`: the new version is looked at now (`/v1/health`); if it
 *   answers it is kept, if not it is taken back (or left, with `rollback: off`);
 * - `rolling_back`: the rollback is finished.
 * `restart` says whether the old daemon is started again after a rollback (the CLI that finds
 * the journal leaves that to the command it is running).
 */
export async function recoverInterrupted(
  layout: InstallLayout,
  ports: ApplyPorts,
  restart: boolean,
  trust: (journal: UpdateJournal) => Promise<JournalTrust>,
): Promise<RecoveryResult> {
  const reading = await readJournal(layout.journal, retryOf(ports));
  if (reading.kind === 'none') return { kind: 'none' };
  if (reading.kind === 'corrupt') return { kind: 'corrupt' };
  const { journal } = reading;
  if (FINAL_STEPS.includes(journal.step)) return { kind: 'none' };
  if (
    journal.applierPid > 0 &&
    journal.applierPid !== process.pid &&
    ports.isAlive(journal.applierPid)
  ) {
    return { kind: 'running' };
  }
  // A journal that no signed manifest backs is not followed: it moves nothing and starts nothing.
  const trusted = await trust(journal);
  if (!trusted.ok) {
    ports.logger.error(
      { step: journal.step, to: journal.to, detail: trusted.detail },
      'update: the journal of an interrupted swap is not backed by a signed manifest; ignored',
    );
    return { kind: 'untrusted', detail: trusted.detail };
  }
  ports.logger.warn(
    { step: journal.step, to: journal.to },
    'update: a swap was interrupted; finishing it',
  );

  switch (journal.step) {
    case 'waiting': {
      await undoLink(layout, retryOf(ports));
      if (desktopInSwap(journal)) await undoMoveDesktop(layout, retryOf(ports));
      await save(layout, ports, journal, {
        step: 'rolled_back',
        reason: 'interrupted',
        reported: false,
      });
      return { kind: 'finished', outcome: { kind: 'rolled_back', reason: 'interrupted' } };
    }
    case 'linked': {
      const inPlace =
        (await exists(layout.exe)) && (await ports.sha256(layout.exe)) === journal.sha256;
      if (!inPlace) {
        await undoLink(layout, retryOf(ports));
        if (desktopInSwap(journal)) await undoMoveDesktop(layout, retryOf(ports));
        await save(layout, ports, journal, {
          step: 'rolled_back',
          reason: 'interrupted',
          reported: false,
        });
        return { kind: 'finished', outcome: { kind: 'rolled_back', reason: 'interrupted' } };
      }
      // The executable is in place and the app goes second: a stop between the two is finished here.
      if (desktopInSwap(journal) && (await desktopHalfSwapped(layout))) {
        try {
          await placeDesktop(layout, retryOf(ports));
        } catch (error) {
          ports.logger.error(
            { err: error },
            'update: the new desktop app could not be put in place',
          );
          return {
            kind: 'finished',
            outcome: await fail(layout, ports, journal, 'interrupted', restart),
          };
        }
      }
      // The web goes last, and a stop between the executable and it is finished here too.
      let recovered = journal;
      if (webInSwap(journal) && (await exists(layout.stagingWebDir))) {
        recovered = await placeWebOrNote(layout, ports, journal);
      }
      return await judge(
        layout,
        ports,
        await save(layout, ports, recovered, { step: 'placed' }),
        restart,
      );
    }
    case 'rolling_back':
      return {
        kind: 'finished',
        outcome: await rollBack(layout, ports, journal, journal.reason ?? 'interrupted', restart),
      };
    case 'placed':
    case 'starting':
    case 'checking':
      return await judge(layout, ports, journal, restart);
    case 'committed':
    case 'rolled_back':
    case 'failed':
      return { kind: 'none' };
  }
}

async function judge(
  layout: InstallLayout,
  ports: ApplyPorts,
  journal: UpdateJournal,
  restart: boolean,
): Promise<RecoveryResult> {
  const reading = await ports.probe({ version: journal.to, notPid: journal.oldPid });
  if (reading === 'ok') {
    return { kind: 'finished', outcome: await commit(layout, ports, journal, restart) };
  }
  return { kind: 'finished', outcome: await fail(layout, ports, journal, 'interrupted', restart) };
}
