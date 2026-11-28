// SPDX-License-Identifier: MPL-2.0
import { setImmediate as nextTurn } from 'node:timers/promises';
import { Cancelled, InvalidInput, type Clock } from '@otheater/core';

/**
 * The clock of a simulated run (P10f-c; [proposta]). Time is virtual: `now()` starts at a fixed
 * instant and moves only when a `sleep` ends, by the length of that sleep, so a `timeout: 24h` costs
 * no real time and the instants of the throwaway store are the same in every run of the same
 * definition. A `sleep` ends after one turn of the event loop, never at once: a question answered
 * by the policy (a promise that is already settled) beats the deadline that races it, as it would
 * beat a deadline of a day in a real run. A `sleep` that was aborted moves nothing.
 */
export const SIMULATION_EPOCH_MS = Date.UTC(2026, 0, 1, 12, 0, 0);

export class VirtualClock implements Clock {
  #now: number;

  constructor(start = SIMULATION_EPOCH_MS) {
    this.#now = start;
  }

  now(): number {
    return this.#now;
  }

  async sleep(ms: number, signal?: AbortSignal): Promise<void> {
    if (!Number.isFinite(ms) || ms < 0) {
      throw new InvalidInput(`sleep needs a finite number of ms >= 0, got ${String(ms)}`);
    }
    if (signal?.aborted === true)
      throw new Cancelled('sleep was aborted', { cause: signal.reason });
    try {
      await nextTurn(undefined, signal === undefined ? undefined : { signal });
    } catch (error) {
      throw new Cancelled('sleep was aborted', { cause: error });
    }
    this.#now += ms;
  }
}
