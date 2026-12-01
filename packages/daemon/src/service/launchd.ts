// SPDX-License-Identifier: MPL-2.0
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, posix } from 'node:path';
import type { CommandResult, CommandRunner } from './command-runner.js';
import { requestElevated, ServiceElevationError } from './elevation-error.js';
import { shellQuote, type ElevationRequest, type ElevatorPort } from './elevator-port.js';
import {
  ServiceError,
  type InstallResult,
  type ServiceInstallContext,
  type ServiceInstallNote,
  type ServiceManager,
  type ServiceSpec,
  type ServiceStatus,
} from './types.js';

/**
 * `~/Library/LaunchAgents/<label>.plist`: a LaunchAgent of the user. launchd exists only on macOS, so
 * the paths are POSIX on every host (the definitions are also rendered and tested elsewhere).
 */
export function launchAgentPath(home: string, id: string): string {
  return posix.join(home, 'Library', 'LaunchAgents', `${id}.plist`);
}

/** Where the LaunchDaemons of the machine live (Phase 10b, P2c): only the administrator writes there. */
export const LAUNCH_DAEMONS_DIR = '/Library/LaunchDaemons';

/** `/Library/LaunchDaemons/<label>.plist`: a LaunchDaemon, started by the machine for a user. */
export function launchDaemonPath(id: string, dir: string = LAUNCH_DAEMONS_DIR): string {
  return posix.join(dir, `${id}.plist`);
}

export function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/** Where launchd writes what the daemon prints (launchd has no journal). */
export function launchdLogFile(dataDir: string): string {
  return posix.join(dataDir, 'logs', 'service.log');
}

/**
 * The text of the plist. Pure. `RunAtLoad` follows `autostart` (`logon` and `boot` load the job as
 * soon as launchd reads it: at the login for a LaunchAgent, at the boot for a LaunchDaemon); the
 * restart rule is `KeepAlive`: `on_failure` is "keep it alive unless it exited cleanly", `always` is
 * plain `KeepAlive`, `never` has none. With `autostart: manual` there is no `KeepAlive` either:
 * launchd would start the job as soon as it is loaded (at the next login), which is what `manual`
 * says no to.
 *
 * With `scope: system` (Phase 10b, P2c; N370) the plist is a LaunchDaemon: it names the user it
 * runs as (`UserName`, from `spec.userId`; without it launchd would run the daemon as root) and,
 * since a job of the system has no login to give it a home folder, `home` goes into the
 * environment, which the Keychain and the folders of the clients need. [N] Whether launchd gives a
 * `UserName` job a `HOME` by itself is not measured; the line is harmless where it does.
 */
export function renderLaunchdPlist(spec: ServiceSpec, home?: string): string {
  const str = (value: string): string => `<string>${escapeXml(value)}</string>`;
  const system = spec.scope === 'system';
  if (system && (spec.userId === undefined || spec.userId === '')) {
    throw new ServiceError(
      'command_failed',
      'a LaunchDaemon needs the name of the user it runs as (UserName), and it is unknown',
    );
  }
  const loaded = spec.autostart !== 'manual';
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<!-- Written by "ot service install" (OTheater). A new install rewrites this file. -->',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    `  ${str(spec.id)}`,
  ];
  if (system && spec.userId !== undefined) {
    lines.push('  <key>UserName</key>', `  ${str(spec.userId)}`);
  }
  lines.push(
    '  <key>ProgramArguments</key>',
    '  <array>',
    ...[spec.command.command, ...spec.command.args].map((word) => `    ${str(word)}`),
    '  </array>',
    '  <key>RunAtLoad</key>',
    loaded ? '  <true/>' : '  <false/>',
  );
  if (loaded && spec.restart === 'always') {
    lines.push('  <key>KeepAlive</key>', '  <true/>');
  } else if (loaded && spec.restart === 'on_failure') {
    lines.push(
      '  <key>KeepAlive</key>',
      '  <dict>',
      '    <key>SuccessfulExit</key>',
      '    <false/>',
      '  </dict>',
    );
  }
  lines.push('  <key>StandardOutPath</key>', `  ${str(launchdLogFile(spec.dataDir))}`);
  lines.push('  <key>StandardErrorPath</key>', `  ${str(launchdLogFile(spec.dataDir))}`);
  const environment: [string, string][] = [];
  if (spec.path !== undefined) environment.push(['PATH', spec.path]);
  if (system && home !== undefined) environment.push(['HOME', home]);
  if (environment.length > 0) {
    lines.push('  <key>EnvironmentVariables</key>', '  <dict>');
    for (const [name, value] of environment) {
      lines.push(`    <key>${name}</key>`, `    ${str(value)}`);
    }
    lines.push('  </dict>');
  }
  lines.push('</dict>', '</plist>', '');
  return lines.join('\n');
}

export interface LaunchdDeps {
  readonly id: string;
  readonly home: string;
  /** The numeric user id (`process.getuid()`): the agent lives in the domain `gui/<uid>`. */
  readonly uid: number;
  readonly run: CommandRunner;
  /** Where the LaunchDaemons live (default {@link LAUNCH_DAEMONS_DIR}); a test gives a temp folder. */
  readonly daemonsDir?: string | undefined;
}

/** `launchctl print` of a job that is not there answers 113 ("Could not find service"). */
function isNotLoaded(result: CommandResult): boolean {
  return result.code === 113 || /could not find service|not found/i.test(result.stderr);
}

/** The administrator's `launchctl print` of the job, quiet: a test of "is it loaded" for a script. */
function printQuiet(target: string): string {
  return `/bin/launchctl print ${shellQuote(target)} >/dev/null 2>&1`;
}

/**
 * The service of macOS. `scope: user` is a LaunchAgent loaded by `launchctl bootstrap gui/<uid>`.
 * [N] `bootstrap` needs the graphical session of the user, which a macOS runner may not have: then
 * the install fails with `unavailable` after the plist is written, and the definition is still
 * checked by the tests.
 *
 * `scope: system` (Phase 10b, P2c; docs/31, D5, D10, D11) is a LaunchDaemon: the plist is written
 * in `/Library/LaunchDaemons` (owner root, mode 644) and loaded in the domain `system`, both by
 * the administrator through the {@link ElevatorPort} of the call context, in one request per step so the person is
 * asked once. The daemon runs as the user (`UserName`) and comes up with the machine, with nobody
 * logged in; `RunAtLoad` starts it as soon as it is loaded.
 */
export class LaunchdServiceManager implements ServiceManager {
  readonly kind = 'launchd' as const;
  readonly id: string;
  readonly #deps: LaunchdDeps;
  readonly #file: string;
  readonly #daemonFile: string;
  readonly #domain: string;
  readonly #target: string;
  readonly #systemTarget: string;

  constructor(deps: LaunchdDeps) {
    this.#deps = deps;
    this.id = deps.id;
    this.#file = launchAgentPath(deps.home, deps.id);
    this.#daemonFile = launchDaemonPath(deps.id, deps.daemonsDir);
    this.#domain = `gui/${String(deps.uid)}`;
    this.#target = `${this.#domain}/${deps.id}`;
    this.#systemTarget = `system/${deps.id}`;
  }

  async install(spec: ServiceSpec, context: ServiceInstallContext = {}): Promise<InstallResult> {
    await mkdir(dirname(launchdLogFile(spec.dataDir)), { recursive: true });
    return spec.scope === 'system'
      ? this.#installDaemon(spec, context)
      : this.#installAgent(spec, context);
  }

  async #installAgent(spec: ServiceSpec, context: ServiceInstallContext): Promise<InstallResult> {
    // The scope changed from the machine's to the user's: the LaunchDaemon of this id goes away first.
    if ((await readOrUndefined(this.#daemonFile)) !== undefined) {
      await this.#removeDaemon('service_install', context);
    }
    await mkdir(dirname(this.#file), { recursive: true });
    const plist = renderLaunchdPlist({ ...spec, id: this.#deps.id });
    // The same plist is left as it is, and a loaded job is not taken out (that would stop the daemon).
    const unchanged = (await readOrUndefined(this.#file)) === plist;
    if (!unchanged) {
      // A loaded job keeps its old definition: take it out first (not an error if it is not there).
      await this.#ctl(['bootout', this.#target]);
      await writeFile(this.#file, plist, { mode: 0o644 });
    }
    // `logon` and `boot` (with the LaunchAgent of `macos_scope: launch_agent`) load it: it comes up at the login.
    if (spec.autostart !== 'manual') {
      const loaded = unchanged && (await this.#ctl(['print', this.#target])).code === 0;
      if (!loaded) {
        this.#must(await this.#ctl(['bootstrap', this.#domain, this.#file]), 'launchctl bootstrap');
      }
    }
    return { location: this.#file, notes: this.#notes(spec, unchanged) };
  }

  async #installDaemon(spec: ServiceSpec, context: ServiceInstallContext): Promise<InstallResult> {
    const plist = renderLaunchdPlist({ ...spec, id: this.#deps.id }, this.#deps.home);
    // The LaunchAgent of the same id (a former install, or the user scope) would start a second daemon.
    if ((await readOrUndefined(this.#file)) !== undefined) {
      await this.#ctl(['bootout', this.#target]);
      await rm(this.#file, { force: true });
    }
    const load = spec.autostart !== 'manual';
    const unchanged = (await readOrUndefined(this.#daemonFile)) === plist;
    const file = shellQuote(this.#daemonFile);
    // `print` first, so a job that is already loaded is not loaded twice (`bootstrap` would fail).
    const loadStep = `${printQuiet(this.#systemTarget)} || /bin/launchctl bootstrap system ${file}`;
    let steps: string[];
    let staged: string | undefined;
    if (unchanged) {
      // Same file: only the loading may be missing, and `print` of the system may be unreadable
      // for the user, in which case the administrator's script decides.
      if (!load || (await this.#ctl(['print', this.#systemTarget])).code === 0) {
        return { location: this.#daemonFile, notes: this.#notes(spec, true) };
      }
      steps = [loadStep];
    } else {
      // The file is written in the data folder (the user's), and the administrator copies it.
      staged = posix.join(spec.dataDir, 'service', `${this.#deps.id}.plist`);
      await mkdir(dirname(staged), { recursive: true });
      await writeFile(staged, plist, { mode: 0o644 });
      steps = [
        `/bin/launchctl bootout ${shellQuote(this.#systemTarget)} >/dev/null 2>&1 || true`,
        `/usr/bin/install -m 644 -o root -g wheel ${shellQuote(staged)} ${file}`,
        ...(load ? [loadStep] : []),
      ];
    }
    try {
      await this.#elevate(context, {
        command: '/bin/sh',
        args: ['-c', ['set -e', ...steps].join('; ')],
        purpose: 'service_install',
      });
    } catch (error) {
      // `print` mode: the person runs the printed command, which reads the staged file.
      const printed = error instanceof ServiceElevationError && error.outcome.kind === 'printed';
      if (staged !== undefined && !printed) await rm(staged, { force: true });
      throw error;
    }
    if (staged !== undefined) await rm(staged, { force: true });
    const notes = this.#notes(spec, false);
    return { location: this.#daemonFile, notes: [...notes, 'needs_administrator'] };
  }

  #notes(spec: ServiceSpec, unchanged: boolean): ServiceInstallNote[] {
    const notes: ServiceInstallNote[] =
      spec.autostart === 'manual' && spec.restart !== 'never' ? ['no_restart_when_manual'] : [];
    if (unchanged) notes.push('unchanged');
    return notes;
  }

  async uninstall(context: ServiceInstallContext = {}): Promise<void> {
    await this.#ctl(['bootout', this.#target]);
    await rm(this.#file, { force: true });
    if ((await readOrUndefined(this.#daemonFile)) !== undefined) {
      await this.#removeDaemon('service_uninstall', context);
    }
  }

  /** Takes the LaunchDaemon out of the system domain and deletes its plist, as the administrator. */
  async #removeDaemon(
    purpose: 'service_install' | 'service_uninstall',
    context: ServiceInstallContext,
  ): Promise<void> {
    await this.#elevate(context, {
      command: '/bin/sh',
      args: [
        '-c',
        [
          'set -e',
          `if ${printQuiet(this.#systemTarget)}; then ${this.#bootoutSystem()}; fi`,
          `/bin/rm -f ${shellQuote(this.#daemonFile)}`,
        ].join('; '),
      ],
      purpose,
    });
  }

  async status(): Promise<ServiceStatus> {
    const scope = await this.#installedScope();
    if (scope === undefined) return { installed: false, location: this.#file };
    const system = scope === 'system';
    const location = system ? this.#daemonFile : this.#file;
    const printed = await this.#ctl(['print', system ? this.#systemTarget : this.#target]);
    if (printed.spawnFailed === true) return { installed: true, location, note: 'no_session' };
    const loaded = printed.code === 0;
    // [N] Whether `launchctl print system/<id>` answers to a user that is not root is not measured
    // (the CI job `macos-boot` reads it). Only a plain "not found" is taken as "not loaded"; any
    // other refusal leaves `enabled` and `active` unknown, and `ot service status` asks the daemon.
    if (system && !loaded && !isNotLoaded(printed)) return { installed: true, location };
    return {
      installed: true,
      location,
      enabled: loaded,
      active: loaded && /\bstate = running\b/.test(printed.stdout),
    };
  }

  async start(context: ServiceInstallContext = {}): Promise<void> {
    const scope = await this.#needInstalled();
    if (scope === 'system') {
      await this.#elevate(context, {
        command: '/bin/sh',
        args: [
          '-c',
          [
            'set -e',
            `${printQuiet(this.#systemTarget)} || /bin/launchctl bootstrap system ${shellQuote(this.#daemonFile)}`,
            `/bin/launchctl kickstart ${shellQuote(this.#systemTarget)}`,
          ].join('; '),
        ],
        purpose: 'service_start',
      });
      return;
    }
    if ((await this.#ctl(['print', this.#target])).code !== 0) {
      this.#must(await this.#ctl(['bootstrap', this.#domain, this.#file]), 'launchctl bootstrap');
    }
    this.#must(await this.#ctl(['kickstart', this.#target]), 'launchctl kickstart');
  }

  async stop(context: ServiceInstallContext = {}): Promise<void> {
    const scope = await this.#needInstalled();
    // `bootout` also keeps a `KeepAlive` job from coming back at once; `start` loads it again.
    if (scope === 'system') {
      // A job that is plainly not loaded needs no administrator.
      if (isNotLoaded(await this.#ctl(['print', this.#systemTarget]))) return;
      await this.#elevate(context, {
        command: '/bin/sh',
        args: ['-c', `if ${printQuiet(this.#systemTarget)}; then ${this.#bootoutSystem()}; fi`],
        purpose: 'service_stop',
      });
      return;
    }
    if ((await this.#ctl(['print', this.#target])).code !== 0) return;
    this.#must(await this.#ctl(['bootout', this.#target]), 'launchctl bootout');
  }

  /** One request to the elevator of the call; without one the step fails (never by surprise). */
  async #elevate(context: ServiceInstallContext, request: ElevationRequest): Promise<void> {
    const elevator: ElevatorPort | undefined = context.elevator;
    await requestElevated(
      elevator,
      request,
      new ServiceError(
        'command_failed',
        'this step needs the administrator and there is no way to ask for it',
      ),
    );
  }

  #bootoutSystem(): string {
    return `/bin/launchctl bootout ${shellQuote(this.#systemTarget)}`;
  }

  #ctl(args: readonly string[]): Promise<CommandResult> {
    return this.#deps.run('launchctl', args);
  }

  #must(result: CommandResult, what: string): void {
    if (result.code === 0) return;
    throw new ServiceError(
      result.spawnFailed === true ? 'unavailable' : 'command_failed',
      `${what} failed`,
      (result.stderr || result.stdout).trim(),
    );
  }

  /** Where the definition is: the machine's (LaunchDaemon) wins over the user's (LaunchAgent). */
  async #installedScope(): Promise<'system' | 'user' | undefined> {
    if ((await readOrUndefined(this.#daemonFile)) !== undefined) return 'system';
    if ((await readOrUndefined(this.#file)) !== undefined) return 'user';
    return undefined;
  }

  async #needInstalled(): Promise<'system' | 'user'> {
    const scope = await this.#installedScope();
    if (scope === undefined) {
      throw new ServiceError('not_installed', `the service ${this.#deps.id} is not installed`);
    }
    return scope;
  }
}

/** The text of a file, or `undefined` when it cannot be read (it is not there). */
export async function readOrUndefined(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return undefined;
  }
}
