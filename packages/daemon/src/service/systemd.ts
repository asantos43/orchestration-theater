// SPDX-License-Identifier: MPL-2.0
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import type { ElevationPurpose } from '@otheater/protocol';
import type { CommandRunner, CommandResult } from './command-runner.js';
import { ServiceElevationError } from './elevation-error.js';
import { shellQuote, type ElevatorPort } from './elevator-port.js';
import { readOrUndefined } from './launchd.js';
import {
  ServiceError,
  type InstallResult,
  type ServiceInstallContext,
  type ServiceInstallNote,
  type ServiceManager,
  type ServiceSpec,
  type ServiceStatus,
} from './types.js';

/** Where the user units live: `$XDG_CONFIG_HOME/systemd/user`, or `~/.config/systemd/user`. */
export function systemdUnitPath(configHome: string, id: string): string {
  return join(configHome, 'systemd', 'user', `${id}.service`);
}

/** The folder above `systemd/user`: `XDG_CONFIG_HOME` when it is absolute (as the XDG spec says), else `~/.config`. */
export function systemdConfigHome(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): string {
  const xdg = env.XDG_CONFIG_HOME;
  return xdg?.startsWith('/') === true ? xdg : join(home, '.config');
}

const SAFE_WORD = /^[A-Za-z0-9_@+=:,./-]+$/;

/** One word of `ExecStart=` or `Environment=`: systemd splits on spaces and reads C-style quotes; `%` and `$` are specifiers. */
export function systemdQuote(word: string): string {
  const escaped = word.replaceAll('%', '%%').replaceAll('$', '$$$$');
  if (SAFE_WORD.test(word)) return escaped;
  return `"${escaped.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n')}"`;
}

const RESTART = { on_failure: 'on-failure', always: 'always', never: 'no' } as const;

/** Where the units of the system live (Phase 10b, P2a; `service.linux_scope: system`). */
export const SYSTEMD_SYSTEM_UNIT_DIR = '/etc/systemd/system';

/** The account the unit of the system runs as (`User=` and `Group=`). */
export interface SystemdAccount {
  readonly user: string;
  /** Absent: systemd uses the primary group of the user. */
  readonly group?: string | undefined;
}

/**
 * The text of the unit. Pure: the reference files of the test are compared with it. [proposta] With
 * `spec.scope: system` (and an `account`) it is the unit of the system: `User=`, `Group=` and
 * `WantedBy=multi-user.target`; otherwise it is the unit of `systemd --user` (`default.target`).
 */
export function renderSystemdUnit(spec: ServiceSpec, account?: SystemdAccount): string {
  const exec = [spec.command.command, ...spec.command.args].map(systemdQuote).join(' ');
  const lines = [
    '# Written by "ot service install" (OTheater). A new install rewrites this file.',
    '[Unit]',
    'Description=OTheater daemon (Orchestration Theater)',
  ];
  if (spec.scope === 'system' && account !== undefined) lines.push('After=network.target');
  lines.push(
    // A second start on the same data folder exits with an error (the instance lock): without a
    // limit, `Restart=on-failure` would try again every RestartSec for ever.
    'StartLimitIntervalSec=300',
    'StartLimitBurst=5',
    '',
    '[Service]',
    'Type=simple',
  );
  if (spec.scope === 'system' && account !== undefined) {
    lines.push(`User=${systemdQuote(account.user)}`);
    if (account.group !== undefined) lines.push(`Group=${systemdQuote(account.group)}`);
    // The password of the vault, sealed with the host key: systemd opens it for the daemon (P3a).
    if (spec.credential !== undefined) {
      lines.push(
        `LoadCredentialEncrypted=${systemdQuote(`${spec.credential.name}:${spec.credential.path}`)}`,
      );
    }
  }
  lines.push(
    `ExecStart=${exec}`,
    `Restart=${RESTART[spec.restart]}`,
    'RestartSec=5',
    'TimeoutStopSec=30',
  );
  if (spec.path !== undefined) lines.push(`Environment=${systemdQuote(`PATH=${spec.path}`)}`);
  const target = spec.scope === 'system' && account !== undefined ? 'multi-user' : 'default';
  lines.push('', '[Install]', `WantedBy=${target}.target`, '');
  return lines.join('\n');
}

export interface SystemdDeps {
  readonly id: string;
  /** The folder above `systemd/user` (see {@link systemdConfigHome}). */
  readonly configHome: string;
  readonly run: CommandRunner;
  /** Where the units of the system are (default {@link SYSTEMD_SYSTEM_UNIT_DIR}); tests give a temp folder. */
  readonly systemUnitDir?: string | undefined;
  /** The login name of the user the service is for (default: the user of this process). */
  readonly user?: string | undefined;
  /** Its primary group (default: asked with `id -gn`; no answer leaves `Group=` out). */
  readonly group?: string | undefined;
}

const NO_SESSION = /Failed to connect to (user )?bus|No medium found|XDG_RUNTIME_DIR/i;

/** What one request to the elevator is: the command, why, and what to throw when there is no elevator. */
interface ElevatedStep {
  readonly command: string;
  readonly args: readonly string[];
  readonly purpose: ElevationPurpose;
  readonly noElevator: ServiceError;
}

/**
 * `systemd --user`: a unit, enabled for `default.target`. With `autostart: boot` (Phase 10b, P2a;
 * architecture 5.21) there are two shapes, by `spec.scope`:
 * - `user` (`service.linux_scope: user_linger`): the same unit, and `loginctl enable-linger <user>`
 *   so the user manager (and the unit) start at boot. The install notes in a file beside the
 *   unit whether it was the install that turned `linger` on; the uninstall turns it off only then.
 * - `system` (`service.linux_scope: system`): a unit in `/etc/systemd/system` with `User=`, written
 *   and enabled through the {@link ElevatorPort} in one request.
 * `status` and `uninstall` know both. Whatever needs the administrator is first tried as the user
 * (polkit often allows `enable-linger`) and then asked through the elevator of the call.
 */
export class SystemdServiceManager implements ServiceManager {
  readonly kind = 'systemd' as const;
  readonly id: string;
  readonly #deps: SystemdDeps;
  readonly #file: string;
  readonly #systemFile: string;
  readonly #lingerMark: string;
  readonly #unit: string;

  constructor(deps: SystemdDeps) {
    this.#deps = deps;
    this.id = deps.id;
    this.#file = systemdUnitPath(deps.configHome, deps.id);
    this.#systemFile = join(deps.systemUnitDir ?? SYSTEMD_SYSTEM_UNIT_DIR, `${deps.id}.service`);
    this.#lingerMark = join(deps.configHome, 'otheater', `${deps.id}.linger`);
    this.#unit = `${deps.id}.service`;
  }

  async install(spec: ServiceSpec, context: ServiceInstallContext = {}): Promise<InstallResult> {
    if (spec.autostart === 'boot' && spec.scope === 'system') {
      return this.#installSystem(spec, context);
    }
    const notes: ServiceInstallNote[] = [];
    // Linger first: when it needs the administrator and the person only gets the command printed,
    // nothing else was written yet.
    if (spec.autostart === 'boot') await this.#ensureLinger(context, notes);
    const unit = renderSystemdUnit(spec);
    // The same unit is left as it is (no daemon-reload); a different one (an older command) is rewritten.
    const unchanged = (await readOrUndefined(this.#file)) === unit;
    if (!unchanged) {
      await mkdir(dirname(this.#file), { recursive: true });
      await writeFile(this.#file, unit, { mode: 0o644 });
      this.#must(await this.#ctl(['daemon-reload']), 'systemctl daemon-reload');
    }
    if (spec.autostart === 'manual') {
      await this.#ctl(['disable', this.#unit]);
    } else {
      this.#must(await this.#ctl(['enable', this.#unit]), `systemctl enable ${this.#unit}`);
    }
    if (unchanged) notes.push('unchanged');
    return { location: this.#file, notes };
  }

  async uninstall(context: ServiceInstallContext = {}): Promise<void> {
    if (await this.#exists(this.#systemFile)) await this.#uninstallSystem(context);
    if (await this.#exists(this.#file)) {
      await this.#ctl(['stop', this.#unit]);
      await this.#ctl(['disable', this.#unit]);
      await rm(this.#file, { force: true });
      await this.#ctl(['daemon-reload']);
    }
    // After the unit: a failure here keeps the mark, so the next uninstall tries again.
    await this.#dropLinger(context);
  }

  async status(): Promise<ServiceStatus> {
    if (await this.#exists(this.#systemFile)) {
      const enabled = await this.#ctl(['is-enabled', this.#unit], false);
      const active = await this.#ctl(['is-active', this.#unit], false);
      return {
        installed: true,
        location: this.#systemFile,
        scope: 'system',
        enabled: enabled.stdout.trim().startsWith('enabled'),
        active: active.stdout.trim() === 'active',
      };
    }
    if (!(await this.#exists(this.#file))) return { installed: false, location: this.#file };
    const enabled = await this.#ctl(['is-enabled', this.#unit]);
    const active = await this.#ctl(['is-active', this.#unit]);
    if (this.#noSession(enabled) && this.#noSession(active)) {
      return { installed: true, location: this.#file, scope: 'user', note: 'no_session' };
    }
    return {
      installed: true,
      location: this.#file,
      scope: 'user',
      enabled: enabled.stdout.trim().startsWith('enabled'),
      active: active.stdout.trim() === 'active',
      linger: await this.#lingerOn(),
      lingerByInstall: await this.#exists(this.#lingerMark),
    };
  }

  async start(context: ServiceInstallContext = {}): Promise<void> {
    if (await this.#exists(this.#systemFile)) {
      await this.#systemctlOfSystem('start', 'service_start', context);
      return;
    }
    await this.#needInstalled();
    this.#must(await this.#ctl(['start', this.#unit]), `systemctl start ${this.#unit}`);
  }

  async stop(context: ServiceInstallContext = {}): Promise<void> {
    if (await this.#exists(this.#systemFile)) {
      await this.#systemctlOfSystem('stop', 'service_stop', context);
      return;
    }
    await this.#needInstalled();
    this.#must(await this.#ctl(['stop', this.#unit]), `systemctl stop ${this.#unit}`);
  }

  // --- linger (`user_linger`) ---

  /** The user the service is for: the unit and `linger` are theirs. */
  #user(): string {
    const named = this.#deps.user ?? safeUserName();
    if (named === undefined || named === '') {
      throw new ServiceError('command_failed', 'cannot tell which user the service is for');
    }
    return named;
  }

  /** Whether `linger` is on for the user; `undefined` when `loginctl` is not there. */
  async #lingerOn(): Promise<boolean | undefined> {
    const result = await this.#deps.run('loginctl', [
      'show-user',
      this.#user(),
      '--property=Linger',
    ]);
    if (result.spawnFailed === true) return undefined;
    return /^Linger=yes$/m.test(result.stdout);
  }

  /**
   * Turns `linger` on for the user, as the user first and through the elevator when the system
   * says no. It marks the folder of the unit only when this call was the one that turned it on.
   */
  async #ensureLinger(context: ServiceInstallContext, notes: ServiceInstallNote[]): Promise<void> {
    if ((await this.#lingerOn()) === true) return; // Already on: the mark (if any) is not touched.
    const user = this.#user();
    const direct = await this.#deps.run('loginctl', ['enable-linger', user]);
    if (direct.code !== 0) {
      if (direct.spawnFailed === true) {
        throw new ServiceError('unavailable', 'loginctl is not available', direct.stderr.trim());
      }
      await this.#elevate(context.elevator, {
        command: 'loginctl',
        args: ['enable-linger', user],
        purpose: 'linger',
        noElevator: new ServiceError(
          'command_failed',
          'loginctl enable-linger failed',
          (direct.stderr || direct.stdout).trim(),
        ),
      });
      notes.push('needs_administrator');
    }
    await mkdir(dirname(this.#lingerMark), { recursive: true });
    await writeFile(
      this.#lingerMark,
      'linger was turned on by "ot service install"; "ot service uninstall" turns it off.\n',
      { mode: 0o644 },
    );
    notes.push('linger_enabled');
  }

  /** Turns `linger` off, but only when the install turned it on (the mark is there). */
  async #dropLinger(context: ServiceInstallContext): Promise<void> {
    if (!(await this.#exists(this.#lingerMark))) return;
    const user = this.#user();
    const direct = await this.#deps.run('loginctl', ['disable-linger', user]);
    if (direct.code !== 0) {
      await this.#elevate(context.elevator, {
        command: 'loginctl',
        args: ['disable-linger', user],
        purpose: 'linger',
        noElevator: new ServiceError(
          'command_failed',
          'loginctl disable-linger failed',
          (direct.stderr || direct.stdout).trim(),
        ),
      });
    }
    await rm(this.#lingerMark, { force: true });
  }

  // --- the unit of the system (`system`) ---

  async #account(): Promise<SystemdAccount> {
    const user = this.#user();
    if (this.#deps.group !== undefined) return { user, group: this.#deps.group };
    const asked = await this.#deps.run('id', ['-gn', user]);
    const group = asked.code === 0 ? asked.stdout.trim() : '';
    return group === '' ? { user } : { user, group };
  }

  async #installSystem(spec: ServiceSpec, context: ServiceInstallContext): Promise<InstallResult> {
    const unit = renderSystemdUnit(spec, await this.#account());
    const unchanged = (await readOrUndefined(this.#systemFile)) === unit;
    // The unit of the user (an older `logon` install) would start a second daemon on the same data
    // folder: it is switched off, not removed (a failure here changes nothing).
    if (await this.#exists(this.#file)) await this.#ctl(['disable', this.#unit]);
    if (unchanged) {
      const enabled = await this.#ctl(['is-enabled', this.#unit], false);
      if (enabled.stdout.trim().startsWith('enabled')) {
        return { location: this.#systemFile, notes: ['unchanged'] };
      }
    }

    // The unit is written as the user, in the data folder, and put in place by the administrator:
    // one request, so one password. [proposta] `install` makes it owned by root.
    const staged = join(spec.dataDir, 'service', `${this.#unit}.staged`);
    await mkdir(dirname(staged), { recursive: true });
    await writeFile(staged, unit, { mode: 0o600 });
    const script = [
      `install -m 0644 -o root -g root ${shellQuote(staged)} ${shellQuote(this.#systemFile)}`,
      'systemctl daemon-reload',
      `systemctl enable --now ${shellQuote(this.#unit)}`,
    ].join(' && ');
    try {
      await this.#elevate(context.elevator, {
        command: 'sh',
        args: ['-c', script],
        purpose: 'service_install',
        noElevator: noElevatorError(),
      });
    } catch (error) {
      // A printed command still reads the staged file; every other end removes it.
      const printed = error instanceof ServiceElevationError && error.outcome.kind === 'printed';
      if (!printed) await rm(staged, { force: true });
      throw error;
    }
    await rm(staged, { force: true });
    return { location: this.#systemFile, notes: ['needs_administrator'] };
  }

  async #uninstallSystem(context: ServiceInstallContext): Promise<void> {
    const script = [
      `systemctl disable --now ${shellQuote(this.#unit)}`,
      `rm -f ${shellQuote(this.#systemFile)}`,
      'systemctl daemon-reload',
    ].join('; ');
    await this.#elevate(context.elevator, {
      command: 'sh',
      args: ['-c', script],
      purpose: 'service_uninstall',
      noElevator: noElevatorError(),
    });
  }

  /** `systemctl start|stop` of the unit of the system: as the user (polkit) first, then elevated. */
  async #systemctlOfSystem(
    verb: 'start' | 'stop',
    purpose: ElevationPurpose,
    context: ServiceInstallContext,
  ): Promise<void> {
    const direct = await this.#ctl([verb, this.#unit], false);
    if (direct.code === 0) return;
    await this.#elevate(context.elevator, {
      command: 'systemctl',
      args: [verb, this.#unit],
      purpose,
      noElevator: new ServiceError(
        'command_failed',
        `systemctl ${verb} ${this.#unit} failed`,
        (direct.stderr || direct.stdout).trim(),
      ),
    });
  }

  /**
   * One request to the elevator. Without an elevator, `noElevator` is thrown; a request that was
   * only printed or that failed is thrown as {@link ServiceElevationError}, which the command turns
   * into its message and exit code.
   */
  async #elevate(elevator: ElevatorPort | undefined, step: ElevatedStep): Promise<void> {
    if (elevator === undefined) throw step.noElevator;
    const result = await elevator.request({
      command: step.command,
      args: step.args,
      purpose: step.purpose,
    });
    if (result.kind !== 'done') throw new ServiceElevationError(result);
  }

  // --- the calls to systemctl and the files ---

  /** `systemctl`, of the user (`--user`) or, with `user: false`, of the system (reads need no administrator). */
  #ctl(args: readonly string[], user = true): Promise<CommandResult> {
    return this.#deps.run('systemctl', user ? ['--user', ...args] : [...args]);
  }

  #noSession(result: CommandResult): boolean {
    return result.spawnFailed === true || NO_SESSION.test(result.stderr);
  }

  #must(result: CommandResult, what: string): void {
    if (result.code === 0) return;
    throw new ServiceError(
      this.#noSession(result) ? 'unavailable' : 'command_failed',
      `${what} failed`,
      (result.stderr || result.stdout).trim(),
    );
  }

  async #exists(file: string): Promise<boolean> {
    try {
      await readFile(file);
      return true;
    } catch {
      return false;
    }
  }

  async #needInstalled(): Promise<void> {
    if (!(await this.#exists(this.#file))) {
      throw new ServiceError('not_installed', `the service ${this.#deps.id} is not installed`);
    }
  }
}

function noElevatorError(): ServiceError {
  return new ServiceError(
    'command_failed',
    'this step needs the administrator and there is no way to ask for it',
  );
}

/** The login name of this process, or `undefined` where the system has no entry for it. */
function safeUserName(): string | undefined {
  try {
    return userInfo().username;
  } catch {
    return undefined;
  }
}
