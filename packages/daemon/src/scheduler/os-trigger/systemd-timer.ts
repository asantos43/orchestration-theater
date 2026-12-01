// SPDX-License-Identifier: MPL-2.0
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  OS_TRIGGER_ID_PATTERN,
  OsTriggerError,
  type OsTrigger,
  type OsTriggerInfo,
  type OsTriggerSetResult,
  type OsTriggerSpec,
} from '@otheater/core';
import type { CommandResult, CommandRunner } from '../../service/command-runner.js';
import { readOrUndefined } from '../../service/launchd.js';
import { systemdQuote } from '../../service/systemd.js';
import { utcCalendarText } from './time.js';

/** What names the units of the product's triggers: `otheater-run-<id>.timer` and `.service`. */
export const SYSTEMD_TRIGGER_PREFIX = 'otheater-run-';

/** The unit of the trigger, without the extension. */
export const systemdTriggerName = (prefix: string, id: string): string => `${prefix}${id}`;

/**
 * The `.timer` of the trigger. Pure. `OnCalendar` holds the absolute moment in UTC (so the time zone
 * of the machine or a change of it cannot move it); `WakeSystem=true` asks the system to leave
 * suspend for it and `Persistent=true` runs it at the next start when the moment passed with the
 * machine off.
 */
export function renderSystemdTimer(spec: OsTriggerSpec, prefix = SYSTEMD_TRIGGER_PREFIX): string {
  const name = systemdTriggerName(prefix, spec.id);
  return [
    '# Written by OTheater (the wake-up trigger of the scheduler). It is rewritten when the next moment changes.',
    '[Unit]',
    `Description=OTheater wake-up trigger (${spec.id})`,
    '',
    '[Timer]',
    `OnCalendar=${utcCalendarText(spec.at)}`,
    'WakeSystem=true',
    'Persistent=true',
    `Unit=${name}.service`,
    '',
    '[Install]',
    'WantedBy=timers.target',
    '',
  ].join('\n');
}

/** The `.service` the timer starts: `ot run` once, then it ends. Pure. */
export function renderSystemdTriggerService(spec: OsTriggerSpec): string {
  const exec = [spec.command.command, ...spec.command.args].map(systemdQuote).join(' ');
  const lines = [
    '# Written by OTheater (the wake-up trigger of the scheduler). It is rewritten when the next moment changes.',
    '[Unit]',
    `Description=OTheater wake-up (${spec.id})`,
    '',
    '[Service]',
    'Type=oneshot',
    `ExecStart=${exec}`,
  ];
  if (spec.path !== undefined) lines.push(`Environment=${systemdQuote(`PATH=${spec.path}`)}`);
  lines.push('');
  return lines.join('\n');
}

export interface SystemdTimerDeps {
  /** The folder above `systemd/user` (see `systemdConfigHome`). */
  readonly configHome: string;
  readonly run: CommandRunner;
  /** Default {@link SYSTEMD_TRIGGER_PREFIX}; the real tests give their own, never the product's. */
  readonly prefix?: string | undefined;
  /**
   * The environment of the daemon and the numeric id of its user (Phase 10b, P4). A daemon that the
   * manager of the user started at boot (`service.linux_scope: user_linger`) has `XDG_RUNTIME_DIR`
   * already; one started some other way with no login may not, and `systemctl --user` needs it to
   * find the manager. With both, the variable is filled in (`/run/user/<uid>`, where the manager
   * of a user lives) only when it is missing. Never a session is asked for.
   */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly uid?: number | undefined;
}

/**
 * The variables `systemctl --user` needs when the environment has none (no login session set them).
 * Pure. Empty when the environment has `XDG_RUNTIME_DIR` or when the user id is not known.
 */
export function userManagerEnv(
  env: Readonly<Record<string, string | undefined>> | undefined,
  uid: number | undefined,
): Readonly<Record<string, string>> | undefined {
  if (env === undefined || uid === undefined) return undefined;
  const added: Record<string, string> = {};
  const runtime = env.XDG_RUNTIME_DIR;
  const dir = runtime === undefined || runtime === '' ? `/run/user/${String(uid)}` : runtime;
  if (runtime === undefined || runtime === '') added.XDG_RUNTIME_DIR = dir;
  const bus = env.DBUS_SESSION_BUS_ADDRESS;
  if (bus === undefined || bus === '') added.DBUS_SESSION_BUS_ADDRESS = `unix:path=${dir}/bus`;
  return Object.keys(added).length === 0 ? undefined : added;
}

const NO_SESSION = /Failed to connect to (user )?bus|No medium found|XDG_RUNTIME_DIR/i;

/**
 * A trigger as a timer of `systemd --user` with its oneshot service. It never runs `loginctl
 * enable-linger` itself (the install of the service does, `service.linux_scope: user_linger`):
 * with linger the manager of the user is up from the boot, so the timer rings with no session
 * (Phase 10b, P4). Without linger it rings only while the user is logged on, as in Phase 9b.
 */
export class SystemdTimerTrigger implements OsTrigger {
  readonly kind = 'systemd' as const;
  readonly #deps: SystemdTimerDeps;
  readonly #dir: string;
  readonly #prefix: string;

  constructor(deps: SystemdTimerDeps) {
    this.#deps = deps;
    this.#dir = join(deps.configHome, 'systemd', 'user');
    this.#prefix = deps.prefix ?? SYSTEMD_TRIGGER_PREFIX;
  }

  async set(spec: OsTriggerSpec): Promise<OsTriggerSetResult> {
    const name = systemdTriggerName(this.#prefix, spec.id);
    const timerFile = join(this.#dir, `${name}.timer`);
    const serviceFile = join(this.#dir, `${name}.service`);
    const timer = renderSystemdTimer(spec, this.#prefix);
    const service = renderSystemdTriggerService(spec);
    const same =
      (await readOrUndefined(timerFile)) === timer &&
      (await readOrUndefined(serviceFile)) === service;
    if (same) return { changed: false, location: timerFile };
    await mkdir(this.#dir, { recursive: true });
    await writeFile(serviceFile, service, { mode: 0o644 });
    await writeFile(timerFile, timer, { mode: 0o644 });
    this.#must(await this.#ctl(['daemon-reload']), 'systemctl daemon-reload');
    this.#must(await this.#ctl(['enable', `${name}.timer`]), `systemctl enable ${name}.timer`);
    // A running timer keeps the moment it was started with: the restart arms the new one.
    this.#must(await this.#ctl(['restart', `${name}.timer`]), `systemctl restart ${name}.timer`);
    return { changed: true, location: timerFile };
  }

  async remove(id: string): Promise<void> {
    const name = systemdTriggerName(this.#prefix, id);
    const timerFile = join(this.#dir, `${name}.timer`);
    const serviceFile = join(this.#dir, `${name}.service`);
    const there =
      (await readOrUndefined(timerFile)) !== undefined ||
      (await readOrUndefined(serviceFile)) !== undefined;
    if (!there) return;
    await this.#ctl(['disable', '--now', `${name}.timer`]);
    await rm(timerFile, { force: true });
    await rm(serviceFile, { force: true });
    this.#must(await this.#ctl(['daemon-reload']), 'systemctl daemon-reload');
  }

  async list(): Promise<readonly OsTriggerInfo[]> {
    let names: string[];
    try {
      names = await readdir(this.#dir);
    } catch {
      return [];
    }
    const found: OsTriggerInfo[] = [];
    for (const file of names.sort()) {
      if (!file.startsWith(this.#prefix) || !file.endsWith('.timer')) continue;
      const id = file.slice(this.#prefix.length, -'.timer'.length);
      if (OS_TRIGGER_ID_PATTERN.test(id)) found.push({ id });
    }
    return found;
  }

  #ctl(args: readonly string[]): Promise<CommandResult> {
    const env = userManagerEnv(this.#deps.env, this.#deps.uid);
    return this.#deps.run(
      'systemctl',
      ['--user', ...args],
      env === undefined ? undefined : { env },
    );
  }

  #must(result: CommandResult, what: string): void {
    if (result.code === 0) return;
    const noSession = result.spawnFailed === true || NO_SESSION.test(result.stderr);
    throw new OsTriggerError(
      noSession ? 'unavailable' : 'command_failed',
      `${what} failed`,
      (result.stderr || result.stdout).trim(),
    );
  }
}
