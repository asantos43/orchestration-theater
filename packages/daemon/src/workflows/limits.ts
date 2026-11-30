// SPDX-License-Identifier: MPL-2.0
import { LIMIT_KINDS, type LimitKind } from '@otheater/protocol';
import { DURATION_PATTERN, durationMs } from '@otheater/workflows';
import { z } from 'zod';

/**
 * The limits of a run of the workflow engine (Phase 9b, P5; architecture 5.15 and 5.20). A
 * definition may carry `limits.budget_usd`, `limits.max_duration` and `limits.max_steps`; the
 * runtime stops a run that reaches one (`runtime.ts`, event `limits.exceeded`). A scheduled task may
 * also have a ceiling from the configuration (`schedule.budget.usd` and
 * `schedule.budget.max_duration`), and {@link combineLimits} says which of the two counts.
 *
 * Everything here is pure: no clock, no store.
 */

/** Where the ceiling of a limit came from. */
export type LimitSource = 'definition' | 'schedule';

/** One limit of a run: the ceiling in the unit of the limit (USD, milliseconds, steps) and its origin. */
export interface RunLimit {
  readonly ceiling: number;
  readonly source: LimitSource;
}

/** The limits a run is held to; a missing key is a limit the run does not have. */
export type RunLimits = Readonly<Partial<Record<LimitKind, RunLimit | undefined>>>;

const RunLimitSchema = z.strictObject({
  ceiling: z.number().positive(),
  source: z.enum(['definition', 'schedule']),
});

/** The shape the runtime keeps in the snapshot of a run when the start gave it limits of its own. */
export const RunLimitsSchema = z.strictObject({
  budget_usd: RunLimitSchema.optional(),
  max_duration: RunLimitSchema.optional(),
  max_steps: RunLimitSchema.optional(),
});

/**
 * `schedule.budget.combine` [proposta]: how the limits of a definition and the ceiling of the
 * configuration become the limits of one scheduled run, for `budget_usd` and `max_duration` (the
 * configuration has no ceiling of steps).
 *
 * - `min` (default): the smaller of the two counts; when only one exists, that one;
 * - `definition`: the definition counts, and the configuration only fills what it leaves out;
 * - `config`: the configuration counts, and the definition only fills what it leaves out.
 */
export const SCHEDULE_LIMIT_COMBINE_MODES = ['min', 'definition', 'config'] as const;
export type ScheduleLimitCombine = (typeof SCHEDULE_LIMIT_COMBINE_MODES)[number];

/** The ceiling of the configuration for a scheduled run; a missing key is no ceiling. */
export interface ScheduleCeiling {
  /** `schedule.budget.max_duration`, in milliseconds. */
  readonly maxDurationMs?: number | undefined;
  /** `schedule.budget.usd`. */
  readonly usd?: number | undefined;
}

/**
 * The ceilings the preset gives when `schedule.budget.*` names none (N13). The names are the ones of
 * `schedule.preset` (P6). `balanced` is 1 h and US$ 5 (plan); [proposta] `conservative` is 30 min and
 * US$ 2, and `relaxed` is 2 h and US$ 10.
 */
export const SCHEDULE_BUDGET_PRESETS = {
  balanced: { maxDurationMs: 3_600_000, usd: 5 },
  conservative: { maxDurationMs: 1_800_000, usd: 2 },
  relaxed: { maxDurationMs: 7_200_000, usd: 10 },
} as const satisfies Record<string, Required<ScheduleCeiling>>;
export type ScheduleBudgetPreset = keyof typeof SCHEDULE_BUDGET_PRESETS;

/**
 * The ceiling of a scheduled run read from the configuration: the keys that are set, and the
 * preset for the ones that are not (`schedule.budget.max_duration` 1 h and `schedule.budget.usd`
 * US$ 5 in `balanced`).
 */
export function resolveScheduleCeiling(
  budget: ScheduleCeiling,
  preset: ScheduleBudgetPreset = 'balanced',
): Required<ScheduleCeiling> {
  const base = SCHEDULE_BUDGET_PRESETS[preset];
  return {
    maxDurationMs: budget.maxDurationMs ?? base.maxDurationMs,
    usd: budget.usd ?? base.usd,
  };
}

/** The limits a definition carries (`limits.budget_usd`, `limits.max_duration`, `limits.max_steps`); a value the validator would refuse is left out. */
export function definitionLimits(limits: Readonly<Record<string, unknown>> | undefined): RunLimits {
  if (limits === undefined) return {};
  const out: Partial<Record<LimitKind, RunLimit>> = {};
  const usd = limits.budget_usd;
  if (typeof usd === 'number' && usd > 0) out.budget_usd = { ceiling: usd, source: 'definition' };
  const duration = limits.max_duration;
  if (typeof duration === 'string' && DURATION_PATTERN.test(duration)) {
    out.max_duration = { ceiling: durationMs(duration), source: 'definition' };
  }
  const steps = limits.max_steps;
  if (typeof steps === 'number' && Number.isInteger(steps) && steps >= 1) {
    out.max_steps = { ceiling: steps, source: 'definition' };
  }
  return out;
}

function pick(
  fromDefinition: RunLimit | undefined,
  fromConfig: RunLimit | undefined,
  mode: ScheduleLimitCombine,
): RunLimit | undefined {
  if (fromDefinition === undefined) return fromConfig;
  if (fromConfig === undefined) return fromDefinition;
  if (mode === 'definition') return fromDefinition;
  if (mode === 'config') return fromConfig;
  return fromConfig.ceiling < fromDefinition.ceiling ? fromConfig : fromDefinition;
}

/**
 * The limits of a scheduled run: the ones of the definition combined with the ceiling of the
 * configuration by `schedule.budget.combine` (see {@link SCHEDULE_LIMIT_COMBINE_MODES}). `max_steps`
 * is the definition's. Pure: the same inputs give the same limits.
 */
export function combineLimits(
  definition: RunLimits,
  ceiling: ScheduleCeiling,
  mode: ScheduleLimitCombine = 'min',
): RunLimits {
  const out: Partial<Record<LimitKind, RunLimit>> = {};
  const budget = pick(
    definition.budget_usd,
    ceiling.usd === undefined ? undefined : { ceiling: ceiling.usd, source: 'schedule' },
    mode,
  );
  if (budget !== undefined) out.budget_usd = budget;
  const duration = pick(
    definition.max_duration,
    ceiling.maxDurationMs === undefined
      ? undefined
      : { ceiling: ceiling.maxDurationMs, source: 'schedule' },
    mode,
  );
  if (duration !== undefined) out.max_duration = duration;
  if (definition.max_steps !== undefined) out.max_steps = definition.max_steps;
  return out;
}

/** What a run has measured so far, to be held against its limits. */
export interface RunMeasure {
  /** The cost the steps reported, in USD. */
  readonly costUsd: number;
  /** The time since the run started, in milliseconds. */
  readonly elapsedMs: number;
  /** The nodes the run has gone through. */
  readonly steps: number;
}

/** A limit a run has reached. */
export interface LimitHit {
  readonly limit: LimitKind;
  readonly value: number;
  readonly ceiling: number;
  readonly source: LimitSource;
}

/**
 * The first limit the measure has reached, in the order `budget_usd`, `max_duration`, `max_steps`;
 * `undefined` when none. A limit is reached when the measure is at the ceiling or above it (as the
 * budget of a binding is: `spent >= budget`), so a run with `max_steps: 3` runs three nodes and
 * the fourth is not started.
 */
export function limitReached(limits: RunLimits, measure: RunMeasure): LimitHit | undefined {
  const values: Record<LimitKind, number> = {
    budget_usd: measure.costUsd,
    max_duration: measure.elapsedMs,
    max_steps: measure.steps,
  };
  for (const limit of LIMIT_KINDS) {
    const held = limits[limit];
    if (held !== undefined && values[limit] >= held.ceiling) {
      return { limit, value: values[limit], ceiling: held.ceiling, source: held.source };
    }
  }
  return undefined;
}
