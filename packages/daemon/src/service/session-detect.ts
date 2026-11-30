// SPDX-License-Identifier: MPL-2.0
import type { ElevationPlatform } from '@otheater/protocol';
import type { Logger } from '../logger.js';
import { situationText, type SituationSink } from '../situations.js';
import { execRunner, type CommandRunner } from './command-runner.js';

/**
 * Whether the daemon runs with a person logged on (Phase 10b, P2; docs/31, N369 to N375;
 * architecture 5.21). A daemon started at boot has no login session: the vault of the system, the
 * browser and the sign-in of the clients are then out of reach, and the daemon says so once, at
 * start, with `daemon.notice` of kind `no_session` (the notice lets the TUI and the hooks warn the
 * person that the subscription accounts need a login, N372).
 *
 * [proposta] The signals, one per system, read-only and cheap:
 * - Linux: `XDG_SESSION_ID` in the environment means a session. Without it, `loginctl show-user
 *   <uid> --property=Sessions`: an empty `Sessions=` (or a command that fails because the user has
 *   no session) means none. A service of `systemd --user` often has no `XDG_SESSION_ID` even with
 *   someone logged on, so the environment alone would give false alarms. Without `loginctl` the
 *   answer is `unknown` and no notice is written.
 * - Windows: `SESSIONNAME` (`Console`, `RDP-Tcp#0`) is absent for a task that runs with no
 *   interactive logon.
 * - macOS: `launchctl managername` is `System` for a LaunchDaemon (`Aqua` for a graphic login).
 *
 * The probe is injected (`env`, `run`): the tests give fakes, and only the CLI hands the daemon the
 * real one, as for the OS trigger.
 */

export type SessionState = 'session' | 'none' | 'unknown';

export interface SessionProbeResult {
  readonly state: SessionState;
  /** The system the probe read, or `undefined` where there is no signal (other Unixes). */
  readonly platform: ElevationPlatform | undefined;
  /** The signal in a few words: what was (not) found. Goes to `daemon.notice.detail`. */
  readonly signal: string;
}

export interface SessionProbeInput {
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly run: CommandRunner;
  /** `process.getuid()`; Linux needs it for `loginctl show-user`. */
  readonly uid?: number | undefined;
}

/** What the daemon is given: asks the system now. Never rejects. */
export type SessionProbe = () => Promise<SessionProbeResult>;

const LOGINCTL_TIMEOUT_MS = 5000;

const PLATFORM_OF: Partial<Record<NodeJS.Platform, ElevationPlatform>> = {
  linux: 'linux',
  win32: 'windows',
  darwin: 'macos',
};

function present(value: string | undefined): boolean {
  return value !== undefined && value.trim() !== '';
}

async function probeLinux(input: SessionProbeInput): Promise<SessionProbeResult> {
  const platform = 'linux';
  if (present(input.env.XDG_SESSION_ID)) {
    return { state: 'session', platform, signal: 'XDG_SESSION_ID is set' };
  }
  if (input.uid === undefined) {
    return {
      state: 'unknown',
      platform,
      signal: 'no XDG_SESSION_ID and no user id to ask loginctl',
    };
  }
  const result = await input.run(
    'loginctl',
    ['show-user', String(input.uid), '--property=Sessions'],
    { timeoutMs: LOGINCTL_TIMEOUT_MS },
  );
  if (result.spawnFailed === true) {
    return {
      state: 'unknown',
      platform,
      signal: 'no XDG_SESSION_ID and loginctl is not available',
    };
  }
  if (result.code !== 0) {
    return { state: 'none', platform, signal: 'no XDG_SESSION_ID and loginctl finds no session' };
  }
  const sessions = /^Sessions=(.*)$/m.exec(result.stdout)?.[1]?.trim() ?? '';
  return sessions === ''
    ? { state: 'none', platform, signal: 'no XDG_SESSION_ID and loginctl lists no session' }
    : { state: 'session', platform, signal: 'loginctl lists a session' };
}

function probeWindows(input: SessionProbeInput): SessionProbeResult {
  const platform = 'windows';
  return present(input.env.SESSIONNAME)
    ? { state: 'session', platform, signal: 'SESSIONNAME is set' }
    : { state: 'none', platform, signal: 'SESSIONNAME is absent' };
}

async function probeMacos(input: SessionProbeInput): Promise<SessionProbeResult> {
  const platform = 'macos';
  const result = await input.run('launchctl', ['managername'], { timeoutMs: LOGINCTL_TIMEOUT_MS });
  if (result.spawnFailed === true || result.code !== 0) {
    return { state: 'unknown', platform, signal: 'launchctl managername gave no answer' };
  }
  return result.stdout.trim() === 'System'
    ? { state: 'none', platform, signal: 'launchctl managername is System' }
    : { state: 'session', platform, signal: 'launchctl managername is not System' };
}

/** Reads the signal of this system. It never rejects: a probe that fails is `unknown`. */
export async function detectLoginSession(input: SessionProbeInput): Promise<SessionProbeResult> {
  try {
    switch (input.platform) {
      case 'linux':
        return await probeLinux(input);
      case 'win32':
        return probeWindows(input);
      case 'darwin':
        return await probeMacos(input);
      default:
        return { state: 'unknown', platform: undefined, signal: 'no signal on this system' };
    }
  } catch (error) {
    return {
      state: 'unknown',
      platform: PLATFORM_OF[input.platform],
      signal: `the probe failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** The probe of this process: the real environment, the real `loginctl`/`launchctl`. Used by `ot daemon` only. */
export function realSessionProbe(): SessionProbe {
  return () =>
    detectLoginSession({
      platform: process.platform,
      env: process.env,
      run: execRunner,
      uid: typeof process.getuid === 'function' ? process.getuid() : undefined,
    });
}

/**
 * Asks the probe whether somebody is logged on and, when the answer is `none`, records the notice
 * `no_session` (Phase 10b, P2). `unknown` writes nothing: no signal is not a finding. A probe that
 * throws is logged and ignored, so a broken probe never stops the daemon.
 */
export async function noteMissingSession(
  probe: SessionProbe | undefined,
  logger: Logger,
  situations: SituationSink,
): Promise<void> {
  if (probe === undefined) return;
  try {
    const result = await probe();
    if (result.state !== 'none') return;
    logger.warn({ signal: result.signal }, 'the daemon runs with no login session');
    situations.record('daemon.notice', {
      kind: 'no_session',
      subject: result.platform ?? null,
      detail: situationText(result.signal),
    });
  } catch (error) {
    logger.warn({ err: error }, 'the check for a login session failed');
  }
}
