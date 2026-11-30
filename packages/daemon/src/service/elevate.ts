// SPDX-License-Identifier: MPL-2.0
import type {
  ElevationFailureReason,
  ElevationMethod,
  ElevationPlatform,
  ElevationPurpose,
} from '@otheater/protocol';
import type { SituationSink } from '../situations.js';
import { situationText } from '../situations.js';
import type { CommandRunner } from './command-runner.js';
import { SERVICE_EXIT } from './types.js';
import { quoteWindowsArg } from './windows-task.js';

/**
 * The elevator of the service (Phase 10b, P2; docs/31, N369 to N375; architecture 5.21). Some steps
 * of the service need the administrator: turning `linger` on, writing a LaunchDaemon, creating a
 * task that runs at boot. The elevator asks for it the way the system asks (`pkexec` or `sudo` on
 * Linux, UAC on Windows, `sudo` or the dialog of `osascript` on macOS), or, with `service.elevate:
 * print`, only prints the command for the person to run. It never runs anything as the administrator
 * by itself: it is told what to run, and the tests give it a fake {@link CommandRunner}.
 *
 * Every request leaves `service.elevation_requested` before it is made and, when it does not
 * succeed, `service.elevation_failed` (through the {@link SituationSink}, so hooks and plugins read
 * them). `ot service` runs without a daemon and therefore without a recorder: there the sink is
 * absent, nothing is written and the command tells the person on stderr, as it does for the forced
 * stop. The steps P2a to P2c wire the elevator into the install of each system.
 */

/** `service.elevate`: `run` asks the system for the administrator; `print` only prints the command. */
export type ElevateMode = 'run' | 'print';

/** What must run as the administrator. */
export interface ElevationRequest {
  readonly command: string;
  readonly args: readonly string[];
  readonly purpose: ElevationPurpose;
}

export type ElevationResult =
  /** The command ran as the administrator and ended with 0. */
  | { readonly kind: 'done'; readonly method: ElevationMethod }
  /** `print` mode: nothing ran; `line` is what the person runs (as the administrator). */
  | {
      readonly kind: 'printed';
      readonly line: string;
      readonly exitCode: number;
    }
  | {
      readonly kind: 'failed';
      readonly reason: ElevationFailureReason;
      readonly method: ElevationMethod;
      readonly detail: string | undefined;
      readonly exitCode: number;
    };

/**
 * What a backend throws when a step that needs the administrator did not get it (Phase 10b, P2a):
 * `printed` (`service.elevate: print`, the command is in `result.line`) or `failed`. The command of
 * `ot service` turns it into the message and the exit code of the result.
 */
export class ServiceElevationError extends Error {
  override name = 'ServiceElevationError';
  readonly result: Extract<ElevationResult, { kind: 'printed' | 'failed' }>;

  constructor(result: Extract<ElevationResult, { kind: 'printed' | 'failed' }>) {
    super(result.kind === 'printed' ? 'the command was printed, not run' : 'the elevation failed');
    this.result = result;
  }
}

export interface ServiceElevatorInput {
  readonly platform: NodeJS.Platform;
  readonly mode: ElevateMode;
  readonly run: CommandRunner;
  /** True when the command has a terminal to ask on (`sudo` can prompt); false picks the GUI helper. */
  readonly hasTerminal: boolean;
  /** `service.elevate_timeout`: how long the request may wait for the person. */
  readonly timeoutMs: number;
  /** Where the two events go. Absent (`ot service` has no recorder): nothing is written. */
  readonly record?: SituationSink | undefined;
}

export interface ServiceElevator {
  /** The system the elevator speaks for, or `undefined` on a system with no way to ask. */
  readonly platform: ElevationPlatform | undefined;
  /** How `request` would ask on this system (`print` in print mode). */
  readonly method: ElevationMethod | undefined;
  request(request: ElevationRequest): Promise<ElevationResult>;
}

const PLATFORM_NAMES: Partial<Record<NodeJS.Platform, ElevationPlatform>> = {
  linux: 'linux',
  win32: 'windows',
  darwin: 'macos',
};

/** The method of the system in `run` mode. */
function runMethodOf(platform: ElevationPlatform, hasTerminal: boolean): ElevationMethod {
  switch (platform) {
    case 'linux':
      return hasTerminal ? 'sudo' : 'pkexec';
    case 'windows':
      return 'uac';
    case 'macos':
      return hasTerminal ? 'sudo' : 'osascript';
  }
}

const SAFE_SHELL_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/;

/** One word for a POSIX shell: as is when it is safe, else in single quotes. */
export function shellQuote(word: string): string {
  if (SAFE_SHELL_WORD.test(word)) return word;
  return `'${word.replace(/'/g, `'\\''`)}'`;
}

function shellLine(request: ElevationRequest): string {
  return [request.command, ...request.args].map(shellQuote).join(' ');
}

/** One text for a single-quoted PowerShell string. */
function powershellQuote(text: string): string {
  return `'${text.replace(/'/g, `''`)}'`;
}

/** What `service.elevate: print` prints: the command, with `sudo` in front where the system has it. */
export function printedLine(platform: ElevationPlatform, request: ElevationRequest): string {
  if (platform === 'windows') {
    return [request.command, ...request.args].map(quoteWindowsArg).join(' ');
  }
  return `sudo ${shellLine(request)}`;
}

/**
 * The program and the arguments that ask the system to run `request` as the administrator, or
 * `undefined` for a method that does not run anything (`print`).
 */
export function elevatedInvocation(
  method: ElevationMethod,
  request: ElevationRequest,
): { command: string; args: string[] } | undefined {
  switch (method) {
    case 'pkexec':
      return { command: 'pkexec', args: [request.command, ...request.args] };
    case 'sudo':
      return { command: 'sudo', args: [request.command, ...request.args] };
    case 'uac': {
      // Start-Process hands ArgumentList to the program as one string: the arguments are quoted for
      // Windows first and then for the single-quoted PowerShell text.
      const argumentList = request.args.map(quoteWindowsArg).join(' ');
      const script = [
        `$p = Start-Process -FilePath ${powershellQuote(request.command)}`,
        argumentList === '' ? '' : ` -ArgumentList ${powershellQuote(argumentList)}`,
        ' -Verb RunAs -Wait -PassThru; exit $p.ExitCode',
      ].join('');
      return {
        command: 'powershell.exe',
        args: ['-NoProfile', '-NonInteractive', '-Command', script],
      };
    }
    case 'osascript': {
      const inner = shellLine(request).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      return {
        command: 'osascript',
        args: ['-e', `do shell script "${inner}" with administrator privileges`],
      };
    }
    case 'print':
      return undefined;
  }
}

const DENIED_PATTERNS: readonly RegExp[] = [
  /not authori[sz]ed/i,
  /dismissed/i,
  /user cancel/i,
  /canceled by the user/i,
  /cancelled by the user/i,
  /password is required/i,
  /incorrect password/i,
  /sorry, try again/i,
  /authentication (is )?(required|failed)/i,
  /access is denied/i,
];

const MISSING_HELPER_PATTERNS: readonly RegExp[] = [/ENOENT/, /not found/i, /EACCES/];

/**
 * Why a request did not end with 0. `pkexec` ends with 126 when the person is not authorized or
 * dismissed the dialog and with 127 when the authentication could not be obtained; the other
 * helpers say it in words. [proposta] Anything else is `failed`: the command ran and ended badly.
 */
export function classifyElevationFailure(
  method: ElevationMethod,
  result: { code: number; stderr: string; stdout: string; spawnFailed?: boolean | undefined },
): ElevationFailureReason {
  const text = `${result.stderr}\n${result.stdout}`;
  if (result.spawnFailed === true) {
    return MISSING_HELPER_PATTERNS.some((pattern) => pattern.test(text)) ? 'no_helper' : 'failed';
  }
  if (method === 'pkexec' && (result.code === 126 || result.code === 127)) return 'denied';
  if (DENIED_PATTERNS.some((pattern) => pattern.test(text))) return 'denied';
  return 'failed';
}

/** The elevator of a system. */
export function createServiceElevator(input: ServiceElevatorInput): ServiceElevator {
  const platform = PLATFORM_NAMES[input.platform];
  const method: ElevationMethod | undefined =
    platform === undefined
      ? undefined
      : input.mode === 'print'
        ? 'print'
        : runMethodOf(platform, input.hasTerminal);

  const fail = (
    request: ElevationRequest,
    reason: ElevationFailureReason,
    usedMethod: ElevationMethod,
    text: string,
  ): ElevationResult => {
    const detail = situationText(text, 512) ?? undefined;
    if (platform !== undefined) {
      input.record?.record('service.elevation_failed', {
        platform,
        method: usedMethod,
        purpose: request.purpose,
        reason,
        ...(detail === undefined ? {} : { detail }),
      });
    }
    return {
      kind: 'failed',
      reason,
      method: usedMethod,
      detail,
      exitCode: SERVICE_EXIT.elevation_failed,
    };
  };

  return {
    platform,
    method,
    async request(request: ElevationRequest): Promise<ElevationResult> {
      if (platform === undefined || method === undefined) {
        // A system with no way to ask (no event: the payloads name only the three systems).
        return {
          kind: 'failed',
          reason: 'unsupported',
          method: 'print',
          detail: undefined,
          exitCode: SERVICE_EXIT.elevation_failed,
        };
      }
      input.record?.record('service.elevation_requested', {
        platform,
        method,
        purpose: request.purpose,
      });
      if (method === 'print') {
        return {
          kind: 'printed',
          line: printedLine(platform, request),
          exitCode: SERVICE_EXIT.elevation_printed,
        };
      }
      const invocation = elevatedInvocation(method, request);
      if (invocation === undefined) return fail(request, 'unsupported', method, '');
      const result = await input.run(invocation.command, invocation.args, {
        timeoutMs: input.timeoutMs,
      });
      if (result.code === 0 && result.spawnFailed !== true) return { kind: 'done', method };
      return fail(
        request,
        classifyElevationFailure(method, result),
        method,
        result.stderr === '' ? result.stdout : result.stderr,
      );
    },
  };
}
