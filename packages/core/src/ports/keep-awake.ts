// SPDX-License-Identifier: MPL-2.0
import { AdapterUnavailable } from '../errors.js';
import type { Adapter } from './adapter.js';

/** Semver of the `KeepAwake` port contract (architecture 5.18, "Versão dos contratos"). */
export const KEEP_AWAKE_PORT_VERSION = '0.1.0';

/**
 * Why a hold of the machine could not start or did not last (Phase 9b, P4, D6/N361). It is the
 * `reason` of the event `schedule.keep_awake_failed`. [proposta] The names.
 * - `unsupported_platform`: no adapter for this operating system.
 * - `no_launcher`: the daemon has no process launcher (an adapter holds the machine with a child).
 * - `command_missing`: the system command is not installed (`ENOENT`).
 * - `start_failed`: the command could not be started for another reason.
 * - `exited_early`: the child ended right after it started (the system refused the hold).
 * - `lost`: the child ended by itself while the hold was in use.
 */
export const KEEP_AWAKE_FAILURE_REASONS = [
  'unsupported_platform',
  'no_launcher',
  'command_missing',
  'start_failed',
  'exited_early',
  'lost',
] as const;
export type KeepAwakeFailureReason = (typeof KEEP_AWAKE_FAILURE_REASONS)[number];

/** A hold that could not start: an `AdapterUnavailable` that says which of the reasons it was. */
export class KeepAwakeUnavailable extends AdapterUnavailable {
  readonly reason: KeepAwakeFailureReason;
  constructor(reason: KeepAwakeFailureReason, message: string, options?: ErrorOptions) {
    super(message, options);
    this.reason = reason;
  }
}

/** What an adapter reports through `onLost` when the hold ends by itself. */
export interface AcquireOptions {
  /**
   * Called at most once, when the hold ends WITHOUT `release` (the child died). Never called after
   * `release` was asked for. The text says how it ended; it carries no secret.
   */
  readonly onLost?: (detail: string) => void;
}

/** One hold of the machine. */
export interface KeepAwakeHandle {
  /**
   * Gives the machine back. Idempotent (the second call waits for the first and returns), and it
   * never rejects: a child that was already gone is not an error.
   */
  release(): Promise<void>;
}

/**
 * Keeps the machine from sleeping while something runs (Phase 9b, P4; D6/N361): a workflow of a
 * schedule must not be cut short by the idle sleep of the laptop. The adapters use the commands of
 * the system (`systemd-inhibit`, `caffeinate`, a PowerShell with `SetThreadExecutionState`), each
 * as a child process that lives as long as the hold. [proposta] The port is not in the table of
 * 5.18 yet; it is the one the plan of Phase 9b (P4) asks for.
 *
 * Contract:
 * - `acquire` resolves with a handle once the hold is in place, or rejects with
 *   {@link KeepAwakeUnavailable} (never another error) when it cannot be: the command is missing,
 *   it could not start, or it ended at once. Nothing is left running after a rejection.
 * - Every handle is independent: two `acquire` calls are two holds. Counting references (one hold
 *   for several workflows) is the caller's job (`KeepAwakeManager` in the daemon).
 * - `reason` is free text for the system's list of inhibitors; the adapter sanitizes it.
 */
export interface KeepAwake extends Adapter {
  acquire(reason: string, options?: AcquireOptions): Promise<KeepAwakeHandle>;
}
