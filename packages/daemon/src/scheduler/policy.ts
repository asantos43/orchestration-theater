// SPDX-License-Identifier: MPL-2.0
import type { JsonObject, ScheduleRecord } from '@otheater/core';
import {
  parseDuration,
  SCHEDULE_MISSED_MODES,
  SCHEDULE_OVERLAP_MODES,
  type DaemonConfig,
  type SchedulePresetName,
  type ScheduleMissedMode,
  type ScheduleOverlapMode,
} from '../config.js';

/**
 * The policy of one schedule (architecture 5.15 and 5.20, Phase 9b P6): how long a missed moment
 * is still worth running, how long a run may wait for the quota, what to do when the last run is
 * still going. The numbers come from a preset when the key is absent; every value is a config key
 * ([proposta], like the whole block).
 */
export interface SchedulePresetValues {
  /** `schedule.missed.window` when the key is absent. */
  readonly missedWindowMs: number;
  /** `schedule.quota.max_delay` when the key is absent; `null` is "no limit". */
  readonly quotaMaxDelayMs: number | null;
  /**
   * How long a scheduled run waits for an answer before the unattended decision applies. [N]: the
   * unattended service keeps its own `unattended_decision.wait_for`; the preset only documents
   * the value that goes with the name.
   */
  readonly unattendedWaitMs: number;
}

const HOUR = 3_600_000;

/** [proposta] The three presets (`balanced` is the default and matches the figures of 5.15). */
export const SCHEDULE_PRESETS: Readonly<Record<SchedulePresetName, SchedulePresetValues>> = {
  balanced: { missedWindowMs: 12 * HOUR, quotaMaxDelayMs: 6 * HOUR, unattendedWaitMs: HOUR },
  conservative: { missedWindowMs: 2 * HOUR, quotaMaxDelayMs: 2 * HOUR, unattendedWaitMs: 2 * HOUR },
  relaxed: { missedWindowMs: 24 * HOUR, quotaMaxDelayMs: null, unattendedWaitMs: HOUR / 2 },
};

/** What a schedule says of itself in `rules` (every key is optional and a bad value is ignored). */
export interface ScheduleRules {
  /** The scenario the run belongs to (`rules.scenario`). */
  readonly scenario?: string;
  /** The inputs of the workflow (`rules.inputs`). */
  readonly inputs?: JsonObject;
  /** The version range of the workflow (`rules.version_range`); `*` is the active version. */
  readonly versionRange: string;
  readonly overlap?: ScheduleOverlapMode;
  readonly missedMode?: ScheduleMissedMode;
  readonly missedWindowMs?: number;
  /** `null` is "no limit" (`unlimited`). */
  readonly quotaMaxDelayMs?: number | null;
}

function durationOf(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  }
  if (typeof value === 'string') {
    const ms = parseDuration(value);
    return ms !== undefined && ms > 0 ? ms : undefined;
  }
  return undefined;
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads `rules` of a schedule. A key that is not what it should be is left out, never an error. */
export function parseScheduleRules(rules: JsonObject): ScheduleRules {
  const scenario =
    typeof rules.scenario === 'string' && rules.scenario.length > 0 ? rules.scenario : undefined;
  const versionRange =
    typeof rules.version_range === 'string' && rules.version_range.length > 0
      ? rules.version_range
      : '*';
  const overlap = SCHEDULE_OVERLAP_MODES.find((mode) => mode === rules.overlap);
  const missedMode = SCHEDULE_MISSED_MODES.find((mode) => mode === rules.missed_mode);
  const missedWindowMs = durationOf(rules.missed_window);
  const quotaMaxDelayMs =
    rules.quota_max_delay === 'unlimited' ? null : durationOf(rules.quota_max_delay);
  return {
    ...(scenario === undefined ? {} : { scenario }),
    ...(isJsonObject(rules.inputs) ? { inputs: rules.inputs } : {}),
    versionRange,
    ...(overlap === undefined ? {} : { overlap }),
    ...(missedMode === undefined ? {} : { missedMode }),
    ...(missedWindowMs === undefined ? {} : { missedWindowMs }),
    ...(quotaMaxDelayMs === undefined ? {} : { quotaMaxDelayMs }),
  };
}

/** The values the scheduler runs by for one schedule. */
export interface SchedulePolicy {
  readonly preset: SchedulePresetName;
  readonly overlap: ScheduleOverlapMode;
  readonly missedMode: ScheduleMissedMode;
  readonly missedWindowMs: number;
  /** A moment later than this (after its time) is on time; before it, it was missed. */
  readonly graceMs: number;
  readonly maxMoments: number;
  /** `null` is "no limit". */
  readonly quotaMaxDelayMs: number | null;
  readonly checkEveryMs: number;
  readonly rules: ScheduleRules;
}

/**
 * The policy of a schedule: the key of the schedule (`rules`) first, then the global key, then the
 * preset. `missed.window` and `quota.max_delay` have no default of their own, so the preset names
 * them when the config leaves them out.
 */
export function resolveSchedulePolicy(
  settings: DaemonConfig['schedule'],
  schedule: Pick<ScheduleRecord, 'rules'>,
): SchedulePolicy {
  const rules = parseScheduleRules(schedule.rules);
  const preset = SCHEDULE_PRESETS[settings.preset];
  const globalDelay = settings.quota.max_delay;
  return {
    preset: settings.preset,
    overlap: rules.overlap ?? settings.overlap,
    missedMode: rules.missedMode ?? settings.missed.mode,
    missedWindowMs: rules.missedWindowMs ?? settings.missed.window ?? preset.missedWindowMs,
    graceMs: settings.missed.grace,
    maxMoments: settings.missed.max_moments,
    quotaMaxDelayMs:
      rules.quotaMaxDelayMs !== undefined
        ? rules.quotaMaxDelayMs
        : globalDelay !== undefined
          ? globalDelay
          : preset.quotaMaxDelayMs,
    checkEveryMs: settings.check_every,
    rules,
  };
}
