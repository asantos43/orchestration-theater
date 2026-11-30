// SPDX-License-Identifier: MPL-2.0
import {
  InvalidInput,
  mustExist,
  NotFound,
  scheduleSpecFrom,
  type Clock,
  type EventLog,
  type JsonObject,
  type ScheduleListFilter,
  type ScheduleRecord,
  type ScheduleSpec,
  type ScheduleSpecInput,
  type ScheduleState,
} from '@otheater/core';
import type {
  ApiSchedule,
  ApiScheduleDraft,
  DaemonEventPayloads,
  DaemonEventType,
  ScheduleChangeSource,
} from '@otheater/protocol';
import { isTaskId } from '@otheater/workflows';
import {
  parseDuration,
  SCHEDULE_MISSED_MODES,
  SCHEDULE_OS_TRIGGER_MODES,
  SCHEDULE_OVERLAP_MODES,
} from '../config.js';
import type { Logger } from '../logger.js';
import { situationText, writeSituation } from '../situations.js';
import type { WorkflowLibrary } from '../workflows/library.js';
import type { QuotaGate } from './quota-gate.js';
import type { ScheduleRepository } from './schedule-repository.js';
import type { SchedulerService } from './service.js';
import type { ScheduledTaskPort } from './task-port.js';

/**
 * The management of the schedules (Phase 9b, P10): the one door every change of the registry goes
 * through, so the REST routes, the CLI (through them), the MCP tools of P11 and the Agenda tab of
 * P12 do the same things and leave the same traces. [proposta] Every rule below that the plan does
 * not state:
 * - a create has two steps: {@link ScheduleManager.draft} validates and calculates the next
 *   moment and writes nothing; {@link ScheduleManager.create} with `confirm: true` saves it
 *   (criterion 6 of the phase: only saved after the Producer confirms);
 * - the target is a workflow of the library and must resolve (the version range of
 *   `rules.version_range`, default the active version), or the schedule would only fail at its
 *   first moment; the rules are the keys the scheduler reads, no others, and `rules.scenario` is
 *   required because the scheduler cannot start a run without it;
 * - every change that is written wakes the scheduler (the loop sleeps up to an hour when no
 *   schedule is active, so a new schedule would wait for it) and rewrites the trigger of the system
 *   (`OsTriggerService.reconcile`), then writes its event: `schedule.created`, `.updated`,
 *   `.paused`, `.resumed` or `.deleted`;
 * - pausing a paused schedule, or resuming an active one, changes nothing and writes no event.
 */

export interface ScheduleManagerDeps {
  readonly clock: Pick<Clock, 'now'>;
  readonly repository: Pick<
    ScheduleRepository,
    'preview' | 'create' | 'get' | 'list' | 'update' | 'pause' | 'resume' | 'remove'
  >;
  readonly scheduler: Pick<SchedulerService, 'wake' | 'fire'>;
  /** Rewrites the wake-up trigger of the system; absent: nothing to rewrite (the daemon has none). */
  readonly osTrigger?: { reconcile(): Promise<unknown> } | undefined;
  /** What the target is resolved against. */
  readonly library: Pick<WorkflowLibrary, 'resolve'>;
  /** What a target that is a task (`isTaskId`) is checked against (P15b); absent: no task is a target. */
  readonly tasks?: Pick<ScheduledTaskPort, 'check'> | undefined;
  /** The quota: an `after_reset` draft asks it for the next reset. */
  readonly quota?: Pick<QuotaGate, 'nextReset'> | undefined;
  readonly events: Pick<EventLog, 'append'>;
  readonly logger: Logger;
}

/** What a caller says about a new schedule. */
export interface ScheduleInput {
  readonly target: string;
  readonly trigger: ScheduleSpecInput;
  readonly timezone: string;
  readonly rules?: JsonObject | undefined;
  readonly paused?: boolean | undefined;
}

/** What `update` may change; the target never does (a new target is a new schedule). */
export interface ScheduleChanges {
  readonly trigger?: ScheduleSpecInput | undefined;
  readonly timezone?: string | undefined;
  readonly rules?: JsonObject | undefined;
}

export interface ScheduleCall {
  /** Who is asking, for the event (default `api`). */
  readonly source?: ScheduleChangeSource | undefined;
}

export interface CreateCall extends ScheduleCall {
  /** `true` saves; anything else answers the draft and writes nothing. */
  readonly confirm?: boolean | undefined;
}

export interface CreateOutcome {
  readonly confirmed: boolean;
  readonly draft: ApiScheduleDraft;
  /** The saved schedule; absent for a draft. */
  readonly schedule?: ApiSchedule;
}

export interface ScheduleRunOutcome {
  readonly schedule: string;
  /** 1 when a run started; 0 when the moment was skipped, deferred or could not start. */
  readonly started: number;
}

const RULE_KEYS = [
  'scenario',
  'inputs',
  'version_range',
  'overlap',
  'missed_mode',
  'missed_window',
  'quota_max_delay',
  'os_trigger',
] as const;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDuration(value: unknown): boolean {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0;
  if (typeof value !== 'string') return false;
  const ms = parseDuration(value);
  return ms !== undefined && ms > 0;
}

/**
 * Checks the `rules` of a schedule: only the keys the scheduler reads, each of the type it reads
 * (the scheduler itself ignores a bad value, so a typo would silently fall back to the default).
 * `InvalidInput` names the key.
 */
export function validateScheduleRules(rules: JsonObject, target?: string): void {
  const choice = (key: string, choices: readonly string[]): void => {
    const value = rules[key];
    if (value !== undefined && !choices.some((item) => item === value)) {
      throw new InvalidInput(`rules.${key} must be one of ${choices.join(', ')}`);
    }
  };
  for (const key of Object.keys(rules)) {
    if (!(RULE_KEYS as readonly string[]).includes(key)) {
      throw new InvalidInput(`rules.${key} is not a rule of a schedule (${RULE_KEYS.join(', ')})`);
    }
  }
  const { scenario, inputs, version_range: range, missed_window: window } = rules;
  // A task is its own scenario (P15b), so only a workflow of the library needs `rules.scenario`.
  const needsScenario = target === undefined || !isTaskId(target);
  if (scenario !== undefined && (typeof scenario !== 'string' || scenario.length === 0)) {
    throw new InvalidInput('rules.scenario must be a non-empty text');
  }
  if (scenario === undefined && needsScenario) {
    throw new InvalidInput('rules.scenario is required: the scenario the scheduled run belongs to');
  }
  if (inputs !== undefined && !isObject(inputs)) {
    throw new InvalidInput('rules.inputs must be an object');
  }
  if (range !== undefined && (typeof range !== 'string' || range.length === 0)) {
    throw new InvalidInput('rules.version_range must be a non-empty text');
  }
  choice('overlap', SCHEDULE_OVERLAP_MODES);
  choice('missed_mode', SCHEDULE_MISSED_MODES);
  choice('os_trigger', SCHEDULE_OS_TRIGGER_MODES);
  if (window !== undefined && !isDuration(window)) {
    throw new InvalidInput('rules.missed_window must be a duration such as 30m or 2h');
  }
  const delay = rules.quota_max_delay;
  if (delay !== undefined && delay !== 'unlimited' && !isDuration(delay)) {
    throw new InvalidInput('rules.quota_max_delay must be a duration such as 2h, or unlimited');
  }
}

/** The schedule as the API shows it. */
export function scheduleView(record: ScheduleRecord): ApiSchedule {
  return {
    id: record.id,
    target: record.target,
    trigger: scheduleSpecFrom(record.kind, record.params),
    timezone: record.timezone,
    state: record.state,
    rules: record.rules,
    nextFireAt: record.nextFireAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/** The ids of the registry are `SCH<n>`; the Producer may type them in any case. */
export function normalizeScheduleId(id: string): string {
  return id.trim().toUpperCase();
}

export class ScheduleManager {
  readonly #deps: ScheduleManagerDeps;

  constructor(deps: ScheduleManagerDeps) {
    this.#deps = deps;
  }

  /**
   * What {@link create} would save: validated (the target, the rules, the trigger, the time zone)
   * and with its first moment calculated. Writes nothing and emits nothing.
   */
  async draft(input: ScheduleInput): Promise<ApiScheduleDraft> {
    const rules = input.rules ?? {};
    validateScheduleRules(rules, input.target);
    await this.#assertTarget(input.target, rules);
    const resetsAt = await this.#nextReset(input.trigger);
    const preview = this.#deps.repository.preview({
      target: input.target,
      spec: input.trigger,
      timezone: input.timezone,
      rules,
      paused: input.paused === true,
      resetsAt,
    });
    return {
      target: input.target,
      trigger: preview.spec,
      timezone: preview.timezone,
      state: input.paused === true ? 'paused' : 'active',
      rules,
      nextFireAt: preview.nextFireAt,
    };
  }

  /** The draft, and with `confirm: true` the schedule saved. */
  async create(input: ScheduleInput, call: CreateCall = {}): Promise<CreateOutcome> {
    const draft = await this.draft(input);
    if (call.confirm !== true) return { confirmed: false, draft };
    const record = await this.#deps.repository.create({
      target: input.target,
      spec: input.trigger,
      timezone: input.timezone,
      rules: draft.rules,
      paused: input.paused === true,
      resetsAt: await this.#nextReset(input.trigger),
    });
    await this.#changed();
    await this.#emit('schedule.created', {
      schedule: record.id,
      target: record.target,
      kind: record.kind,
      timezone: record.timezone,
      nextFireAt: record.nextFireAt,
      source: call.source ?? 'api',
    });
    return { confirmed: true, draft, schedule: scheduleView(record) };
  }

  async list(filter?: {
    readonly state?: ScheduleState | undefined;
    readonly target?: string | undefined;
  }): Promise<readonly ApiSchedule[]> {
    const where: ScheduleListFilter = {
      ...(filter?.state === undefined ? {} : { states: [filter.state] }),
      ...(filter?.target === undefined ? {} : { target: filter.target }),
    };
    const records = await this.#deps.repository.list(where);
    // Oldest first, then by id (SCH2 before SCH10), whatever order the store answers in.
    return [...records]
      .sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id, 'en', { numeric: true }),
      )
      .map(scheduleView);
  }

  /** `NotFound` for an id that is not in the registry. */
  async get(id: string): Promise<ApiSchedule> {
    return scheduleView(await this.#record(id));
  }

  /** Changes the trigger, the time zone or the rules; the next moment is calculated again. */
  async update(
    id: string,
    changes: ScheduleChanges,
    call: ScheduleCall = {},
  ): Promise<ApiSchedule> {
    const current = await this.#record(id);
    if (changes.rules !== undefined) {
      validateScheduleRules(changes.rules, current.target);
      await this.#assertTarget(current.target, changes.rules);
    }
    const spec = scheduleSpecFrom(current.kind, current.params);
    const changed: ('trigger' | 'timezone' | 'rules')[] = [];
    if (changes.trigger !== undefined && !sameJson(changes.trigger, spec)) changed.push('trigger');
    if (changes.timezone !== undefined && changes.timezone !== current.timezone) {
      changed.push('timezone');
    }
    if (changes.rules !== undefined && !sameJson(changes.rules, current.rules)) {
      changed.push('rules');
    }
    if (changed.length === 0) return scheduleView(current);
    const moves = changed.includes('trigger') || changed.includes('timezone');
    const trigger = changes.trigger ?? spec;
    const record = await this.#deps.repository.update(current.id, {
      ...(changed.includes('trigger') && changes.trigger !== undefined
        ? { spec: changes.trigger }
        : {}),
      ...(changed.includes('timezone') && changes.timezone !== undefined
        ? { timezone: changes.timezone }
        : {}),
      ...(changed.includes('rules') && changes.rules !== undefined ? { rules: changes.rules } : {}),
      ...(moves ? { resetsAt: await this.#nextReset(trigger) } : {}),
    });
    await this.#changed();
    await this.#emit('schedule.updated', {
      schedule: record.id,
      changed,
      nextFireAt: record.nextFireAt,
      source: call.source ?? 'api',
    });
    return scheduleView(record);
  }

  /** Stops the schedule from firing. `Conflict` for a completed one. */
  async pause(id: string, call: ScheduleCall = {}): Promise<ApiSchedule> {
    const current = await this.#record(id);
    if (current.state === 'paused') return scheduleView(current);
    const record = await this.#deps.repository.pause(current.id);
    await this.#changed();
    await this.#emit('schedule.paused', { schedule: record.id, source: call.source ?? 'api' });
    return scheduleView(record);
  }

  /** Makes a paused schedule fire again. `Conflict` for a completed one. */
  async resume(id: string, call: ScheduleCall = {}): Promise<ApiSchedule> {
    const current = await this.#record(id);
    if (current.state === 'active') return scheduleView(current);
    const spec = scheduleSpecFrom(current.kind, current.params);
    const record = await this.#deps.repository.resume(current.id, {
      resetsAt: await this.#nextReset(spec),
    });
    await this.#changed();
    await this.#emit('schedule.resumed', {
      schedule: record.id,
      nextFireAt: record.nextFireAt,
      source: call.source ?? 'api',
    });
    return scheduleView(record);
  }

  /** Removes the schedule and the history of its moments. */
  async remove(id: string, call: ScheduleCall = {}): Promise<{ readonly removed: string }> {
    const current = await this.#record(id);
    await this.#deps.repository.remove(current.id);
    await this.#changed();
    await this.#emit('schedule.deleted', {
      schedule: current.id,
      target: current.target,
      source: call.source ?? 'api',
    });
    return { removed: current.id };
  }

  /**
   * Fires the schedule now, whatever its moment (`SchedulerService.fire`): the scheduler records
   * the moment and emits `schedule.fired` with the origin `manual`. A paused schedule only records
   * the skip.
   */
  async runNow(id: string): Promise<ScheduleRunOutcome> {
    const key = normalizeScheduleId(id);
    const started = await this.#deps.scheduler.fire(key);
    if (started === undefined) throw new NotFound(`Schedule ${key} not found`);
    return { schedule: key, started };
  }

  async #record(id: string): Promise<ScheduleRecord> {
    const key = normalizeScheduleId(id);
    return mustExist(await this.#deps.repository.get(key), 'Schedule', key);
  }

  /**
   * The target must resolve to a version of the library, or (P15b) be a task that exists and has a
   * saved definition, or the first moment would only fail.
   */
  async #assertTarget(target: string, rules: JsonObject): Promise<void> {
    const range =
      typeof rules.version_range === 'string' && rules.version_range.length > 0
        ? rules.version_range
        : '*';
    if (isTaskId(target)) {
      const problem =
        this.#deps.tasks === undefined
          ? 'This daemon has no tasks to schedule'
          : await this.#deps.tasks.check(target, range).catch((error: unknown) => {
              return `The task ${target} could not be read: ${situationText(error, 200) ?? 'error'}`;
            });
      if (problem !== undefined) throw new InvalidInput(problem);
      return;
    }
    let found: unknown;
    try {
      found = await this.#deps.library.resolve(target, range);
    } catch (error) {
      throw new InvalidInput(
        `The library could not read ${target}: ${situationText(error, 200) ?? 'error'}`,
      );
    }
    if (found === undefined) {
      throw new InvalidInput(
        range === '*'
          ? `The workflow ${target} has no active version (save it and activate it first)`
          : `No version of the workflow ${target} matches "${range}"`,
      );
    }
  }

  /** `after_reset`: the next reset the quota knows, so the first moment can be calculated. */
  async #nextReset(trigger: ScheduleSpec | ScheduleSpecInput): Promise<number | null> {
    if (trigger.kind !== 'after_reset') return null;
    try {
      return (await this.#deps.quota?.nextReset?.()) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * After a change is written: the trigger of the system is rewritten and the scheduler looks now
   * (without the wake-up the loop would sleep on its old next moment, up to an hour). A trigger that
   * could not be written is the event `schedule.os_trigger_failed`; the change itself stands.
   */
  async #changed(): Promise<void> {
    try {
      await this.#deps.osTrigger?.reconcile();
    } catch (error) {
      const text = situationText(error, 300) ?? 'the trigger of the system could not be rewritten';
      this.#deps.logger.warn({ err: text }, 'the wake-up triggers were not rewritten');
      await this.#emit('schedule.os_trigger_failed', {
        system: 'none',
        error: text,
        action: 'set',
      });
    }
    this.#deps.scheduler.wake();
  }

  #emit<T extends DaemonEventType>(type: T, payload: DaemonEventPayloads[T]): Promise<void> {
    return writeSituation(this.#deps.events, this.#deps.logger, type, payload);
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
}

/** The same value with the keys of every object in order, so two equal documents compare equal. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (isObject(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, sortKeys(item)]),
    );
  }
  return value;
}
