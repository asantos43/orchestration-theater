// SPDX-License-Identifier: MPL-2.0

/**
 * The wake-up trigger of the operating system (Phase 9b, P9; architecture 5.15, decision N358): one
 * entry of the system scheduler that runs `ot run` at an absolute moment, waking the computer when
 * the system allows it. The daemon sleeps between schedules; this is what rings at the next moment
 * even if the daemon is down. One port, three adapters (a timer of `systemd --user`, a task of the
 * Windows Task Scheduler, a LaunchAgent of launchd) and a fake for tests. [proposta] The shape.
 *
 * The trigger is the USER's: it runs while the user is logged on (the logon service is the same).
 * Without a login (Phase 10b, P4; docs/31, D11): on Linux with `user_linger` the manager of the
 * user is up at boot, so the timer rings; on Windows the task logs on by itself (`logon`, S4U); on
 * Linux `system` and on macOS `launch_daemon` there is no trigger (`off`, with `daemon.notice`
 * `os_trigger_off`) and the scheduler of the daemon fires. [proposta]
 */

export const OS_TRIGGER_KINDS = ['systemd', 'task', 'launchd', 'fake'] as const;
export type OsTriggerKind = (typeof OS_TRIGGER_KINDS)[number];

/** A program and its arguments; `command` is an absolute path (the system scheduler has no `PATH` to search). */
export interface OsTriggerCommand {
  readonly command: string;
  readonly args: readonly string[];
}

/** One trigger to write. */
export interface OsTriggerSpec {
  /**
   * What names the trigger inside the product: `[a-z0-9][a-z0-9_-]*`, at most 64 characters. The
   * adapter adds its own prefix, so two products never meet, and the real tests use another prefix.
   */
  readonly id: string;
  /** The absolute moment, epoch ms. The system fires it at the minute; it is never rounded down. */
  readonly at: number;
  /** What runs: `ot run` (or `ot run <task>`), with the data folder already in. */
  readonly command: OsTriggerCommand;
  /**
   * The `PATH` of the shell that wrote the trigger. A user job starts with a minimal one, and
   * `ot run` may start the daemon, which finds `claude` and `codex` through it.
   */
  readonly path?: string | undefined;
  /**
   * Who the trigger logs on as when nobody is logged on (Phase 10b, P4). Absent: the user's own
   * session, as in Phase 9b. Only the adapter of Windows reads it (the other two need no logon: the
   * manager of the user is already up) [proposta].
   */
  readonly logon?: OsTriggerLogon | undefined;
}

/**
 * The logon of a trigger that rings with no session. `s4u` is the Windows "service for user": the
 * task logs the user on with no password and no interactive session (it has no network credentials).
 * `userId` is `DOMAIN\user`.
 */
export interface OsTriggerLogon {
  readonly type: 's4u';
  readonly userId: string;
}

/** A trigger of the product found in the system. */
export interface OsTriggerInfo {
  /** The id given to `set` (without the prefix of the adapter). */
  readonly id: string;
}

/** What `set` did: `changed: false` when the system already had the same definition (nothing was rewritten). */
export interface OsTriggerSetResult {
  readonly changed: boolean;
  /** The file, or the task name on Windows. */
  readonly location: string;
}

/** `denied`: the system refused for lack of rights (Windows: creating the task as this user needs the administrator). */
export type OsTriggerErrorCode = 'command_failed' | 'unavailable' | 'denied';

/** A failure of the system scheduler; `detail` is what it printed (never a secret). */
export class OsTriggerError extends Error {
  override name = 'OsTriggerError';
  readonly code: OsTriggerErrorCode;
  readonly detail: string;

  constructor(code: OsTriggerErrorCode, message: string, detail = '') {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

/** What an id of a trigger looks like. */
export const OS_TRIGGER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/**
 * The port. Every method is idempotent: `set` of the same definition changes nothing, `remove` of
 * a trigger that is not there is a no-op. Failures reject with {@link OsTriggerError}.
 */
export interface OsTrigger {
  readonly kind: OsTriggerKind;
  /** Writes (or rewrites) the trigger and arms it. Fails with `unavailable` when the system has no session for it. */
  set(spec: OsTriggerSpec): Promise<OsTriggerSetResult>;
  /** Disarms and deletes the trigger; nothing happens when there is none. */
  remove(id: string): Promise<void>;
  /** The triggers of the product that exist now (never someone else's). */
  list(): Promise<readonly OsTriggerInfo[]>;
}
