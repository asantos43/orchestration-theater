// SPDX-License-Identifier: MPL-2.0
import { InvalidInput, isKnownTimezone, type ScheduleSpec } from '@otheater/core';
import { Cron } from 'croner';

/**
 * The next moment of a schedule (Phase 9b, P1; architecture 5.20). A pure function: the clock is
 * not read here, the caller says from when to look (`after`), so the tests drive time with a
 * `FakeClock` and the loop (P6) decides what "now" means. The calendar is `croner` 11 (MIT,
 * checked 2026-11-29): it follows the time zone of the schedule, runs a time that a DST change
 * skipped at the next valid moment, and runs a time that repeats only once.
 */
export interface NextFireInput {
  readonly spec: ScheduleSpec;
  /** IANA time zone of the schedule; always explicit. */
  readonly timezone: string;
  /** The moment is strictly after this one (epoch ms). Normally the clock now, or the moment just handled. */
  readonly after: number;
  /**
   * `interval`: when the previous execution ENDED (epoch ms). The interval is counted from there;
   * with no previous execution it is counted from `after`.
   */
  readonly lastEndedAt?: number | null | undefined;
  /** `after_reset`: when the window of the account resets (epoch ms, from the quota snapshot); null or omitted when unknown. */
  readonly resetsAt?: number | null | undefined;
}

/** Checks a cron expression in a time zone; an expression `croner` cannot read is an `InvalidInput`. */
export function assertCronExpression(expression: string, timezone: string): void {
  if (!isKnownTimezone(timezone)) throw new InvalidInput(`Unknown time zone: ${timezone}`);
  try {
    new Cron(expression, { timezone });
  } catch (error) {
    throw new InvalidInput(
      `Invalid cron expression "${expression}": ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/**
 * The next moment (epoch ms), or `undefined` when there will be none:
 * - `once`: its instant, if it is after `after`; otherwise it has passed.
 * - `cron`: the next moment of the expression in the time zone, strictly after `after`.
 * - `interval`: `lastEndedAt + everyMs` (or `after + everyMs` with none). It can be at or before
 *   `after` when the daemon was down for longer than the interval: the loop treats it as overdue.
 * - `after_reset`: `resetsAt + delayMs`, if it is after `after`; with an unknown `resetsAt`, or one
 *   already handled, there is none yet.
 */
export function computeNextFire(input: NextFireInput): number | undefined {
  const { spec, timezone, after } = input;
  if (!Number.isFinite(after)) throw new InvalidInput('`after` must be a finite instant');
  switch (spec.kind) {
    case 'once':
      return spec.at > after ? spec.at : undefined;
    case 'cron': {
      assertCronExpression(spec.expression, timezone);
      const next = new Cron(spec.expression, { timezone }).nextRun(new Date(after));
      return next === null ? undefined : next.getTime();
    }
    case 'interval':
      return (input.lastEndedAt ?? after) + spec.everyMs;
    case 'after_reset': {
      if (input.resetsAt === undefined || input.resetsAt === null) return undefined;
      const at = input.resetsAt + spec.delayMs;
      return at > after ? at : undefined;
    }
  }
}
