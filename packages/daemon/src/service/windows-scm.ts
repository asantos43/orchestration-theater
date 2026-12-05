// SPDX-License-Identifier: MPL-2.0
import { existsSync } from 'node:fs';
import { win32 } from 'node:path';
import type {
  ElevationPurpose,
  ScmAction,
  ScmFailureReason,
  ScmWarningWhat,
} from '@otheater/protocol';
import { SCM_WARNING_WHAT } from '@otheater/protocol';
import type { CommandResult, CommandRunner } from './command-runner.js';
import { ServiceElevationError } from './elevation-error.js';
import {
  ScmServiceError,
  ServiceError,
  type InstallResult,
  type ScmSituation,
  type ServiceInstallContext,
  type ServiceManager,
  type ServiceSpec,
  type ServiceStatus,
} from './types.js';

/**
 * The real Windows service (Phase 12, P23c; N413; architecture 5.21 and 10; docs/32). The Service
 * Control Manager (SCM) starts `ot-service-host.exe`, a small Rust program (`native/windows-service-
 * host/`) that runs as the user's account and starts the daemon; the SCM stop calls `POST
 * /v1/daemon/stop`. This manager never talks to the SCM itself: it runs the host's management
 * commands (`install`, `uninstall`, `start`, `stop`, `query`, `set-password`), which print
 * `key=value` lines on stdout and end with one of the exit codes of the block `0x4F53_xxxx`.
 *
 * The password of the account never goes through this code: not as an argument, not in a log, not in
 * an event. The host reads it from the variable `service.windows_scm_password_env` names (this
 * manager only checks that the variable is set, never its value) or asks for it on its own console,
 * with the echo off. [N] Whether the variable reaches the elevated host through `Start-Process
 * -Verb RunAs`, and what the SCM, the UAC and the LSA do on a real Windows, is not confirmed: the
 * tests here use a fake runner and a fake elevator.
 */

/** The file name of the host. */
export const SCM_HOST_FILE = 'ot-service-host.exe';

/** The exit codes of the host (the block `0x4F53_xxxx` of `exit_codes.rs`). */
export const SCM_HOST_EXIT = {
  usage: 0x4f53_0001,
  scmFailed: 0x4f53_0002,
  spawnFailed: 0x4f53_0003,
  passwordMissing: 0x4f53_0006,
  accessDenied: 0x4f53_0007,
  exists: 0x4f53_0008,
  notFound: 0x4f53_0009,
  logonFailed: 0x4f53_000a,
} as const;

const NAME_PREFIX = 'OTheater-';
const MAX_NAME = 256;

/**
 * `OTheater-<user>` (the name of the service of this user), or `undefined` when the user is not
 * known. [proposta] The name keeps the letters the SCM allows and the host accepts (`A-Za-z0-9._-`);
 * any other character of the user name becomes `_`. The domain is not part of it.
 */
export function scmServiceNameOf(
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const user = env.USERNAME;
  if (user === undefined || user.trim() === '') return undefined;
  return `${NAME_PREFIX}${user.trim().replace(/[^A-Za-z0-9._-]/g, '_')}`.slice(0, MAX_NAME);
}

/** Where to look for `ot-service-host.exe`, and how to tell that a file is there. */
export interface LocateScmHostOptions {
  /** `service.windows_scm_host_path`: when set, the only place that is looked at. */
  readonly configuredPath?: string | null | undefined;
  /** The executable of the running program: the host sits beside it once installed. */
  readonly execPath: string;
  /** Roots of a checkout (the folder that holds `native/`), searched in `target/release` then `target/debug`. */
  readonly checkoutRoots?: readonly string[] | undefined;
  readonly exists?: ((path: string) => boolean) | undefined;
}

export type LocateScmHostResult =
  | { readonly found: true; readonly path: string }
  | { readonly found: false; readonly searched: readonly string[] };

/**
 * Finds `ot-service-host.exe`. Order: the configured path (alone: a path the user wrote that is
 * wrong is an error, not a reason to use another copy), the folder of the running executable, then a
 * checkout's `native/windows-service-host/target/release` and `target/debug`. Paths follow Windows
 * rules whatever the platform, so the lookup is tested anywhere. [proposta]
 */
export function locateScmHost(options: LocateScmHostOptions): LocateScmHostResult {
  const exists = options.exists ?? existsSync;
  const candidates: string[] = [];
  if (options.configuredPath !== undefined && options.configuredPath !== null) {
    candidates.push(options.configuredPath);
  } else {
    candidates.push(win32.join(win32.dirname(options.execPath), SCM_HOST_FILE));
    for (const root of options.checkoutRoots ?? []) {
      for (const profile of ['release', 'debug']) {
        candidates.push(
          win32.join(root, 'native', 'windows-service-host', 'target', profile, SCM_HOST_FILE),
        );
      }
    }
  }
  const path = candidates.find((candidate) => win32.isAbsolute(candidate) && exists(candidate));
  return path === undefined ? { found: false, searched: candidates } : { found: true, path };
}

/** What a management command of the host printed. */
export interface HostOutput {
  readonly values: ReadonlyMap<string, string>;
  /** The `warn=<what>_failed:<code>` lines the host printed (the step went on). */
  readonly warnings: readonly { readonly what: ScmWarningWhat; readonly win32?: number }[];
}

/** Reads the `key=value` lines of the host (the other lines, the human ones, are ignored). */
export function parseHostOutput(stdout: string): HostOutput {
  const values = new Map<string, string>();
  const warnings: { what: ScmWarningWhat; win32?: number }[] = [];
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim();
    const at = line.indexOf('=');
    if (at <= 0) continue;
    const key = line.slice(0, at);
    const value = line.slice(at + 1);
    if (key === 'warn') {
      const match = /^([a-z_]+?)_failed:(\d+)$/.exec(value);
      const what = match?.[1];
      if (what !== undefined && (SCM_WARNING_WHAT as readonly string[]).includes(what)) {
        warnings.push({ what: what as ScmWarningWhat, win32: Number(match?.[2]) });
      }
      continue;
    }
    if (!values.has(key)) values.set(key, value);
  }
  return { values, warnings };
}

/** What the host's `query` found. */
export interface ScmQuery {
  readonly installed: boolean;
  /** `running`, `stopped`, `start_pending`, ... (the spelling of `state_name` of the host). */
  readonly state?: string | undefined;
  readonly win32Exit?: number | undefined;
}

/** The reason of a failed step, from the exit code of the host. */
export function scmFailureOfExit(code: number): { reason: ScmFailureReason; win32?: number } {
  switch (code) {
    case SCM_HOST_EXIT.accessDenied:
      return { reason: 'access_denied' };
    case SCM_HOST_EXIT.exists:
      return { reason: 'exists' };
    case SCM_HOST_EXIT.notFound:
      return { reason: 'not_found' };
    case SCM_HOST_EXIT.logonFailed:
      return { reason: 'logon_failed', win32: 1069 };
    case SCM_HOST_EXIT.passwordMissing:
      return { reason: 'password_missing' };
    default:
      return { reason: 'host_failed' };
  }
}

/** The text of a failure for the error: the exit code and the Win32 error the host named. */
function describe(result: CommandResult): { text: string; win32: number | undefined } {
  const out = parseHostOutput(result.stdout);
  const win32Text = out.values.get('error_win32');
  const win32 = win32Text === undefined ? undefined : Number(win32Text);
  const parts = [`exit code ${String(result.code)}`];
  if (win32 !== undefined && Number.isInteger(win32)) parts.push(`Win32 error ${String(win32)}`);
  return { text: parts.join(', '), win32: Number.isInteger(win32) ? win32 : undefined };
}

export interface WindowsScmDeps {
  /** The name of the service in the SCM (see {@link scmServiceNameOf}). */
  readonly name: string;
  readonly run: CommandRunner;
  /** The environment of `ot`; only the NAME of the password variable is looked up, never printed. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** `ot.exe`: the host sits beside it. */
  readonly execPath: string;
  readonly checkoutRoots?: readonly string[] | undefined;
  /** Replaceable by a test; the default is the file system. */
  readonly exists?: ((path: string) => boolean) | undefined;
}

/**
 * The service of the user in the SCM, through `ot-service-host.exe`. A step that needs the
 * administrator (everything that changes the service: install, uninstall, start, stop, set-password)
 * goes through the `ElevatorPort` of the install context (UAC); the host then runs in its own
 * window, whose output does not come back, so the result is read with `query`, which a user
 * can run. With no elevator (a test, a runner that is already the administrator) the host runs as it
 * is and its output is read. [N] Whether a standard user can start and stop a service created by
 * the administrator depends on the security descriptor of the service, so those two steps ask for
 * the administrator as well.
 */
export class WindowsScmServiceManager implements ServiceManager {
  readonly kind = 'scm' as const;
  readonly id: string;
  readonly #deps: WindowsScmDeps;

  constructor(deps: WindowsScmDeps) {
    this.#deps = deps;
    this.id = deps.name;
  }

  async install(spec: ServiceSpec, context?: ServiceInstallContext): Promise<InstallResult> {
    const scm = spec.scm;
    if (scm === undefined) {
      throw new ScmServiceError(
        'install',
        'host_failed',
        'the settings of the service are missing',
      );
    }
    if (spec.userId === undefined) {
      throw new ScmServiceError(
        'install',
        'host_failed',
        'the real service needs the account (DOMAIN\\user), and it is not known',
      );
    }
    const host = this.#host(context, 'install');
    const hasVariable = (this.#deps.env[scm.passwordEnv] ?? '') !== '';
    if (!hasVariable && !scm.hasTerminal) {
      throw new ScmServiceError(
        'install',
        'password_missing',
        `no password for the account: set ${scm.passwordEnv} or run the install in a terminal`,
      );
    }
    const args = [
      'install',
      '--name',
      this.#deps.name,
      '--account',
      spec.userId,
      '--data-dir',
      spec.dataDir,
      '--restart',
      spec.restart,
      '--stop-timeout',
      String(scm.stopTimeoutSeconds),
      '--password-env',
      scm.passwordEnv,
      ...(scm.start === 'immediate' ? ['--no-delayed-start'] : []),
      '--',
      spec.command.command,
      ...spec.command.args,
    ];
    // A service that is already there is replaced (the host refuses to install over one).
    if ((await this.#query(host)).installed) {
      await this.#step(
        host,
        ['uninstall', '--name', this.#deps.name],
        'service_uninstall',
        context,
        'uninstall',
      );
      if ((await this.#query(host)).installed) {
        throw new ScmServiceError('install', 'host_failed', 'the old service is still there');
      }
    }
    const done = await this.#step(host, args, 'service_install', context, 'install');
    if (!(await this.#query(host)).installed) {
      throw new ScmServiceError(
        'install',
        'host_failed',
        'the service was not created',
        'the host ended with 0, but the service is not there',
      );
    }
    const situations: ScmSituation[] = [
      { kind: 'installed', payload: { restart: spec.restart, start: scm.start } },
      ...(done?.warnings ?? []).map((warning): ScmSituation => ({
        kind: 'warning',
        payload: {
          what: warning.what,
          ...(warning.win32 === undefined ? {} : { win32: warning.win32 }),
        },
      })),
    ];
    return {
      location: this.#deps.name,
      notes: [
        ...(context?.elevator === undefined ? [] : (['needs_administrator'] as const)),
        'scm_service',
      ],
      situations,
    };
  }

  async uninstall(context?: ServiceInstallContext): Promise<void> {
    const host = this.#hostOrUndefined(context);
    if (host === undefined) return;
    if (!(await this.#query(host)).installed) return;
    await this.#step(
      host,
      ['uninstall', '--name', this.#deps.name],
      'service_uninstall',
      context,
      'uninstall',
    );
    if ((await this.#query(host)).installed) {
      throw new ScmServiceError(
        'uninstall',
        'host_failed',
        'the service is still there after the uninstall',
      );
    }
  }

  async status(context?: ServiceInstallContext): Promise<ServiceStatus> {
    const host = this.#hostOrUndefined(context);
    const query = host === undefined ? { installed: false } : await this.#query(host);
    if (!query.installed) {
      return { installed: false, location: this.#deps.name, backend: 'scm' };
    }
    return {
      installed: true,
      location: this.#deps.name,
      enabled: true,
      active: query.state === 'running' || query.state === 'start_pending',
      backend: 'scm',
    };
  }

  async start(context?: ServiceInstallContext): Promise<void> {
    const host = await this.#needInstalled(context, 'start');
    await this.#step(host, ['start', '--name', this.#deps.name], 'service_start', context, 'start');
    // Elevated, the host's output is lost: the state says whether it started.
    const query = await this.#query(host);
    if (query.state !== 'running' && query.state !== 'start_pending') {
      const logon = query.win32Exit === 1069;
      throw new ScmServiceError(
        'start',
        logon ? 'logon_failed' : 'host_failed',
        logon
          ? 'the service could not log on with its account (the password may have changed)'
          : 'the service did not start',
        `state ${query.state ?? 'unknown'}`,
        query.win32Exit,
      );
    }
  }

  async stop(context?: ServiceInstallContext): Promise<void> {
    const host = await this.#needInstalled(context, 'stop');
    await this.#step(host, ['stop', '--name', this.#deps.name], 'service_stop', context, 'stop');
  }

  async setPassword(context?: ServiceInstallContext): Promise<void> {
    const host = await this.#needInstalled(context, 'set_password');
    const account = await this.#account(host);
    if (account === undefined) {
      throw new ScmServiceError(
        'set_password',
        'host_failed',
        'the account of the service is not known',
      );
    }
    const passwordEnv = context?.scmPasswordEnv;
    await this.#step(
      host,
      [
        'set-password',
        '--name',
        this.#deps.name,
        '--account',
        account,
        ...(passwordEnv === undefined ? [] : ['--password-env', passwordEnv]),
      ],
      'service_password',
      context,
      'set_password',
    );
  }

  #hostOrUndefined(context: ServiceInstallContext | undefined): string | undefined {
    const found = locateScmHost({
      configuredPath: context?.scmHostPath,
      execPath: this.#deps.execPath,
      checkoutRoots: this.#deps.checkoutRoots,
      exists: this.#deps.exists,
    });
    return found.found ? found.path : undefined;
  }

  #host(context: ServiceInstallContext | undefined, action: ScmAction): string {
    const host = this.#hostOrUndefined(context);
    if (host === undefined) {
      throw new ScmServiceError(
        action,
        'host_missing',
        `${SCM_HOST_FILE} was not found (service.windows_scm_host_path, or beside ot.exe)`,
      );
    }
    return host;
  }

  async #needInstalled(
    context: ServiceInstallContext | undefined,
    action: ScmAction,
  ): Promise<string> {
    const host = this.#host(context, action);
    if (!(await this.#query(host)).installed) {
      throw new ServiceError('not_installed', `the service ${this.#deps.name} is not installed`);
    }
    return host;
  }

  /** The account of the service, as `query` prints it (for `set-password`). */
  async #account(host: string): Promise<string | undefined> {
    const result = await this.#deps.run(host, ['query', '--name', this.#deps.name]);
    return result.code === 0 ? parseHostOutput(result.stdout).values.get('account') : undefined;
  }

  async #query(host: string): Promise<ScmQuery> {
    const result = await this.#deps.run(host, ['query', '--name', this.#deps.name]);
    if (result.code !== 0) return { installed: false };
    const { values } = parseHostOutput(result.stdout);
    if (values.get('installed') !== 'true') return { installed: false };
    const exit = Number(values.get('win32_exit'));
    return {
      installed: true,
      state: values.get('state'),
      win32Exit: Number.isInteger(exit) ? exit : undefined,
    };
  }

  /**
   * One management step of the host. Elevated when the context has an elevator (the result is then
   * read by the caller with `query`), else run as it is and read from its exit code and output.
   */
  async #step(
    host: string,
    args: readonly string[],
    purpose: ElevationPurpose,
    context: ServiceInstallContext | undefined,
    action: ScmAction,
  ): Promise<HostOutput | undefined> {
    if (context?.elevator !== undefined) {
      const outcome = await context.elevator.request({ command: host, args, purpose });
      if (outcome.kind === 'done') return undefined;
      // The administrator was asked for and the host ran, and it failed: a failure of the host.
      // Denied, no helper, unsupported and print are the person's or the system's, not the host's.
      if (outcome.kind === 'failed' && outcome.reason === 'failed') {
        throw new ScmServiceError(
          action,
          'host_failed',
          `${SCM_HOST_FILE} failed as the administrator`,
          outcome.detail ?? '',
        );
      }
      throw new ServiceElevationError(outcome);
    }
    const result = await this.#deps.run(host, args);
    if (result.code === 0) return parseHostOutput(result.stdout);
    if (result.spawnFailed === true) {
      throw new ScmServiceError(
        action,
        'host_missing',
        `${SCM_HOST_FILE} could not be started`,
        result.stderr.trim(),
      );
    }
    const failure = scmFailureOfExit(result.code);
    const info = describe(result);
    throw new ScmServiceError(
      action,
      failure.reason,
      `${SCM_HOST_FILE} ${args[0] ?? ''} failed`,
      info.text,
      failure.win32 ?? info.win32,
    );
  }
}
