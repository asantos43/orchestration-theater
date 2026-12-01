// SPDX-License-Identifier: MPL-2.0
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LaunchdServiceManager, launchAgentPath, renderLaunchdPlist } from './launchd.js';
import { createServiceManager } from './index.js';
import { daemonCommandOf, resolveServiceCommand, serviceIdOf } from './self-command.js';
import { FakeCommandRunner } from './service-fixture.js';
import { POSIX_SPEC, WINDOWS_SPEC } from './service-specs-fixture.js';
import {
  SystemdServiceManager,
  renderSystemdUnit,
  systemdConfigHome,
  systemdQuote,
  systemdUnitPath,
} from './systemd.js';
import type { ElevationRequest, ElevationResult, ServiceElevator } from './elevator-port.js';
import { ServiceElevationError } from './elevation-error.js';
import { shellQuote } from './elevator-port.js';
import { ServiceError, type ServiceSpec } from './types.js';
import {
  WindowsTaskServiceManager,
  encodeTaskXml,
  quoteWindowsArg,
  renderTaskXml,
  taskAction,
  taskAutostart,
  taskTrigger,
} from './windows-task.js';

const reference = (name: string): Promise<string> =>
  readFile(new URL(`./reference/${name}`, import.meta.url), 'utf8');

/** A temp HOME for every test: nothing here may write to the real one. */
let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'otheater-service-'));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe('the definitions, as pure functions, against the reference files', () => {
  it('the systemd unit', async () => {
    expect(renderSystemdUnit(POSIX_SPEC)).toBe(await reference('otheater-daemon.service'));
  });

  it('the systemd unit of the system (User=, Group=, multi-user.target)', async () => {
    const spec = { ...POSIX_SPEC, autostart: 'boot', scope: 'system' } as const;
    expect(renderSystemdUnit(spec, { user: 'tester', group: 'testers' })).toBe(
      await reference('otheater-daemon.system.service'),
    );
    // Without an account (or in the scope user) it is the unit of the user, whatever the autostart.
    expect(renderSystemdUnit({ ...spec, scope: 'user' })).toBe(
      await reference('otheater-daemon.service'),
    );
  });

  it('the systemd unit of the system loads the sealed vault password (P3a) [proposta]', async () => {
    const spec = {
      ...POSIX_SPEC,
      autostart: 'boot',
      scope: 'system',
      credential: {
        name: 'otheater-vault-password',
        path: '/data/ot dir/vault-password.cred',
      },
    } as const;
    expect(renderSystemdUnit(spec, { user: 'tester', group: 'testers' })).toBe(
      await reference('otheater-daemon.system-credential.service'),
    );
    // The unit of the user opens its own blob with no line: the credential is only for the system's.
    expect(renderSystemdUnit({ ...spec, scope: 'user' })).not.toContain('LoadCredentialEncrypted');
    expect(renderSystemdUnit(spec)).not.toContain('LoadCredentialEncrypted');
  });

  it('the launchd plist', async () => {
    expect(renderLaunchdPlist({ ...POSIX_SPEC, id: 'com.otheater.daemon' })).toBe(
      await reference('com.otheater.daemon.plist'),
    );
  });

  it('the Task Scheduler XML', async () => {
    expect(renderTaskXml(WINDOWS_SPEC)).toBe(await reference('otheater-daemon.task.xml'));
  });

  it('restart and autostart change the unit (on_failure, always, never; manual has no trigger)', () => {
    expect(renderSystemdUnit({ ...POSIX_SPEC, restart: 'always' })).toContain('Restart=always');
    expect(renderSystemdUnit({ ...POSIX_SPEC, restart: 'never' })).toContain('Restart=no');
    const plistAlways = renderLaunchdPlist({ ...POSIX_SPEC, restart: 'always' });
    expect(plistAlways).toMatch(/<key>KeepAlive<\/key>\s*<true\/>/);
    expect(renderLaunchdPlist({ ...POSIX_SPEC, restart: 'never' })).not.toContain('KeepAlive');
    const manual = renderLaunchdPlist({ ...POSIX_SPEC, autostart: 'manual' });
    expect(manual).toMatch(/<key>RunAtLoad<\/key>\s*<false\/>/);
    expect(manual).not.toContain('KeepAlive');
    expect(renderTaskXml({ ...WINDOWS_SPEC, autostart: 'manual' })).toMatch(
      /<LogonTrigger>\s*<Enabled>false<\/Enabled>/,
    );
    expect(renderTaskXml({ ...WINDOWS_SPEC, restart: 'never' })).not.toContain('RestartOnFailure');
  });

  it('the task shows a window only with service.console: visible', () => {
    expect(renderTaskXml(WINDOWS_SPEC)).toContain('<Command>conhost.exe</Command>');
    const visible = renderTaskXml({ ...WINDOWS_SPEC, console: 'visible' });
    expect(visible).toContain('<Command>C:\\Program Files\\nodejs\\node.exe</Command>');
    expect(visible).not.toContain('conhost');
  });

  it('escapes what XML and the command lines treat as special', () => {
    const spec = { ...POSIX_SPEC, dataDir: '/d/a&b<c>', path: '/p"q' };
    const plist = renderLaunchdPlist(spec);
    expect(plist).toContain('/d/a&amp;b&lt;c&gt;/logs/service.log');
    expect(plist).toContain('/p&quot;q');
    expect(systemdQuote('a b')).toBe('"a b"');
    expect(systemdQuote('50%')).toBe('"50%%"');
    expect(systemdQuote('say "hi"')).toBe('"say \\"hi\\""');
    expect(quoteWindowsArg('plain')).toBe('plain');
    expect(quoteWindowsArg('a b')).toBe('"a b"');
    expect(quoteWindowsArg('')).toBe('""');
    expect(quoteWindowsArg('a\\b c\\')).toBe('"a\\b c\\\\"');
    expect(quoteWindowsArg('say "hi"')).toBe('"say \\"hi\\""');
    expect(taskAction({ command: 'x.exe', args: ['a b'] }, 'visible')).toEqual({
      command: 'x.exe',
      args: '"a b"',
    });
  });

  it('the Windows XML is written as UTF-16 little endian with a byte order mark', () => {
    const bytes = encodeTaskXml('<a/>');
    expect([...bytes.subarray(0, 2)]).toEqual([0xff, 0xfe]);
    expect(bytes.subarray(2).toString('utf16le')).toBe('<a/>');
  });
});

describe('the command the service runs (one point, from resolveSelfCommand)', () => {
  it('is the checkout: Node and the entry of ot, then daemon with an explicit data folder', () => {
    const self = resolveServiceCommand({ node: '/n/node', entry: '/ot/dist/cli.js' });
    expect(self).toEqual({ command: '/n/node', args: ['/ot/dist/cli.js'] });
    expect(daemonCommandOf(self ?? { command: '', args: [] }, '/d')).toEqual({
      command: '/n/node',
      args: ['/ot/dist/cli.js', 'daemon', '--data-dir', '/d', '--non-interactive'],
    });
    expect(resolveServiceCommand(undefined)).toBeUndefined();
    // The single executable (P1): `otLauncherOf()` gives the executable with no entry script.
    expect(resolveServiceCommand({ node: '/opt/ot/otheater' })).toEqual({
      command: '/opt/ot/otheater',
      args: [],
    });
  });

  it('has the ids of the plan: reverse DNS on macOS, a plain name elsewhere', () => {
    expect(serviceIdOf('darwin')).toBe('com.otheater.daemon');
    expect(serviceIdOf('linux')).toBe('otheater-daemon');
    expect(serviceIdOf('win32')).toBe('otheater-daemon');
  });

  it('picks the adapter by platform', () => {
    const base = { env: {}, homedir: home, run: new FakeCommandRunner().run, tmpDir: home };
    expect(createServiceManager({ ...base, platform: 'linux' })?.kind).toBe('systemd');
    expect(createServiceManager({ ...base, platform: 'darwin', uid: 501 })?.kind).toBe('launchd');
    expect(createServiceManager({ ...base, platform: 'win32' })?.kind).toBe('task');
    expect(createServiceManager({ ...base, platform: 'freebsd' })).toBeUndefined();
  });
});

describe('systemd --user: the calls it makes, in order, with a fake runner and a temp HOME', () => {
  const make = (run: FakeCommandRunner): SystemdServiceManager =>
    new SystemdServiceManager({
      id: 'otheater-daemon',
      configHome: systemdConfigHome({}, home),
      run: run.run,
      systemUnitDir: join(home, 'etc-systemd-system'),
      user: 'tester',
      group: 'testers',
    });

  it('install writes the unit under ~/.config/systemd/user, reloads, then enables', async () => {
    const run = new FakeCommandRunner();
    const result = await make(run).install(POSIX_SPEC);
    const file = systemdUnitPath(join(home, '.config'), 'otheater-daemon');
    expect(result.location).toBe(file);
    expect(await readFile(file, 'utf8')).toBe(await reference('otheater-daemon.service'));
    expect(run.lines).toEqual([
      'systemctl --user daemon-reload',
      'systemctl --user enable otheater-daemon.service',
    ]);
  });

  it('install leaves the same unit alone (no daemon-reload) and rewrites a different one', async () => {
    const run = new FakeCommandRunner();
    const manager = make(run);
    await manager.install(POSIX_SPEC);
    run.calls.length = 0;
    expect((await manager.install(POSIX_SPEC)).notes).toEqual(['unchanged']);
    expect(run.lines).toEqual(['systemctl --user enable otheater-daemon.service']);
    run.calls.length = 0;
    const older = { ...POSIX_SPEC, command: { command: '/opt/node/bin/node', args: ['daemon'] } };
    await manager.install(older);
    expect(run.lines[0]).toBe('systemctl --user daemon-reload');
    const file = systemdUnitPath(join(home, '.config'), 'otheater-daemon');
    expect(await readFile(file, 'utf8')).toContain('ExecStart=/opt/node/bin/node daemon\n');
  });

  it('install with autostart: manual disables the trigger instead', async () => {
    const run = new FakeCommandRunner();
    await make(run).install({ ...POSIX_SPEC, autostart: 'manual' });
    expect(run.lines.at(-1)).toBe('systemctl --user disable otheater-daemon.service');
  });

  it('install fails with unavailable when there is no user bus, and with command_failed otherwise', async () => {
    const noBus = new FakeCommandRunner().on('daemon-reload', {
      code: 1,
      stderr: 'Failed to connect to bus: No medium found',
    });
    await expect(make(noBus).install(POSIX_SPEC)).rejects.toMatchObject({ code: 'unavailable' });
    const broken = new FakeCommandRunner().on('enable', { code: 1, stderr: 'boom' });
    await expect(make(broken).install(POSIX_SPEC)).rejects.toMatchObject({
      code: 'command_failed',
      detail: 'boom',
    });
  });

  it('uninstall stops, disables, removes the file, then reloads; the second one is a no-op', async () => {
    const run = new FakeCommandRunner();
    const manager = make(run);
    await manager.install(POSIX_SPEC);
    run.calls.length = 0;
    await manager.uninstall();
    expect(run.lines).toEqual([
      'systemctl --user stop otheater-daemon.service',
      'systemctl --user disable otheater-daemon.service',
      'systemctl --user daemon-reload',
    ]);
    await expect(stat(systemdUnitPath(join(home, '.config'), 'otheater-daemon'))).rejects.toThrow();
    run.calls.length = 0;
    await manager.uninstall();
    expect(run.lines).toEqual([]);
  });

  it('status reads is-enabled and is-active; no bus is a note, not an error', async () => {
    const run = new FakeCommandRunner()
      .on('is-enabled', { stdout: 'enabled\n' })
      .on('is-active', { stdout: 'active\n' });
    const manager = make(run);
    expect(await manager.status()).toMatchObject({ installed: false });
    await manager.install(POSIX_SPEC);
    expect(await manager.status()).toMatchObject({ installed: true, enabled: true, active: true });
    const noBus = new FakeCommandRunner().on('is-', {
      code: 1,
      stderr: 'Failed to connect to bus',
    });
    expect(await make(noBus).status()).toMatchObject({ installed: true, note: 'no_session' });
  });

  it('start and stop need the unit', async () => {
    const run = new FakeCommandRunner();
    const manager = make(run);
    await expect(manager.start()).rejects.toMatchObject({ code: 'not_installed' });
    await expect(manager.stop()).rejects.toBeInstanceOf(ServiceError);
    await manager.install(POSIX_SPEC);
    run.calls.length = 0;
    await manager.start();
    await manager.stop();
    expect(run.lines).toEqual([
      'systemctl --user start otheater-daemon.service',
      'systemctl --user stop otheater-daemon.service',
    ]);
  });

  it('XDG_CONFIG_HOME wins when it is absolute', () => {
    expect(systemdConfigHome({ XDG_CONFIG_HOME: '/x/cfg' }, home)).toBe('/x/cfg');
    expect(systemdConfigHome({ XDG_CONFIG_HOME: 'relative' }, home)).toBe(join(home, '.config'));
  });
});

/** An elevator that records what it was asked and answers as told (never runs anything). */
function fakeLinuxElevator(
  answer: (request: ElevationRequest) => ElevationResult = () => ({
    kind: 'done',
    method: 'pkexec',
  }),
): ServiceElevator & { readonly requests: ElevationRequest[] } {
  const requests: ElevationRequest[] = [];
  return {
    platform: 'linux',
    method: 'pkexec',
    requests,
    request: (request) => {
      requests.push(request);
      return Promise.resolve(answer(request));
    },
  };
}

const LINUX_PRINTED: ElevationResult = { kind: 'printed', line: 'sudo sh -c ...', exitCode: 11 };
const LINUX_DENIED: ElevationResult = {
  kind: 'failed',
  reason: 'denied',
  method: 'pkexec',
  detail: undefined,
  exitCode: 12,
};

describe('systemd with autostart: boot (Phase 10b, P2a): linger and the unit of the system', () => {
  const unitFile = (): string => systemdUnitPath(join(home, '.config'), 'otheater-daemon');
  const mark = (): string => join(home, '.config', 'otheater', 'otheater-daemon.linger');
  const systemFile = (): string => join(home, 'etc-systemd-system', 'otheater-daemon.service');
  const staged = (): string => join(home, 'data', 'service', 'otheater-daemon.service.staged');
  const make = (run: FakeCommandRunner): SystemdServiceManager =>
    new SystemdServiceManager({
      id: 'otheater-daemon',
      configHome: systemdConfigHome({}, home),
      run: run.run,
      systemUnitDir: join(home, 'etc-systemd-system'),
      user: 'tester',
      group: 'testers',
    });
  const boot = (over: Partial<typeof POSIX_SPEC> = {}): typeof POSIX_SPEC => ({
    ...POSIX_SPEC,
    dataDir: join(home, 'data'),
    autostart: 'boot',
    scope: 'user',
    ...over,
  });
  const lingerOff = (): FakeCommandRunner =>
    new FakeCommandRunner().on('show-user', { stdout: 'Linger=no\n' });

  it('user_linger: enable-linger as the user first, then the same unit of the user (default.target)', async () => {
    const run = lingerOff();
    const result = await make(run).install(boot());
    expect(run.lines).toEqual([
      'loginctl show-user tester --property=Linger',
      'loginctl enable-linger tester',
      'systemctl --user daemon-reload',
      'systemctl --user enable otheater-daemon.service',
    ]);
    expect(result.notes).toEqual(['linger_enabled']);
    const text = await readFile(unitFile(), 'utf8');
    expect(text).toContain('WantedBy=default.target');
    expect(text).not.toContain('User=');
    await expect(stat(mark())).resolves.toBeTruthy();
  });

  it('user_linger: with linger already on the install does nothing about it and leaves no mark', async () => {
    const run = new FakeCommandRunner().on('show-user', { stdout: 'Linger=yes\n' });
    const result = await make(run).install(boot());
    expect(run.lines).not.toContain('loginctl enable-linger tester');
    expect(result.notes).toEqual([]);
    await expect(stat(mark())).rejects.toThrow();
  });

  it('user_linger: polkit says no, so the elevator turns it on (purpose linger)', async () => {
    const run = lingerOff().on('enable-linger', { code: 1, stderr: 'Access denied' });
    const elevator = fakeLinuxElevator();
    const result = await make(run).install(boot(), { elevator });
    expect(elevator.requests).toEqual([
      { command: 'loginctl', args: ['enable-linger', 'tester'], purpose: 'linger' },
    ]);
    expect(result.notes).toEqual(['needs_administrator', 'linger_enabled']);
    await expect(stat(mark())).resolves.toBeTruthy();
  });

  it('user_linger: polkit says no and there is no elevator: command_failed, nothing written', async () => {
    const run = lingerOff().on('enable-linger', { code: 1, stderr: 'Access denied' });
    await expect(make(run).install(boot())).rejects.toMatchObject({
      code: 'command_failed',
      detail: 'Access denied',
    });
    await expect(stat(unitFile())).rejects.toThrow();
    await expect(stat(mark())).rejects.toThrow();
  });

  it('user_linger: print mode and a refused request end as ServiceElevationError, with no unit written', async () => {
    const run = lingerOff().on('enable-linger', { code: 1 });
    await expect(
      make(run).install(boot(), { elevator: fakeLinuxElevator(() => LINUX_PRINTED) }),
    ).rejects.toBeInstanceOf(ServiceElevationError);
    await expect(
      make(run).install(boot(), { elevator: fakeLinuxElevator(() => LINUX_DENIED) }),
    ).rejects.toMatchObject({ outcome: { kind: 'failed', reason: 'denied' } });
    await expect(stat(unitFile())).rejects.toThrow();
  });

  it('user_linger: the uninstall turns linger off only when the install turned it on', async () => {
    // The install turned it on: the uninstall undoes it and removes the mark.
    const own = lingerOff();
    const manager = make(own);
    await manager.install(boot());
    own.calls.length = 0;
    await manager.uninstall();
    expect(own.lines).toEqual([
      'systemctl --user stop otheater-daemon.service',
      'systemctl --user disable otheater-daemon.service',
      'systemctl --user daemon-reload',
      'loginctl disable-linger tester',
    ]);
    await expect(stat(mark())).rejects.toThrow();
    await expect(stat(unitFile())).rejects.toThrow();

    // The person had turned it on before: no mark, no disable-linger.
    const theirs = new FakeCommandRunner().on('show-user', { stdout: 'Linger=yes\n' });
    const other = make(theirs);
    await other.install(boot());
    theirs.calls.length = 0;
    await other.uninstall();
    expect(theirs.lines.some((line) => line.includes('disable-linger'))).toBe(false);
  });

  it('user_linger: disable-linger denied goes through the elevator, and the mark stays if that fails', async () => {
    await make(lingerOff()).install(boot());
    const failing = make(new FakeCommandRunner().on('disable-linger', { code: 1, stderr: 'no' }));
    const elevator = fakeLinuxElevator();
    await failing.uninstall({ elevator });
    expect(elevator.requests).toEqual([
      { command: 'loginctl', args: ['disable-linger', 'tester'], purpose: 'linger' },
    ]);
    await expect(stat(mark())).rejects.toThrow();

    // Mark present and the elevator says no: the mark stays for the next uninstall.
    await mkdir(join(home, '.config', 'otheater'), { recursive: true });
    await writeFile(mark(), 'x\n');
    await expect(
      failing.uninstall({ elevator: fakeLinuxElevator(() => LINUX_DENIED) }),
    ).rejects.toBeInstanceOf(ServiceElevationError);
    await expect(stat(mark())).resolves.toBeTruthy();
  });

  it('system: the unit with User= and Group= is staged, then put in place and enabled in one request', async () => {
    const run = new FakeCommandRunner().on('is-enabled', { code: 1, stdout: 'disabled\n' });
    const elevator = fakeLinuxElevator();
    const result = await make(run).install(boot({ scope: 'system' }), { elevator });
    expect(result).toEqual({ location: systemFile(), notes: ['needs_administrator'] });
    expect(elevator.requests).toHaveLength(1);
    const request = elevator.requests[0];
    expect(request?.command).toBe('sh');
    expect(request?.purpose).toBe('service_install');
    expect(request?.args).toEqual([
      '-c',
      `install -m 0644 -o root -g root ${shellQuote(staged())} ${shellQuote(systemFile())} && ` +
        'systemctl daemon-reload && systemctl enable --now otheater-daemon.service',
    ]);
    // The staged file is removed after a request that ran (the script put the unit in place).
    await expect(stat(staged())).rejects.toThrow();
    // Nothing on the side of the user: no linger, no user unit.
    expect(run.lines.some((line) => line.includes('linger'))).toBe(false);
    await expect(stat(unitFile())).rejects.toThrow();
  });

  it('system: the staged file holds the unit; it stays when the command is only printed and goes when refused', async () => {
    const run = new FakeCommandRunner().on('is-enabled', { code: 1, stdout: 'disabled\n' });
    const spec = boot({ scope: 'system' });
    await expect(
      make(run).install(spec, { elevator: fakeLinuxElevator(() => LINUX_PRINTED) }),
    ).rejects.toBeInstanceOf(ServiceElevationError);
    const text = await readFile(staged(), 'utf8');
    expect(text).toBe(renderSystemdUnit(spec, { user: 'tester', group: 'testers' }));
    expect(text).toContain('User=tester\nGroup=testers\n');
    expect(text).toContain('WantedBy=multi-user.target');
    await expect(
      make(run).install(spec, { elevator: fakeLinuxElevator(() => LINUX_DENIED) }),
    ).rejects.toBeInstanceOf(ServiceElevationError);
    await expect(stat(staged())).rejects.toThrow();
  });

  it('system: without an elevator it is command_failed; the same enabled unit is left alone', async () => {
    const spec = boot({ scope: 'system' });
    const run = new FakeCommandRunner().on('is-enabled', { code: 1, stdout: 'disabled\n' });
    await expect(make(run).install(spec)).rejects.toMatchObject({ code: 'command_failed' });
    await expect(stat(staged())).rejects.toThrow();
    // The unit is already there and enabled: no request at all.
    await mkdir(join(home, 'etc-systemd-system'), { recursive: true });
    await writeFile(systemFile(), renderSystemdUnit(spec, { user: 'tester', group: 'testers' }));
    const enabled = new FakeCommandRunner().on('is-enabled', { stdout: 'enabled\n' });
    const elevator = fakeLinuxElevator();
    const result = await make(enabled).install(spec, { elevator });
    expect(result.notes).toEqual(['unchanged']);
    expect(elevator.requests).toEqual([]);
  });

  it('system: the group is asked with id -gn when it is not given', async () => {
    const run = new FakeCommandRunner().on('id -gn', { stdout: 'staff\n' });
    const manager = new SystemdServiceManager({
      id: 'otheater-daemon',
      configHome: systemdConfigHome({}, home),
      run: run.run,
      systemUnitDir: join(home, 'etc-systemd-system'),
      user: 'tester',
    });
    await expect(
      manager.install(boot({ scope: 'system' }), {
        elevator: fakeLinuxElevator(() => LINUX_PRINTED),
      }),
    ).rejects.toBeInstanceOf(ServiceElevationError);
    expect(await readFile(staged(), 'utf8')).toContain('Group=staff\n');
  });

  it('system: status, start, stop and uninstall know the unit of the system', async () => {
    await mkdir(join(home, 'etc-systemd-system'), { recursive: true });
    await writeFile(systemFile(), 'x\n');
    const run = new FakeCommandRunner()
      .on('is-enabled', { stdout: 'enabled\n' })
      .on('is-active', { stdout: 'active\n' });
    const manager = make(run);
    expect(await manager.status()).toEqual({
      installed: true,
      location: systemFile(),
      scope: 'system',
      enabled: true,
      active: true,
    });
    // No --user in the reads of the system.
    expect(run.lines).toEqual([
      'systemctl is-enabled otheater-daemon.service',
      'systemctl is-active otheater-daemon.service',
    ]);

    // start: as the user first; polkit says no, so the elevator.
    const denied = new FakeCommandRunner().on('systemctl start', { code: 1, stderr: 'denied' });
    const elevator = fakeLinuxElevator();
    await make(denied).start({ elevator });
    expect(denied.lines).toEqual(['systemctl start otheater-daemon.service']);
    expect(elevator.requests).toEqual([
      {
        command: 'systemctl',
        args: ['start', 'otheater-daemon.service'],
        purpose: 'service_start',
      },
    ]);
    // stop: allowed to the user, no request.
    await make(new FakeCommandRunner()).stop({ elevator });
    expect(elevator.requests).toHaveLength(1);

    // uninstall: one elevated script, which removes the file as the administrator.
    await manager.uninstall({ elevator });
    expect(elevator.requests[1]).toEqual({
      command: 'sh',
      args: [
        '-c',
        `systemctl disable --now otheater-daemon.service; rm -f ${shellQuote(systemFile())}; systemctl daemon-reload`,
      ],
      purpose: 'service_uninstall',
    });
  });

  it('status of the unit of the user tells the scope, whether linger is on and whether the install did it', async () => {
    const run = new FakeCommandRunner()
      .on('is-enabled', { stdout: 'enabled\n' })
      .on('is-active', { stdout: 'active\n' })
      .on('show-user', { stdout: 'Linger=no\n' });
    const manager = make(run);
    await manager.install(boot());
    expect(await manager.status()).toMatchObject({
      installed: true,
      scope: 'user',
      enabled: true,
      active: true,
      linger: false,
      lingerByInstall: true,
    });
    const on = new FakeCommandRunner()
      .on('is-enabled', { stdout: 'enabled\n' })
      .on('show-user', { stdout: 'Linger=yes\n' });
    expect(await make(on).status()).toMatchObject({ linger: true, lingerByInstall: true });
  });
});

describe('launchd: the calls it makes, in order, with a fake runner and a temp HOME', () => {
  const ID = 'com.otheater.daemon';
  const make = (run: FakeCommandRunner): LaunchdServiceManager =>
    new LaunchdServiceManager({ id: ID, home, uid: 501, run: run.run });
  const spec = (over: Partial<typeof POSIX_SPEC> = {}): typeof POSIX_SPEC => ({
    ...POSIX_SPEC,
    dataDir: join(home, 'data'),
    ...over,
  });

  it('install writes the plist in ~/Library/LaunchAgents, takes the old job out, then bootstraps', async () => {
    const run = new FakeCommandRunner();
    const result = await make(run).install(spec());
    expect(result.location).toBe(launchAgentPath(home, ID));
    expect(await readFile(result.location, 'utf8')).toContain(
      '<string>com.otheater.daemon</string>',
    );
    expect(run.lines).toEqual([
      'launchctl bootout gui/501/com.otheater.daemon',
      `launchctl bootstrap gui/501 ${result.location}`,
    ]);
  });

  it('install leaves the same plist and a loaded job alone (no bootout: the daemon keeps running)', async () => {
    const run = new FakeCommandRunner();
    const manager = make(run);
    await manager.install(spec());
    run.calls.length = 0;
    expect((await manager.install(spec())).notes).toEqual(['unchanged']);
    expect(run.lines).toEqual(['launchctl print gui/501/com.otheater.daemon']);
    // The same plist with the job not loaded (booted out by hand): it is loaded again.
    const notLoaded = new FakeCommandRunner().on('print', { code: 113 });
    const again = await make(notLoaded).install(spec());
    expect(notLoaded.lines).toEqual([
      'launchctl print gui/501/com.otheater.daemon',
      `launchctl bootstrap gui/501 ${again.location}`,
    ]);
  });

  it('install with manual autostart writes the plist and loads nothing; it says there is no restart rule', async () => {
    const run = new FakeCommandRunner();
    const result = await make(run).install(spec({ autostart: 'manual' }));
    expect(run.lines).toEqual(['launchctl bootout gui/501/com.otheater.daemon']);
    expect(result.notes).toEqual(['no_restart_when_manual']);
  });

  it('a bootstrap without a graphical session is unavailable', async () => {
    const run = new FakeCommandRunner().on('bootstrap', { code: -1, spawnFailed: true });
    await expect(make(run).install(spec())).rejects.toMatchObject({
      code: 'unavailable',
    });
  });

  it('start loads the job when it is not loaded, then kickstarts; stop boots it out', async () => {
    const run = new FakeCommandRunner().on('print', { code: 113 });
    const manager = make(run);
    await expect(manager.start()).rejects.toMatchObject({ code: 'not_installed' });
    await manager.install(spec());
    run.calls.length = 0;
    await manager.start();
    expect(run.lines).toEqual([
      'launchctl print gui/501/com.otheater.daemon',
      `launchctl bootstrap gui/501 ${launchAgentPath(home, ID)}`,
      'launchctl kickstart gui/501/com.otheater.daemon',
    ]);
    const loaded = new FakeCommandRunner().on('print', { stdout: 'state = running\n' });
    const second = make(loaded);
    expect(await second.status()).toMatchObject({ installed: true, enabled: true, active: true });
    await second.stop();
    expect(loaded.lines.at(-1)).toBe('launchctl bootout gui/501/com.otheater.daemon');
  });

  it('uninstall boots the job out and removes the plist', async () => {
    const run = new FakeCommandRunner();
    const manager = make(run);
    await manager.install(spec());
    await manager.uninstall();
    await expect(stat(launchAgentPath(home, ID))).rejects.toThrow();
    expect(run.lines.at(-1)).toBe('launchctl bootout gui/501/com.otheater.daemon');
    expect(await manager.status()).toMatchObject({ installed: false });
  });
});

describe('the Windows task: the calls it makes, in order, with a fake runner', () => {
  const make = (run: FakeCommandRunner): WindowsTaskServiceManager =>
    new WindowsTaskServiceManager({ id: 'otheater-daemon', run: run.run, tmpDir: home });

  it('install creates the task from an XML file and removes the file', async () => {
    const run = new FakeCommandRunner();
    const seen: Buffer[] = [];
    const spying: FakeCommandRunner['run'] = async (command, args) => {
      const xml = args[args.indexOf('/XML') + 1];
      if (xml !== undefined) seen.push(await readFile(xml));
      return await run.run(command, args);
    };
    const manager = new WindowsTaskServiceManager({
      id: 'otheater-daemon',
      run: spying,
      tmpDir: join(home, 'tmp'),
    });
    const result = await manager.install({ ...WINDOWS_SPEC, restart: 'always' });
    expect(result).toEqual({
      location: 'otheater-daemon',
      notes: ['restart_always_is_on_failure'],
    });
    expect(run.calls).toHaveLength(2);
    expect(run.lines[0]).toBe('schtasks.exe /Query /TN otheater-daemon /XML');
    expect(run.calls[1]?.command).toBe('schtasks.exe');
    expect(run.calls[1]?.args.slice(0, 4)).toEqual(['/Create', '/TN', 'otheater-daemon', '/XML']);
    expect(run.calls[1]?.args.at(-1)).toBe('/F');
    expect([...(seen[0] ?? Buffer.alloc(0)).subarray(0, 2)]).toEqual([0xff, 0xfe]);
    await expect(stat(run.calls[1]?.args[4] ?? '')).rejects.toThrow();
  });

  it('install leaves a task with the same fingerprint alone, and rewrites an older one', async () => {
    const mark = /\[def:[0-9a-f]{16}\]/.exec(renderTaskXml(WINDOWS_SPEC))?.[0] ?? '';
    expect(mark).not.toBe('');
    // Windows prints the XML its own way (normalized): only the mark in the description is read.
    const same = new FakeCommandRunner().on('/XML', {
      stdout: `<Task><RegistrationInfo><Description>OTheater daemon ${mark}</Description></RegistrationInfo></Task>`,
    });
    expect(await make(same).install(WINDOWS_SPEC)).toEqual({
      location: 'otheater-daemon',
      notes: ['unchanged'],
    });
    expect(same.lines).toEqual(['schtasks.exe /Query /TN otheater-daemon /XML']);
    // The task of a version before the fix: no mark, and the daemon command had no --non-interactive.
    const older = new FakeCommandRunner().on('/XML', {
      stdout: '<Task><Description>OTheater daemon (Orchestration Theater)</Description></Task>',
    });
    expect((await make(older).install(WINDOWS_SPEC)).notes).toEqual([]);
    expect(older.lines.at(-1)).toMatch(
      /^schtasks\.exe \/Create \/TN otheater-daemon \/XML .* \/F$/,
    );
    // A different definition (another command) has another fingerprint.
    const other = renderTaskXml({
      ...WINDOWS_SPEC,
      command: { command: 'C:\\ot\\ot.exe', args: ['daemon'] },
    });
    expect(other).not.toContain(mark);
  });

  it('uninstall ends and deletes the task, and does nothing when there is none', async () => {
    const run = new FakeCommandRunner();
    await make(run).uninstall();
    expect(run.lines).toEqual([
      'schtasks.exe /Query /TN otheater-daemon',
      'schtasks.exe /End /TN otheater-daemon',
      'schtasks.exe /Delete /TN otheater-daemon /F',
    ]);
    const none = new FakeCommandRunner().on('/Query', { code: 1 });
    await make(none).uninstall();
    expect(none.lines).toEqual(['schtasks.exe /Query /TN otheater-daemon']);
  });

  it('status reads "starts at logon" from the XML of the task, and leaves "running" to the command', async () => {
    const atLogon = new FakeCommandRunner().on('/XML', { stdout: renderTaskXml(WINDOWS_SPEC) });
    expect(await make(atLogon).status()).toEqual({
      installed: true,
      location: 'otheater-daemon',
      enabled: true,
    });
    expect(atLogon.lines).toEqual(['schtasks.exe /Query /TN otheater-daemon /XML']);
    const manual = renderTaskXml({ ...WINDOWS_SPEC, autostart: 'manual' });
    const byHand = new FakeCommandRunner().on('/XML', { stdout: manual });
    expect(await make(byHand).status()).toMatchObject({ installed: true, enabled: false });
    const none = new FakeCommandRunner().on('/Query', { code: 1 });
    expect(await make(none).status()).toMatchObject({ installed: false });
    expect((await make(none).status()).enabled).toBeUndefined();
  });

  it('taskAutostart and taskTrigger: the task and its trigger (logon or boot) must both be enabled', () => {
    // Windows prints the XML its own way: other spacing, a self-closing trigger, no <Enabled>.
    const task = (triggers: string, settings: string): string =>
      `<?xml version="1.0" encoding="UTF-16"?>\r\n<Task version="1.4"><Triggers>${triggers}</Triggers><Settings>${settings}</Settings></Task>`;
    expect(taskAutostart(task('<LogonTrigger />', ''))).toBe(true);
    expect(taskAutostart(task('<LogonTrigger><UserId>D\\u</UserId></LogonTrigger>', ''))).toBe(
      true,
    );
    expect(taskAutostart(task('<LogonTrigger><Enabled>false</Enabled></LogonTrigger>', ''))).toBe(
      false,
    );
    expect(taskAutostart(task('<LogonTrigger />', '<Enabled>false</Enabled>'))).toBe(false);
    expect(taskAutostart(task('<BootTrigger />', ''))).toBe(true);
    expect(taskAutostart(task('<BootTrigger><Enabled>true</Enabled></BootTrigger>', ''))).toBe(
      true,
    );
    expect(taskAutostart(task('<BootTrigger><Enabled>false</Enabled></BootTrigger>', ''))).toBe(
      false,
    );
    expect(taskAutostart(task('<BootTrigger />', '<Enabled>false</Enabled>'))).toBe(false);
    expect(taskAutostart(task('', ''))).toBe(false);
    expect(taskAutostart('ERROR: The system cannot find the file specified.')).toBeUndefined();
    expect(taskTrigger(task('<LogonTrigger />', ''))).toBe('logon');
    expect(taskTrigger(task('<BootTrigger />', ''))).toBe('boot');
    expect(taskTrigger(task('<BootTrigger><Enabled>false</Enabled></BootTrigger>', ''))).toBe(
      undefined,
    );
    expect(taskTrigger('not a task')).toBeNull();
  });

  it('start runs the task, stop ends it; both need the task', async () => {
    const none = new FakeCommandRunner().on('/Query', { code: 1 });
    await expect(make(none).start()).rejects.toMatchObject({ code: 'not_installed' });
    const run = new FakeCommandRunner();
    const manager = make(run);
    await manager.start();
    await manager.stop();
    expect(run.lines.filter((line) => !line.includes('/Query'))).toEqual([
      'schtasks.exe /Run /TN otheater-daemon',
      'schtasks.exe /End /TN otheater-daemon',
    ]);
  });

  it('schtasks that cannot start is unavailable', async () => {
    const run = new FakeCommandRunner().on('/Create', { code: -1, spawnFailed: true });
    await expect(make(run).install(WINDOWS_SPEC)).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('status reads "starts by itself" from the BootTrigger of the boot task', async () => {
    const boot = new FakeCommandRunner().on('/XML', { stdout: renderTaskXml(BOOT_SPEC) });
    expect(await make(boot).status()).toEqual({
      installed: true,
      location: 'otheater-daemon',
      enabled: true,
    });
  });
});

const BOOT_SPEC: ServiceSpec = { ...WINDOWS_SPEC, autostart: 'boot', logon: 's4u' };
const PASSWORD_SPEC: ServiceSpec = { ...BOOT_SPEC, logon: 'password' };

describe('the boot task of Windows (Phase 10b, P2b): the XML', () => {
  const between = (xml: string, tag: string): string =>
    new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1] ?? '';

  it.each([
    ['logon', 's4u', 'InteractiveToken', 'LogonTrigger'],
    ['logon', 'password', 'InteractiveToken', 'LogonTrigger'],
    ['boot', 's4u', 'S4U', 'BootTrigger'],
    ['boot', 'password', 'Password', 'BootTrigger'],
  ] as const)(
    'autostart %s with windows_logon %s: LogonType %s, trigger %s, no password',
    (autostart, logon, logonType, trigger) => {
      const xml = renderTaskXml({ ...WINDOWS_SPEC, autostart, logon });
      expect(between(xml, 'Principal')).toContain(`<LogonType>${logonType}</LogonType>`);
      expect(between(xml, 'Principal')).toContain('<RunLevel>LeastPrivilege</RunLevel>');
      expect(between(xml, 'Triggers')).toContain(`<${trigger}>`);
      expect(xml).not.toContain(autostart === 'boot' ? '<LogonTrigger>' : '<BootTrigger>');
      // The XML has no element that could hold a password.
      expect(xml).not.toMatch(/<Password\b/);
      expect(xml).not.toMatch(/<RunLevel>HighestAvailable/);
    },
  );

  it('the boot trigger has no UserId (it is not a logon), and the principal names the user', () => {
    const xml = renderTaskXml(BOOT_SPEC);
    expect(between(xml, 'Triggers')).not.toContain('UserId');
    expect(between(xml, 'Triggers')).toContain('<Enabled>true</Enabled>');
    expect(between(xml, 'Principal')).toContain('<UserId>PC\\tester</UserId>');
  });

  it('S4U and Password give two definitions (two fingerprints); the logon XML stays the reference', async () => {
    const mark = (xml: string): string => /\[def:[0-9a-f]{16}\]/.exec(xml)?.[0] ?? '';
    expect(mark(renderTaskXml(BOOT_SPEC))).not.toBe(mark(renderTaskXml(PASSWORD_SPEC)));
    expect(mark(renderTaskXml(BOOT_SPEC))).not.toBe(mark(renderTaskXml(WINDOWS_SPEC)));
    // `windows_logon` is read only with `autostart: boot`.
    expect(renderTaskXml({ ...WINDOWS_SPEC, logon: 'password' })).toBe(
      await reference('otheater-daemon.task.xml'),
    );
  });
});

/** An elevator that answers what the test says and keeps what it was asked. */
function fakeElevator(result: ElevationResult): ServiceElevator & { requests: ElevationRequest[] } {
  const requests: ElevationRequest[] = [];
  return {
    platform: 'windows',
    method: 'uac',
    requests,
    request: (request) => {
      requests.push(request);
      return Promise.resolve(result);
    },
  };
}

const DONE: ElevationResult = { kind: 'done', method: 'uac' };
const DENIED: ElevationResult = {
  kind: 'failed',
  reason: 'denied',
  method: 'uac',
  detail: undefined,
  exitCode: 12,
};

describe('the boot task of Windows (Phase 10b, P2b): the calls, with a fake runner and a fake elevator', () => {
  const make = (run: FakeCommandRunner): WindowsTaskServiceManager =>
    new WindowsTaskServiceManager({ id: 'otheater-daemon', run: run.run, tmpDir: home });

  it('install of the S4U boot task asks the elevator for the /Create and checks the task is there', async () => {
    const run = new FakeCommandRunner();
    const elevator = fakeElevator(DONE);
    const result = await make(run).install(BOOT_SPEC, { elevator });
    expect(result).toEqual({ location: 'otheater-daemon', notes: ['needs_administrator'] });
    // Only the reads ran as the user; the /Create went to the elevator.
    expect(run.lines).toEqual([
      'schtasks.exe /Query /TN otheater-daemon /XML',
      'schtasks.exe /Query /TN otheater-daemon',
    ]);
    expect(elevator.requests).toHaveLength(1);
    const request = elevator.requests[0];
    expect(request?.command).toBe('schtasks.exe');
    expect(request?.purpose).toBe('service_install');
    expect(request?.args.slice(0, 4)).toEqual(['/Create', '/TN', 'otheater-daemon', '/XML']);
    expect(request?.args.at(-1)).toBe('/F');
    expect(request?.args).not.toContain('/RP');
    expect(request?.args).not.toContain('/RU');
    // The file was removed after.
    await expect(stat(request?.args[4] ?? '')).rejects.toThrow();
  });

  it('install of the password boot task adds /RU and /RP *, and the password is nowhere', async () => {
    const run = new FakeCommandRunner();
    const inner = fakeElevator(DONE);
    const seen: string[] = [];
    const elevator: ServiceElevator = {
      platform: 'windows',
      method: 'uac',
      request: async (request) => {
        const file = request.args[request.args.indexOf('/XML') + 1] ?? '';
        seen.push((await readFile(file)).toString('utf16le'));
        return await inner.request(request);
      },
    };
    await make(run).install(PASSWORD_SPEC, { elevator });
    const args = inner.requests[0]?.args ?? [];
    expect(args.slice(-5)).toEqual(['/RU', 'PC\\tester', '/RP', '*', '/F']);
    expect(seen[0]).toContain('<LogonType>Password</LogonType>');
    expect(seen[0]).not.toMatch(/<Password\b/);
  });

  it('install without an elevator runs the /Create as it is (a runner that is the administrator)', async () => {
    const run = new FakeCommandRunner();
    const result = await make(run).install(BOOT_SPEC);
    expect(result.notes).toEqual([]);
    expect(run.calls[1]?.args.slice(0, 4)).toEqual(['/Create', '/TN', 'otheater-daemon', '/XML']);
  });

  it('a logon install never asks for the administrator', async () => {
    const run = new FakeCommandRunner();
    const elevator = fakeElevator(DONE);
    await make(run).install(WINDOWS_SPEC, { elevator });
    expect(elevator.requests).toEqual([]);
    expect(run.calls[1]?.args[0]).toBe('/Create');
  });

  it('replacing a boot task by a logon one asks for the administrator too', async () => {
    const run = new FakeCommandRunner().on('/XML', { stdout: renderTaskXml(BOOT_SPEC) });
    const elevator = fakeElevator(DONE);
    const result = await make(run).install(WINDOWS_SPEC, { elevator });
    expect(result.notes).toEqual(['needs_administrator']);
    expect(elevator.requests).toHaveLength(1);
  });

  it('the same boot definition is left alone, with no request', async () => {
    const mark = /\[def:[0-9a-f]{16}\]/.exec(renderTaskXml(BOOT_SPEC))?.[0] ?? '';
    const run = new FakeCommandRunner().on('/XML', {
      stdout: `<Task><RegistrationInfo><Description>x ${mark}</Description></RegistrationInfo></Task>`,
    });
    const elevator = fakeElevator(DONE);
    expect(await make(run).install(BOOT_SPEC, { elevator })).toMatchObject({
      notes: ['unchanged'],
    });
    expect(elevator.requests).toEqual([]);
  });

  it('install without the user is refused for the boot task, before anything runs', async () => {
    const run = new FakeCommandRunner();
    await expect(
      make(run).install({ ...BOOT_SPEC, userId: undefined }, { elevator: fakeElevator(DONE) }),
    ).rejects.toMatchObject({ code: 'command_failed' });
    expect(run.calls).toEqual([]);
  });

  it('elevation denied: the install ends with the outcome and removes the XML', async () => {
    const run = new FakeCommandRunner();
    const elevator = fakeElevator(DENIED);
    const error = await make(run)
      .install(BOOT_SPEC, { elevator })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ServiceElevationError);
    expect(error).toBeInstanceOf(ServiceError);
    expect((error as ServiceElevationError).outcome).toEqual(DENIED);
    await expect(stat(elevator.requests[0]?.args[4] ?? '')).rejects.toThrow();
  });

  it('elevate print: the XML stays for the printed command to read, and nothing else runs', async () => {
    const run = new FakeCommandRunner();
    const printed: ElevationResult = {
      kind: 'printed',
      line: 'schtasks.exe /Create ...',
      exitCode: 11,
    };
    const elevator = fakeElevator(printed);
    const error = await make(run)
      .install(BOOT_SPEC, { elevator })
      .catch((caught: unknown) => caught);
    expect((error as ServiceElevationError).outcome).toEqual(printed);
    expect(run.lines).toEqual(['schtasks.exe /Query /TN otheater-daemon /XML']);
    const file = elevator.requests[0]?.args[4] ?? '';
    expect([...(await readFile(file)).subarray(0, 2)]).toEqual([0xff, 0xfe]);
  });

  it('a /Create that "worked" as the administrator but left no task is a failure', async () => {
    // The first query (/XML) finds nothing; so does the check after the elevated /Create.
    const run = new FakeCommandRunner().on('/Query', { code: 1 });
    await expect(
      make(run).install(BOOT_SPEC, { elevator: fakeElevator(DONE) }),
    ).rejects.toMatchObject({ code: 'command_failed', message: 'the task was not created' });
  });

  it('uninstall deletes as the user when it can, with no request', async () => {
    const run = new FakeCommandRunner();
    const elevator = fakeElevator(DONE);
    await make(run).uninstall({ elevator });
    expect(elevator.requests).toEqual([]);
    expect(run.lines.at(-1)).toBe('schtasks.exe /Delete /TN otheater-daemon /F');
  });

  it('uninstall asks the elevator for the /Delete when the user is refused, and checks it is gone', async () => {
    let queries = 0;
    const calls: string[] = [];
    const run: FakeCommandRunner['run'] = (command, args) => {
      calls.push(`${command} ${args.join(' ')}`);
      if (args[0] === '/Delete') return Promise.resolve({ code: 1, stdout: '', stderr: 'denied' });
      if (args[0] === '/Query') {
        queries += 1;
        // The task exists for the first two reads (the second one is its XML, of a boot task) and
        // is gone after the elevated delete.
        return Promise.resolve({
          code: queries <= 2 ? 0 : 1,
          stdout: queries === 2 ? renderTaskXml(BOOT_SPEC) : '',
          stderr: '',
        });
      }
      return Promise.resolve({ code: 0, stdout: '', stderr: '' });
    };
    const manager = new WindowsTaskServiceManager({ id: 'otheater-daemon', run, tmpDir: home });
    const elevator = fakeElevator(DONE);
    await manager.uninstall({ elevator });
    expect(elevator.requests).toEqual([
      {
        command: 'schtasks.exe',
        args: ['/Delete', '/TN', 'otheater-daemon', '/F'],
        purpose: 'service_uninstall',
      },
    ]);
    expect(calls.filter((line) => line.includes('/Delete'))).toHaveLength(1);
  });

  it('uninstall of a logon task whose /Delete fails never asks for the administrator', async () => {
    const run = new FakeCommandRunner()
      .on('/Delete', { code: 1, stderr: 'Access is denied.' })
      .on('/XML', { stdout: renderTaskXml(WINDOWS_SPEC) });
    const elevator = fakeElevator(DONE);
    await expect(make(run).uninstall({ elevator })).rejects.toMatchObject({
      code: 'command_failed',
      detail: 'Access is denied.',
    });
    expect(elevator.requests).toEqual([]);
  });

  it('uninstall whose trigger cannot be read does not ask for the administrator either', async () => {
    const run = new FakeCommandRunner()
      .on('/Delete', { code: 1, stderr: 'Access is denied.' })
      .on('/XML', { stdout: 'not the XML of a task' });
    const elevator = fakeElevator(DONE);
    await expect(make(run).uninstall({ elevator })).rejects.toMatchObject({
      code: 'command_failed',
    });
    expect(elevator.requests).toEqual([]);
  });

  it('uninstall refused with no elevator is a failure of the /Delete', async () => {
    const run = new FakeCommandRunner().on('/Delete', { code: 1, stderr: 'Access is denied.' });
    await expect(make(run).uninstall()).rejects.toMatchObject({
      code: 'command_failed',
      detail: 'Access is denied.',
    });
  });

  it('uninstall with the elevation denied ends with the outcome', async () => {
    const run = new FakeCommandRunner()
      .on('/Delete', { code: 1 })
      .on('/XML', { stdout: renderTaskXml(BOOT_SPEC) });
    await expect(make(run).uninstall({ elevator: fakeElevator(DENIED) })).rejects.toBeInstanceOf(
      ServiceElevationError,
    );
  });
});
