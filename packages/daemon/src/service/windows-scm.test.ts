// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import type { CommandResult, CommandRunner } from './command-runner.js';
import { ServiceElevationError } from './elevation-error.js';
import type { ElevationRequest, ElevationResult, ElevatorPort } from './elevator-port.js';
import { FakeServiceManager } from './service-fixture.js';
import { WINDOWS_SPEC } from './service-specs-fixture.js';
import {
  ScmServiceError,
  ServiceError,
  type ServiceInstallContext,
  type ServiceScmSpec,
  type ServiceSpec,
} from './types.js';
import {
  locateScmHost,
  parseHostOutput,
  SCM_HOST_EXIT,
  SCM_HOST_FILE,
  scmFailureOfExit,
  scmServiceNameOf,
  WindowsScmServiceManager,
} from './windows-scm.js';
import { WindowsServiceManager } from './windows-service.js';

/**
 * The real Windows service (Phase 12, P23c; N413) with a simulated Windows: a fake host that keeps
 * the state of "the service" in memory, a fake elevator and a fake file system. Nothing here reaches
 * the SCM, `sc.exe`, `schtasks`, the LSA or the UAC, and no password appears anywhere. [N] The real
 * behavior of the SCM, of the UAC and of the LSA is not covered by these tests.
 */

const HOST = 'C:\\OTheater\\ot-service-host.exe';
const EXEC = 'C:\\OTheater\\ot.exe';
const NAME = 'OTheater-tester';
const exists = (path: string): boolean => path === HOST;

const SCM: ServiceScmSpec = {
  mode: 'auto',
  passwordEnv: 'OT_SERVICE_PASSWORD',
  start: 'delayed',
  stopTimeoutSeconds: 30,
  hasTerminal: false,
};
const BOOT_SPEC: ServiceSpec = { ...WINDOWS_SPEC, autostart: 'boot', scm: SCM };

/** The host in memory: `query` says what was installed, and the other commands change it. */
class FakeHost {
  installed = false;
  state = 'stopped';
  win32Exit = 0;
  account = 'PC\\tester';
  /** The exit code the next management command ends with (0 = ok). */
  failWith: number | undefined;
  stdoutOf: Record<string, string> = {};
  readonly calls: { command: string; args: readonly string[] }[] = [];

  readonly run: CommandRunner = (command, args) => {
    this.calls.push({ command, args: [...args] });
    return Promise.resolve(this.#answer(args));
  };

  /** What the elevator does: the same commands, whose output is lost. */
  apply(args: readonly string[]): number {
    return this.#answer(args).code;
  }

  #answer(args: readonly string[]): CommandResult {
    const verb = args[0] ?? '';
    if (verb === 'query') {
      return this.installed
        ? {
            code: 0,
            stdout: `installed=true\nstate=${this.state}\nwin32_exit=${String(this.win32Exit)}\naccount=${this.account}\n`,
            stderr: '',
          }
        : { code: SCM_HOST_EXIT.notFound, stdout: '', stderr: '' };
    }
    if (this.failWith !== undefined) {
      return { code: this.failWith, stdout: 'error_win32=5\n', stderr: '' };
    }
    if (verb === 'install') {
      this.installed = true;
      this.state = 'stopped';
    } else if (verb === 'uninstall') {
      this.installed = false;
    } else if (verb === 'start') {
      this.state = 'running';
    } else if (verb === 'stop') {
      this.state = 'stopped';
    }
    return { code: 0, stdout: this.stdoutOf[verb] ?? '', stderr: '' };
  }

  verbs(): string[] {
    return this.calls.map((call) => call.args[0] ?? '');
  }
}

class FakeElevator implements ElevatorPort {
  readonly requests: ElevationRequest[] = [];
  outcome: ElevationResult | undefined;
  constructor(private readonly host: FakeHost) {}

  request(request: ElevationRequest): Promise<ElevationResult> {
    this.requests.push(request);
    if (this.outcome !== undefined) return Promise.resolve(this.outcome);
    const code = this.host.apply(request.args);
    return Promise.resolve(
      code === 0
        ? { kind: 'done', method: 'uac' }
        : { kind: 'failed', reason: 'failed', method: 'uac', detail: undefined, exitCode: code },
    );
  }
}

function manager(host: FakeHost, env: Record<string, string> = {}): WindowsScmServiceManager {
  return new WindowsScmServiceManager({
    name: NAME,
    run: host.run,
    env: { USERNAME: 'tester', ...env },
    execPath: EXEC,
    exists,
  });
}

describe('scmServiceNameOf', () => {
  it('is OTheater-<user>, with the characters the SCM allows', () => {
    expect(scmServiceNameOf({ USERNAME: 'tester' })).toBe('OTheater-tester');
    expect(scmServiceNameOf({ USERNAME: ' Ana Maria ' })).toBe('OTheater-Ana_Maria');
    expect(scmServiceNameOf({ USERNAME: 'a\\b/c' })).toBe('OTheater-a_b_c');
    expect(scmServiceNameOf({})).toBeUndefined();
    expect(scmServiceNameOf({ USERNAME: '  ' })).toBeUndefined();
  });
});

describe('locateScmHost', () => {
  it('looks beside ot.exe, then in the checkout; the configured path is the only place when set', () => {
    expect(locateScmHost({ execPath: EXEC, exists })).toEqual({ found: true, path: HOST });
    const missing = locateScmHost({ execPath: EXEC, exists: () => false });
    expect(missing.found).toBe(false);
    const checkout = 'C:\\src\\ot\\native\\windows-service-host\\target\\release\\' + SCM_HOST_FILE;
    expect(
      locateScmHost({
        execPath: 'C:\\node\\node.exe',
        checkoutRoots: ['C:\\src\\ot'],
        exists: (path) => path === checkout,
      }),
    ).toEqual({ found: true, path: checkout });
    // Configured: only that one, and only when absolute.
    expect(
      locateScmHost({ configuredPath: 'D:\\x\\h.exe', execPath: EXEC, exists: (p) => p === HOST }),
    ).toMatchObject({ found: false });
    expect(
      locateScmHost({
        configuredPath: 'D:\\x\\h.exe',
        execPath: EXEC,
        exists: (p) => p === 'D:\\x\\h.exe',
      }),
    ).toEqual({ found: true, path: 'D:\\x\\h.exe' });
    expect(
      locateScmHost({ configuredPath: 'relative\\h.exe', execPath: EXEC, exists: () => true }),
    ).toMatchObject({ found: false });
  });
});

describe('parseHostOutput', () => {
  it('reads key=value lines, the warn lines apart, and ignores the human lines', () => {
    const out = parseHostOutput(
      [
        'The service was created.',
        'installed=true',
        'state=running',
        'warn=logon_right_failed:5',
        'warn=something_else_failed:9',
        'warn=logon_right_failed:nope',
        'state=second',
        '',
      ].join('\r\n'),
    );
    expect(out.values.get('installed')).toBe('true');
    expect(out.values.get('state')).toBe('running');
    expect(out.warnings).toEqual([{ what: 'logon_right', win32: 5 }]);
  });
});

describe('scmFailureOfExit', () => {
  it('maps the exit codes of the host to the reasons', () => {
    expect(scmFailureOfExit(SCM_HOST_EXIT.accessDenied).reason).toBe('access_denied');
    expect(scmFailureOfExit(SCM_HOST_EXIT.exists).reason).toBe('exists');
    expect(scmFailureOfExit(SCM_HOST_EXIT.notFound).reason).toBe('not_found');
    expect(scmFailureOfExit(SCM_HOST_EXIT.logonFailed)).toEqual({
      reason: 'logon_failed',
      win32: 1069,
    });
    expect(scmFailureOfExit(SCM_HOST_EXIT.passwordMissing).reason).toBe('password_missing');
    expect(scmFailureOfExit(SCM_HOST_EXIT.scmFailed).reason).toBe('host_failed');
    expect(scmFailureOfExit(1).reason).toBe('host_failed');
  });
});

describe('WindowsScmServiceManager (fake host)', () => {
  it('installs through the host, never puts a password in the arguments, and reports the situations', async () => {
    const host = new FakeHost();
    host.stdoutOf.install = 'installed=true\nwarn=logon_right_failed:5\n';
    const scm = manager(host, { OT_SERVICE_PASSWORD: 'never-in-the-arguments' });
    const result = await scm.install(BOOT_SPEC, {});
    expect(result.location).toBe(NAME);
    expect(result.notes).toContain('scm_service');
    expect(result.situations).toEqual([
      { kind: 'installed', payload: { restart: 'on_failure', start: 'delayed' } },
      { kind: 'warning', payload: { what: 'logon_right', win32: 5 } },
    ]);
    const install = host.calls.find((call) => call.args[0] === 'install');
    expect(install?.command).toBe(HOST);
    expect(install?.args).toEqual([
      'install',
      '--name',
      NAME,
      '--account',
      'PC\\tester',
      '--data-dir',
      WINDOWS_SPEC.dataDir,
      '--restart',
      'on_failure',
      '--stop-timeout',
      '30',
      '--password-env',
      'OT_SERVICE_PASSWORD',
      '--',
      WINDOWS_SPEC.command.command,
      ...WINDOWS_SPEC.command.args,
    ]);
    expect(JSON.stringify(host.calls)).not.toContain('never-in-the-arguments');
    // `immediate` start turns the delayed start off.
    const other = new FakeHost();
    await manager(other, { OT_SERVICE_PASSWORD: 'x' }).install(
      { ...BOOT_SPEC, scm: { ...SCM, start: 'immediate' } },
      {},
    );
    expect(other.calls.find((call) => call.args[0] === 'install')?.args).toContain(
      '--no-delayed-start',
    );
  });

  it('refuses to install with no password source (no variable, no terminal), before any command', async () => {
    const host = new FakeHost();
    await expect(manager(host).install(BOOT_SPEC, {})).rejects.toMatchObject({
      name: 'ScmServiceError',
      reason: 'password_missing',
      action: 'install',
    });
    expect(host.calls).toHaveLength(0);
    // With a terminal the host asks for it on its own console.
    await manager(host).install({ ...BOOT_SPEC, scm: { ...SCM, hasTerminal: true } }, {});
    expect(host.installed).toBe(true);
  });

  it('says host_missing when the host is not there, and exit codes become reasons', async () => {
    const host = new FakeHost();
    const nowhere = new WindowsScmServiceManager({
      name: NAME,
      run: host.run,
      env: { OT_SERVICE_PASSWORD: 'x' },
      execPath: EXEC,
      exists: () => false,
    });
    await expect(nowhere.install(BOOT_SPEC, {})).rejects.toMatchObject({ reason: 'host_missing' });
    expect((await nowhere.status({})).installed).toBe(false);

    host.failWith = SCM_HOST_EXIT.logonFailed;
    const error = await manager(host, { OT_SERVICE_PASSWORD: 'x' })
      .install(BOOT_SPEC, {})
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ScmServiceError);
    expect(error).toMatchObject({ reason: 'logon_failed', win32: 1069 });
  });

  it('replaces a service that is already there (uninstall, then install)', async () => {
    const host = new FakeHost();
    host.installed = true;
    await manager(host, { OT_SERVICE_PASSWORD: 'x' }).install(BOOT_SPEC, {});
    expect(host.verbs()).toEqual(['query', 'uninstall', 'query', 'install', 'query']);
  });

  it('goes through the elevator when there is one, and reads the result with query', async () => {
    const host = new FakeHost();
    const elevator = new FakeElevator(host);
    const scm = manager(host, { OT_SERVICE_PASSWORD: 'x' });
    const result = await scm.install(BOOT_SPEC, { elevator });
    expect(elevator.requests.map((request) => request.purpose)).toEqual(['service_install']);
    expect(elevator.requests[0]?.command).toBe(HOST);
    expect(result.notes).toContain('needs_administrator');
    expect(host.calls.every((call) => call.args[0] === 'query')).toBe(true);

    await scm.start({ elevator });
    expect(host.state).toBe('running');
    expect((await scm.status({})).active).toBe(true);
    await scm.stop({ elevator });
    expect(elevator.requests.map((request) => request.purpose)).toEqual([
      'service_install',
      'service_start',
      'service_stop',
    ]);
    await scm.uninstall({ elevator });
    expect(host.installed).toBe(false);
    expect(elevator.requests.at(-1)?.purpose).toBe('service_uninstall');
  });

  it('keeps the denial of the administrator as an elevation error, and a failed host as a failure', async () => {
    const host = new FakeHost();
    const elevator = new FakeElevator(host);
    elevator.outcome = {
      kind: 'failed',
      reason: 'denied',
      method: 'uac',
      detail: undefined,
      exitCode: 1,
    };
    const scm = manager(host, { OT_SERVICE_PASSWORD: 'x' });
    await expect(scm.install(BOOT_SPEC, { elevator })).rejects.toBeInstanceOf(
      ServiceElevationError,
    );
    elevator.outcome = undefined;
    host.failWith = SCM_HOST_EXIT.scmFailed;
    await expect(scm.install(BOOT_SPEC, { elevator })).rejects.toMatchObject({
      reason: 'host_failed',
    });
  });

  it('fails when the host ended with 0 but the service is not there', async () => {
    const host = new FakeHost();
    const elevator = new FakeElevator(host);
    elevator.outcome = { kind: 'done', method: 'uac' };
    await expect(
      manager(host, { OT_SERVICE_PASSWORD: 'x' }).install(BOOT_SPEC, { elevator }),
    ).rejects.toMatchObject({ reason: 'host_failed' });
  });

  it('start reads the logon failure from the state (Win32 1069) and stop needs an installed service', async () => {
    const host = new FakeHost();
    const scm = manager(host);
    await expect(scm.start({})).rejects.toMatchObject({ code: 'not_installed' });
    await expect(scm.stop({})).rejects.toBeInstanceOf(ServiceError);
    host.installed = true;
    const elevator = new FakeElevator(host);
    elevator.outcome = { kind: 'done', method: 'uac' };
    host.win32Exit = 1069;
    await expect(scm.start({ elevator })).rejects.toMatchObject({
      reason: 'logon_failed',
      win32: 1069,
    });
  });

  it('set-password passes the NAME of the variable and the account, never a value', async () => {
    const host = new FakeHost();
    host.installed = true;
    const scm = manager(host, { MY_PASSWORD_VAR: 'secret-value' });
    await scm.setPassword({ scmPasswordEnv: 'MY_PASSWORD_VAR' });
    const call = host.calls.find((entry) => entry.args[0] === 'set-password');
    expect(call?.args).toEqual([
      'set-password',
      '--name',
      NAME,
      '--account',
      'PC\\tester',
      '--password-env',
      'MY_PASSWORD_VAR',
    ]);
    expect(JSON.stringify(host.calls)).not.toContain('secret-value');
  });
});

describe('WindowsServiceManager (the task and the service)', () => {
  function build(host: FakeHost): { task: FakeServiceManager; both: WindowsServiceManager } {
    const task = new FakeServiceManager();
    const both = new WindowsServiceManager({
      task,
      scm: manager(host, { OT_SERVICE_PASSWORD: 'x' }),
    });
    return { task, both };
  }
  const withScm = (
    mode: ServiceScmSpec['mode'],
    autostart: ServiceSpec['autostart'],
  ): ServiceSpec => ({
    ...BOOT_SPEC,
    autostart,
    scm: { ...SCM, mode },
  });
  const ctx: ServiceInstallContext = {};

  it('boot with windows_mode: scm installs only the service', async () => {
    const host = new FakeHost();
    const { task, both } = build(host);
    const result = await both.install(withScm('scm', 'boot'), ctx);
    expect(result.notes).toContain('scm_service');
    expect(task.installed).toBe(false);
    expect(host.installed).toBe(true);
    expect((await both.status(ctx)).backend).toBe('scm');
  });

  it('removes the boot task the SCM replaces', async () => {
    const host = new FakeHost();
    const { task, both } = build(host);
    task.installed = true;
    const result = await both.install(withScm('scm', 'boot'), ctx);
    expect(result.notes).toContain('scm_replaced_other');
    expect(task.installed).toBe(false);
  });

  it('logon and windows_mode: task use the task only, and remove a leftover service', async () => {
    const host = new FakeHost();
    const { task, both } = build(host);
    await both.install(withScm('auto', 'logon'), ctx);
    expect(task.installed).toBe(true);
    expect(host.installed).toBe(false);
    host.installed = true;
    const result = await both.install(withScm('task', 'boot'), ctx);
    expect(host.installed).toBe(false);
    expect(result.notes).toContain('scm_replaced_other');
    expect((await both.status(ctx)).backend).toBe('task');
  });

  it('auto falls back to the task, with a fallback situation; scm mode throws', async () => {
    const host = new FakeHost();
    host.failWith = SCM_HOST_EXIT.scmFailed;
    const { task, both } = build(host);
    const result = await both.install(withScm('auto', 'boot'), ctx);
    expect(task.installed).toBe(true);
    expect(result.notes).toContain('scm_fallback');
    expect(result.situations).toEqual([
      { kind: 'fallback', payload: { reason: 'host_failed', to: 'task' } },
    ]);
    await expect(both.install(withScm('scm', 'boot'), ctx)).rejects.toBeInstanceOf(ScmServiceError);
  });

  it('auto falls back with the reasons no_host and no_password_source', async () => {
    const task = new FakeServiceManager();
    const host = new FakeHost();
    const noHost = new WindowsServiceManager({
      task,
      scm: new WindowsScmServiceManager({
        name: NAME,
        run: host.run,
        env: { OT_SERVICE_PASSWORD: 'x' },
        execPath: EXEC,
        exists: () => false,
      }),
    });
    const first = await noHost.install(withScm('auto', 'boot'), ctx);
    expect(first.situations?.[0]).toMatchObject({ payload: { reason: 'no_host' } });
    const noPassword = new WindowsServiceManager({ task, scm: manager(host) });
    const second = await noPassword.install(withScm('auto', 'boot'), ctx);
    expect(second.situations?.[0]).toMatchObject({ payload: { reason: 'no_password_source' } });
  });

  it('never falls back from a denied administrator', async () => {
    const host = new FakeHost();
    const { task, both } = build(host);
    const elevator = new FakeElevator(host);
    elevator.outcome = {
      kind: 'failed',
      reason: 'denied',
      method: 'uac',
      detail: undefined,
      exitCode: 1,
    };
    await expect(both.install(withScm('auto', 'boot'), { elevator })).rejects.toBeInstanceOf(
      ServiceElevationError,
    );
    expect(task.installed).toBe(false);
  });

  it('start and stop go where the service is; uninstall removes both', async () => {
    const host = new FakeHost();
    const { task, both } = build(host);
    host.installed = true;
    const elevator = new FakeElevator(host);
    await both.start({ elevator });
    expect(host.state).toBe('running');
    expect(task.calls).not.toContain('start');
    host.installed = false;
    task.installed = true;
    await both.start(ctx);
    expect(task.calls).toContain('start');
    host.installed = true;
    await both.uninstall({ elevator });
    expect(host.installed).toBe(false);
    expect(task.installed).toBe(false);
  });

  it('set-password needs the real service side', async () => {
    const task = new FakeServiceManager();
    const alone = new WindowsServiceManager({ task, scm: undefined });
    await expect(alone.setPassword(ctx)).rejects.toBeInstanceOf(ServiceError);
    const host = new FakeHost();
    host.installed = true;
    await build(host).both.setPassword(ctx);
    expect(host.verbs()).toContain('set-password');
  });
});
