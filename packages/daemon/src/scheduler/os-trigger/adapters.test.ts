// SPDX-License-Identifier: MPL-2.0
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { OsTriggerError, type OsTriggerSpec } from '@otheater/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CommandRunner } from '../../service/command-runner.js';
import { FakeCommandRunner } from '../../service/service-fixture.js';
import { makeTempDataDir } from '../../test-helpers.js';
import { createOsTrigger } from './index.js';
import { LaunchdTrigger } from './launchd-trigger.js';
import { SystemdTimerTrigger, userManagerEnv } from './systemd-timer.js';
import { WindowsTaskTrigger, isDenied, renderTaskTriggerXml } from './windows-task-trigger.js';

// Every command here goes to a FakeCommandRunner: no test reaches systemctl, schtasks or launchctl,
// and every file lands in a temporary folder (never in the profile of whoever runs the tests).

const NOON = Date.UTC(2026, 10, 30, 12, 0, 0);
const SPEC: OsTriggerSpec = {
  id: 'next',
  at: NOON,
  command: { command: '/opt/ot/node', args: ['/opt/ot/cli.js', 'run'] },
};

let temp: Awaited<ReturnType<typeof makeTempDataDir>>;
beforeEach(async () => {
  temp = await makeTempDataDir();
});
afterEach(async () => {
  await temp.dispose();
});

describe('SystemdTimerTrigger', () => {
  const make = (run: FakeCommandRunner, prefix?: string): SystemdTimerTrigger =>
    new SystemdTimerTrigger({ configHome: temp.dir, run: run.run, prefix });
  const unitDir = (): string => join(temp.dir, 'systemd', 'user');

  it('writes the service and the timer, then reloads, enables and restarts the timer', async () => {
    const run = new FakeCommandRunner();
    const result = await make(run).set(SPEC);
    expect(result).toEqual({
      changed: true,
      location: join(unitDir(), 'otheater-run-next.timer'),
    });
    expect((await readdir(unitDir())).sort()).toEqual([
      'otheater-run-next.service',
      'otheater-run-next.timer',
    ]);
    expect(await readFile(join(unitDir(), 'otheater-run-next.timer'), 'utf8')).toContain(
      'OnCalendar=2026-11-30 12:00:00 UTC',
    );
    expect(run.lines).toEqual([
      'systemctl --user daemon-reload',
      'systemctl --user enable otheater-run-next.timer',
      'systemctl --user restart otheater-run-next.timer',
    ]);
  });

  it('does nothing when the same moment is set again, and rewrites when the moment changes', async () => {
    const run = new FakeCommandRunner();
    const trigger = make(run);
    await trigger.set(SPEC);
    run.calls.length = 0;
    expect((await trigger.set(SPEC)).changed).toBe(false);
    expect(run.calls).toEqual([]);
    expect((await trigger.set({ ...SPEC, at: NOON + 3_600_000 })).changed).toBe(true);
    expect(run.lines).toContain('systemctl --user restart otheater-run-next.timer');
    expect(await readFile(join(unitDir(), 'otheater-run-next.timer'), 'utf8')).toContain(
      'OnCalendar=2026-11-30 13:00:00 UTC',
    );
  });

  it('lists only its own timers and removes one with its files', async () => {
    const run = new FakeCommandRunner();
    const trigger = make(run);
    await trigger.set(SPEC);
    await trigger.set({ ...SPEC, id: 'sch3' });
    await writeFile(join(unitDir(), 'unrelated.timer'), '');
    await writeFile(join(unitDir(), 'otheater-run-Bad Id.timer'), '');
    expect(await trigger.list()).toEqual([{ id: 'next' }, { id: 'sch3' }]);

    run.calls.length = 0;
    await trigger.remove('sch3');
    expect(run.lines).toEqual([
      'systemctl --user disable --now otheater-run-sch3.timer',
      'systemctl --user daemon-reload',
    ]);
    expect(await trigger.list()).toEqual([{ id: 'next' }]);

    run.calls.length = 0;
    await trigger.remove('sch3');
    expect(run.calls).toEqual([]);
  });

  it('lists nothing before the first timer', async () => {
    expect(await make(new FakeCommandRunner()).list()).toEqual([]);
  });

  it('keeps the product and a test prefix apart', async () => {
    const run = new FakeCommandRunner();
    await make(run).set(SPEC);
    const test = make(run, 'ot-test-1-');
    await test.set(SPEC);
    expect(await test.list()).toEqual([{ id: 'next' }]);
    expect((await readdir(unitDir())).sort()).toEqual([
      'ot-test-1-next.service',
      'ot-test-1-next.timer',
      'otheater-run-next.service',
      'otheater-run-next.timer',
    ]);
  });

  it('says "unavailable" when there is no user session and "command_failed" otherwise', async () => {
    const noBus = new FakeCommandRunner().on('daemon-reload', {
      code: 1,
      stderr: 'Failed to connect to bus: No medium found',
    });
    const first = await make(noBus)
      .set(SPEC)
      .catch((error: unknown) => error);
    expect(first).toBeInstanceOf(OsTriggerError);
    expect(first).toMatchObject({ code: 'unavailable' });

    const denied = new FakeCommandRunner().on('enable', { code: 1, stderr: 'Unit is masked' });
    const second = await make(denied)
      .set({ ...SPEC, id: 'other' })
      .catch((error: unknown) => error);
    expect(second).toMatchObject({ code: 'command_failed', detail: 'Unit is masked' });

    const nothing = new FakeCommandRunner().on('systemctl', { code: 127, spawnFailed: true });
    const third = await make(nothing)
      .set({ ...SPEC, id: 'third' })
      .catch((error: unknown) => error);
    expect(third).toMatchObject({ code: 'unavailable' });
  });
});

describe('WindowsTaskTrigger', () => {
  const make = (run: FakeCommandRunner, prefix?: string): WindowsTaskTrigger =>
    new WindowsTaskTrigger({ run: run.run, tmpDir: join(temp.dir, 'tmp'), prefix });

  it('creates the task from an XML file that is gone afterwards', async () => {
    const run = new FakeCommandRunner().on('/Query /TN otheater-run-next /XML', { code: 1 });
    const result = await make(run).set(SPEC);
    expect(result).toEqual({ changed: true, location: 'otheater-run-next' });
    const create = run.calls.find((call) => call.args.includes('/Create'));
    expect(create?.command).toBe('schtasks.exe');
    expect(create?.args.slice(0, 3)).toEqual(['/Create', '/TN', 'otheater-run-next']);
    expect(create?.args.at(-1)).toBe('/F');
    expect(await readdir(join(temp.dir, 'tmp'))).toEqual([]);
  });

  it('hands schtasks a UTF-16 file with the byte order mark', async () => {
    let seen: Buffer | undefined;
    const inner = new FakeCommandRunner();
    const spy: CommandRunner = async (command, args, options) => {
      const at = args.indexOf('/XML');
      if (args[0] === '/Create' && at >= 0) seen = await readFile(args[at + 1] ?? '');
      return inner.run(command, args, options);
    };
    await new WindowsTaskTrigger({ run: spy, tmpDir: join(temp.dir, 'tmp') }).set(SPEC);
    expect(seen?.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xfe]));
    expect(seen?.toString('utf16le')).toContain('<WakeToRun>true</WakeToRun>');
  });

  it('does not touch a task that already holds the same definition', async () => {
    const first = new FakeCommandRunner().on('/Query /TN otheater-run-next /XML', { code: 1 });
    await make(first).set(SPEC);
    const xml = renderTaskTriggerXml(SPEC, 'otheater-run-next');
    const run = new FakeCommandRunner().on('/XML', { code: 0, stdout: xml });
    expect((await make(run).set(SPEC)).changed).toBe(false);
    expect(run.calls.some((call) => call.args.includes('/Create'))).toBe(false);
    // Another moment is another definition.
    expect((await make(run).set({ ...SPEC, at: NOON + 60_000 })).changed).toBe(true);
    expect(run.calls.some((call) => call.args.includes('/Create'))).toBe(true);
  });

  it('removes a task that exists and ignores one that does not', async () => {
    const there = new FakeCommandRunner();
    await make(there).remove('next');
    expect(there.lines).toEqual([
      'schtasks.exe /Query /TN otheater-run-next',
      'schtasks.exe /Delete /TN otheater-run-next /F',
    ]);
    const absent = new FakeCommandRunner().on('/Query', { code: 1 });
    await make(absent).remove('next');
    expect(absent.lines).toEqual(['schtasks.exe /Query /TN otheater-run-next']);
  });

  it('lists the tasks with its prefix from the CSV, sorted, whatever the language', async () => {
    const csv = [
      '"\\otheater-run-sch3","30/11/2026 09:00:00","Pronto"',
      '"\\Microsoft\\Windows\\Defrag","N/A","Ready"',
      '"\\otheater-run-next","30/11/2026 09:00:00","Pronto"',
      '"\\otheater-run-sch3","N/A","Pronto"',
      '',
    ].join('\r\n');
    const run = new FakeCommandRunner().on('/FO CSV', { stdout: csv });
    expect(await make(run).list()).toEqual([{ id: 'next' }, { id: 'sch3' }]);
    expect(run.lines).toEqual(['schtasks.exe /Query /FO CSV /NH']);
  });

  it('fails with the text of schtasks, and says "unavailable" when it is not there', async () => {
    const denied = new FakeCommandRunner()
      .on('/Create', { code: 1, stderr: 'ERROR: Access is denied.' })
      .on('/Query', { code: 1 });
    const failure = await make(denied)
      .set(SPEC)
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(OsTriggerError);
    // Phase 10b, P4: a refusal for lack of rights has its own code (the service turns the trigger off).
    expect(failure).toMatchObject({ code: 'denied', detail: 'ERROR: Access is denied.' });
    expect(await readdir(join(temp.dir, 'tmp'))).toEqual([]);

    const missing = new FakeCommandRunner().on('schtasks', { code: 127, spawnFailed: true });
    expect(
      await make(missing)
        .list()
        .catch((error: unknown) => error),
    ).toMatchObject({
      code: 'unavailable',
    });
  });
});

describe('WindowsTaskTrigger without a login (Phase 10b, P4)', () => {
  const S4U_SPEC: OsTriggerSpec = { ...SPEC, logon: { type: 's4u', userId: 'HOST\\user' } };

  it('logs the user on by itself (S4U, no password) and keeps WakeToRun', () => {
    const xml = renderTaskTriggerXml(S4U_SPEC, 'otheater-run-next');
    expect(xml).toContain('<UserId>HOST\\user</UserId>');
    expect(xml).toContain('<LogonType>S4U</LogonType>');
    expect(xml).not.toContain('InteractiveToken');
    expect(xml).toContain('<RunLevel>LeastPrivilege</RunLevel>');
    expect(xml).toContain('<WakeToRun>true</WakeToRun>');
    expect(xml).not.toMatch(/<Password>/i);
  });

  it('keeps the logon of the user session with no logon on the spec, and the definitions differ', () => {
    const own = renderTaskTriggerXml(SPEC, 'otheater-run-next');
    expect(own).toContain('<LogonType>InteractiveToken</LogonType>');
    expect(own).not.toContain('<UserId>');
    const mark = (xml: string): string | undefined => /\[def:([0-9a-f]{16})\]/.exec(xml)?.[1];
    const s4u = renderTaskTriggerXml(S4U_SPEC, 'otheater-run-next');
    expect(mark(own)).toBeDefined();
    expect(mark(own)).not.toBe(mark(s4u));
  });

  it('creates the S4U task through schtasks with the XML, with no /RU and no /RP', async () => {
    const run = new FakeCommandRunner().on('/Query', { code: 1 });
    await new WindowsTaskTrigger({ run: run.run, tmpDir: join(temp.dir, 'tmp') }).set(S4U_SPEC);
    const create = run.calls.find((call) => call.args.includes('/Create'));
    expect(create?.args).toEqual([
      '/Create',
      '/TN',
      'otheater-run-next',
      '/XML',
      expect.any(String),
      '/F',
    ]);
  });

  it('tells a refusal for lack of rights (denied) from any other failure of schtasks', async () => {
    const make = (run: FakeCommandRunner): WindowsTaskTrigger =>
      new WindowsTaskTrigger({ run: run.run, tmpDir: join(temp.dir, 'tmp') });
    const denied = new FakeCommandRunner()
      .on('/Create', { code: 1, stderr: 'ERRO: Acesso negado.' })
      .on('/Query', { code: 1 });
    expect(
      await make(denied)
        .set(S4U_SPEC)
        .catch((error: unknown) => error),
    ).toMatchObject({
      code: 'denied',
    });
    const broken = new FakeCommandRunner()
      .on('/Create', { code: 1, stderr: 'ERROR: The task XML is malformed.' })
      .on('/Query', { code: 1 });
    expect(
      await make(broken)
        .set(S4U_SPEC)
        .catch((error: unknown) => error),
    ).toMatchObject({
      code: 'command_failed',
    });
    expect(isDenied('Access is denied')).toBe(true);
    expect(isDenied('0x80070005')).toBe(true);
    expect(isDenied('The system cannot find the file specified.')).toBe(false);
  });
});

describe('SystemdTimerTrigger with no login session (Phase 10b, P4)', () => {
  const capture = (
    seen: (Readonly<Record<string, string>> | undefined)[],
  ): { inner: FakeCommandRunner; spy: CommandRunner } => {
    const inner = new FakeCommandRunner();
    const spy: CommandRunner = (command, args, options) => {
      seen.push(options?.env);
      return inner.run(command, args, options);
    };
    return { inner, spy };
  };

  it('fills in the runtime folder of the user manager only when the environment has none', () => {
    expect(userManagerEnv({}, 1000)).toEqual({
      XDG_RUNTIME_DIR: '/run/user/1000',
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
    });
    expect(userManagerEnv({ XDG_RUNTIME_DIR: '/run/user/7' }, 1000)).toEqual({
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/7/bus',
    });
    expect(
      userManagerEnv(
        { XDG_RUNTIME_DIR: '/run/user/7', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/x' },
        1000,
      ),
    ).toBeUndefined();
    expect(userManagerEnv({}, undefined)).toBeUndefined();
    expect(userManagerEnv(undefined, 1000)).toBeUndefined();
  });

  it('gives systemctl --user that environment, and never asks for a session or for linger', async () => {
    const seen: (Readonly<Record<string, string>> | undefined)[] = [];
    const { inner, spy } = capture(seen);
    await new SystemdTimerTrigger({ configHome: temp.dir, run: spy, env: {}, uid: 1000 }).set(SPEC);
    expect(inner.lines).toEqual([
      'systemctl --user daemon-reload',
      'systemctl --user enable otheater-run-next.timer',
      'systemctl --user restart otheater-run-next.timer',
    ]);
    expect(seen).toHaveLength(3);
    for (const env of seen) expect(env?.XDG_RUNTIME_DIR).toBe('/run/user/1000');
    expect(inner.lines.join('\n')).not.toMatch(/linger|loginctl|--machine/);
  });

  it('passes no environment when the user manager started the daemon (the variables are there)', async () => {
    const seen: (Readonly<Record<string, string>> | undefined)[] = [];
    const { spy } = capture(seen);
    await new SystemdTimerTrigger({
      configHome: temp.dir,
      run: spy,
      env: { XDG_RUNTIME_DIR: '/run/user/1000', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/b' },
      uid: 1000,
    }).set(SPEC);
    expect(seen).toEqual([undefined, undefined, undefined]);
  });

  it('createOsTrigger hands the environment and the user to the Linux adapter', async () => {
    const seen: (Readonly<Record<string, string>> | undefined)[] = [];
    const { spy } = capture(seen);
    const trigger = createOsTrigger({
      platform: 'linux',
      env: { XDG_CONFIG_HOME: temp.dir },
      homedir: '/h',
      uid: 1234,
      tmpDir: '/t',
      run: spy,
    });
    await trigger?.set(SPEC);
    expect(seen[0]?.XDG_RUNTIME_DIR).toBe('/run/user/1234');
  });
});

describe('LaunchdTrigger', () => {
  const make = (run: FakeCommandRunner, prefix?: string): LaunchdTrigger =>
    new LaunchdTrigger({ home: temp.dir, uid: 501, run: run.run, prefix, timeZone: 'UTC' });
  const agents = (): string => posix.join(temp.dir, 'Library', 'LaunchAgents');

  it('writes the plist and bootstraps it in the domain of the user, after a bootout', async () => {
    const run = new FakeCommandRunner().on('print', { code: 113 });
    const result = await make(run).set(SPEC);
    const file = posix.join(agents(), 'com.otheater.run.next.plist');
    expect(result).toEqual({ changed: true, location: file });
    expect(await readFile(file, 'utf8')).toContain('<integer>12</integer>');
    // With no plist on disk there is nothing to ask launchd about: out, then in.
    expect(run.lines).toEqual([
      'launchctl bootout gui/501/com.otheater.run.next',
      `launchctl bootstrap gui/501 ${file}`,
    ]);
  });

  it('does nothing when the plist is the same and the job is loaded', async () => {
    const run = new FakeCommandRunner().on('print', { code: 113 });
    const trigger = make(run);
    await trigger.set(SPEC);
    const loaded = new FakeCommandRunner();
    expect((await make(loaded).set(SPEC)).changed).toBe(false);
    expect(loaded.lines).toEqual(['launchctl print gui/501/com.otheater.run.next']);
  });

  it('loads again a plist that is the same but is not loaded', async () => {
    await make(new FakeCommandRunner().on('print', { code: 113 })).set(SPEC);
    const run = new FakeCommandRunner().on('print', { code: 113 });
    expect((await make(run).set(SPEC)).changed).toBe(true);
    expect(run.lines.map((line) => line.split(' ')[1])).toEqual(['print', 'bootout', 'bootstrap']);
  });

  it('lists its own agents and removes one with its file', async () => {
    const run = new FakeCommandRunner().on('print', { code: 113 });
    const trigger = make(run);
    await trigger.set(SPEC);
    await trigger.set({ ...SPEC, id: 'sch3' });
    await mkdir(agents(), { recursive: true });
    await writeFile(posix.join(agents(), 'com.example.other.plist'), '');
    expect(await trigger.list()).toEqual([{ id: 'next' }, { id: 'sch3' }]);

    run.calls.length = 0;
    await trigger.remove('sch3');
    expect(run.lines).toEqual(['launchctl bootout gui/501/com.otheater.run.sch3']);
    expect(await trigger.list()).toEqual([{ id: 'next' }]);
    run.calls.length = 0;
    await trigger.remove('sch3');
    expect(run.calls).toEqual([]);
  });

  it('fails when launchctl bootstrap fails', async () => {
    const run = new FakeCommandRunner()
      .on('print', { code: 113 })
      .on('bootstrap', { code: 5, stderr: 'Bootstrap failed: 5' });
    const failure = await make(run)
      .set(SPEC)
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: 'command_failed', detail: 'Bootstrap failed: 5' });
  });
});

describe('createOsTrigger', () => {
  const base = { env: {}, homedir: '/h', run: new FakeCommandRunner().run, tmpDir: '/t' };

  it('picks the adapter of the platform and none for another', () => {
    expect(createOsTrigger({ ...base, platform: 'linux' })?.kind).toBe('systemd');
    expect(createOsTrigger({ ...base, platform: 'darwin', uid: 501 })?.kind).toBe('launchd');
    expect(createOsTrigger({ ...base, platform: 'win32' })?.kind).toBe('task');
    expect(createOsTrigger({ ...base, platform: 'freebsd' })).toBeUndefined();
  });
});
