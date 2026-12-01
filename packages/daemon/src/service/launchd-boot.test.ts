// SPDX-License-Identifier: MPL-2.0
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServiceElevator, type ElevateMode } from './elevate.js';
import { ServiceElevationError } from './elevation-error.js';
import { shellQuote } from './elevator-port.js';
import {
  LAUNCH_DAEMONS_DIR,
  LaunchdServiceManager,
  launchAgentPath,
  launchDaemonPath,
  renderLaunchdPlist,
} from './launchd.js';
import { FakeCommandRunner } from './service-fixture.js';
import { POSIX_SPEC } from './service-specs-fixture.js';
import type { InstallResult, ServiceInstallContext, ServiceSpec, ServiceStatus } from './types.js';

/**
 * The LaunchDaemon of the service without a login (Phase 10b, P2c; docs/31, N370, D5, D11). Every
 * test uses a fake runner (nothing reaches `launchctl` or `sudo`) and temp folders for the home and
 * for `/Library/LaunchDaemons`. The user of the fixtures is a made-up one.
 */

const ID = 'com.otheater.daemon';
const USER = 'tester';

const reference = (name: string): Promise<string> =>
  readFile(new URL(`./reference/${name}`, import.meta.url), 'utf8');

let root: string;
let home: string;
let daemons: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'otheater-launchd-boot-'));
  home = join(root, 'home');
  daemons = join(root, 'LaunchDaemons');
  await mkdir(home, { recursive: true });
  await mkdir(daemons, { recursive: true });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const bootSpec = (over: Partial<ServiceSpec> = {}): ServiceSpec => ({
  ...POSIX_SPEC,
  id: ID,
  dataDir: join(root, 'data'),
  autostart: 'boot',
  scope: 'system',
  userId: USER,
  ...over,
});

/** The manager with the context of the call bound to it: the elevator is given per call, as `ot service` does. */
interface Bound {
  install(spec: ServiceSpec): Promise<InstallResult>;
  uninstall(): Promise<void>;
  status(): Promise<ServiceStatus>;
  start(): Promise<void>;
  stop(): Promise<void>;
}

function elevatorOf(
  run:
    | FakeCommandRunner
    | ((command: string, args: readonly string[]) => ReturnType<FakeCommandRunner['run']>),
  options: { mode?: ElevateMode | 'none'; hasTerminal?: boolean } = {},
): ServiceInstallContext {
  const mode = options.mode ?? 'run';
  if (mode === 'none') return {};
  return {
    elevator: createServiceElevator({
      platform: 'darwin',
      mode,
      run: typeof run === 'function' ? run : run.run,
      hasTerminal: options.hasTerminal ?? true,
      timeoutMs: 1000,
    }),
  };
}

function bind(manager: LaunchdServiceManager, context: ServiceInstallContext): Bound {
  return {
    install: (spec) => manager.install(spec, context),
    uninstall: () => manager.uninstall(context),
    status: () => manager.status(),
    start: () => manager.start(context),
    stop: () => manager.stop(context),
  };
}

function make(
  run: FakeCommandRunner,
  options: { mode?: ElevateMode | 'none'; hasTerminal?: boolean } = {},
): Bound {
  const manager = new LaunchdServiceManager({
    id: ID,
    home,
    uid: 501,
    run: run.run,
    daemonsDir: daemons,
  });
  return bind(manager, elevatorOf(run, options));
}

const daemonFile = (): string => launchDaemonPath(ID, daemons);
const stagedFile = (): string => posix.join(join(root, 'data'), 'service', `${ID}.plist`);
const exists = (file: string): Promise<boolean> =>
  stat(file).then(
    () => true,
    () => false,
  );

describe('the plist of a LaunchDaemon', () => {
  it('names the user it runs as and loads at the boot (the reference file)', async () => {
    const spec: ServiceSpec = {
      ...POSIX_SPEC,
      id: ID,
      autostart: 'boot',
      scope: 'system',
      userId: USER,
    };
    expect(renderLaunchdPlist(spec, '/Users/tester')).toBe(
      await reference('com.otheater.daemon.launchdaemon.plist'),
    );
  });

  it('has UserName, RunAtLoad and KeepAlive; the restart rule still decides KeepAlive', () => {
    const plist = renderLaunchdPlist(bootSpec(), '/Users/tester');
    expect(plist).toMatch(/<key>UserName<\/key>\s*<string>tester<\/string>/);
    expect(plist).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
    expect(plist).toContain('<key>KeepAlive</key>');
    expect(renderLaunchdPlist(bootSpec({ restart: 'always' }))).toMatch(
      /<key>KeepAlive<\/key>\s*<true\/>/,
    );
    expect(renderLaunchdPlist(bootSpec({ restart: 'never' }))).not.toContain('KeepAlive');
  });

  it('refuses a LaunchDaemon without the name of the user', () => {
    expect(() => renderLaunchdPlist(bootSpec({ userId: undefined }))).toThrow(/UserName/);
    expect(() => renderLaunchdPlist(bootSpec({ userId: '' }))).toThrow(/UserName/);
  });

  it('the LaunchAgent has no UserName, and `boot` with the user scope loads at the login', () => {
    const logon = renderLaunchdPlist({ ...POSIX_SPEC, id: ID, userId: USER });
    expect(logon).not.toContain('UserName');
    const agent = renderLaunchdPlist(bootSpec({ scope: 'user' }), '/Users/tester');
    expect(agent).not.toContain('UserName');
    expect(agent).not.toContain('<key>HOME</key>');
    expect(agent).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
    expect(agent).toContain('<key>KeepAlive</key>');
  });

  it('sets HOME only for the LaunchDaemon, and escapes the user name', () => {
    expect(renderLaunchdPlist(bootSpec(), '/Users/tester')).toMatch(
      /<key>HOME<\/key>\s*<string>\/Users\/tester<\/string>/,
    );
    expect(renderLaunchdPlist(bootSpec({ userId: 'a&b' }))).toContain('<string>a&amp;b</string>');
    expect(launchDaemonPath(ID)).toBe(`${LAUNCH_DAEMONS_DIR}/${ID}.plist`);
  });
});

describe('install as a LaunchDaemon (one request for the administrator)', () => {
  it('stages the plist, then one elevated script copies it as root, takes the old job out and loads it', async () => {
    const run = new FakeCommandRunner();
    const result = await make(run).install(bootSpec());
    expect(result.location).toBe(daemonFile());
    expect(result.notes).toEqual(['needs_administrator']);
    // Only the elevated script: nothing else asked for the system domain.
    expect(run.lines).toEqual([
      `sudo /bin/sh -c set -e; /bin/launchctl bootout system/${ID} >/dev/null 2>&1 || true; ` +
        `/usr/bin/install -m 644 -o root -g wheel ${shellQuote(stagedFile())} ${shellQuote(daemonFile())}; ` +
        `/bin/launchctl print system/${ID} >/dev/null 2>&1 || /bin/launchctl bootstrap system ${shellQuote(daemonFile())}`,
    ]);
    // The staged copy is gone once the administrator has it.
    expect(await exists(stagedFile())).toBe(false);
  });

  it('writes in the staged file what the plist of the reference says (UserName, HOME of the user)', async () => {
    const seen: string[] = [];
    const run = new FakeCommandRunner();
    const manager = new LaunchdServiceManager({
      id: ID,
      home,
      uid: 501,
      run: run.run,
      daemonsDir: daemons,
    });
    const context = elevatorOf(async (command, args) => {
      // At the time of the "administrator" the staged file is there.
      seen.push(await readFile(stagedFile(), 'utf8'));
      return run.run(command, args);
    });
    await manager.install(bootSpec(), context);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('<key>UserName</key>');
    expect(seen[0]).toContain(`<string>${home}</string>`);
  });

  it('without a terminal it asks with the dialog of the system (osascript), still one request', async () => {
    const run = new FakeCommandRunner();
    await make(run, { hasTerminal: false }).install(bootSpec());
    expect(run.calls).toHaveLength(1);
    expect(run.calls[0]?.command).toBe('osascript');
    expect(run.calls[0]?.args.join(' ')).toContain('with administrator privileges');
  });

  it('leaves the same plist and a loaded job alone: no administrator', async () => {
    await writeFile(daemonFile(), renderLaunchdPlist(bootSpec(), home));
    const run = new FakeCommandRunner();
    const result = await make(run).install(bootSpec());
    expect(result.notes).toEqual(['unchanged']);
    expect(run.lines).toEqual([`launchctl print system/${ID}`]);
  });

  it('the same plist that is not loaded only loads it, as the administrator', async () => {
    await writeFile(daemonFile(), renderLaunchdPlist(bootSpec(), home));
    // The first rule wins: the administrator's own line (it holds `launchctl print` too) ends well.
    const run = new FakeCommandRunner().on('sudo', {}).on('launchctl print', { code: 113 });
    await make(run).install(bootSpec());
    expect(run.lines).toHaveLength(2);
    expect(run.lines[1]).toContain('sudo /bin/sh -c');
    expect(run.lines[1]).toContain(`/bin/launchctl bootstrap system ${shellQuote(daemonFile())}`);
    expect(run.lines[1]).not.toContain('/usr/bin/install');
    expect(await exists(stagedFile())).toBe(false);
  });

  it('takes the LaunchAgent of the same id away (two daemons would fight for the data folder)', async () => {
    await mkdir(join(home, 'Library', 'LaunchAgents'), { recursive: true });
    await writeFile(launchAgentPath(home, ID), '<plist/>');
    const run = new FakeCommandRunner();
    await make(run).install(bootSpec());
    expect(run.lines[0]).toBe(`launchctl bootout gui/501/${ID}`);
    expect(run.lines[1]).toContain('sudo /bin/sh -c');
    expect(await exists(launchAgentPath(home, ID))).toBe(false);
  });

  it('with autostart: manual the plist is installed but not loaded', async () => {
    const run = new FakeCommandRunner();
    const result = await make(run).install(bootSpec({ autostart: 'manual' }));
    expect(run.lines).toHaveLength(1);
    expect(run.lines[0]).toContain('/usr/bin/install');
    expect(run.lines[0]).not.toContain('bootstrap');
    expect(result.notes).toContain('no_restart_when_manual');
  });

  it('a denied request stops the install, throws the outcome and cleans the staged file', async () => {
    const run = new FakeCommandRunner().on('sudo', { code: 1, stderr: 'Sorry, try again.' });
    const error: unknown = await make(run)
      .install(bootSpec())
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ServiceElevationError);
    expect((error as ServiceElevationError).outcome).toMatchObject({
      kind: 'failed',
      reason: 'denied',
      method: 'sudo',
      exitCode: 12,
    });
    expect(await exists(stagedFile())).toBe(false);
    expect(await exists(daemonFile())).toBe(false);
  });

  it('service.elevate: print runs nothing, prints the line and keeps the staged file for it', async () => {
    const run = new FakeCommandRunner();
    const error: unknown = await make(run, { mode: 'print' })
      .install(bootSpec())
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ServiceElevationError);
    const outcome = (error as ServiceElevationError).outcome;
    expect(outcome).toMatchObject({ kind: 'printed', exitCode: 11 });
    expect(outcome.kind === 'printed' ? outcome.line : '').toContain(
      `sudo /bin/sh -c 'set -e; /bin/launchctl bootout system/${ID}`,
    );
    expect(run.calls).toEqual([]);
    expect(await exists(stagedFile())).toBe(true);
  });

  it('without a way to ask for the administrator the step fails, and the staged file goes', async () => {
    const run = new FakeCommandRunner();
    await expect(make(run, { mode: 'none' }).install(bootSpec())).rejects.toMatchObject({
      code: 'command_failed',
    });
    expect(run.calls).toEqual([]);
    expect(await exists(stagedFile())).toBe(false);
  });

  it('the install in the user scope removes a LaunchDaemon of the same id, as the administrator', async () => {
    await writeFile(daemonFile(), '<plist/>');
    const run = new FakeCommandRunner();
    await make(run).install(bootSpec({ scope: 'user', userId: undefined }));
    expect(run.lines[0]).toContain('sudo /bin/sh -c');
    expect(run.lines[0]).toContain(`/bin/rm -f ${shellQuote(daemonFile())}`);
    expect(run.lines).toContain(`launchctl bootstrap gui/501 ${launchAgentPath(home, ID)}`);
  });

  it('`boot` with the user scope is the LaunchAgent: it loads at the login, no administrator', async () => {
    const run = new FakeCommandRunner();
    const result = await make(run).install(bootSpec({ scope: 'user', userId: undefined }));
    expect(result.location).toBe(launchAgentPath(home, ID));
    expect(run.lines).toEqual([
      `launchctl bootout gui/501/${ID}`,
      `launchctl bootstrap gui/501 ${launchAgentPath(home, ID)}`,
    ]);
    expect(await readFile(launchAgentPath(home, ID), 'utf8')).toMatch(
      /<key>RunAtLoad<\/key>\s*<true\/>/,
    );
  });
});

describe('status, start, stop and uninstall of a LaunchDaemon', () => {
  const install = async (): Promise<void> => {
    await writeFile(daemonFile(), renderLaunchdPlist(bootSpec(), home));
  };

  it('status reads the domain system', async () => {
    await install();
    const running = new FakeCommandRunner().on('print', { stdout: 'state = running\n' });
    expect(await make(running).status()).toEqual({
      installed: true,
      location: daemonFile(),
      enabled: true,
      active: true,
    });
    expect(running.lines).toEqual([`launchctl print system/${ID}`]);

    const gone = new FakeCommandRunner().on('print', {
      code: 113,
      stderr: 'Could not find service "x" in domain for system',
    });
    expect(await make(gone).status()).toMatchObject({ enabled: false, active: false });
  });

  it('status says it does not know when the system refuses the print to a plain user', async () => {
    await install();
    const refused = new FakeCommandRunner().on('print', {
      code: 1,
      stderr: 'Operation not permitted while System Integrity Protection is engaged',
    });
    const status = await make(refused).status();
    expect(status).toEqual({ installed: true, location: daemonFile() });
  });

  it('status of a machine with neither file is not installed; a missing launchctl is no_session', async () => {
    expect(await make(new FakeCommandRunner()).status()).toEqual({
      installed: false,
      location: launchAgentPath(home, ID),
    });
    await install();
    const missing = new FakeCommandRunner().on('print', { code: -1, spawnFailed: true });
    expect(await make(missing).status()).toMatchObject({ installed: true, note: 'no_session' });
  });

  it('start loads the job if needed and kickstarts it in one request', async () => {
    const run = new FakeCommandRunner();
    const manager = make(run);
    await expect(manager.start()).rejects.toMatchObject({ code: 'not_installed' });
    await install();
    await manager.start();
    expect(run.lines).toEqual([
      `sudo /bin/sh -c set -e; /bin/launchctl print system/${ID} >/dev/null 2>&1 || ` +
        `/bin/launchctl bootstrap system ${shellQuote(daemonFile())}; /bin/launchctl kickstart system/${ID}`,
    ]);
  });

  it('stop boots the loaded job out as the administrator, and does nothing for one that is not loaded', async () => {
    await install();
    const loaded = new FakeCommandRunner().on('launchctl print', { stdout: 'state = running' });
    await make(loaded).stop();
    expect(loaded.lines).toHaveLength(2);
    expect(loaded.lines[1]).toContain('sudo /bin/sh -c');
    expect(loaded.lines[1]).toContain(`/bin/launchctl bootout system/${ID}`);

    const notLoaded = new FakeCommandRunner().on('launchctl print', { code: 113 });
    await make(notLoaded).stop();
    expect(notLoaded.lines).toEqual([`launchctl print system/${ID}`]);
  });

  it('a denied stop throws the outcome', async () => {
    await install();
    const run = new FakeCommandRunner().on('sudo', {
      code: 1,
      stderr: 'sudo: a password is required',
    });
    await expect(make(run).stop()).rejects.toBeInstanceOf(ServiceElevationError);
  });

  it('uninstall boots the agent out, then removes the daemon and its plist as the administrator', async () => {
    await install();
    const run = new FakeCommandRunner();
    await make(run).uninstall();
    expect(run.lines[0]).toBe(`launchctl bootout gui/501/${ID}`);
    expect(run.lines[1]).toContain('sudo /bin/sh -c');
    expect(run.lines[1]).toContain(`/bin/launchctl bootout system/${ID}`);
    expect(run.lines[1]).toContain(`/bin/rm -f ${shellQuote(daemonFile())}`);
  });

  it('uninstall with no LaunchDaemon asks for no administrator', async () => {
    const run = new FakeCommandRunner();
    await make(run).uninstall();
    expect(run.lines).toEqual([`launchctl bootout gui/501/${ID}`]);
  });

  it('uninstall in print mode prints the line and fails with the exit code of the request', async () => {
    await install();
    const run = new FakeCommandRunner();
    const error: unknown = await make(run, { mode: 'print' })
      .uninstall()
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ServiceElevationError);
    expect((error as ServiceElevationError).outcome).toMatchObject({
      kind: 'printed',
      exitCode: 11,
    });
  });
});
