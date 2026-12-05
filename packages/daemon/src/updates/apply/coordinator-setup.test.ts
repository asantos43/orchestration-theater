// SPDX-License-Identifier: MPL-2.0
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeClock } from '@otheater/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UpdatesConfigSchema } from '../../config.js';
import { createSilentLogger } from '../../logger.js';
import { RecordingSituations } from '../../test-helpers.js';
import { UpdateChecker } from '../checker.js';
import { buildRelease, FakeOrigin, makeKeys, TEST_ORIGIN } from '../release-fixture.js';
import type { SetupLaunch, SetupLauncher } from '../setup/launcher.js';
import {
  readSetupResult,
  setupFilesOf,
  writeSetupResult,
  type SetupResult,
} from '../setup/result.js';
import { createUpdateSource } from '../source.js';
import { UpdateStaging } from '../staging.js';
import { parsePublicKey } from '../verify.js';
import { ApplyCoordinator, ApplyRefusal, type ApplyCoordinatorOptions } from './coordinator.js';
import { layoutOf } from './layout.js';

/**
 * The update of an install for all users on Windows (Phase 12, P23b; N413): the coordinator runs the
 * new setup through an injected launcher and reads how it ended from the result file. Nothing here is
 * Windows: the platform is a string, the launcher is a fake that writes the file the way the script
 * does, and no UAC, no setup and no PowerShell runs.
 */

const WAIT = { timeout: 15_000 };
const INSTALLED = '0.5.0';
const NEWER = '0.6.0';
const SETUP_BODY = Buffer.from('MZ a setup of the test');
const SAME = { schemas: { store: 10, telemetry: 3 } };

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** What the fake launcher does when it is called: it may write the result file, as the script would. */
type Behaviour = (launch: SetupLaunch) => Promise<void> | void;

interface Rig {
  readonly coordinator: ApplyCoordinator;
  readonly checker: UpdateChecker;
  readonly clock: FakeClock;
  readonly situations: RecordingSituations;
  readonly staging: UpdateStaging;
  readonly launches: SetupLaunch[];
  readonly cancels: string[];
  readonly shutdowns: string[];
  readonly installDir: string;
  readonly exe: string;
  readonly files: ReturnType<typeof setupFilesOf>;
  behave(next: Behaviour): void;
  make(over?: Partial<ApplyCoordinatorOptions>): ApplyCoordinator;
  phases(): unknown[];
  failures(): unknown[];
  notices(): { kind: unknown; detail: unknown }[];
}

async function rig(
  options: {
    settings?: Record<string, unknown>;
    autostart?: 'logon' | 'boot' | 'manual';
    launcherFails?: Error;
    version?: string;
  } = {},
): Promise<Rig> {
  const dir = await mkdtemp(join(tmpdir(), 'ot-coordinator-setup-'));
  dirs.push(dir);
  const installDir = join(dir, 'install');
  await mkdir(installDir, { recursive: true });
  const layout = layoutOf(join(installDir, 'ot.exe'));
  await writeFile(layout.exe, 'old executable');
  const keys = makeKeys();
  const origin = new FakeOrigin();
  origin.publish(
    TEST_ORIGIN,
    buildRelease(keys, {
      version: NEWER,
      platform: 'win32-x64',
      kind: 'setup',
      exe: SETUP_BODY,
      name: `otheater-${NEWER}-win32-x64-setup.exe`,
      expires: '2999-01-01T00:00:00.000Z',
      manifest: SAME,
    }),
  );
  const settings = UpdatesConfigSchema.parse({
    source: 'url',
    url: TEST_ORIGIN,
    check_interval: 'off',
    apply_when: 'park',
    // The default is `prompt`, which waits for the Producer; most tests are about what comes after the UAC.
    elevation: 'auto',
    ...options.settings,
  });
  const clock = new FakeClock();
  const situations = new RecordingSituations();
  const staging = new UpdateStaging(join(dir, 'data', 'updates', 'staging'));
  const key = parsePublicKey(keys.publicPem);
  const launches: SetupLaunch[] = [];
  const cancels: string[] = [];
  const shutdowns: string[] = [];
  const held: { checker?: UpdateChecker; behaviour: Behaviour } = { behaviour: () => undefined };
  const launcher: SetupLauncher = async (launch) => {
    launches.push(launch);
    if (options.launcherFails !== undefined) throw options.launcherFails;
    await held.behaviour(launch);
    return {
      cancel: () => {
        cancels.push('cancel');
      },
    };
  };
  const make = (over: Partial<ApplyCoordinatorOptions> = {}): ApplyCoordinator =>
    new ApplyCoordinator({
      settings,
      version: options.version ?? INSTALLED,
      dataDir: join(dir, 'data'),
      layout,
      key,
      platform: 'win32-x64',
      staging,
      clock,
      situations,
      logger: createSilentLogger(),
      work: undefined,
      backup: () => Promise.resolve({ ok: true, dir: join(dir, 'backups', 'pre-update') }),
      ownSchemas: { store: 10, telemetry: 3 },
      launch: () =>
        Promise.reject(new Error('the applier is not used for an install for all users')),
      shutdown: () => {
        shutdowns.push('shutdown');
        return Promise.resolve();
      },
      effectiveMode: () => held.checker?.status().effectiveMode ?? 'off',
      forget: (version) => held.checker?.forget(version),
      env: {},
      idlePollMs: 5000,
      reportPollMs: 1000,
      stableMs: 0,
      pid: 4242,
      setup: {
        info: { scope: 'all', installDir },
        launcher,
        autostart: options.autostart ?? 'logon',
      },
      ...over,
    });
  const coordinator = make();
  const checker = new UpdateChecker({
    settings,
    currentVersion: INSTALLED,
    platform: 'win32-x64',
    assetKind: 'setup',
    installKind: 'own',
    key,
    source: createUpdateSource({ kind: 'url', url: TEST_ORIGIN }, { fetch: origin.fetch }),
    staging,
    clock,
    situations,
    logger: createSilentLogger(),
    applier: coordinator,
  });
  held.checker = checker;
  return {
    coordinator,
    checker,
    clock,
    situations,
    staging,
    launches,
    cancels,
    shutdowns,
    installDir,
    exe: layout.exe,
    files: setupFilesOf(join(dir, 'data')),
    behave: (next) => {
      held.behaviour = next;
    },
    make,
    phases: () => (situations.of('daemon.update') as { phase: unknown }[]).map((e) => e.phase),
    failures: () =>
      (situations.of('daemon.update') as { phase: unknown; reason: unknown }[])
        .filter((e) => e.phase === 'failed')
        .map((e) => e.reason),
    notices: () =>
      (situations.of('daemon.notice') as { kind: unknown; detail: unknown }[]).map((n) => ({
        kind: n.kind,
        detail: n.detail,
      })),
  };
}

/** What the script writes when the setup ended with `code`. */
function ended(launch: SetupLaunch, code: number): SetupResult {
  return {
    v: 1,
    to: launch.version,
    from: launch.from,
    outcome: 'exited',
    exitCode: code,
    at: 1_000,
  };
}

const answer =
  (result: Pick<SetupResult, 'outcome'> & Partial<SetupResult>): Behaviour =>
  async (launch) => {
    await writeSetupResult(launch.resultFile, {
      v: 1,
      to: launch.version,
      from: launch.from,
      at: 1_000,
      ...result,
    });
  };

const exitsWith =
  (code: number): Behaviour =>
  async (launch) => {
    await writeSetupResult(launch.resultFile, ended(launch, code));
  };

async function exists(file: string): Promise<boolean> {
  return await stat(file).then(
    () => true,
    () => false,
  );
}

describe('an install for all users runs the setup with the UAC', () => {
  it('asks for the administrator with the checked setup and the arguments of the install', async () => {
    const r = await rig();
    r.behave(exitsWith(0));
    await r.checker.checkNow();
    await vi.waitFor(() => {
      expect(r.phases()).toContain('applied');
    }, WAIT);
    expect(r.launches).toHaveLength(1);
    const launch = r.launches[0];
    expect(launch).toMatchObject({
      version: NEWER,
      from: INSTALLED,
      resultFile: r.files.result,
      abandonedFile: r.files.abandoned,
      restartExe: r.exe,
    });
    expect(launch?.setupFile.endsWith('otheater-0.6.0-win32-x64-setup.exe')).toBe(true);
    expect(launch?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(launch?.args).toEqual([
      '/VERYSILENT',
      '/SUPPRESSMSGBOXES',
      '/NORESTART',
      '/ALLUSERS',
      `/DIR=${r.installDir}`,
      '/VAULT=keep',
      '/PREFETCH_ADAPTERS=0',
      '/LOGON_SERVICE=1',
      '/SERVICE_MODE=logon',
    ]);
    expect(r.situations.of('service.elevation_requested')).toEqual([
      { platform: 'windows', method: 'uac', purpose: 'update_setup' },
    ]);
    expect(r.phases()).toEqual(['found', 'downloaded', 'verified', 'applying', 'applied']);
    expect(r.notices()).toContainEqual({ kind: 'update_applied', detail: INSTALLED });
    expect(r.coordinator.status()).toMatchObject({
      state: 'none',
      last: { outcome: 'applied', version: NEWER, reason: null },
    });
    // The applier of the swap is not used: nothing is shut down by this route.
    expect(r.shutdowns).toEqual([]);
    expect(await r.staging.ready()).toBeUndefined();
  });

  it('keeps a service of the mode the person chose, or none', async () => {
    const boot = await rig({ autostart: 'boot' });
    boot.behave(exitsWith(0));
    await boot.checker.checkNow();
    await vi.waitFor(() => {
      expect(boot.phases()).toContain('applied');
    }, WAIT);
    expect(boot.launches[0]?.args.slice(-2)).toEqual(['/LOGON_SERVICE=1', '/SERVICE_MODE=boot']);

    const manual = await rig({ autostart: 'manual' });
    manual.behave(exitsWith(0));
    await manual.checker.checkNow();
    await vi.waitFor(() => {
      expect(manual.phases()).toContain('applied');
    }, WAIT);
    expect(manual.launches[0]?.args.at(-1)).toBe('/LOGON_SERVICE=0');
  });

  it('counts a setup that ended with the boot service not whole as applied, with a warning notice', async () => {
    const r = await rig({ autostart: 'boot' });
    r.behave(exitsWith(25));
    await r.checker.checkNow();
    await vi.waitFor(() => {
      expect(r.phases()).toContain('applied');
    }, WAIT);
    expect(r.notices()).toContainEqual({ kind: 'update_setup_warning', detail: 'exit 25' });
    expect(r.notices().map((n) => n.kind)).toContain('update_applied');
    expect(r.failures()).toEqual([]);
  });

  it('waits for the setup that the UAC accepted, then tells how it ended', async () => {
    const r = await rig();
    r.behave(answer({ outcome: 'elevated' }));
    await r.checker.checkNow();
    await vi.waitFor(() => {
      expect(r.launches).toHaveLength(1);
    }, WAIT);
    await r.clock.advance(3000);
    expect(r.phases()).not.toContain('applied');
    await writeSetupResult(r.files.result, {
      v: 1,
      to: NEWER,
      from: INSTALLED,
      outcome: 'exited',
      exitCode: 0,
      at: 2_000,
    });
    await vi.waitFor(async () => {
      await r.clock.advance(1000);
      expect(r.phases()).toContain('applied');
    }, WAIT);
  });

  it('gives up on a setup that never ends after the UAC was accepted', async () => {
    const r = await rig();
    r.behave(answer({ outcome: 'elevated' }));
    await r.checker.checkNow();
    await vi.waitFor(async () => {
      await r.clock.advance(5000);
      expect(r.failures()).toEqual(['setup_failed']);
    }, WAIT);
    expect(r.notices()).toContainEqual({ kind: 'update_failed', detail: 'setup_failed' });
    // The setup runs as the administrator already: it is not abandoned, only given up on.
    expect(await exists(r.files.abandoned)).toBe(false);
    expect(r.cancels).toEqual([]);
  });
});

describe('what the person or the system answers to the UAC', () => {
  it('a refused UAC leaves an event and a notice, and is not asked again by itself', async () => {
    const r = await rig();
    r.behave(answer({ outcome: 'denied', detail: 'the UAC was refused' }));
    await r.checker.checkNow();
    await vi.waitFor(() => {
      expect(r.failures()).toEqual(['elevation_denied']);
    }, WAIT);
    expect(r.situations.of('service.elevation_failed')).toEqual([
      {
        platform: 'windows',
        method: 'uac',
        purpose: 'update_setup',
        reason: 'denied',
        detail: 'the UAC was refused',
      },
    ]);
    expect(r.notices()).toContainEqual({ kind: 'update_failed', detail: 'elevation_denied' });
    expect(r.coordinator.status().state).toBe('none');
    expect((await readSetupResult(r.files.result))?.reported).toBe(true);

    // The same version comes again with the next search: the refusal holds it back.
    await r.checker.checkNow();
    await r.clock.advance(10_000);
    expect(r.launches).toHaveLength(1);

    // The Producer asking for it by hand is a new answer to give.
    r.behave(exitsWith(0));
    r.coordinator.request('park');
    await vi.waitFor(() => {
      expect(r.phases()).toContain('applied');
    }, WAIT);
    expect(r.launches).toHaveLength(2);
  });

  it('a request that could not be made is a failed elevation, with what the system said', async () => {
    const r = await rig();
    r.behave(answer({ outcome: 'request_failed', detail: 'no desktop to show the UAC on' }));
    await r.checker.checkNow();
    await vi.waitFor(() => {
      expect(r.failures()).toEqual(['elevation_failed']);
    }, WAIT);
    expect(r.situations.of('service.elevation_failed')).toEqual([
      expect.objectContaining({ reason: 'failed', detail: 'no desktop to show the UAC on' }),
    ]);
  });

  it('PowerShell that cannot be started is no_helper', async () => {
    const missing = Object.assign(new Error('spawn powershell.exe ENOENT'), { code: 'ENOENT' });
    const r = await rig({ launcherFails: missing });
    await r.checker.checkNow();
    await vi.waitFor(() => {
      expect(r.failures()).toEqual(['elevation_failed']);
    }, WAIT);
    expect(r.situations.of('service.elevation_failed')).toEqual([
      expect.objectContaining({ reason: 'no_helper', purpose: 'update_setup' }),
    ]);
    expect(r.coordinator.status().state).toBe('none');
  });

  it('a UAC nobody answers is abandoned after updates.elevation_timeout', async () => {
    const r = await rig({ settings: { elevation_timeout: '30s' } });
    await r.checker.checkNow();
    await vi.waitFor(() => {
      expect(r.launches).toHaveLength(1);
    }, WAIT);
    await vi.waitFor(async () => {
      await r.clock.advance(5000);
      expect(r.failures()).toEqual(['elevation_failed']);
    }, WAIT);
    // The script that still waits for the dialog must not run the setup if it is answered later.
    expect(await exists(r.files.abandoned)).toBe(true);
    expect(r.cancels).toEqual(['cancel']);
    expect(r.situations.of('service.elevation_failed')).toEqual([
      expect.objectContaining({ reason: 'failed', detail: 'the UAC was not answered in time' }),
    ]);
    expect((await readSetupResult(r.files.result))?.outcome).toBe('request_failed');
  });

  it('a setup that ends with an error is a failed update, not an elevation failure', async () => {
    const r = await rig();
    r.behave(exitsWith(5));
    await r.checker.checkNow();
    await vi.waitFor(() => {
      expect(r.failures()).toEqual(['setup_failed']);
    }, WAIT);
    expect(r.situations.of('service.elevation_failed')).toEqual([]);
    expect(r.coordinator.status().state).toBe('none');
    // The file of the failed run is kept: the version is not tried again by itself.
    await r.checker.checkNow();
    await r.clock.advance(10_000);
    expect(r.launches).toHaveLength(1);
  });

  it('a copy that does not match the manifest (exit 1240) is a failed update', async () => {
    const r = await rig();
    r.behave(exitsWith(1240));
    await r.checker.checkNow();
    await vi.waitFor(() => {
      expect(r.failures()).toEqual(['setup_failed']);
    }, WAIT);
  });
});

describe('updates.elevation', () => {
  it('prompt: tells that the update needs the administrator and waits for the Producer', async () => {
    const r = await rig({ settings: { elevation: 'prompt' } });
    await r.checker.checkNow();
    await vi.waitFor(() => {
      expect(r.notices()).toContainEqual({ kind: 'update_needs_elevation', detail: 'prompt' });
    }, WAIT);
    await r.clock.advance(10_000);
    expect(r.launches).toEqual([]);
    expect(r.coordinator.status().state).toBe('none');

    // The notice is told once per version.
    await r.checker.checkNow();
    expect(r.notices().filter((n) => n.kind === 'update_needs_elevation')).toHaveLength(1);

    r.behave(exitsWith(0));
    r.coordinator.request('default');
    await vi.waitFor(() => {
      expect(r.phases()).toContain('applied');
    }, WAIT);
    expect(r.launches).toHaveLength(1);
  });

  it('never: tells it, never asks, and refuses the request', async () => {
    const r = await rig({ settings: { elevation: 'never' } });
    await r.checker.checkNow();
    await vi.waitFor(() => {
      expect(r.notices()).toContainEqual({ kind: 'update_needs_elevation', detail: 'never' });
    }, WAIT);
    expect(() => r.coordinator.request('park')).toThrow(ApplyRefusal);
    expect(() => r.coordinator.request('park')).toThrow(/updates\.elevation is never/);
    await r.clock.advance(10_000);
    expect(r.launches).toEqual([]);
  });

  it('auto: applies by itself, as apply_when says', async () => {
    const r = await rig({ settings: { elevation: 'auto' } });
    r.behave(exitsWith(0));
    await r.checker.checkNow();
    await vi.waitFor(() => {
      expect(r.phases()).toContain('applied');
    }, WAIT);
    expect(r.notices().map((n) => n.kind)).not.toContain('update_needs_elevation');
  });
});

describe('the daemon that starts after the setup tells how it ended', () => {
  async function leave(
    r: Rig,
    result: Pick<SetupResult, 'outcome'> & Partial<SetupResult>,
  ): Promise<void> {
    await writeSetupResult(r.files.result, {
      v: 1,
      to: NEWER,
      from: INSTALLED,
      at: Date.UTC(2026, 11, 4, 12),
      ...result,
    });
  }

  it('tells applied, once, when it is the new version', async () => {
    const r = await rig({ version: NEWER });
    await leave(r, { outcome: 'exited', exitCode: 0 });
    r.coordinator.start();
    await r.coordinator.stop();
    expect(r.phases()).toEqual(['applied']);
    expect(r.notices()).toContainEqual({ kind: 'update_applied', detail: INSTALLED });
    expect(r.coordinator.status().last).toMatchObject({ outcome: 'applied', version: NEWER });
    expect((await readSetupResult(r.files.result))?.reported).toBe(true);

    // A second start does not tell it again.
    const again = r.make();
    again.start();
    await again.stop();
    expect(r.phases()).toEqual(['applied']);
  });

  it('adds the warning of a boot service that is not whole', async () => {
    const r = await rig({ version: NEWER });
    await leave(r, { outcome: 'exited', exitCode: 26 });
    r.coordinator.start();
    await r.coordinator.stop();
    expect(r.notices()).toContainEqual({ kind: 'update_setup_warning', detail: 'exit 26' });
    expect(r.phases()).toEqual(['applied']);
  });

  it('tells a setup that failed from the old version that starts again', async () => {
    const r = await rig();
    await leave(r, { outcome: 'exited', exitCode: 2 });
    r.coordinator.start();
    await r.coordinator.stop();
    expect(r.failures()).toEqual(['setup_failed']);
    expect(r.notices()).toContainEqual({ kind: 'update_failed', detail: 'setup_failed' });
  });

  it('knows a setup that ran, with no end written, when it is the new version', async () => {
    const r = await rig({ version: NEWER });
    await leave(r, { outcome: 'elevated' });
    r.coordinator.start();
    await r.coordinator.stop();
    expect(r.phases()).toEqual(['applied']);
  });

  it('says nothing of a setup that may still be running (an old version, no end)', async () => {
    const r = await rig();
    await leave(r, { outcome: 'elevated' });
    r.coordinator.start();
    await r.coordinator.stop();
    expect(r.phases()).toEqual([]);
  });

  it('says nothing of an end about versions that are not this one', async () => {
    const r = await rig({ version: '0.9.0' });
    await leave(r, { outcome: 'exited', exitCode: 0 });
    r.coordinator.start();
    await r.coordinator.stop();
    expect(r.phases()).toEqual([]);
  });

  it('ignores a damaged file', async () => {
    const r = await rig({ version: NEWER });
    await mkdir(r.files.dir, { recursive: true });
    await writeFile(r.files.result, '{ not json');
    r.coordinator.start();
    await r.coordinator.stop();
    expect(r.phases()).toEqual([]);
    expect(await readFile(r.files.result, 'utf8')).toBe('{ not json');
  });
});

describe('an install that is not for all users', () => {
  it('has no route: updates.elevation does not hold it back', async () => {
    const r = await rig({ settings: { elevation: 'never' } });
    const plain = r.make({ setup: undefined });
    // `never` is about the UAC; with no route the request reaches the next check (no version is ready).
    expect(() => plain.request('park')).toThrow(/No version is ready/);
  });
});
