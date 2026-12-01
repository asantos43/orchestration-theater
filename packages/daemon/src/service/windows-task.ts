// SPDX-License-Identifier: MPL-2.0
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CommandResult, CommandRunner } from './command-runner.js';
import { ServiceElevationError } from './elevation-error.js';
import { escapeXml } from './launchd.js';
import {
  ServiceError,
  type InstallResult,
  type ServiceInstallContext,
  type ServiceCommand,
  type ServiceInstallNote,
  type ServiceManager,
  type ServiceSpec,
  type ServiceStatus,
} from './types.js';

/**
 * One argument of a Windows command line, as `CommandLineToArgvW` (and the C runtime) read it:
 * quoted when it holds a space, a tab or a quote; the backslashes before a quote are doubled.
 */
export function quoteWindowsArg(arg: string): string {
  if (arg !== '' && !/[\s"]/.test(arg)) return arg;
  let out = '"';
  let backslashes = 0;
  for (const char of arg) {
    if (char === '\\') {
      backslashes += 1;
      continue;
    }
    if (char === '"') out += '\\'.repeat(backslashes * 2 + 1) + '"';
    else out += '\\'.repeat(backslashes) + char;
    backslashes = 0;
  }
  return `${out}${'\\'.repeat(backslashes * 2)}"`;
}

/**
 * What the task runs. `hidden` goes through `conhost.exe --headless`, which runs a console program
 * with no window **[N: not confirmed on a real Windows; `service.console: visible` is the way
 * out]**; `visible` runs the program as it is.
 */
export function taskAction(
  command: ServiceCommand,
  consoleMode: 'hidden' | 'visible',
): { readonly command: string; readonly args: string } {
  const words = [command.command, ...command.args].map(quoteWindowsArg);
  if (consoleMode === 'visible')
    return { command: command.command, args: words.slice(1).join(' ') };
  return { command: 'conhost.exe', args: ['--headless', ...words].join(' ') };
}

/**
 * The XML of the task (schema 1.4, Windows 10 and later). Pure. It carries no comment: the Task
 * Scheduler keeps its own copy and does not give one back [N: whether it accepts a comment is not confirmed]. It runs as the user, with the
 * token of the logon (`InteractiveToken`) and no elevation, at the logon of that user only; the
 * restart is `RestartOnFailure` (3 times, a minute apart). The Task Scheduler cannot restart after
 * a clean exit, so `restart: always` is the same as `on_failure` here.
 *
 * With `autostart: boot` (Phase 10b, P2b; docs/31, N369) the trigger is a `BootTrigger` and the
 * principal logs on with no session: `LogonType` `S4U` (no password stored) or `Password`
 * (`service.windows_logon`), still with `LeastPrivilege`. The XML never holds a password: with
 * `Password` the Task Scheduler gets it at the `/Create` (see {@link WindowsTaskServiceManager}).
 */
export function renderTaskXml(spec: ServiceSpec): string {
  const body = taskXmlBody(spec);
  return body.replace(DEFINITION_MARK, `[def:${definitionFingerprint(body)}]`);
}

/** The trigger that starts the daemon, as the XML of a task says it. */
export type TaskTrigger = 'logon' | 'boot';

/**
 * Which enabled trigger of the task in `xml` (as `schtasks /Query /XML` prints it) starts the
 * daemon: `logon` (a `LogonTrigger`), `boot` (a `BootTrigger`) or `undefined` when none is on (no
 * trigger, a trigger disabled, or the task itself disabled). An `<Enabled>` left out means `true`
 * (the default of the Task Scheduler schema). `null` when the text is not the XML of a task.
 */
export function taskTrigger(xml: string): TaskTrigger | undefined | null {
  if (!/<Task\b/.test(xml)) return null;
  const enabledIn = (block: string | undefined): boolean =>
    block === undefined || !/<Enabled>\s*false\s*<\/Enabled>/i.test(block);
  const settings = /<Settings>([\s\S]*?)<\/Settings>/.exec(xml)?.[1];
  if (!enabledIn(settings)) return undefined;
  // A trigger may be written `<BootTrigger/>` (no child) or with its children.
  for (const [name, kind] of [
    ['LogonTrigger', 'logon'],
    ['BootTrigger', 'boot'],
  ] as const) {
    const trigger = new RegExp(`<${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</${name}>)`).exec(xml);
    if (trigger !== null && enabledIn(trigger[1])) return kind;
  }
  return undefined;
}

/**
 * Whether the task in `xml` starts the daemon by itself, at logon or (Phase 10b, P2b) at boot.
 * `undefined` when the text is not the XML of a task.
 */
export function taskAutostart(xml: string): boolean | undefined {
  const trigger = taskTrigger(xml);
  return trigger === null ? undefined : trigger !== undefined;
}

/** The place, inside the description, of the fingerprint of the definition. */
const DEFINITION_MARK = '[def:]';

/**
 * [proposta] The fingerprint of a task definition: the first 16 hex digits of the SHA-256 of the XML
 * with an empty mark. It goes into the description, which the Task Scheduler keeps as it is; the XML
 * that `/Query /XML` prints is normalized by Windows, so it cannot be compared with ours directly.
 */
export function definitionFingerprint(body: string): string {
  return createHash('sha256').update(body).digest('hex').slice(0, 16);
}

function taskXmlBody(spec: ServiceSpec): string {
  const action = taskAction(spec.command, spec.console);
  const boot = spec.autostart === 'boot';
  const user =
    spec.userId === undefined ? [] : [`      <UserId>${escapeXml(spec.userId)}</UserId>`];
  // The boot task has no session at all: the principal logs on by itself (S4U or Password).
  const logonType = boot ? (spec.logon === 'password' ? 'Password' : 'S4U') : 'InteractiveToken';
  const trigger = boot
    ? ['    <BootTrigger>', '      <Enabled>true</Enabled>', '    </BootTrigger>']
    : [
        '    <LogonTrigger>',
        `      <Enabled>${spec.autostart === 'logon' ? 'true' : 'false'}</Enabled>`,
        ...user,
        '    </LogonTrigger>',
      ];
  const lines = [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo>',
    `    <Description>OTheater daemon (Orchestration Theater) ${DEFINITION_MARK}</Description>`,
    `    <URI>\\${escapeXml(spec.id)}</URI>`,
    '  </RegistrationInfo>',
    '  <Triggers>',
    ...trigger,
    '  </Triggers>',
    '  <Principals>',
    '    <Principal id="Author">',
    ...user,
    `      <LogonType>${logonType}</LogonType>`,
    '      <RunLevel>LeastPrivilege</RunLevel>',
    '    </Principal>',
    '  </Principals>',
    '  <Settings>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <AllowHardTerminate>true</AllowHardTerminate>',
    '    <StartWhenAvailable>true</StartWhenAvailable>',
    '    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>',
    '    <AllowStartOnDemand>true</AllowStartOnDemand>',
    '    <Enabled>true</Enabled>',
    '    <Hidden>false</Hidden>',
    '    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>',
    '    <Priority>7</Priority>',
  ];
  if (spec.restart !== 'never') {
    lines.push(
      '    <RestartOnFailure>',
      '      <Interval>PT1M</Interval>',
      '      <Count>3</Count>',
      '    </RestartOnFailure>',
    );
  }
  lines.push(
    '  </Settings>',
    '  <Actions Context="Author">',
    '    <Exec>',
    `      <Command>${escapeXml(action.command)}</Command>`,
    `      <Arguments>${escapeXml(action.args)}</Arguments>`,
    '    </Exec>',
    '  </Actions>',
    '</Task>',
    '',
  );
  return lines.join('\n');
}

/** `schtasks /XML` reads UTF-16 little endian with a byte order mark. */
export function encodeTaskXml(xml: string): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]);
}

export interface WindowsTaskDeps {
  /** The task name: one word, in the root folder of the Task Scheduler. */
  readonly id: string;
  readonly run: CommandRunner;
  /** Where the XML is written for the `/Create` (and removed after). */
  readonly tmpDir: string;
}

/**
 * A Scheduled Task of the user (`schtasks.exe`), triggered at logon or, with `autostart: boot`
 * (Phase 10b, P2b), at boot. [N] That a standard user can create the logon task without elevation
 * is not confirmed on a real Windows: the CI runner is an administrator, so the check that remains
 * is the owner's (P12 of docs/21). A boot task needs the administrator [S], so its `/Create` goes
 * through the `ServiceElevator` of the install context (UAC); with none (the tests, a runner that
 * is already the administrator) it runs `schtasks.exe` as it is.
 *
 * `windows_logon: password`: the XML says `LogonType` `Password` and the install adds `/RU <user>
 * /RP *`, so `schtasks.exe` itself asks for the Windows password, in the console of the elevated
 * process. OTheater never reads, passes or stores it: it is not in the XML, in an argument or in a
 * log. [proposta] The owner's text asked for the prompt in the terminal of `ot`; a prompt there
 * would have to hand the password to the elevated process in an argument or in its environment.
 */
export class WindowsTaskServiceManager implements ServiceManager {
  readonly kind = 'task' as const;
  readonly id: string;
  readonly #deps: WindowsTaskDeps;

  constructor(deps: WindowsTaskDeps) {
    this.#deps = deps;
    this.id = deps.id;
  }

  async install(spec: ServiceSpec, context?: ServiceInstallContext): Promise<InstallResult> {
    const boot = spec.autostart === 'boot';
    if (boot && spec.userId === undefined) {
      // S4U and Password both name the user: with none the Task Scheduler would refuse the task.
      throw new ServiceError(
        'command_failed',
        'the boot task needs the user (DOMAIN\\user), and it is not known',
      );
    }
    const xml = renderTaskXml({ ...spec, id: this.#deps.id });
    const restartNote: ServiceInstallNote[] =
      spec.restart === 'always' ? ['restart_always_is_on_failure'] : [];
    // The same definition (its fingerprint is in the task) is left as it is; a different one, or a
    // task of an older version with no fingerprint, is rewritten with `/Create /F`.
    const mark = /\[def:[0-9a-f]{16}\]/.exec(xml)?.[0];
    const current = await this.#schtasks(['/Query', '/TN', this.#deps.id, '/XML']);
    if (mark !== undefined && current.code === 0 && current.stdout.includes(mark)) {
      return { location: this.#deps.id, notes: [...restartNote, 'unchanged'] };
    }
    await mkdir(this.#deps.tmpDir, { recursive: true });
    const file = join(this.#deps.tmpDir, `otheater-task-${randomUUID()}.xml`);
    await writeFile(file, encodeTaskXml(xml), {
      mode: 0o600,
    });
    const args = ['/Create', '/TN', this.#deps.id, '/XML', file];
    if (boot && spec.logon === 'password') args.push('/RU', spec.userId ?? '', '/RP', '*');
    args.push('/F');
    // Replacing a boot task (even by a logon one) needs the administrator as well [N].
    const needsAdmin = boot || (current.code === 0 && taskTrigger(current.stdout) === 'boot');
    // In `print` mode the file is what the printed command reads: it stays for the person to run.
    let keepFile = false;
    const notes = [...restartNote];
    try {
      if (needsAdmin && context?.elevator !== undefined) {
        const outcome = await context.elevator.request({
          command: 'schtasks.exe',
          args,
          purpose: 'service_install',
        });
        if (outcome.kind === 'printed') keepFile = true;
        if (outcome.kind !== 'done') throw new ServiceElevationError(outcome);
        notes.push('needs_administrator');
        // The elevated process has its own window: its output does not come back, so the task is
        // read to be sure it was made.
        if ((await this.#schtasks(['/Query', '/TN', this.#deps.id])).code !== 0) {
          throw new ServiceError(
            'command_failed',
            'the task was not created',
            'schtasks /Create ended with 0 as the administrator, but the task is not there',
          );
        }
      } else {
        this.#must(await this.#schtasks(args), 'schtasks /Create');
      }
    } finally {
      if (!keepFile) await rm(file, { force: true });
    }
    return { location: this.#deps.id, notes };
  }

  async uninstall(context?: ServiceInstallContext): Promise<void> {
    if (!(await this.#installed())) return;
    await this.#schtasks(['/End', '/TN', this.#deps.id]);
    const args = ['/Delete', '/TN', this.#deps.id, '/F'];
    const deleted = await this.#schtasks(args);
    if (deleted.code === 0) return;
    // A boot task may be out of the reach of the user's own token [N]: ask for the administrator,
    // and only for a task that is of boot (as the install decides). A logon task needs no
    // administrator, and the elevator (`Start-Process -Verb RunAs -Wait`) may hang with no desktop,
    // as in the custom action of the MSI. When the trigger cannot be read (the task is gone, or
    // its XML is not one) it is not elevated either: the failure of the /Delete goes to the caller,
    // which is the error (no event: the caller already gets it).
    if (context?.elevator === undefined || !(await this.#isBootTask())) {
      this.#must(deleted, 'schtasks /Delete');
      return;
    }
    const outcome = await context.elevator.request({
      command: 'schtasks.exe',
      args,
      purpose: 'service_uninstall',
    });
    if (outcome.kind !== 'done') throw new ServiceElevationError(outcome);
    if (await this.#installed()) {
      throw new ServiceError(
        'command_failed',
        'schtasks /Delete failed',
        'the task is still there after the delete as the administrator',
      );
    }
  }

  async status(): Promise<ServiceStatus> {
    // N323 (5): the XML of the task, not the table of `/Query`: its `Status` column is printed in
    // the language of Windows, the XML is not. Whether the daemon runs is not read from the task
    // (a daemon started by hand runs outside it): `active` stays unknown, and the command asks the
    // data folder itself (the instance lock and `api.json`).
    const query = await this.#schtasks(['/Query', '/TN', this.#deps.id, '/XML']);
    if (query.code !== 0) return { installed: false, location: this.#deps.id };
    return {
      installed: true,
      location: this.#deps.id,
      enabled: taskAutostart(query.stdout),
    };
  }

  async start(): Promise<void> {
    await this.#needInstalled();
    this.#must(await this.#schtasks(['/Run', '/TN', this.#deps.id]), 'schtasks /Run');
  }

  async stop(): Promise<void> {
    await this.#needInstalled();
    // `/End` ends the process at once (no clean stop of the daemon): Windows has no SIGTERM for it.
    await this.#schtasks(['/End', '/TN', this.#deps.id]);
  }

  #schtasks(args: readonly string[]): Promise<CommandResult> {
    return this.#deps.run('schtasks.exe', args);
  }

  #must(result: CommandResult, what: string): void {
    if (result.code === 0) return;
    throw new ServiceError(
      result.spawnFailed === true ? 'unavailable' : 'command_failed',
      `${what} failed`,
      (result.stderr || result.stdout).trim(),
    );
  }

  /** Whether the installed task starts at boot; `false` when it is not or cannot be read. */
  async #isBootTask(): Promise<boolean> {
    const query = await this.#schtasks(['/Query', '/TN', this.#deps.id, '/XML']);
    return query.code === 0 && taskTrigger(query.stdout) === 'boot';
  }

  async #installed(): Promise<boolean> {
    return (await this.#schtasks(['/Query', '/TN', this.#deps.id])).code === 0;
  }

  async #needInstalled(): Promise<void> {
    if (!(await this.#installed())) {
      throw new ServiceError('not_installed', `the service ${this.#deps.id} is not installed`);
    }
  }
}
