// SPDX-License-Identifier: MPL-2.0
import type { Clock, ProfileRef } from '@otheater/core';
import type { QuotaStatus } from '../quota/state.js';

/**
 * What the scheduler asks of the quota before it fires a run (architecture 5.15, Phase 9b P6).
 * Narrow on purpose: the scheduler does not know profiles, only whether there is room to start and
 * when the room comes back.
 */
export interface QuotaGateReading {
  /** Every subscription profile the daemon tracks is exhausted, so a run would stall at once. */
  readonly exhausted: boolean;
  /**
   * The earliest moment (epoch ms) a profile comes back; `null` when no source says it (or when
   * nothing is exhausted).
   */
  readonly resetsAt: number | null;
}

export interface QuotaGate {
  status(): Promise<QuotaGateReading>;
  /**
   * The earliest window reset still ahead (epoch ms) among the tracked subscriptions, or `null`.
   * For `after_reset` schedules, which fire a while after a window resets.
   */
  nextReset?(): Promise<number | null>;
}

/** A gate that never blocks: no subscription is tracked, or the quota service is off. */
export const OPEN_QUOTA_GATE: QuotaGate = {
  status: () => Promise.resolve({ exhausted: false, resetsAt: null }),
  nextReset: () => Promise.resolve(null),
};

export interface QuotaGateSource {
  statusOf(ref: ProfileRef): Promise<Pick<QuotaStatus, 'state' | 'untilReset' | 'windows'>>;
}

/**
 * [proposta] The gate over the quota service. The run is held only when there is at least one
 * tracked subscription and every one of them is `exhausted`: a profile that is `unknown` or `ok`
 * leaves room, so the scheduler does not hold a run on a guess. A source that fails does not block
 * either (the run then meets the quota the usual way, in the selection).
 */
export function createQuotaGate(options: {
  readonly profiles: () => Promise<readonly ProfileRef[]>;
  readonly quota: QuotaGateSource;
  readonly clock: Pick<Clock, 'now'>;
}): QuotaGate {
  return {
    async nextReset() {
      let refs: readonly ProfileRef[];
      try {
        refs = await options.profiles();
      } catch {
        return null;
      }
      const now = options.clock.now();
      let next: number | null = null;
      for (const ref of refs) {
        try {
          const status = await options.quota.statusOf(ref);
          for (const window of status.windows) {
            const at = window.resetsAt;
            if (at !== null && at > now && (next === null || at < next)) next = at;
          }
        } catch {
          // A profile that cannot be read leaves the others to answer.
        }
      }
      return next;
    },
    async status() {
      let refs: readonly ProfileRef[];
      try {
        refs = await options.profiles();
      } catch {
        return { exhausted: false, resetsAt: null };
      }
      if (refs.length === 0) return { exhausted: false, resetsAt: null };
      let resetsAt: number | null = null;
      for (const ref of refs) {
        let status: Pick<QuotaStatus, 'state' | 'untilReset' | 'windows'>;
        try {
          status = await options.quota.statusOf(ref);
        } catch {
          return { exhausted: false, resetsAt: null };
        }
        if (status.state !== 'exhausted') return { exhausted: false, resetsAt: null };
        if (status.untilReset !== null) {
          resetsAt = resetsAt === null ? status.untilReset : Math.min(resetsAt, status.untilReset);
        }
      }
      // The first profile to come back is enough to run, so `resetsAt` is the earliest date given.
      return { exhausted: true, resetsAt };
    },
  };
}
