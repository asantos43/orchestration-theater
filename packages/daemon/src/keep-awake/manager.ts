// SPDX-License-Identifier: MPL-2.0
import {
  KeepAwakeUnavailable,
  type Clock,
  type KeepAwake,
  type KeepAwakeFailureReason,
  type KeepAwakeHandle,
} from '@otheater/core';
import type { SituationSink } from '../situations.js';
import { sanitizeReason } from './commands.js';
import type { KeepAwakeMode } from './settings.js';

/** Why there is no adapter to hold the machine (the manager reports it at each hold that starts). */
export interface KeepAwakeUnavailableInfo {
  readonly reason: Extract<KeepAwakeFailureReason, 'unsupported_platform' | 'no_launcher'>;
  readonly detail: string;
}

export interface KeepAwakeManagerOptions {
  /** The adapter of this platform, or `undefined` when there is none (then `unavailable` says why). */
  readonly adapter: KeepAwake | undefined;
  readonly unavailable?: KeepAwakeUnavailableInfo;
  /**
   * `schedule.keep_awake`, read at each `acquire` (a getter, so the key can change with the daemon
   * running). `off` makes `acquire` a no-op: no command, no event.
   */
  readonly mode: () => KeepAwakeMode;
  readonly clock: Clock;
  /** Where the three `schedule.keep_awake_*` events go. Optional: a test may leave it out. */
  readonly situations?: SituationSink;
}

/** One holder's share of the hold. */
export interface KeepAwakeLease {
  /** Lets go. Idempotent; resolves when the hold itself ended if this was the last one. Never rejects. */
  release(): Promise<void>;
}

interface Hold {
  readonly why: string;
  refs: number;
  /** Resolves when the start is over, whether the hold is in place or failed. Never rejects. */
  readonly ready: Promise<void>;
  handle: KeepAwakeHandle | undefined;
  startedAt: number;
  lost: boolean;
  ended: Promise<void> | undefined;
}

const NOTHING: KeepAwakeLease = { release: () => Promise.resolve() };

/**
 * Counts the holders of "keep the machine awake" (Phase 9b, P4; D6/N361): two scheduled workflows
 * that run at the same time share ONE hold of the system, and the machine is given back when the
 * last of them ends.
 *
 * How it is used (the scheduler, P6, is the one that will do it; it is not wired here): the code
 * that starts a scheduled run does
 *
 * ```ts
 * const lease = await keepAwake.acquire(`workflow ${definitionId}`);
 * try {
 *   await runTheWorkflow();
 * } finally {
 *   await lease.release(); // on success, on failure and on cancel
 * }
 * ```
 *
 * Rules [proposta]:
 * - `acquire` never rejects and never makes the run fail: when the machine cannot be held, the
 *   event `schedule.keep_awake_failed` says why, and the lease it returns is still valid (its
 *   `release` just has nothing to give back). The next hold tries again.
 * - The hold that is lost on its own (the child ended) is NOT started again, so a system that
 *   refuses is not asked in a loop; `schedule.keep_awake_failed` with `reason: lost` is written once.
 * - `releaseAll` (the daemon's stop) gives back every hold, whatever the leases still say.
 */
export class KeepAwakeManager {
  readonly #o: KeepAwakeManagerOptions;
  #current: Hold | undefined;
  /** Holds that are ending, so `releaseAll` can wait for them. */
  readonly #ending = new Set<Promise<void>>();

  constructor(options: KeepAwakeManagerOptions) {
    this.#o = options;
  }

  /** How many leases are out right now. */
  get holders(): number {
    return this.#current?.refs ?? 0;
  }

  /** Whether the system is being asked to keep the machine awake right now. */
  get holding(): boolean {
    const hold = this.#current;
    return hold?.handle !== undefined && !hold.lost;
  }

  /**
   * Takes a share of the hold, starting it if it is the first. Resolves when the hold is in place,
   * or when it failed (never rejects). `reason` is cut and cleaned before it reaches a command.
   */
  async acquire(reason: string): Promise<KeepAwakeLease> {
    if (this.#o.mode() === 'off') return NOTHING;
    let hold = this.#current;
    if (hold === undefined) {
      hold = this.#begin(sanitizeReason(reason));
      this.#current = hold;
    } else {
      hold.refs += 1;
    }
    const mine = hold;
    await mine.ready;
    let released: Promise<void> | undefined;
    return {
      release: () => {
        released ??= this.#giveBack(mine);
        return released;
      },
    };
  }

  /** Gives back every hold now (the stop of the daemon). Never rejects. */
  async releaseAll(): Promise<void> {
    const hold = this.#current;
    this.#current = undefined;
    if (hold !== undefined) {
      hold.refs = 0;
      void this.#end(hold);
    }
    await Promise.all([...this.#ending]);
  }

  #begin(why: string): Hold {
    const hold: Hold = {
      why,
      refs: 1,
      ready: Promise.resolve(),
      handle: undefined,
      startedAt: 0,
      lost: false,
      ended: undefined,
    };
    // `ready` is read-only on purpose; the start fills the rest of the record.
    (hold as { ready: Promise<void> }).ready = this.#start(hold);
    return hold;
  }

  async #start(hold: Hold): Promise<void> {
    const { adapter } = this.#o;
    if (adapter === undefined) {
      const info = this.#o.unavailable ?? {
        reason: 'unsupported_platform',
        detail: 'no way to keep this system awake',
      };
      this.#fail(hold, null, info.reason, info.detail);
      return;
    }
    try {
      hold.handle = await adapter.acquire(hold.why, {
        onLost: (detail) => {
          this.#lose(hold, adapter.id, detail);
        },
      });
    } catch (error) {
      const reason = error instanceof KeepAwakeUnavailable ? error.reason : 'start_failed';
      this.#fail(hold, adapter.id, reason, error instanceof Error ? error.message : String(error));
      return;
    }
    hold.startedAt = this.#o.clock.now();
    this.#o.situations?.record('schedule.keep_awake_started', {
      adapter: adapter.id,
      why: hold.why,
    });
  }

  #fail(
    hold: Hold,
    adapterId: string | null,
    reason: KeepAwakeFailureReason,
    detail: string,
  ): void {
    this.#o.situations?.record('schedule.keep_awake_failed', {
      adapter: adapterId,
      why: hold.why,
      reason,
      detail: cut(detail),
    });
  }

  #lose(hold: Hold, adapterId: string, detail: string): void {
    if (hold.lost || hold.ended !== undefined) return;
    hold.lost = true;
    this.#fail(hold, adapterId, 'lost', detail);
  }

  async #giveBack(hold: Hold): Promise<void> {
    hold.refs -= 1;
    if (hold.refs > 0) return;
    if (this.#current === hold) this.#current = undefined;
    await this.#end(hold);
  }

  /** Ends the hold once, whoever asks. */
  #end(hold: Hold): Promise<void> {
    if (hold.ended === undefined) {
      const ending = (async (): Promise<void> => {
        await hold.ready;
        const { handle } = hold;
        if (handle === undefined) return;
        await handle.release();
        const adapterId = this.#o.adapter?.id ?? 'unknown';
        this.#o.situations?.record('schedule.keep_awake_released', {
          adapter: adapterId,
          why: hold.why,
          heldMs: Math.max(0, Math.trunc(this.#o.clock.now() - hold.startedAt)),
          lost: hold.lost,
        });
      })();
      hold.ended = ending;
      this.#ending.add(ending);
      void ending.finally(() => {
        this.#ending.delete(ending);
      });
    }
    return hold.ended;
  }
}

/** The detail of an event holds up to 512 characters and is never empty. */
function cut(text: string): string {
  const clean = text.replace(/[\p{C}\p{Z}]+/gu, ' ').trim();
  if (clean.length === 0) return 'no detail';
  return clean.length <= 512 ? clean : `${clean.slice(0, 511)}…`;
}
