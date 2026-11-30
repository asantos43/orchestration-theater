// SPDX-License-Identifier: MPL-2.0

/**
 * The system commands that hold the machine awake (Phase 9b, P4; D6/N361). Pure: each function
 * answers with a command and an argument ARRAY (no shell, never a string to be split), and the
 * names of the environment variables the command needs from the daemon. The adapter
 * (`process-keep-awake.ts`) starts the command through the `ProcessLauncher` and keeps the child
 * alive as long as the hold lasts.
 *
 * What each one does (the platforms are the ones D6 names; the commands were not run in this
 * environment, only built and tested with a fake launcher):
 * - Linux: `systemd-inhibit --what=sleep:idle ... tail --pid=<pid> -f /dev/null`. The inhibitor
 *   lives as long as `systemd-inhibit` does, and it runs `tail` (GNU coreutils) as a child; `tail`
 *   ends by itself when the daemon's pid ends, so even a daemon killed with `SIGKILL` leaves
 *   nothing behind, as with `caffeinate -w` on macOS. On release the launcher ends the whole tree
 *   (process group). If `tail` is not there, `systemd-inhibit` ends at once saying it could not run
 *   it, and the adapter reads that as `command_missing` [N: the exact text and exit code of
 *   `systemd-inhibit` were not checked against a real system].
 * - macOS: `caffeinate -i -w <pid>`. `-i` holds off the idle sleep; `-w` makes `caffeinate` end by
 *   itself when the daemon does, so even a daemon killed with `SIGKILL` leaves nothing behind.
 * - Windows: a PowerShell that calls `SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)`
 *   through P/Invoke (`Add-Type`) and then waits for the daemon's pid. The state belongs to the
 *   thread, so the script must stay alive; the Job Object of the launcher ends it on release.
 */

/** The id of each adapter, as the events and the settings show it. */
export const KEEP_AWAKE_ADAPTER_IDS = {
  linux: 'systemd-inhibit',
  darwin: 'caffeinate',
  win32: 'powershell',
} as const;

/** A command the adapter can start. */
export interface KeepAwakeCommand {
  readonly adapterId: string;
  readonly cmd: string;
  readonly args: readonly string[];
  /** The variables of the daemon's environment that the command needs; the child sees nothing else. */
  readonly envNames: readonly string[];
}

/** Longest `reason` kept, in characters. */
export const KEEP_AWAKE_REASON_MAX = 120;

/** What the reason becomes when nothing readable is left of it. */
export const KEEP_AWAKE_DEFAULT_REASON = 'a scheduled workflow is running';

/**
 * Makes a free text safe to hand to a command as ONE argument and to show in a list of inhibitors:
 * control characters and line breaks become spaces, runs of spaces collapse, the ends are trimmed
 * and the text is cut to {@link KEEP_AWAKE_REASON_MAX} characters (never in the middle of a
 * surrogate pair). An empty result is {@link KEEP_AWAKE_DEFAULT_REASON}.
 */
export function sanitizeReason(reason: string): string {
  const clean = reason.replace(/[\p{C}\p{Z}]+/gu, ' ').trim();
  if (clean.length === 0) return KEEP_AWAKE_DEFAULT_REASON;
  const characters = Array.from(clean);
  return characters.length <= KEEP_AWAKE_REASON_MAX
    ? clean
    : characters.slice(0, KEEP_AWAKE_REASON_MAX).join('').trimEnd();
}

/**
 * Linux: `systemd-inhibit --what=sleep:idle --who=OTheater --why=<reason> --mode=block tail
 * --pid=<daemon pid> -f /dev/null`.
 */
export function linuxCommand(reason: string, daemonPid: number): KeepAwakeCommand {
  assertPid(daemonPid);
  return {
    adapterId: KEEP_AWAKE_ADAPTER_IDS.linux,
    cmd: 'systemd-inhibit',
    args: [
      '--what=sleep:idle',
      '--who=OTheater',
      `--why=${sanitizeReason(reason)}`,
      '--mode=block',
      'tail',
      `--pid=${String(daemonPid)}`,
      '-f',
      '/dev/null',
    ],
    envNames: [
      'PATH',
      'HOME',
      'LANG',
      'LC_ALL',
      'XDG_RUNTIME_DIR',
      'DBUS_SESSION_BUS_ADDRESS',
      'DBUS_SYSTEM_BUS_ADDRESS',
    ],
  };
}

/** The pid is written into the command line: only a positive integer gets there. */
function assertPid(pid: number): void {
  if (!Number.isSafeInteger(pid) || pid < 1) {
    throw new RangeError(`pid must be a positive integer, got ${String(pid)}`);
  }
}

/** macOS: `caffeinate -i -w <pid of the daemon>`. */
export function macCommand(daemonPid: number): KeepAwakeCommand {
  assertPid(daemonPid);
  return {
    adapterId: KEEP_AWAKE_ADAPTER_IDS.darwin,
    cmd: 'caffeinate',
    args: ['-i', '-w', String(daemonPid)],
    envNames: ['PATH', 'HOME', 'TMPDIR'],
  };
}

/** `ES_CONTINUOUS | ES_SYSTEM_REQUIRED` (0x80000001) as the decimal text PowerShell reads as a `uint`. */
export const ES_CONTINUOUS_SYSTEM_REQUIRED = 2147483649;

/**
 * The script of the Windows child: P/Invoke of `SetThreadExecutionState`, then wait for the daemon.
 * `$ErrorActionPreference = 'Stop'` makes a failed `Add-Type` end the script with a non-zero exit,
 * which the adapter reads as `exited_early`.
 */
export function windowsScript(daemonPid: number): string {
  assertPid(daemonPid);
  return [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -Namespace OTheater -Name Power -MemberDefinition \'[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);\'',
    `[void][OTheater.Power]::SetThreadExecutionState([uint32]${String(ES_CONTINUOUS_SYSTEM_REQUIRED)})`,
    `Wait-Process -Id ${String(daemonPid)} -ErrorAction SilentlyContinue`,
  ].join('\n');
}

/** PowerShell's `-EncodedCommand` takes the script as base64 of its UTF-16LE bytes: no quoting to get wrong. */
export function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

/** Windows: `powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand <script>`. */
export function windowsCommand(daemonPid: number): KeepAwakeCommand {
  return {
    adapterId: KEEP_AWAKE_ADAPTER_IDS.win32,
    cmd: 'powershell.exe',
    args: [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      encodePowerShell(windowsScript(daemonPid)),
    ],
    envNames: [
      'PATH',
      'PATHEXT',
      'SystemRoot',
      'SystemDrive',
      'windir',
      'ComSpec',
      'TEMP',
      'TMP',
      'USERPROFILE',
      'APPDATA',
      'LOCALAPPDATA',
      'ProgramData',
      'ProgramFiles',
    ],
  };
}

/** The platforms that have an adapter. */
export type KeepAwakePlatform = keyof typeof KEEP_AWAKE_ADAPTER_IDS;

/** Whether `platform` has an adapter. */
export function isKeepAwakePlatform(platform: string): platform is KeepAwakePlatform {
  return Object.hasOwn(KEEP_AWAKE_ADAPTER_IDS, platform);
}

/** The command of `platform`, or `undefined` where the daemon cannot hold the machine awake. */
export function keepAwakeCommandFor(
  platform: string,
  reason: string,
  daemonPid: number,
): KeepAwakeCommand | undefined {
  if (platform === 'linux') return linuxCommand(reason, daemonPid);
  if (platform === 'darwin') return macCommand(daemonPid);
  if (platform === 'win32') return windowsCommand(daemonPid);
  return undefined;
}
