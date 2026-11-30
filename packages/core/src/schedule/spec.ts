// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { isKnownTimezone, zonedTimeToEpoch, type WallTime } from '../directives/validity.js';
import { InvalidInput } from '../errors.js';
import { EpochMsSchema } from '../ports/store-schemas.js';

/**
 * What a schedule says about WHEN (Phase 9b, P1; architecture 5.20): the four kinds of trigger
 * and their parameters. This file only describes and validates; the calculation of the next
 * moment lives in the daemon (`scheduler/next-fire.ts`), because it uses `croner` and the core
 * depends on `zod` alone (architecture 5.18, rule 3). [proposta] All the shapes below.
 */

/**
 * `once` fires at one instant; `cron` follows a cron expression in the time zone of the schedule;
 * `interval` waits a fixed time counted from the END of the previous execution; `after_reset`
 * fires when the quota window of an account resets.
 */
export const SCHEDULE_KINDS = ['once', 'cron', 'interval', 'after_reset'] as const;
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];

/** The shortest interval accepted (1 s). [proposta] Becomes a configuration key with the loop (P6). */
export const MIN_INTERVAL_MS = 1000;

const text = z.string().min(1);

/**
 * An IANA time zone name the runtime knows (`America/Sao_Paulo`). It is always explicit: there is
 * no default zone, so a schedule never depends on the zone of the machine.
 */
export const TimezoneSchema = text
  .max(64)
  .refine(isKnownTimezone, { message: 'Unknown time zone (use an IANA name)' });

const CRON_NICKNAME = /^@(yearly|annually|monthly|weekly|daily|midnight|hourly)$/;
const CRON_FIVE_FIELDS = /^\S+(\s+\S+){4}$/;

/**
 * A cron expression: five fields (minute, hour, day of month, month, day of week) or an `@`
 * nickname. [proposta] No seconds field. This is only the shape; the daemon parses the expression
 * with `croner` and rejects what it cannot read.
 */
export const CronExpressionSchema = z
  .string()
  .trim()
  .max(200)
  .refine((value) => CRON_NICKNAME.test(value) || CRON_FIVE_FIELDS.test(value), {
    message: 'Use five cron fields (minute hour day month weekday) or an @nickname',
  });

const OnceSpecSchema = z.strictObject({
  kind: z.literal('once'),
  /** The instant, epoch ms. Build it from a wall time with {@link onceAtWallTime}. */
  at: EpochMsSchema,
});

const CronSpecSchema = z.strictObject({
  kind: z.literal('cron'),
  expression: CronExpressionSchema,
});

const IntervalSpecSchema = z.strictObject({
  kind: z.literal('interval'),
  /** Wait between the END of one execution and the start of the next, ms. */
  everyMs: z.int().min(MIN_INTERVAL_MS),
});

const AfterResetSpecSchema = z.strictObject({
  kind: z.literal('after_reset'),
  /** The account (profile) whose quota window is followed. */
  profileId: text,
  /** Which window of the account (`5h`, `weekly`...); omitted means the next reset of any window. */
  window: text.optional(),
  /** Extra wait after the reset, ms. */
  delayMs: z.int().min(0).default(0),
});

/** The kind and the parameters of a schedule. */
export const ScheduleSpecSchema = z.discriminatedUnion('kind', [
  OnceSpecSchema,
  CronSpecSchema,
  IntervalSpecSchema,
  AfterResetSpecSchema,
]);
export type ScheduleSpec = z.infer<typeof ScheduleSpecSchema>;
export type ScheduleSpecInput = z.input<typeof ScheduleSpecSchema>;

/** The parameters of a spec as they are stored: everything but the `kind`. */
export function scheduleParamsOf(spec: ScheduleSpec): Record<string, string | number> {
  const params = Object.entries(spec).filter(([key]) => key !== 'kind');
  return Object.fromEntries(params) as Record<string, string | number>;
}

/**
 * Puts `kind` and the stored `params` back together into a validated spec. A row that no longer
 * parses (a manual edit, a newer version) is an `InvalidInput`.
 */
export function scheduleSpecFrom(
  kind: ScheduleKind,
  params: Readonly<Record<string, unknown>>,
): ScheduleSpec {
  const parsed = ScheduleSpecSchema.safeParse({ ...params, kind });
  if (!parsed.success) {
    throw new InvalidInput(`Invalid ${kind} schedule: ${z.prettifyError(parsed.error)}`, {
      cause: parsed.error,
    });
  }
  return parsed.data;
}

/**
 * The `once` spec of a wall-clock time in `timezone` ("2026-12-01 09:00 in Sao Paulo"). A time
 * inside the hour a DST change skips lands on the next valid minute, as the zone resolves it.
 */
export function onceAtWallTime(wall: WallTime, timezone: string): ScheduleSpec {
  if (!isKnownTimezone(timezone)) throw new InvalidInput(`Unknown time zone: ${timezone}`);
  return { kind: 'once', at: zonedTimeToEpoch(wall, timezone) };
}
