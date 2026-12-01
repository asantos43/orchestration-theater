// SPDX-License-Identifier: MPL-2.0
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTranslator } from '../i18n.js';
import { createServiceElevator } from '../service/elevate.js';
import { shellQuote } from '../service/elevator-port.js';
import { LaunchdServiceManager, launchAgentPath, launchDaemonPath } from '../service/launchd.js';
import { FakeCommandRunner } from '../service/service-fixture.js';
import { SERVICE_EXIT } from '../service/types.js';
import type { CommandContext } from '../commands.js';
import { runServiceCommand, type ServiceAction, type ServiceCommandDeps } from './service.js';

/**
 * `ot service install | uninstall` on macOS with `service.autostart: boot` (Phase 10b, P2c; docs/31,
 * N370). The manager is the real LaunchDaemon one on temp folders; every command goes to a fake
 * runner, so nothing reaches `launchctl` or `sudo`. The user is a made-up one.
 */

const ID = 'com.otheater.daemon';
const USER = 'tester';

let root: string;
let data: string;
let home: string;
let daemons: string;
let out: string[];
let err: string[];
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'otheater-svc-macos-boot-'));
  data = join(root, 'data');
  home = join(root, 'home');
  daemons = join(root, 'LaunchDaemons');
  await Promise.all([data, home, daemons].map((dir) => mkdir(dir, { recursive: true })));
  out = [];
  err = [];
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const noFetch = (): Promise<Response> => Promise.reject(new Error('no network in this test'));

async function context(): Promise<CommandContext> {
  return {
    dataDir: data,
    t: await createTranslator('en'),
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  };
}

interface Setup {
  readonly fake: FakeCommandRunner;
  readonly deps: ServiceCommandDeps;
}

function setup(platform: NodeJS.Platform = 'darwin', hasTerminal = true): Setup {
  const fake = new FakeCommandRunner();
  const service = new LaunchdServiceManager({
    id: ID,
    home,
    uid: 501,
    run: fake.run,
    daemonsDir: daemons,
  });
  return {
    fake,
    deps: {
      platform,
      env: { PATH: '/usr/bin', USER: USER },
      service,
      self: { command: '/n/node', args: ['/ot/dist/cli.js'] },
      elevatorFor: (config) =>
        createServiceElevator({
          platform: 'darwin',
          mode: config.elevate,
          run: fake.run,
          hasTerminal,
          timeoutMs: config.elevate_timeout,
        }),
      alive: () => false,
      fetch: noFetch,
      sleep: () => Promise.resolve(),
    },
  };
}

const config = (yaml: string): Promise<void> => writeFile(join(data, 'config.yaml'), yaml);

async function run(
  action: ServiceAction,
  deps: ServiceCommandDeps,
  options: { noStart?: boolean } = {},
): Promise<number> {
  return runServiceCommand(await context(), deps, action, {
    noStart: options.noStart ?? false,
    json: false,
  });
}

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

describe('ot service install with autostart: boot on macOS', () => {
  it('is no longer refused: one request for the administrator, and loading starts the daemon', async () => {
    await config('service:\n  autostart: boot\n');
    const { fake, deps } = setup();
    expect(await run('install', deps)).toBe(0);
    expect(err).toEqual([]);
    expect(fake.lines).toHaveLength(1);
    expect(fake.lines[0]).toMatch(/^sudo \/bin\/sh -c set -e; /);
    expect(fake.lines[0]).toContain(
      `bootstrap system ${shellQuote(launchDaemonPath(ID, daemons))}`,
    );
    const text = out.join('\n');
    expect(text).toContain(launchDaemonPath(ID, daemons));
    expect(text).toMatch(/with nobody logged in/);
    expect(text).toContain(USER);
    // The daemon is not started a second time: `RunAtLoad` did it.
    expect(fake.lines.some((line) => line.includes('kickstart'))).toBe(false);
    expect(await exists(join(data, 'service', `${ID}.plist`))).toBe(false);
  });

  it('is still refused on a system without it, with its own exit code and nothing run', async () => {
    await config('service:\n  autostart: boot\n');
    const { fake, deps } = setup('freebsd');
    expect(await run('install', deps)).toBe(SERVICE_EXIT.boot_unavailable);
    expect(fake.calls).toEqual([]);
  });

  it('service.elevate: print prints the line for the administrator and ends with exit 11', async () => {
    await config('service:\n  autostart: boot\n  elevate: print\n');
    const { fake, deps } = setup();
    expect(await run('install', deps)).toBe(SERVICE_EXIT.elevation_printed);
    expect(fake.calls).toEqual([]);
    expect(out.join('\n')).toMatch(/Nothing was run/);
    expect(out).toHaveLength(2);
    expect(out[1]).toMatch(/^sudo \/bin\/sh -c 'set -e; /);
    // The line reads the staged file, so it stays until the person has run it.
    expect(await exists(join(data, 'service', `${ID}.plist`))).toBe(true);
  });

  it('a denied request is exit 12 with the reason, and installs nothing', async () => {
    await config('service:\n  autostart: boot\n');
    const { fake, deps } = setup();
    fake.on('sudo', { code: 1, stderr: 'Sorry, try again.' });
    expect(await run('install', deps)).toBe(SERVICE_EXIT.elevation_failed);
    expect(err.join('\n')).toMatch(/administrator was not granted \(sudo\)/);
    expect(await exists(launchDaemonPath(ID, daemons))).toBe(false);
    expect(await exists(join(data, 'service', `${ID}.plist`))).toBe(false);
  });

  it('without a terminal the dialog of the system asks (osascript)', async () => {
    await config('service:\n  autostart: boot\n');
    const { fake, deps } = setup('darwin', false);
    expect(await run('install', deps)).toBe(0);
    expect(fake.calls[0]?.command).toBe('osascript');
  });

  it('macos_scope: launch_agent keeps the LaunchAgent: no administrator, loaded at the login', async () => {
    await config('service:\n  autostart: boot\n  macos_scope: launch_agent\n');
    const { fake, deps } = setup();
    expect(await run('install', deps, { noStart: true })).toBe(0);
    expect(fake.lines.some((line) => line.startsWith('sudo') || line.startsWith('osascript'))).toBe(
      false,
    );
    expect(fake.lines).toContain(`launchctl bootstrap gui/501 ${launchAgentPath(home, ID)}`);
    expect(out.join('\n')).not.toMatch(/with nobody logged in/);
  });

  it('autostart: logon is the LaunchAgent as before, with no administrator', async () => {
    const { fake, deps } = setup();
    expect(await run('install', deps, { noStart: true })).toBe(0);
    expect(fake.lines.some((line) => line.startsWith('sudo'))).toBe(false);
  });
});

describe('ot service uninstall of a LaunchDaemon', () => {
  it('takes the job out of the system domain and removes the plist as the administrator', async () => {
    await config('service:\n  autostart: boot\n');
    const { fake, deps } = setup();
    await writeFile(launchDaemonPath(ID, daemons), '<plist/>');
    expect(await run('uninstall', deps)).toBe(0);
    const removal = fake.lines.find((line) => line.includes('/bin/rm -f'));
    expect(removal).toBeDefined();
    expect(removal).toContain(`/bin/launchctl bootout system/${ID}`);
    expect(err).toEqual([]);
  });

  it('a denied removal is exit 12', async () => {
    const { fake, deps } = setup();
    fake.on('sudo', { code: 1, stderr: 'sudo: a password is required' });
    await writeFile(launchDaemonPath(ID, daemons), '<plist/>');
    expect(await run('uninstall', deps)).toBe(SERVICE_EXIT.elevation_failed);
  });
});
