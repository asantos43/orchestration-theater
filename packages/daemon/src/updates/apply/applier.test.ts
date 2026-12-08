// SPDX-License-Identifier: MPL-2.0
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { armFaults, disarmFaults } from '../../chaos/crash-points.js';
import {
  buildDesktopArchive,
  buildTarGz,
  buildWebArchive,
  DESKTOP_EXE_NAME,
  sha256Of,
} from '../desktop-fixture.js';
import { recoverInterrupted, runApply, type ApplyPorts } from './applier.js';
import { extractTarGz } from './archive.js';
import type { JournalTrust } from './trust.js';
import type { HealthReading } from './health.js';
import { readJournal, writeJournal, type JournalStep, type UpdateJournal } from './journal.js';
import { layoutOf, type InstallLayout } from './layout.js';
import { sha256OfFile } from '../verify.js';

const run = promisify(execFile);

/**
 * The swap over a temporary folder: real files, real moves, and executables that are scripts (a
 * script prints what the "daemon" of that version does). Only the daemon, the health look and the
 * clock are fakes. Scripts do not run on Windows, so the file is skipped there.
 */
const posix = process.platform !== 'win32';

const TRUSTED = (): Promise<JournalTrust> => Promise.resolve({ ok: true });
const UNTRUSTED = (): Promise<JournalTrust> => Promise.resolve({ ok: false, detail: 'forged' });

const OLD_DAEMON = '#!/bin/sh\necho ok\n';
const NEW_OK = '#!/bin/sh\necho ok\n# new\n';
const NEW_FAILS = '#!/bin/sh\necho fail\nexit 1\n';
const NEW_SICK = '#!/bin/sh\necho sick\n# new\n';
const NEW_FLAKY = '#!/bin/sh\necho flaky\n# new\n';

const folders: string[] = [];
afterEach(async () => {
  disarmFaults();
  await Promise.all(folders.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

interface Rig {
  readonly layout: InstallLayout;
  readonly ports: ApplyPorts;
  readonly journal: UpdateJournal;
  readonly calls: string[];
  readonly alive: Set<number>;
  readonly started: string[];
  /** What the fake daemon of the moment answers to the health look. */
  state: { current: 'none' | 'ok' | 'sick' | 'flaky'; looks: number };
}

async function put(file: string, body: string): Promise<void> {
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, body);
  await chmod(file, 0o755);
}

async function rig(
  options: {
    staged?: string | undefined;
    rollback?: 'auto' | 'off';
    backup?: string | null;
    oldPid?: number;
    oldStaysAlive?: boolean;
    healthTimeoutMs?: number;
    stableMs?: number;
  } = {},
): Promise<Rig> {
  const folder = await mkdtemp(join(tmpdir(), 'ot-apply-'));
  folders.push(folder);
  const layout = layoutOf(join(folder, 'ot'));
  await put(layout.exe, OLD_DAEMON);
  await put(layout.stagingExe, options.staged ?? NEW_OK);
  const alive = new Set<number>(options.oldPid === undefined ? [] : [options.oldPid]);
  if (options.oldStaysAlive !== true) alive.clear();
  const calls: string[] = [];
  const started: string[] = [];
  const state: Rig['state'] = { current: 'ok', looks: 0 };
  let now = 1_000;
  const ports: ApplyPorts = {
    clock: {
      now: () => now,
      sleep: (ms) => {
        now += ms;
        return Promise.resolve();
      },
    },
    isAlive: (pid) => alive.has(pid),
    startDaemon: async () => {
      const result = await run(layout.exe, []).then(
        (done) => done.stdout.trim(),
        () => 'fail',
      );
      calls.push(`start:${result}`);
      started.push(await readFile(layout.exe, 'utf8'));
      if (result === 'fail') return { ok: false, detail: 'the process ended with an error' };
      state.current = result === 'sick' || result === 'flaky' ? result : 'ok';
      state.looks = 0;
      return { ok: true };
    },
    stopDaemon: () => {
      calls.push('stop');
      state.current = 'none';
      return Promise.resolve();
    },
    probe: () => {
      state.looks += 1;
      let reading: HealthReading = 'down';
      if (state.current === 'ok') reading = 'ok';
      if (state.current === 'sick') reading = 'unhealthy';
      if (state.current === 'flaky') reading = state.looks <= 2 ? 'ok' : 'down';
      return Promise.resolve(reading);
    },
    restoreBackup: (dir) => {
      calls.push(`restore:${dir}`);
      return Promise.resolve();
    },
    sha256: sha256OfFile,
    logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
    oldExitTimeoutMs: 5000,
    pollMs: 100,
  };
  const journal: UpdateJournal = {
    v: 1,
    from: '0.5.0',
    to: '0.6.0',
    sha256: await sha256OfFile(layout.stagingExe),
    manifestSha256: 'b'.repeat(64),
    step: 'waiting',
    oldPid: options.oldPid ?? 0,
    applierPid: 0,
    dataDir: join(folder, 'data'),
    exe: layout.exe,
    rollback: options.rollback ?? 'auto',
    healthTimeoutMs: options.healthTimeoutMs ?? 2000,
    stableMs: options.stableMs ?? 500,
    backup: options.backup ?? null,
    reason: null,
    reported: false,
    startedAt: 1_000,
    updatedAt: 1_000,
  };
  await writeJournal(layout.journal, journal);
  return { layout, ports, journal, calls, alive, started, state };
}

async function step(layout: InstallLayout): Promise<JournalStep | undefined> {
  const reading = await readJournal(layout.journal);
  return reading.kind === 'ok' ? reading.journal.step : undefined;
}

async function present(file: string): Promise<boolean> {
  return await stat(file).then(
    () => true,
    () => false,
  );
}

describe.skipIf(!posix)('the swap', () => {
  it('puts the new executable in place, keeps the old one at previous/ and commits', async () => {
    const r = await rig();
    const outcome = await runApply(r.layout, r.ports, r.journal);
    expect(outcome).toEqual({ kind: 'committed' });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(NEW_OK);
    expect(await readFile(r.layout.previousExe, 'utf8')).toBe(OLD_DAEMON);
    expect(await present(r.layout.stagingDir)).toBe(false);
    expect(await step(r.layout)).toBe('committed');
    expect(r.calls).toEqual(['start:ok']);
    const reading = await readJournal(r.layout.journal);
    expect(reading.kind === 'ok' && reading.journal.reported).toBe(false);
  });

  it('waits for the old daemon to end before it moves anything', async () => {
    const r = await rig({ oldPid: 4242, oldStaysAlive: true });
    // The old daemon ends after a few looks of the applier.
    let looks = 0;
    const ports: ApplyPorts = {
      ...r.ports,
      isAlive: (pid) => {
        looks += 1;
        if (looks > 3) r.alive.delete(4242);
        return r.alive.has(pid);
      },
    };
    expect(await runApply(r.layout, ports, r.journal)).toEqual({ kind: 'committed' });
    expect(looks).toBeGreaterThan(3);
    expect(await readFile(r.layout.exe, 'utf8')).toBe(NEW_OK);
  });

  it('keeps only one previous: a second swap replaces it', async () => {
    const r = await rig();
    await runApply(r.layout, r.ports, r.journal);
    await put(r.layout.stagingExe, `${NEW_OK}# newer\n`);
    const second = {
      ...r.journal,
      from: '0.6.0',
      to: '0.7.0',
      sha256: await sha256OfFile(r.layout.stagingExe),
    };
    await runApply(r.layout, r.ports, second);
    expect(await readFile(r.layout.previousExe, 'utf8')).toBe(NEW_OK);
    expect(await readFile(r.layout.exe, 'utf8')).toBe(`${NEW_OK}# newer\n`);
  });
});

describe.skipIf(!posix)('the rollback', () => {
  it('takes the old version back when the new one does not start', async () => {
    const r = await rig({ staged: NEW_FAILS });
    const outcome = await runApply(r.layout, r.ports, r.journal);
    expect(outcome).toEqual({ kind: 'rolled_back', reason: 'not_started' });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(await present(r.layout.previousExe)).toBe(false);
    expect(await step(r.layout)).toBe('rolled_back');
    // The new one failed to start; the old daemon was started again.
    expect(r.calls).toEqual(['start:fail', 'stop', 'start:ok']);
    expect(r.started.at(-1)).toBe(OLD_DAEMON);
  });

  it('takes the old version back when the health never turns good', async () => {
    const r = await rig({ staged: NEW_SICK, healthTimeoutMs: 1000 });
    const outcome = await runApply(r.layout, r.ports, r.journal);
    expect(outcome).toEqual({ kind: 'rolled_back', reason: 'health' });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(r.calls).toEqual(['start:sick', 'stop', 'start:ok']);
  });

  it('takes the old version back when the daemon drops inside the stable window', async () => {
    const r = await rig({ staged: NEW_FLAKY, stableMs: 2000 });
    const outcome = await runApply(r.layout, r.ports, r.journal);
    expect(outcome).toEqual({ kind: 'rolled_back', reason: 'unstable' });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
  });

  it('puts the backup of the migration back, with the daemon stopped, before the executable', async () => {
    const r = await rig({ staged: NEW_FAILS, backup: '/backups/2026-11-22-pre-update' });
    const outcome = await runApply(r.layout, r.ports, r.journal);
    expect(outcome.kind).toBe('rolled_back');
    expect(r.calls).toEqual([
      'start:fail',
      'stop',
      'restore:/backups/2026-11-22-pre-update',
      'start:ok',
    ]);
  });

  it('does not touch the backup when none was made', async () => {
    const r = await rig({ staged: NEW_FAILS });
    await runApply(r.layout, r.ports, r.journal);
    expect(r.calls.some((call) => call.startsWith('restore:'))).toBe(false);
  });

  it('rollback: off leaves the new version and says it failed', async () => {
    const r = await rig({ staged: NEW_FAILS, rollback: 'off', backup: '/backups/x' });
    const outcome = await runApply(r.layout, r.ports, r.journal);
    expect(outcome).toEqual({ kind: 'failed', reason: 'not_started' });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(NEW_FAILS);
    expect(await step(r.layout)).toBe('failed');
    expect(r.calls).toEqual(['start:fail']);
  });

  it('moves nothing when the old daemon does not end', async () => {
    const r = await rig({ oldPid: 4242, oldStaysAlive: true });
    const outcome = await runApply(r.layout, r.ports, r.journal);
    expect(outcome).toEqual({ kind: 'rolled_back', reason: 'swap_failed' });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(await present(r.layout.previousExe)).toBe(false);
    expect(r.calls).toEqual([]);
  });

  it('moves nothing when the staged file is not the one that was checked', async () => {
    const r = await rig();
    await put(r.layout.stagingExe, '#!/bin/sh\necho ok\n# swapped\n');
    const outcome = await runApply(r.layout, r.ports, r.journal);
    expect(outcome).toEqual({ kind: 'rolled_back', reason: 'hash_changed' });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    // The old daemon was gone (pid 0): it is started again.
    expect(r.calls).toEqual(['start:ok']);
  });
});

describe.skipIf(!posix)('an applier that died half way (the journal)', () => {
  async function stoppedAt(
    r: Rig,
    stepName: JournalStep,
    files: { previous?: boolean; newInPlace?: boolean },
  ): Promise<void> {
    if (files.previous === true) await put(r.layout.previousExe, OLD_DAEMON);
    if (files.newInPlace === true) {
      await put(r.layout.exe, NEW_OK);
      await rm(r.layout.stagingDir, { recursive: true, force: true });
    }
    await writeJournal(r.layout.journal, {
      ...r.journal,
      step: stepName,
      applierPid: 999_999,
      sha256: files.newInPlace === true ? await sha256OfFile(r.layout.exe) : r.journal.sha256,
    });
  }

  it('a journal that no signed manifest backs moves nothing and starts nothing (P8a)', async () => {
    const r = await rig();
    await stoppedAt(r, 'placed', { previous: true, newInPlace: true });
    const before = await sha256OfFile(r.layout.exe);
    const result = await recoverInterrupted(r.layout, r.ports, true, UNTRUSTED);
    expect(result).toEqual({ kind: 'untrusted', detail: 'forged' });
    expect(await step(r.layout)).toBe('placed');
    expect(await sha256OfFile(r.layout.exe)).toBe(before);
    expect(r.started).toEqual([]);
    expect(r.calls).toEqual([]);
  });

  it('waiting: nothing was moved, the link is undone', async () => {
    const r = await rig();
    await stoppedAt(r, 'waiting', { previous: true });
    const result = await recoverInterrupted(r.layout, r.ports, false, TRUSTED);
    expect(result).toEqual({
      kind: 'finished',
      outcome: { kind: 'rolled_back', reason: 'interrupted' },
    });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(await present(r.layout.previousExe)).toBe(false);
    expect(await step(r.layout)).toBe('rolled_back');
  });

  it('linked, the new executable not yet in place: the link is undone', async () => {
    const r = await rig();
    await stoppedAt(r, 'linked', { previous: true });
    const result = await recoverInterrupted(r.layout, r.ports, false, TRUSTED);
    expect(result).toEqual({
      kind: 'finished',
      outcome: { kind: 'rolled_back', reason: 'interrupted' },
    });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
  });

  it('linked, the new executable already in place: it goes on, and keeps a version that is healthy', async () => {
    const r = await rig();
    await stoppedAt(r, 'linked', { previous: true, newInPlace: true });
    r.state.current = 'ok';
    const result = await recoverInterrupted(r.layout, r.ports, false, TRUSTED);
    expect(result).toEqual({ kind: 'finished', outcome: { kind: 'committed' } });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(NEW_OK);
  });

  it.each(['placed', 'starting', 'checking'] as const)(
    '%s: a new version that does not answer is taken back',
    async (name) => {
      const r = await rig();
      await stoppedAt(r, name, { previous: true, newInPlace: true });
      r.state.current = 'none';
      const result = await recoverInterrupted(r.layout, r.ports, false, TRUSTED);
      expect(result).toEqual({
        kind: 'finished',
        outcome: { kind: 'rolled_back', reason: 'interrupted' },
      });
      expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
      // The CLI that found the journal leaves the old daemon alone.
      expect(r.calls).toEqual(['stop']);
    },
  );

  it('placed: a new version that answers is kept', async () => {
    const r = await rig();
    await stoppedAt(r, 'placed', { previous: true, newInPlace: true });
    r.state.current = 'ok';
    const result = await recoverInterrupted(r.layout, r.ports, false, TRUSTED);
    expect(result).toEqual({ kind: 'finished', outcome: { kind: 'committed' } });
    expect(await step(r.layout)).toBe('committed');
  });

  it('rolling_back: finishes the rollback and the backup too', async () => {
    const r = await rig({ backup: '/backups/y' });
    await stoppedAt(r, 'rolling_back', { previous: true, newInPlace: true });
    const result = await recoverInterrupted(r.layout, r.ports, false, TRUSTED);
    expect(result.kind).toBe('finished');
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(r.calls).toEqual(['stop', 'restore:/backups/y']);
  });

  it('rollback: off leaves a new version that does not answer, as failed', async () => {
    const r = await rig({ rollback: 'off' });
    await stoppedAt(r, 'checking', { previous: true, newInPlace: true });
    r.state.current = 'none';
    const result = await recoverInterrupted(r.layout, r.ports, false, TRUSTED);
    expect(result).toEqual({
      kind: 'finished',
      outcome: { kind: 'failed', reason: 'interrupted' },
    });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(NEW_OK);
  });

  it('does not touch a swap whose applier is still alive', async () => {
    const r = await rig();
    await stoppedAt(r, 'checking', { previous: true, newInPlace: true });
    r.alive.add(999_999);
    expect(await recoverInterrupted(r.layout, r.ports, false, TRUSTED)).toEqual({
      kind: 'running',
    });
    expect(await step(r.layout)).toBe('checking');
  });

  it('does nothing with a swap that ended, with no journal, or with a journal it cannot read', async () => {
    const r = await rig();
    await stoppedAt(r, 'committed', {});
    expect(await recoverInterrupted(r.layout, r.ports, false, TRUSTED)).toEqual({ kind: 'none' });
    await rm(r.layout.journal);
    expect(await recoverInterrupted(r.layout, r.ports, false, TRUSTED)).toEqual({ kind: 'none' });
    await writeFile(r.layout.journal, '{not json');
    expect(await recoverInterrupted(r.layout, r.ports, false, TRUSTED)).toEqual({
      kind: 'corrupt',
    });
    expect(await readFile(r.layout.journal, 'utf8')).toBe('{not json');
  });
});

/**
 * The desktop app in the swap (Phase 13, P8): `desktop/` moves with the executable, both or neither.
 * The archive of the new app is in `staging/` beside the new executable, as the daemon leaves it.
 */
const OLD_APP = 'old app\n';
const ARCHIVE_NAME = 'otheater-desktop-0.6.0-linux-x64.tar.gz';

interface AppOptions {
  /** The archive in `staging/` (default: a good one tagged `new`). */
  archive?: Buffer;
  /** The hash the journal says (default: the one of the archive). */
  sha256?: string;
  /** The file to open again, or `null` when the app was closed. */
  reopen?: string | null;
  /** `false`: the folder of the app is not there at the swap. */
  installed?: boolean;
}

async function addApp(r: Rig, options: AppOptions = {}): Promise<UpdateJournal> {
  const archive = options.archive ?? buildDesktopArchive('new');
  if (options.installed !== false) {
    await put(join(r.layout.desktopDir, DESKTOP_EXE_NAME), OLD_APP);
    await writeFile(join(r.layout.desktopDir, 'marker'), 'old');
  }
  await writeFile(join(r.layout.stagingDir, ARCHIVE_NAME), archive);
  const journal: UpdateJournal = {
    ...r.journal,
    desktop: {
      archive: ARCHIVE_NAME,
      sha256: options.sha256 ?? sha256Of(archive),
      reopen: options.reopen === undefined ? null : options.reopen,
    },
  };
  await writeJournal(r.layout.journal, journal);
  return journal;
}

/** The ports of the rig with the app that opens again recorded (`opened`) and able to fail. */
function withLaunch(r: Rig, fails = false): { ports: ApplyPorts; opened: string[] } {
  const opened: string[] = [];
  const ports: ApplyPorts = {
    ...r.ports,
    launchDesktop: (file) => {
      opened.push(file);
      return Promise.resolve(fails ? { ok: false, detail: 'no display' } : { ok: true });
    },
  };
  return { ports, opened };
}

const appTag = (layout: InstallLayout): Promise<string> =>
  readFile(join(layout.desktopDir, 'resources', 'app.asar'), 'utf8').catch(() => 'none');

async function notes(layout: InstallLayout): Promise<readonly string[]> {
  const reading = await readJournal(layout.journal);
  return reading.kind === 'ok' ? (reading.journal.desktopNotes ?? []) : [];
}

describe.skipIf(!posix)('the swap with the desktop app', () => {
  it('swaps the daemon and the app together, and keeps the old app at previous/desktop/', async () => {
    const r = await rig();
    const journal = await addApp(r);
    expect(await runApply(r.layout, r.ports, journal)).toEqual({ kind: 'committed' });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(NEW_OK);
    expect(await appTag(r.layout)).toBe('app new\n');
    expect(await readFile(join(r.layout.previousDesktopDir, DESKTOP_EXE_NAME), 'utf8')).toBe(
      OLD_APP,
    );
    expect(await present(r.layout.stagingDir)).toBe(false);
    expect(await step(r.layout)).toBe('committed');
    expect(await notes(r.layout)).toEqual([]);
  });

  it('keeps one previous app: a second swap replaces it', async () => {
    const r = await rig();
    await runApply(r.layout, r.ports, await addApp(r));
    await put(r.layout.stagingExe, `${NEW_OK}# newer\n`);
    const second = await addApp(r, { archive: buildDesktopArchive('newer'), installed: false });
    await runApply(r.layout, r.ports, {
      ...second,
      sha256: await sha256OfFile(r.layout.stagingExe),
    });
    expect(await appTag(r.layout)).toBe('app newer\n');
    expect(await readFile(join(r.layout.previousDesktopDir, 'resources', 'app.asar'), 'utf8')).toBe(
      'app new\n',
    );
  });

  it('without the app in the journal, nothing about the app changes', async () => {
    const r = await rig();
    await put(join(r.layout.desktopDir, DESKTOP_EXE_NAME), OLD_APP);
    expect(await runApply(r.layout, r.ports, r.journal)).toEqual({ kind: 'committed' });
    expect(await readFile(join(r.layout.desktopDir, DESKTOP_EXE_NAME), 'utf8')).toBe(OLD_APP);
    expect(await present(r.layout.previousDesktopDir)).toBe(false);
  });

  it('a release with the app on an installation without it changes the daemon only, and says so', async () => {
    const r = await rig();
    const journal = await addApp(r, { installed: false });
    expect(await runApply(r.layout, r.ports, journal)).toEqual({ kind: 'committed' });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(NEW_OK);
    expect(await present(r.layout.desktopDir)).toBe(false);
    expect(await present(r.layout.previousDesktopDir)).toBe(false);
    expect(await notes(r.layout)).toEqual(['missing']);
  });

  it('opens the app again, from the new folder, once the daemon is kept', async () => {
    const r = await rig();
    const { ports, opened } = withLaunch(r);
    const journal = await addApp(r, { reopen: DESKTOP_EXE_NAME });
    expect(await runApply(r.layout, ports, journal)).toEqual({ kind: 'committed' });
    expect(opened).toEqual([join(r.layout.desktopDir, DESKTOP_EXE_NAME)]);
    expect(await notes(r.layout)).toEqual([]);
  });

  it('does not open an app that was not open', async () => {
    const r = await rig();
    const { ports, opened } = withLaunch(r);
    await runApply(r.layout, ports, await addApp(r, { reopen: null }));
    expect(opened).toEqual([]);
  });

  it('an app that cannot be opened again is a note, not a failed update', async () => {
    const r = await rig();
    const { ports } = withLaunch(r, true);
    const journal = await addApp(r, { reopen: DESKTOP_EXE_NAME });
    expect(await runApply(r.layout, ports, journal)).toEqual({ kind: 'committed' });
    expect(await notes(r.layout)).toEqual(['relaunch_failed']);
  });

  it('a name to open again that leads out of desktop/ is not run', async () => {
    const r = await rig();
    const { ports, opened } = withLaunch(r);
    await runApply(r.layout, ports, await addApp(r, { reopen: '../ot' }));
    expect(opened).toEqual([]);
    expect(await notes(r.layout)).toEqual(['relaunch_failed']);
  });
});

describe.skipIf(!posix)('the rollback with the desktop app', () => {
  it('takes both back when the new daemon does not start', async () => {
    const r = await rig({ staged: NEW_FAILS });
    const { ports, opened } = withLaunch(r);
    const journal = await addApp(r, { reopen: DESKTOP_EXE_NAME });
    const outcome = await runApply(r.layout, ports, journal);
    expect(outcome).toEqual({ kind: 'rolled_back', reason: 'not_started' });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(await readFile(join(r.layout.desktopDir, DESKTOP_EXE_NAME), 'utf8')).toBe(OLD_APP);
    expect(await present(r.layout.previousDesktopDir)).toBe(false);
    expect(await present(r.layout.previousExe)).toBe(false);
    // The app that was open is opened again, and it is the old one.
    expect(opened).toEqual([join(r.layout.desktopDir, DESKTOP_EXE_NAME)]);
    expect(await notes(r.layout)).toEqual([]);
  });

  it('takes both back when the health never turns good', async () => {
    const r = await rig({ staged: NEW_SICK, healthTimeoutMs: 1000 });
    const outcome = await runApply(r.layout, r.ports, await addApp(r));
    expect(outcome).toEqual({ kind: 'rolled_back', reason: 'health' });
    expect(await readFile(join(r.layout.desktopDir, DESKTOP_EXE_NAME), 'utf8')).toBe(OLD_APP);
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
  });

  it('rollback: off leaves the new daemon and the new app, and says it failed', async () => {
    const r = await rig({ staged: NEW_FAILS, rollback: 'off' });
    const outcome = await runApply(r.layout, r.ports, await addApp(r));
    expect(outcome).toEqual({ kind: 'failed', reason: 'not_started' });
    expect(await appTag(r.layout)).toBe('app new\n');
    expect(await readFile(r.layout.exe, 'utf8')).toBe(NEW_FAILS);
  });

  it('a failure when the new app is put in place takes the executable and the old app back', async () => {
    const r = await rig();
    const { ports, opened } = withLaunch(r);
    const journal = await addApp(r, { reopen: DESKTOP_EXE_NAME });
    armFaults(
      { crash: [{ point: 'swap.before_place_desktop', nth: 1 }], fail: [] },
      {
        onCrash: () => {
          throw new Error('the place of the app failed');
        },
      },
    );
    const outcome = await runApply(r.layout, ports, journal);
    expect(outcome).toEqual({ kind: 'rolled_back', reason: 'swap_failed' });
    // Half of the swap had been done: the new executable was in place and the old app at previous/.
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(await readFile(join(r.layout.desktopDir, DESKTOP_EXE_NAME), 'utf8')).toBe(OLD_APP);
    expect(await present(r.layout.previousDesktopDir)).toBe(false);
    // The new daemon never ran, and the app that was open is back.
    expect(r.calls).toEqual(['start:ok']);
    expect(opened).toEqual([join(r.layout.desktopDir, DESKTOP_EXE_NAME)]);
    expect(await step(r.layout)).toBe('rolled_back');
  });

  it('a failure after the old app was moved aside puts it back, with the old executable', async () => {
    const r = await rig();
    armFaults(
      { crash: [{ point: 'swap.after_move_previous_desktop', nth: 1 }], fail: [] },
      {
        onCrash: () => {
          throw new Error('stopped');
        },
      },
    );
    const outcome = await runApply(r.layout, r.ports, await addApp(r));
    expect(outcome).toEqual({ kind: 'rolled_back', reason: 'swap_failed' });
    expect(await readFile(join(r.layout.desktopDir, DESKTOP_EXE_NAME), 'utf8')).toBe(OLD_APP);
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
  });

  it('an old app that cannot be put back is a note, and the daemon is rolled back all the same', async () => {
    const r = await rig({ staged: NEW_FAILS });
    const journal = await addApp(r);
    armFaults(
      { crash: [{ point: 'swap.before_restore_desktop', nth: 1 }], fail: [] },
      {
        onCrash: () => {
          throw new Error('the restore of the app failed');
        },
      },
    );
    const outcome = await runApply(r.layout, r.ports, journal);
    expect(outcome).toEqual({ kind: 'rolled_back', reason: 'not_started' });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(await notes(r.layout)).toEqual(['rollback_failed']);
  });

  it('moves nothing when the archive is not the one that was checked', async () => {
    const r = await rig();
    const journal = await addApp(r, { sha256: 'e'.repeat(64) });
    const outcome = await runApply(r.layout, r.ports, journal);
    expect(outcome).toEqual({ kind: 'rolled_back', reason: 'hash_changed' });
    expect(await readFile(join(r.layout.desktopDir, DESKTOP_EXE_NAME), 'utf8')).toBe(OLD_APP);
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(await present(r.layout.stagingDesktopDir)).toBe(false);
  });

  it('moves nothing when the archive has an entry that leaves the folder', async () => {
    const r = await rig();
    const archive = buildTarGz([{ name: '../escape', content: 'x' }]);
    const outcome = await runApply(r.layout, r.ports, await addApp(r, { archive }));
    expect(outcome).toEqual({ kind: 'rolled_back', reason: 'swap_failed' });
    expect(await readFile(join(r.layout.desktopDir, DESKTOP_EXE_NAME), 'utf8')).toBe(OLD_APP);
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(await present(r.layout.stagingDesktopDir)).toBe(false);
    expect(await present(join(r.layout.stagingDir, '..', 'escape'))).toBe(false);
  });
});

describe.skipIf(!posix)('an applier that died half way, with the desktop app', () => {
  /**
   * The disk of an applier that stopped: `moved` (the old app is at previous/desktop/), `exeNew` (the
   * new executable is the executable) and `appNew` (the new app is `desktop/`).
   */
  async function diedAt(
    r: Rig,
    stepName: JournalStep,
    state: { moved: boolean; exeNew: boolean; appNew: boolean },
  ): Promise<void> {
    const journal = await addApp(r);
    await extractTarGz(join(r.layout.stagingDir, ARCHIVE_NAME), r.layout.stagingDesktopDir);
    await put(r.layout.previousExe, OLD_DAEMON);
    if (state.moved) {
      await mkdir(r.layout.previousDir, { recursive: true });
      await rename(r.layout.desktopDir, r.layout.previousDesktopDir);
    }
    if (state.exeNew) {
      await put(r.layout.exe, NEW_OK);
      await rm(r.layout.stagingExe, { force: true });
    }
    if (state.appNew) await rename(r.layout.stagingDesktopDir, r.layout.desktopDir);
    await writeJournal(r.layout.journal, {
      ...journal,
      step: stepName,
      applierPid: 999_999,
      sha256: state.exeNew ? await sha256OfFile(r.layout.exe) : journal.sha256,
    });
  }

  it('waiting: the old app, which was moved aside, is put back with the link undone', async () => {
    const r = await rig();
    await diedAt(r, 'waiting', { moved: true, exeNew: false, appNew: false });
    const result = await recoverInterrupted(r.layout, r.ports, false, TRUSTED);
    expect(result).toEqual({
      kind: 'finished',
      outcome: { kind: 'rolled_back', reason: 'interrupted' },
    });
    expect(await readFile(join(r.layout.desktopDir, DESKTOP_EXE_NAME), 'utf8')).toBe(OLD_APP);
    expect(await present(r.layout.previousDesktopDir)).toBe(false);
  });

  it('linked, with the new executable not yet in place: the old app is put back', async () => {
    const r = await rig();
    await diedAt(r, 'linked', { moved: true, exeNew: false, appNew: false });
    const result = await recoverInterrupted(r.layout, r.ports, false, TRUSTED);
    expect(result).toEqual({
      kind: 'finished',
      outcome: { kind: 'rolled_back', reason: 'interrupted' },
    });
    expect(await readFile(join(r.layout.desktopDir, DESKTOP_EXE_NAME), 'utf8')).toBe(OLD_APP);
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
  });

  it('linked, the new executable in place and the app not: it puts the new app in place and goes on', async () => {
    const r = await rig();
    await diedAt(r, 'linked', { moved: true, exeNew: true, appNew: false });
    r.state.current = 'ok';
    const result = await recoverInterrupted(r.layout, r.ports, false, TRUSTED);
    expect(result).toEqual({ kind: 'finished', outcome: { kind: 'committed' } });
    expect(await appTag(r.layout)).toBe('app new\n');
    expect(await readFile(join(r.layout.previousDesktopDir, DESKTOP_EXE_NAME), 'utf8')).toBe(
      OLD_APP,
    );
  });

  it('placed, with a new daemon that does not answer: both go back', async () => {
    const r = await rig();
    await diedAt(r, 'placed', { moved: true, exeNew: true, appNew: true });
    r.state.current = 'none';
    const result = await recoverInterrupted(r.layout, r.ports, false, TRUSTED);
    expect(result).toEqual({
      kind: 'finished',
      outcome: { kind: 'rolled_back', reason: 'interrupted' },
    });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(await readFile(join(r.layout.desktopDir, DESKTOP_EXE_NAME), 'utf8')).toBe(OLD_APP);
    expect(await present(r.layout.previousDesktopDir)).toBe(false);
  });

  it('rolling_back: finishes putting the old app back too', async () => {
    const r = await rig();
    await diedAt(r, 'rolling_back', { moved: true, exeNew: true, appNew: true });
    const result = await recoverInterrupted(r.layout, r.ports, false, TRUSTED);
    expect(result.kind).toBe('finished');
    expect(await readFile(join(r.layout.desktopDir, DESKTOP_EXE_NAME), 'utf8')).toBe(OLD_APP);
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
  });
});

/**
 * The web interface in the swap (Phase 13, P7b): `web/` moves with the executable, but it never holds the
 * swap. The archive of the new web is in `staging/` beside the new executable, as the daemon leaves it.
 */
const WEB_ARCHIVE_NAME = 'otheater-web-0.6.0-linux-x64.tar.gz';

interface WebOptions {
  /** The archive in `staging/` (default: a good one tagged `new`). */
  archive?: Buffer;
  /** The hash the journal says (default: the one of the archive). */
  sha256?: string;
  /** `false`: the installation has no `web/` (one from before the release carried it). */
  installed?: boolean;
}

async function addWeb(r: Rig, options: WebOptions = {}): Promise<UpdateJournal> {
  const archive = options.archive ?? buildWebArchive('new');
  if (options.installed !== false) {
    await mkdir(r.layout.webDir, { recursive: true });
    await writeFile(join(r.layout.webDir, 'index.html'), 'old web');
  }
  await writeFile(join(r.layout.stagingDir, WEB_ARCHIVE_NAME), archive);
  const journal: UpdateJournal = {
    ...r.journal,
    web: { archive: WEB_ARCHIVE_NAME, sha256: options.sha256 ?? sha256Of(archive) },
  };
  await writeJournal(r.layout.journal, journal);
  return journal;
}

const webIndex = (dir: string): Promise<string> =>
  readFile(join(dir, 'index.html'), 'utf8').catch(() => 'none');

async function webNotes(layout: InstallLayout): Promise<readonly string[]> {
  const reading = await readJournal(layout.journal);
  return reading.kind === 'ok' ? (reading.journal.webNotes ?? []) : [];
}

/** Makes the fault point throw once, as the applier would see a refused file call. */
function failAt(point: string): void {
  armFaults(
    { crash: [{ point, nth: 1 }], fail: [] },
    {
      onCrash: () => {
        throw new Error(`${point} failed`);
      },
    },
  );
}

describe.skipIf(!posix)('the swap with the web interface', () => {
  it('puts the new web in place and keeps the old one at previous/web/', async () => {
    const r = await rig();
    const journal = await addWeb(r);
    expect(await runApply(r.layout, r.ports, journal)).toEqual({ kind: 'committed' });
    expect(await webIndex(r.layout.webDir)).toContain('<title>new</title>');
    expect(await readFile(join(r.layout.webDir, 'assets', 'app.js'), 'utf8')).toContain('new');
    expect(await webIndex(r.layout.previousWebDir)).toBe('old web');
    expect(await webNotes(r.layout)).toEqual([]);
    expect(await present(r.layout.stagingWebDir)).toBe(false);
  });

  it('gives the web to an installation that had none, and forgets a previous/web/ left by an older swap', async () => {
    const r = await rig();
    await mkdir(r.layout.previousWebDir, { recursive: true });
    await writeFile(join(r.layout.previousWebDir, 'index.html'), 'ancient');
    const journal = await addWeb(r, { installed: false });
    expect(await runApply(r.layout, r.ports, journal)).toEqual({ kind: 'committed' });
    expect(await webIndex(r.layout.webDir)).toContain('<title>new</title>');
    expect(await present(r.layout.previousWebDir)).toBe(false);
  });

  it('without the web in the journal, nothing about the web changes', async () => {
    const r = await rig();
    await mkdir(r.layout.webDir, { recursive: true });
    await writeFile(join(r.layout.webDir, 'index.html'), 'old web');
    expect(await runApply(r.layout, r.ports, r.journal)).toEqual({ kind: 'committed' });
    expect(await webIndex(r.layout.webDir)).toBe('old web');
    expect(await present(r.layout.previousWebDir)).toBe(false);
  });

  it('a web archive that is not the one that was checked updates the daemon alone and says so', async () => {
    const r = await rig();
    const journal = await addWeb(r, { sha256: 'a'.repeat(64) });
    expect(await runApply(r.layout, r.ports, journal)).toEqual({ kind: 'committed' });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(NEW_OK);
    expect(await webIndex(r.layout.webDir)).toBe('old web');
    expect(await webNotes(r.layout)).toEqual(['not_placed']);
  });

  it('a web archive without index.html is not placed', async () => {
    const r = await rig();
    const archive = buildTarGz([{ name: './assets/app.js', content: 'x' }]);
    const journal = await addWeb(r, { archive });
    expect(await runApply(r.layout, r.ports, journal)).toEqual({ kind: 'committed' });
    expect(await webIndex(r.layout.webDir)).toBe('old web');
    expect(await webNotes(r.layout)).toEqual(['not_placed']);
    expect(await present(r.layout.stagingWebDir)).toBe(false);
  });

  it('a web that cannot be put in place is a note, and the daemon is kept all the same', async () => {
    const r = await rig();
    const journal = await addWeb(r);
    failAt('web.after_move_previous');
    expect(await runApply(r.layout, r.ports, journal)).toEqual({ kind: 'committed' });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(NEW_OK);
    // The old web was moved aside and put back where it was.
    expect(await webIndex(r.layout.webDir)).toBe('old web');
    expect(await webNotes(r.layout)).toEqual(['not_placed']);
  });
});

describe.skipIf(!posix)('the rollback with the web interface', () => {
  it('takes the old web back with the daemon', async () => {
    const r = await rig({ staged: NEW_FAILS });
    const journal = await addWeb(r);
    expect(await runApply(r.layout, r.ports, journal)).toEqual({
      kind: 'rolled_back',
      reason: 'not_started',
    });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(await webIndex(r.layout.webDir)).toBe('old web');
    expect(await present(r.layout.previousWebDir)).toBe(false);
    expect(await webNotes(r.layout)).toEqual([]);
  });

  it('an installation that had no web keeps the new one after a rollback of the daemon', async () => {
    const r = await rig({ staged: NEW_FAILS });
    const journal = await addWeb(r, { installed: false });
    expect((await runApply(r.layout, r.ports, journal)).kind).toBe('rolled_back');
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(await webIndex(r.layout.webDir)).toContain('<title>new</title>');
  });

  it('an old web that cannot be put back is a note, and the daemon is rolled back all the same', async () => {
    const r = await rig({ staged: NEW_FAILS });
    const journal = await addWeb(r);
    failAt('web.before_restore');
    const outcome = await runApply(r.layout, r.ports, journal);
    expect(outcome).toEqual({ kind: 'rolled_back', reason: 'not_started' });
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(await webNotes(r.layout)).toEqual(['rollback_failed']);
  });
});

describe.skipIf(!posix)('an applier that died half way, with the web interface', () => {
  /**
   * The disk of an applier that stopped after the new executable was placed: `moved` (the old web is at
   * previous/web/) and `placed` (the new web is `web/`).
   */
  async function diskAtLinked(
    r: Rig,
    state: { readonly moved: boolean; readonly placed: boolean },
  ): Promise<UpdateJournal> {
    const journal = await addWeb(r);
    await extractTarGz(join(r.layout.stagingDir, WEB_ARCHIVE_NAME), r.layout.stagingWebDir);
    await mkdir(r.layout.previousDir, { recursive: true });
    await rename(r.layout.exe, r.layout.previousExe);
    await rename(r.layout.stagingExe, r.layout.exe);
    if (state.moved) await rename(r.layout.webDir, r.layout.previousWebDir);
    if (state.placed) await rename(r.layout.stagingWebDir, r.layout.webDir);
    const linked = { ...journal, step: 'linked' as const };
    await writeJournal(r.layout.journal, linked);
    return linked;
  }

  it('linked, the new executable in place and the web not: it puts the new web in place and goes on', async () => {
    const r = await rig();
    await diskAtLinked(r, { moved: false, placed: false });
    const result = await recoverInterrupted(r.layout, r.ports, true, TRUSTED);
    expect(result).toEqual({ kind: 'finished', outcome: { kind: 'committed' } });
    expect(await webIndex(r.layout.webDir)).toContain('<title>new</title>');
    expect(await webIndex(r.layout.previousWebDir)).toBe('old web');
  });

  it('linked, the old web moved aside and the new one not placed: it finishes the move', async () => {
    const r = await rig();
    await diskAtLinked(r, { moved: true, placed: false });
    const result = await recoverInterrupted(r.layout, r.ports, true, TRUSTED);
    expect(result).toEqual({ kind: 'finished', outcome: { kind: 'committed' } });
    expect(await webIndex(r.layout.webDir)).toContain('<title>new</title>');
    expect(await webIndex(r.layout.previousWebDir)).toBe('old web');
  });

  it('rolling_back: finishes putting the old web back too', async () => {
    const r = await rig();
    const linked = await diskAtLinked(r, { moved: true, placed: true });
    await writeJournal(r.layout.journal, { ...linked, step: 'rolling_back', reason: 'unstable' });
    const result = await recoverInterrupted(r.layout, r.ports, true, TRUSTED);
    expect(result.kind).toBe('finished');
    expect(await readFile(r.layout.exe, 'utf8')).toBe(OLD_DAEMON);
    expect(await webIndex(r.layout.webDir)).toBe('old web');
    expect(await present(r.layout.previousWebDir)).toBe(false);
  });
});
