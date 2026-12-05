// SPDX-License-Identifier: MPL-2.0
import { randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { FakeClock, InMemorySecretVault, InMemoryStore } from '@otheater/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { publishDiscovery, readDiscovery } from '../api/files.js';
import { main, type CliDeps } from '../cli.js';
import { parseConfig } from '../config.js';
import { startDaemon, type DaemonHandle } from '../daemon.js';
import { InstanceLock } from '../instance-lock.js';
import { createSilentLogger } from '../logger.js';
import { dataPaths } from '../paths.js';
import type { DaemonSpawn } from '../service/ensure-daemon.js';
import { ServiceElevationError } from '../service/elevation-error.js';
import type { ElevationResult, ServiceElevator } from '../service/elevate.js';
import { FakeCommandRunner, FakeServiceManager } from '../service/service-fixture.js';
import { SERVICE_EXIT, ScmServiceError, ServiceError } from '../service/types.js';
import { scmPendingPath } from '../service/scm-pending.js';
import { WindowsTaskServiceManager } from '../service/windows-task.js';
import { NO_CLIENTS } from '../test-helpers.js';
import { purgeRefusalOf, type ServiceHost } from './service.js';

/**
 * `ot service`, `ot uninstall` and the daemon that `ot tui` starts (Phase 10, P3). Every test runs
 * with the fake service manager, a temp data folder and a temp HOME: none reaches `systemctl`,
 * `launchctl` or `schtasks`, and the real data folder is never named.
 */

const LAUNCHER = { node: '/n/node', entry: '/ot/dist/cli.js' } as const;
const PID = 4242;

let root: string;
let data: string;
let home: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'otheater-svc-cmd-'));
  data = join(root, 'data');
  home = join(root, 'home');
  await mkdir(data, { recursive: true });
  await mkdir(home, { recursive: true });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

interface Run {
  readonly code: number;
  readonly out: string[];
  readonly err: string[];
}

const noSpawn: DaemonSpawn = () => Promise.resolve({ ok: false, detail: 'no spawn in this test' });
/** No test reaches a network by accident: the stop route answers only where a test says so. */
const noFetch = (): Promise<Response> => Promise.reject(new Error('no network in this test'));

async function ot(
  argv: readonly string[],
  manager: FakeServiceManager | undefined,
  extra: Partial<CliDeps> = {},
  host: Partial<ServiceHost> = {},
): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main([...argv, '--data-dir', data], {
    env: { PATH: '/usr/bin' },
    platform: 'linux',
    homedir: home,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    systemLocale: 'en',
    version: '0.0.0-test',
    otLauncher: LAUNCHER,
    serviceHost: {
      manager,
      spawnDaemon: noSpawn,
      alive: (pid) => pid === PID,
      fetch: noFetch,
      ...host,
    },
    ...extra,
  });
  return { code, out, err };
}

const publish = (): Promise<void> =>
  publishDiscovery(dataPaths(data).apiDiscovery, {
    url: 'http://127.0.0.1:9',
    daemonId: randomUUID(),
    pid: PID,
    apiVersion: 1,
  });

/** A clock that moves only when the command sleeps. */
const clock = (): { now: () => number; sleep: (ms: number) => Promise<void> } => {
  let at = 0;
  return {
    now: () => at,
    sleep: (ms) => {
      at += ms;
      return Promise.resolve();
    },
  };
};

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

describe('ot service', () => {
  it('is a usage error without an action or with an unknown one', async () => {
    expect(await ot(['service'], undefined)).toMatchObject({ code: 2 });
    const unknown = await ot(['service', 'frobnicate'], undefined);
    expect(unknown.code).toBe(2);
    expect(unknown.err.join('\n')).toMatch(/frobnicate/);
    expect((await ot(['service', 'status', 'x'], undefined)).code).toBe(2);
  });

  it('says there is no service manager where the platform has none', async () => {
    const result = await ot(['service', 'status'], undefined, { platform: 'freebsd' });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toMatch(/freebsd/);
  });

  it('install gives the manager the checkout command, the data folder and the config keys, then starts', async () => {
    const manager = new FakeServiceManager();
    await writeFile(join(data, 'config.yaml'), 'service:\n  restart: always\n  console: visible\n');
    const result = await ot(['service', 'install'], manager);
    expect(result.code).toBe(0);
    expect(manager.spec).toMatchObject({
      id: 'otheater-fake',
      command: {
        command: '/n/node',
        args: ['/ot/dist/cli.js', 'daemon', '--data-dir', data, '--non-interactive'],
      },
      dataDir: data,
      restart: 'always',
      autostart: 'logon',
      console: 'visible',
      path: '/usr/bin',
    });
    expect(manager.calls).toEqual(['install', 'start']);
    expect(result.out.join('\n')).toMatch(/installed[\s\S]*logon[\s\S]*linger[\s\S]*started/i);
  });

  it('install --autostart writes service.autostart before installing and keeps the rest of the file (Phase 10b, P5) [proposta]', async () => {
    await writeFile(
      join(data, 'config.yaml'),
      '# mine\nservice:\n  restart: always # by hand\n  autostart: logon\n',
    );
    const manager = new FakeServiceManager();
    const result = await ot(['service', 'install', '--autostart', 'boot'], manager);
    expect(result.code, result.err.join('\n')).toBe(0);
    const text = await readFile(join(data, 'config.yaml'), 'utf8');
    expect(text).toContain('# mine');
    expect(text).toContain('restart: always # by hand');
    expect(text).toContain('autostart: boot');
    expect(manager.spec).toMatchObject({ autostart: 'boot', restart: 'always' });
    expect(result.out.join('\n')).toContain('service.autostart is now boot');
  });

  it('install --autostart creates the config file and the data folder when there are none', async () => {
    await rm(data, { recursive: true, force: true });
    const manager = new FakeServiceManager();
    const result = await ot(['service', 'install', '--autostart', 'manual'], manager);
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(await readFile(join(data, 'config.yaml'), 'utf8')).toContain('autostart: manual');
    expect(manager.spec).toMatchObject({ autostart: 'manual' });
  });

  it('install --autostart --config-only writes the configuration and installs nothing', async () => {
    const manager = new FakeServiceManager();
    const result = await ot(
      ['service', 'install', '--autostart', 'boot', '--config-only'],
      manager,
    );
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(await readFile(join(data, 'config.yaml'), 'utf8')).toContain('autostart: boot');
    expect(manager.calls).toEqual([]);
    expect(result.out.join('\n')).toContain('--config-only');
  });

  it('install --autostart leaves a config that is not valid YAML as it is and fails before installing', async () => {
    await writeFile(join(data, 'config.yaml'), 'service: [\n');
    const manager = new FakeServiceManager();
    const result = await ot(['service', 'install', '--autostart', 'boot'], manager);
    expect(result.code).toBe(1);
    expect(await readFile(join(data, 'config.yaml'), 'utf8')).toBe('service: [\n');
    expect(manager.calls).toEqual([]);
    expect(result.err.join('\n')).toContain('Could not write service.autostart');
  });

  it('--autostart and --config-only are usage errors out of place or with a bad value', async () => {
    for (const argv of [
      ['service', 'install', '--autostart', 'sometimes'],
      ['service', 'install', '--config-only'],
      ['service', 'status', '--autostart', 'boot'],
      ['service', 'stop', '--config-only'],
    ]) {
      const manager = new FakeServiceManager();
      const result = await ot(argv, manager);
      expect(result.code, argv.join(' ')).toBe(2);
      expect(manager.calls).toEqual([]);
    }
    await expect(readFile(join(data, 'config.yaml'), 'utf8')).rejects.toThrow();
  });

  it('install --no-start, autostart: manual and a daemon already running do not start it', async () => {
    const noStart = new FakeServiceManager();
    await ot(['service', 'install', '--no-start'], noStart);
    expect(noStart.calls).toEqual(['install']);

    const manual = new FakeServiceManager();
    await writeFile(join(data, 'config.yaml'), 'service:\n  autostart: manual\n');
    await ot(['service', 'install'], manual);
    expect(manual.calls).toEqual(['install']);
    expect(manual.spec?.autostart).toBe('manual');

    await writeFile(join(data, 'config.yaml'), '');
    await publish();
    const running = new FakeServiceManager();
    const result = await ot(['service', 'install'], running);
    expect(running.calls).toEqual(['install']);
    expect(result.out.join('\n')).toMatch(/already running/i);
  });

  it('install with autostart: boot is refused on a system without it, with its own exit code and installs nothing', async () => {
    const manager = new FakeServiceManager();
    await writeFile(join(data, 'config.yaml'), 'service:\n  autostart: boot\n');
    const result = await ot(['service', 'install'], manager, { platform: 'freebsd' });
    expect(result.code).toBe(SERVICE_EXIT.boot_unavailable);
    expect(result.code).not.toBe(0);
    expect(result.code).not.toBe(1);
    expect(result.code).not.toBe(2);
    expect(result.err.join('\n')).toMatch(/boot[\s\S]*not available yet/i);
    expect(manager.calls).toEqual([]);
    expect(manager.installed).toBe(false);
  });

  it('install with autostart: boot on Linux gives the spec the scope of linux_scope (Phase 10b, P2a)', async () => {
    const linger = new FakeServiceManager();
    await writeFile(join(data, 'config.yaml'), 'service:\n  autostart: boot\n');
    const result = await ot(['service', 'install', '--no-start'], linger);
    expect(result.code).toBe(0);
    expect(linger.spec).toMatchObject({ autostart: 'boot', scope: 'user' });
    expect(result.out.join('\n')).toMatch(/starts when the computer starts/i);

    const system = new FakeServiceManager();
    await writeFile(
      join(data, 'config.yaml'),
      'service:\n  autostart: boot\n  linux_scope: system\n',
    );
    await ot(['service', 'install', '--no-start'], system);
    expect(system.spec).toMatchObject({ autostart: 'boot', scope: 'system' });
  });

  it('install of the unit of the system carries the sealed vault password only when it is sealed (P3a) [proposta]', async () => {
    const config =
      'adapters:\n  vault: encrypted-file\nservice:\n  autostart: boot\n  linux_scope: system\n';
    await writeFile(join(data, 'config.yaml'), config);
    const before = new FakeServiceManager();
    const unsealed = await ot(['service', 'install', '--no-start'], before);
    expect(before.spec?.credential).toBeUndefined();
    expect(unsealed.out.join('\n')).toMatch(/ot vault seal/);

    await writeFile(join(data, 'vault-password.cred'), 'blob');
    const after = new FakeServiceManager();
    const sealed = await ot(['service', 'install', '--no-start'], after);
    expect(after.spec?.credential).toEqual({
      name: 'otheater-vault-password',
      path: posix.join(data, 'vault-password.cred'),
    });
    expect(sealed.out.join('\n')).not.toMatch(/ot vault seal/);

    // The unit of the user, and the keyring vault, carry nothing.
    await writeFile(join(data, 'config.yaml'), 'service:\n  autostart: boot\n');
    const user = new FakeServiceManager();
    await ot(['service', 'install', '--no-start'], user);
    expect(user.spec?.credential).toBeUndefined();
  });

  it('install with autostart: boot starts the daemon right after, as in logon mode', async () => {
    const manager = new FakeServiceManager();
    await writeFile(join(data, 'config.yaml'), 'service:\n  autostart: boot\n');
    await ot(['service', 'install'], manager);
    expect(manager.calls).toEqual(['install', 'start']);
  });

  it('a request for the administrator that was only printed ends with the exit code of the elevator', async () => {
    const manager = new FakeServiceManager();
    manager.installError = new ServiceElevationError({
      kind: 'printed',
      line: 'sudo loginctl enable-linger tester',
      exitCode: SERVICE_EXIT.elevation_printed,
    });
    await writeFile(join(data, 'config.yaml'), 'service:\n  autostart: boot\n');
    const result = await ot(['service', 'install', '--no-start'], manager);
    expect(result.code).toBe(SERVICE_EXIT.elevation_printed);
    expect(result.err.join('\n') + result.out.join('\n')).toContain(
      'sudo loginctl enable-linger tester',
    );
  });

  describe('the boot task of Windows (Phase 10b, P2b): the real manager, a fake runner and a fake elevator', () => {
    const WIN_ENV = { PATH: 'C:\\Windows', USERDOMAIN: 'PC', USERNAME: 'tester' } as const;
    const answering = (result: ElevationResult): { elevator: ServiceElevator; asked: string[] } => {
      const asked: string[] = [];
      return {
        asked,
        elevator: {
          platform: 'windows',
          method: 'uac',
          request: (request) => {
            asked.push(`${request.purpose}: ${request.command} ${request.args.join(' ')}`);
            return Promise.resolve(result);
          },
        },
      };
    };
    /** The real Windows manager over a fake runner (`schtasks` never runs) and a scripted elevator. */
    const windows = (
      result: ElevationResult,
    ): { run: FakeCommandRunner; asked: string[]; host: Partial<ServiceHost> } => {
      const run = new FakeCommandRunner();
      const { elevator, asked } = answering(result);
      return {
        run,
        asked,
        host: {
          manager: new WindowsTaskServiceManager({
            id: 'otheater-daemon',
            run: run.run,
            tmpDir: home,
          }),
          elevatorFor: () => elevator,
        },
      };
    };
    const installBoot = async (
      result: ElevationResult,
      config = 'service:\n  autostart: boot\n',
      args: readonly string[] = ['service', 'install', '--no-start'],
    ): Promise<Run & { asked: string[]; run: FakeCommandRunner }> => {
      const { run, asked, host } = windows(result);
      await writeFile(join(data, 'config.yaml'), config);
      const done = await ot(args, undefined, { platform: 'win32', env: WIN_ENV }, host);
      return { ...done, asked, run };
    };

    it('autostart: boot is not refused on Windows: the /Create goes to the elevator, exit 0', async () => {
      const result = await installBoot({ kind: 'done', method: 'uac' });
      expect(result.code).toBe(0);
      expect(result.asked).toHaveLength(1);
      expect(result.asked[0]).toMatch(
        /^service_install: schtasks\.exe \/Create \/TN otheater-daemon \/XML /,
      );
      expect(result.out.join('\n')).toMatch(/computer starts/i);
      expect(result.err).toEqual([]);
    });

    it('windows_logon: password asks schtasks itself for the password (/RU, /RP *)', async () => {
      const result = await installBoot(
        { kind: 'done', method: 'uac' },
        'service:\n  autostart: boot\n  windows_logon: password\n',
      );
      expect(result.code).toBe(0);
      expect(result.asked[0]).toMatch(/\/RU PC\\tester \/RP \* \/F$/);
    });

    it('elevate: print prints the command, exits 11 and the task is not made', async () => {
      const result = await installBoot({
        kind: 'printed',
        line: 'schtasks.exe /Create /TN otheater-daemon',
        exitCode: SERVICE_EXIT.elevation_printed,
      });
      expect(result.code).toBe(SERVICE_EXIT.elevation_printed);
      expect(result.out.join('\n')).toContain('schtasks.exe /Create /TN otheater-daemon');
      // Only the read of the existing task ran as the user.
      expect(result.run.lines).toEqual(['schtasks.exe /Query /TN otheater-daemon /XML']);
    });

    it('elevation denied exits 12 with the reason on stderr', async () => {
      const result = await installBoot({
        kind: 'failed',
        reason: 'denied',
        method: 'uac',
        detail: undefined,
        exitCode: SERVICE_EXIT.elevation_failed,
      });
      expect(result.code).toBe(SERVICE_EXIT.elevation_failed);
      expect(result.err.join('\n')).toMatch(/uac/i);
      expect(result.out.join('\n')).not.toMatch(/installed/i);
    });

    it('install in boot mode starts the task by itself (schtasks /Run), as the logon mode does', async () => {
      const result = await installBoot({ kind: 'done', method: 'uac' }, undefined, [
        'service',
        'install',
      ]);
      expect(result.code).toBe(0);
      expect(result.run.lines.some((line) => line.endsWith('/Run /TN otheater-daemon'))).toBe(true);
    });

    it('uninstall asks for the administrator only when the user cannot delete the task', async () => {
      const { run, asked, host } = windows({ kind: 'done', method: 'uac' });
      const result = await ot(
        ['service', 'uninstall'],
        undefined,
        { platform: 'win32', env: WIN_ENV },
        host,
      );
      expect(result.code).toBe(0);
      expect(asked).toEqual([]);
      expect(run.lines.at(-1)).toBe('schtasks.exe /Delete /TN otheater-daemon /F');
    });
  });

  it('install in logon mode gives the spec the user scope and, on Windows, the logon of the key', async () => {
    const manager = new FakeServiceManager();
    await writeFile(join(data, 'config.yaml'), 'service:\n  linux_scope: system\n');
    await ot(['service', 'install', '--no-start'], manager);
    // The scope changes nothing while autostart is not boot.
    expect(manager.spec).toMatchObject({ autostart: 'logon', scope: 'user' });
    expect(manager.spec?.logon).toBeUndefined();

    const windows = new FakeServiceManager();
    await writeFile(join(data, 'config.yaml'), 'service:\n  windows_logon: password\n');
    await ot(['service', 'install', '--no-start'], windows, { platform: 'win32' });
    expect(windows.spec).toMatchObject({ scope: 'user', logon: 'password' });
  });

  it('a start that fails after the install is a warning, not a failure', async () => {
    const manager = new FakeServiceManager();
    manager.startError = new ServiceError('command_failed', 'systemctl start failed', 'boom');
    const result = await ot(['service', 'install'], manager);
    expect(result.code).toBe(0);
    expect(manager.installed).toBe(true);
    expect(result.err.join('\n')).toMatch(/could not be started[\s\S]*boom/i);
  });

  it('install without the entry of ot (no launcher) fails and installs nothing', async () => {
    const manager = new FakeServiceManager();
    const result = await ot(['service', 'install'], manager, { otLauncher: undefined });
    expect(result.code).toBe(1);
    expect(manager.calls).toEqual([]);
  });

  it('a broken config.yaml stops the install before it touches the manager', async () => {
    const manager = new FakeServiceManager();
    await writeFile(join(data, 'config.yaml'), 'service:\n  restart: sometimes\n');
    const result = await ot(['service', 'install'], manager);
    expect(result.code).not.toBe(0);
    expect(manager.calls).toEqual([]);
  });

  it('status prints text and, with --json, a document with the service and the daemon', async () => {
    const manager = new FakeServiceManager();
    const before = await ot(['service', 'status'], manager);
    expect(before.code).toBe(0);
    expect(before.out.join('\n')).toMatch(/not installed/i);

    await ot(['service', 'install', '--no-start'], manager);
    await publish();
    manager.active = true;
    const json = await ot(['service', 'status', '--json'], manager);
    expect(JSON.parse(json.out.join('\n'))).toMatchObject({
      service: { kind: 'fake', installed: true, enabled: true, active: true },
      daemon: { running: true, pid: PID },
    });
    const text = await ot(['service', 'status'], manager);
    expect(text.out.join('\n')).toMatch(/running[\s\S]*4242/);
  });

  it('a manager that cannot tell is answered by the lock and api.json of the daemon (N323 (5))', async () => {
    const manager = new FakeServiceManager();
    await ot(['service', 'install', '--no-start'], manager);
    manager.activeUnknown = true;
    const status = async (): Promise<{ json: unknown; text: string }> => ({
      json: JSON.parse((await ot(['service', 'status', '--json'], manager)).out.join('\n')),
      text: (await ot(['service', 'status'], manager)).out.join('\n'),
    });

    const stopped = await status();
    expect(stopped.json).toMatchObject({
      service: { installed: true, active: false, activeFrom: 'daemon' },
      daemon: { running: false },
    });
    expect(stopped.text).toMatch(/Running: no \(read from the daemon/);
    expect(stopped.text).toMatch(/Daemon: not running/);

    // A daemon that holds the lock but has no API yet (waiting for the master password) runs.
    const paths = dataPaths(data);
    const lock = await InstanceLock.acquire(paths.lock, paths.lockInfo);
    try {
      const starting = await status();
      expect(starting.json).toMatchObject({
        service: { active: true, activeFrom: 'daemon' },
        daemon: { running: true },
      });
      expect(starting.text).toMatch(/Running: yes \(read from the daemon/);
      expect(starting.text).toMatch(/API is not published yet/);
    } finally {
      await lock.release();
    }

    await publish();
    const live = await status();
    expect(live.json).toMatchObject({
      service: { active: true, activeFrom: 'daemon' },
      daemon: { running: true, pid: PID },
    });
    expect(live.text).toMatch(/running \(pid 4242/);
  });

  it('a manager that tells keeps its own answer, with no activeFrom', async () => {
    const manager = new FakeServiceManager();
    await ot(['service', 'install', '--no-start'], manager);
    await publish();
    const json = JSON.parse(
      (await ot(['service', 'status', '--json'], manager)).out.join('\n'),
    ) as { service: Record<string, unknown> };
    expect(json.service.active).toBe(false);
    expect(json.service).not.toHaveProperty('activeFrom');
    expect((await ot(['service', 'status'], manager)).out.join('\n')).toMatch(
      /Running by the service: no/,
    );
  });

  it('start and stop go through the manager; without the service they say so and exit 1', async () => {
    const manager = new FakeServiceManager();
    const missing = await ot(['service', 'start'], manager);
    expect(missing.code).toBe(1);
    expect(missing.err.join('\n')).toMatch(/not installed/i);

    manager.installed = true;
    expect((await ot(['service', 'start'], manager)).code).toBe(0);
    expect(manager.active).toBe(true);
    expect((await ot(['service', 'stop'], manager)).code).toBe(0);
    expect(manager.active).toBe(false);
  });

  it('stop waits until the daemon has gone from api.json', async () => {
    const manager = new FakeServiceManager();
    manager.installed = true;
    await publish();
    let alive = true;
    const slept: number[] = [];
    const result = await ot(
      ['service', 'stop'],
      manager,
      {},
      {
        alive: () => alive,
        sleep: (ms) => {
          slept.push(ms);
          if (slept.length === 3) alive = false;
          return Promise.resolve();
        },
        now: () => 0,
      },
    );
    expect(result.code).toBe(0);
    expect(slept).toHaveLength(3);
  });

  it('without the service and with nothing running, stop says it is not installed', async () => {
    const result = await ot(['service', 'stop'], new FakeServiceManager());
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toMatch(/not installed/i);
    expect(result.out.join('\n')).not.toMatch(/stopped/i);
  });

  it('a manager that is unavailable is reported with its reason', async () => {
    const manager = new FakeServiceManager();
    manager.installed = true;
    manager.startError = new ServiceError('unavailable', 'no user session', 'no bus');
    const result = await ot(['service', 'start'], manager);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toMatch(/no bus/);
  });

  it('uninstall stops, removes the service and leaves the data alone', async () => {
    const manager = new FakeServiceManager();
    await writeFile(join(data, 'config.yaml'), 'ui:\n  locale: en\n');
    await ot(['service', 'install', '--no-start'], manager);
    const result = await ot(['service', 'uninstall'], manager);
    expect(result.code).toBe(0);
    expect(manager.installed).toBe(false);
    expect(manager.calls).toEqual(['install', 'status', 'stop', 'uninstall']);
    expect(await readFile(join(data, 'config.yaml'), 'utf8')).toBe('ui:\n  locale: en\n');
    // A second one is not an error.
    expect((await ot(['service', 'uninstall'], manager)).code).toBe(0);
  });
});

describe('ot uninstall', () => {
  it('without --purge-data it removes the service and keeps every file of the data folder', async () => {
    const manager = new FakeServiceManager();
    manager.installed = true;
    await writeFile(join(data, 'config.yaml'), 'ui:\n  locale: en\n');
    await writeFile(join(data, 'store.sqlite'), 'x');
    const result = await ot(['uninstall'], manager);
    expect(result.code).toBe(0);
    expect(manager.installed).toBe(false);
    expect(result.out.join('\n')).toContain(data);
    expect(await exists(join(data, 'store.sqlite'))).toBe(true);
    expect(await exists(join(data, 'config.yaml'))).toBe(true);
  });

  it('--purge-data asks first; a yes deletes the data folder and only it', async () => {
    const manager = new FakeServiceManager();
    manager.installed = true;
    await writeFile(join(data, 'config.yaml'), 'ui:\n  locale: en\n');
    const questions: string[] = [];
    const result = await ot(['uninstall', '--purge-data'], manager, {
      confirm: (question) => {
        questions.push(question);
        return Promise.resolve(true);
      },
    });
    expect(result.code).toBe(0);
    expect(questions).toHaveLength(1);
    expect(questions[0]).toContain(data);
    expect(await exists(data)).toBe(false);
    expect(await exists(home)).toBe(true);
    expect(manager.installed).toBe(false);
  });

  it('--purge-data with a no changes nothing, not even the service', async () => {
    const manager = new FakeServiceManager();
    manager.installed = true;
    await writeFile(join(data, 'config.yaml'), '');
    const result = await ot(['uninstall', '--purge-data'], manager, {
      confirm: () => Promise.resolve(false),
    });
    expect(result.code).toBe(1);
    expect(manager.installed).toBe(true);
    expect(await exists(join(data, 'config.yaml'))).toBe(true);
  });

  it('--purge-data without a terminal to ask and without --yes refuses; --yes does not ask', async () => {
    const manager = new FakeServiceManager();
    await writeFile(join(data, 'config.yaml'), '');
    const refused = await ot(['uninstall', '--purge-data'], manager, { confirm: undefined });
    expect(refused.code).toBe(1);
    expect(refused.err.join('\n')).toMatch(/--yes/);
    expect(await exists(data)).toBe(true);

    const yes = await ot(['uninstall', '--purge-data', '--yes'], manager, { confirm: undefined });
    expect(yes.code).toBe(0);
    expect(await exists(data)).toBe(false);
  });

  it('--purge-data refuses a folder that is not an OTheater data folder, even with --yes', async () => {
    const manager = new FakeServiceManager();
    manager.installed = true;
    await writeFile(join(data, 'notes.txt'), 'mine');
    const result = await ot(['uninstall', '--purge-data', '--yes'], manager);
    expect(result.code).toBe(1);
    expect(await exists(join(data, 'notes.txt'))).toBe(true);
    expect(manager.calls).toEqual([]);
  });

  it('--purge-data refuses while a daemon holds the instance lock; the service is already gone', async () => {
    const manager = new FakeServiceManager();
    manager.installed = true;
    await writeFile(join(data, 'config.yaml'), '');
    const paths = dataPaths(data);
    const lock = await InstanceLock.acquire(paths.lock, paths.lockInfo);
    try {
      const result = await ot(['uninstall', '--purge-data', '--yes'], manager, {}, clock());
      expect(result.code).toBe(1);
      expect(manager.installed).toBe(false);
      expect(result.err.join('\n')).toMatch(/still holds the data folder/i);
      expect(await exists(join(data, 'config.yaml'))).toBe(true);
    } finally {
      await lock.release();
    }
  });

  it('purgeRefusalOf: the root, the home folder and what is above it, a folder that is not a data folder', async () => {
    expect(await purgeRefusalOf('/', home)).toBe('root');
    expect(await purgeRefusalOf(home, home)).toBe('home');
    expect(await purgeRefusalOf(root, home)).toBe('home');
    expect(await purgeRefusalOf(data, home)).toBe('not_data');
    await writeFile(join(data, 'daemon-id'), 'x');
    expect(await purgeRefusalOf(data, home)).toBeUndefined();
    // A data folder inside the home folder is the normal case.
    const inside = join(home, '.local', 'share', 'otheater');
    await mkdir(inside, { recursive: true });
    await writeFile(join(inside, 'store.sqlite'), 'x');
    expect(await purgeRefusalOf(inside, home)).toBeUndefined();
  });
});

describe('ot tui starts the daemon when it is not running (tui.start_daemon)', () => {
  const memoryStore = (): InMemoryStore => new InMemoryStore({ clock: new FakeClock() });
  let handle: DaemonHandle | undefined;
  afterEach(async () => {
    await handle?.stop();
    handle = undefined;
  });

  /** The daemon of the test: the real one, in this process, with no client and an in-memory store. */
  const startHere = async (): Promise<void> => {
    handle = await startDaemon({
      dataDir: data,
      clientSearch: NO_CLIENTS,
      config: parseConfig('backup:\n  when: manual\n'),
      overrides: {
        clock: new FakeClock(),
        vault: new InMemorySecretVault(),
        store: memoryStore(),
      },
      logger: createSilentLogger(),
      version: '0.0.0-test',
    });
  };

  /** A launcher that records whether the daemon was live when the interface opened. */
  function launcher(): { liveAtLaunch: boolean[]; launch: NonNullable<CliDeps['launchTui']> } {
    const liveAtLaunch: boolean[] = [];
    return {
      liveAtLaunch,
      launch: async () => {
        liveAtLaunch.push((await readDiscovery(dataPaths(data).apiDiscovery)).kind === 'live');
        return 0;
      },
    };
  }

  const real = { alive: undefined } as const;

  it('starts the installed service, and the interface opens with a daemon', async () => {
    const manager = new FakeServiceManager();
    manager.installed = true;
    manager.onStart = startHere;
    const tui = launcher();
    const result = await ot(['tui'], manager, { interactive: true, launchTui: tui.launch }, real);
    expect(result).toMatchObject({ code: 0, err: [] });
    expect(manager.calls).toEqual(['start']);
    expect(tui.liveAtLaunch).toEqual([true]);
  });

  it('does not start a second daemon when one is running', async () => {
    await startHere();
    const manager = new FakeServiceManager();
    manager.installed = true;
    const tui = launcher();
    const result = await ot(['tui'], manager, { interactive: true, launchTui: tui.launch }, real);
    expect(result).toMatchObject({ code: 0, err: [] });
    expect(manager.calls).toEqual([]);
    expect(tui.liveAtLaunch).toEqual([true]);
  });

  it('without the service installed it starts a detached child with daemon --data-dir --non-interactive', async () => {
    const manager = new FakeServiceManager();
    const spawned: string[] = [];
    const tui = launcher();
    const result = await ot(
      ['tui'],
      manager,
      { interactive: true, launchTui: tui.launch },
      {
        ...real,
        spawnDaemon: async (command) => {
          spawned.push([command.command, ...command.args].join(' '));
          await startHere();
          return { ok: true };
        },
      },
    );
    expect(result).toMatchObject({ code: 0, err: [] });
    expect(spawned).toEqual([
      `/n/node /ot/dist/cli.js daemon --data-dir ${data} --non-interactive`,
    ]);
    expect(tui.liveAtLaunch).toEqual([true]);
  });

  it('tui.start_daemon: off starts nothing and the interface opens without a daemon', async () => {
    await writeFile(join(data, 'config.yaml'), 'tui:\n  start_daemon: off\n');
    const manager = new FakeServiceManager();
    manager.installed = true;
    const tui = launcher();
    const result = await ot(['tui'], manager, { interactive: true, launchTui: tui.launch }, real);
    expect(result).toMatchObject({ code: 0, err: [] });
    expect(manager.calls).toEqual([]);
    expect(tui.liveAtLaunch).toEqual([false]);
  });

  it('tui.start_daemon: child never starts the service', async () => {
    await writeFile(join(data, 'config.yaml'), 'tui:\n  start_daemon: child\n');
    const manager = new FakeServiceManager();
    manager.installed = true;
    const tui = launcher();
    await ot(
      ['tui'],
      manager,
      { interactive: true, launchTui: tui.launch },
      {
        ...real,
        spawnDaemon: async () => {
          await startHere();
          return { ok: true };
        },
      },
    );
    expect(manager.calls).toEqual([]);
    expect(tui.liveAtLaunch).toEqual([true]);
  });

  it('a daemon that does not come up is a warning: the interface opens anyway', async () => {
    await writeFile(
      join(data, 'config.yaml'),
      'tui:\n  start_daemon: child\n  start_timeout: 1s\n',
    );
    let time = 0;
    const tui = launcher();
    const result = await ot(
      ['tui'],
      new FakeServiceManager(),
      { interactive: true, launchTui: tui.launch },
      {
        spawnDaemon: () => Promise.resolve({ ok: true }),
        sleep: (ms) => {
          time += ms;
          return Promise.resolve();
        },
        now: () => time,
      },
    );
    expect(result.code).toBe(0);
    expect(result.err.join('\n')).toMatch(/daemon/i);
    expect(tui.liveAtLaunch).toEqual([false]);
  });

  it('a service that fails to start falls back to the child and warns about it', async () => {
    const manager = new FakeServiceManager();
    manager.installed = true;
    manager.startError = new ServiceError('command_failed', 'systemctl start failed', 'boom');
    const tui = launcher();
    const result = await ot(
      ['tui'],
      manager,
      { interactive: true, launchTui: tui.launch },
      {
        ...real,
        spawnDaemon: async () => {
          await startHere();
          return { ok: true };
        },
      },
    );
    expect(result.code).toBe(0);
    expect(result.err.join('\n')).toMatch(/systemctl start failed/);
    expect(tui.liveAtLaunch).toEqual([true]);
  });

  it('without a serviceHost (every other test of ot) nothing is started', async () => {
    const tui = launcher();
    const out: string[] = [];
    const code = await main(['tui', '--data-dir', data], {
      env: {},
      platform: 'linux',
      homedir: home,
      out: (line) => out.push(line),
      err: (line) => out.push(line),
      systemLocale: 'en',
      version: '0.0.0-test',
      interactive: true,
      launchTui: tui.launch,
    });
    expect(code).toBe(0);
    expect(out).toEqual([]);
    expect(tui.liveAtLaunch).toEqual([false]);
  });
});

/**
 * N323, bug 2: on Windows ending the scheduled task did not reach the daemon, and `ot service stop`
 * said "stopped" with the daemon still running. The stop now asks the daemon through its API, waits
 * for the instance lock, ends a daemon that does not go by its pid, and says "stopped" only then.
 */
describe('ot service stop stops the daemon for real (N323)', () => {
  const OTHER = 5555;
  let handle: DaemonHandle | undefined;
  let held: InstanceLock | undefined;
  afterEach(async () => {
    await handle?.stop();
    handle = undefined;
    await held?.release();
    held = undefined;
  });

  /** A daemon that answers nothing: the test holds its lock and `api.json` names {@link PID}. */
  const deafDaemon = async (lockPid = PID): Promise<void> => {
    const paths = dataPaths(data);
    held = await InstanceLock.acquire(paths.lock, paths.lockInfo);
    await held.publish({ pid: lockPid, startedAt: 0, version: '0.0.0-test' });
    await publish();
    await writeFile(paths.apiToken, 'test-token\n');
  };

  it('without the service, it stops the daemon through POST /v1/daemon/stop and waits for it', async () => {
    handle = await startDaemon({
      dataDir: data,
      clientSearch: NO_CLIENTS,
      config: parseConfig('backup:\n  when: manual\n'),
      overrides: {
        clock: new FakeClock(),
        vault: new InMemorySecretVault(),
        store: new InMemoryStore({ clock: new FakeClock() }),
      },
      logger: createSilentLogger(),
      version: '0.0.0-test',
    });
    const manager = new FakeServiceManager();
    const result = await ot(
      ['service', 'stop'],
      manager,
      {},
      { alive: undefined, fetch: undefined, kill: () => expect.fail('nothing is killed') },
    );
    expect(result).toMatchObject({ code: 0, err: [] });
    expect(result.out.join('\n')).toMatch(/stopped/i);
    await handle.stopped;
    expect((await readDiscovery(dataPaths(data).apiDiscovery)).kind).toBe('none');
    // The lock is free: the data folder can be taken again.
    const paths = dataPaths(data);
    await (await InstanceLock.acquire(paths.lock, paths.lockInfo)).release();
  });

  it('asks the daemon with the token and, when it does not go, ends its pid and says so', async () => {
    const manager = new FakeServiceManager();
    manager.installed = true;
    await deafDaemon();
    let alive = true;
    const requests: string[] = [];
    const kills: string[] = [];
    const result = await ot(
      ['service', 'stop'],
      manager,
      {},
      {
        ...clock(),
        alive: (pid) => pid === PID && alive,
        fetch: (url, init) => {
          const headers = new Headers(init?.headers);
          const target = typeof url === 'string' ? url : 'not a string';
          requests.push(`${init?.method ?? 'GET'} ${target} ${headers.get('authorization') ?? ''}`);
          return Promise.reject(new Error('connection reset'));
        },
        kill: (pid, signal) => {
          kills.push(`${String(pid)} ${signal}`);
          alive = false;
          void held?.release();
        },
      },
    );
    expect(requests).toEqual(['POST http://127.0.0.1:9/v1/daemon/stop Bearer test-token']);
    expect(kills).toEqual([`${String(PID)} SIGTERM`]);
    expect(result.code).toBe(0);
    expect(result.err.join('\n')).toMatch(new RegExp(`process \\(${String(PID)}\\) was ended`));
    expect(result.out.join('\n')).toMatch(/stopped/i);
  });

  it('a daemon that survives SIGKILL is an error and never "stopped"', async () => {
    const manager = new FakeServiceManager();
    manager.installed = true;
    await deafDaemon();
    const kills: string[] = [];
    const result = await ot(
      ['service', 'stop'],
      manager,
      {},
      { ...clock(), kill: (pid, signal) => kills.push(`${String(pid)} ${signal}`) },
    );
    expect(kills).toEqual([`${String(PID)} SIGTERM`, `${String(PID)} SIGKILL`]);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toMatch(new RegExp(`pid ${String(PID)}\\) is still running`));
    expect(result.out.join('\n')).not.toMatch(/stopped/i);
  });

  it('does not end a pid when the lock and api.json disagree on who holds the folder', async () => {
    const manager = new FakeServiceManager();
    manager.installed = true;
    await deafDaemon(OTHER);
    const kills: string[] = [];
    const result = await ot(
      ['service', 'stop'],
      manager,
      {},
      {
        ...clock(),
        alive: (pid) => pid === PID || pid === OTHER,
        kill: (pid, signal) => kills.push(`${String(pid)} ${signal}`),
      },
    );
    expect(kills).toEqual([]);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toMatch(/pid is not known/);
  });

  it('uninstall removes the service even when the daemon does not stop, and says it is running', async () => {
    const manager = new FakeServiceManager();
    manager.installed = true;
    await deafDaemon();
    const result = await ot(
      ['service', 'uninstall'],
      manager,
      {},
      { ...clock(), kill: () => undefined },
    );
    expect(manager.installed).toBe(false);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toMatch(/still running/);
  });
  describe('the real Windows service (Phase 12, P23c)', () => {
    const WIN_ENV = { PATH: 'C:\\Windows', USERDOMAIN: 'PC', USERNAME: 'tester' } as const;
    const pending = async (): Promise<{ kind: string; payload?: unknown }[]> => {
      const text = await readFile(scmPendingPath(data), 'utf8').catch(() => '');
      return text
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as { kind: string; payload?: unknown });
    };

    it('install on Windows gives the spec the settings of the keys (mode, password variable, start, stop timeout)', async () => {
      const manager = new FakeServiceManager();
      await writeFile(
        join(data, 'config.yaml'),
        [
          'service:',
          '  autostart: boot',
          '  windows_mode: scm',
          '  windows_scm_password_env: MY_PASSWORD_VAR',
          '  windows_scm_start: immediate',
          '  windows_scm_stop_timeout: 45s',
          '',
        ].join('\n'),
      );
      const result = await ot(['service', 'install', '--no-start'], manager, {
        platform: 'win32',
        env: WIN_ENV,
      });
      expect(result.code).toBe(0);
      expect(manager.spec?.scm).toEqual({
        mode: 'scm',
        passwordEnv: 'MY_PASSWORD_VAR',
        start: 'immediate',
        stopTimeoutSeconds: 45,
        hasTerminal: false,
      });
      // The other systems carry no settings of the real service.
      const linux = new FakeServiceManager();
      await ot(['service', 'install', '--no-start'], linux);
      expect(linux.spec?.scm).toBeUndefined();
    });

    it('the situations of the install go to scm-pending.jsonl for the daemon to record', async () => {
      const manager = new FakeServiceManager();
      manager.installSituations = [
        { kind: 'installed', payload: { restart: 'on_failure', start: 'delayed' } },
        { kind: 'fallback', payload: { reason: 'no_host', to: 'task' } },
        { kind: 'warning', payload: { what: 'logon_right', win32: 5 } },
      ];
      const result = await ot(['service', 'install', '--no-start'], manager, {
        platform: 'win32',
        env: WIN_ENV,
      });
      expect(result.code).toBe(0);
      expect((await pending()).map((line) => line.kind)).toEqual([
        'installed',
        'fallback',
        'warning',
      ]);
      expect(result.err.join('\n')).toMatch(/logon_right[\s\S]*5/);
    });

    it('a failure of the real service is a failure with a hint, and is handed to the daemon', async () => {
      const manager = new FakeServiceManager();
      manager.installError = new ScmServiceError(
        'install',
        'password_missing',
        'no password for the account',
      );
      const result = await ot(['service', 'install', '--no-start'], manager, {
        platform: 'win32',
        env: WIN_ENV,
      });
      expect(result.code).toBe(1);
      expect(result.err.join('\n')).toMatch(/windows_scm_password_env/);
      expect(await pending()).toEqual([
        expect.objectContaining({
          kind: 'failed',
          payload: { action: 'install', reason: 'password_missing' },
        }),
      ]);
    });

    it('set-password asks the manager, never reads a password, and hands the change to the daemon', async () => {
      const manager = new FakeServiceManager();
      manager.installed = true;
      const result = await ot(['service', 'set-password'], manager, {
        platform: 'win32',
        env: { ...WIN_ENV, OT_SERVICE_PASSWORD: 'never-printed' },
      });
      expect(result.code).toBe(0);
      expect(manager.passwordSets).toBe(1);
      expect(result.out.concat(result.err).join('\n')).not.toContain('never-printed');
      expect((await pending()).map((line) => line.kind)).toEqual(['password_changed']);
      expect(JSON.stringify(await pending())).not.toContain('never-printed');
    });

    it('set-password without a real service says so and fails', async () => {
      const manager = new FakeServiceManager();
      (manager as { setPassword?: unknown }).setPassword = undefined;
      const result = await ot(['service', 'set-password'], manager);
      expect(result.code).toBe(1);
      expect(result.err.join('\n')).toMatch(/no real Windows service/);
      expect(await pending()).toEqual([]);
    });

    it('a logon failure at set-password hints at the password variable and is recorded', async () => {
      const manager = new FakeServiceManager();
      manager.installed = true;
      manager.passwordError = new ScmServiceError(
        'set_password',
        'logon_failed',
        'refused',
        '',
        1069,
      );
      const result = await ot(['service', 'set-password'], manager, {
        platform: 'win32',
        env: WIN_ENV,
      });
      expect(result.code).toBe(1);
      expect(result.err.join('\n')).toMatch(/set-password/);
      expect(await pending()).toEqual([
        expect.objectContaining({
          kind: 'failed',
          payload: { action: 'set_password', reason: 'logon_failed', win32: 1069 },
        }),
      ]);
    });

    it('uninstall of the real service and the backend in status', async () => {
      const manager = new FakeServiceManager();
      manager.installed = true;
      manager.backend = 'scm';
      const status = await ot(['service', 'status'], manager, { platform: 'win32', env: WIN_ENV });
      expect(status.out.join('\n')).toMatch(/real Windows service/);
      const json = await ot(['service', 'status', '--json'], manager, {
        platform: 'win32',
        env: WIN_ENV,
      });
      expect(JSON.parse(json.out.join('\n'))).toMatchObject({ service: { backend: 'scm' } });
      const result = await ot(['service', 'uninstall'], manager, {
        platform: 'win32',
        env: WIN_ENV,
      });
      expect(result.code).toBe(0);
      expect((await pending()).map((line) => line.kind)).toEqual(['uninstalled']);
    });
  });
});
