// SPDX-License-Identifier: MPL-2.0
import {
  InvalidInput,
  mustExist,
  parseOrThrow,
  ScheduleSpecSchema,
  scheduleSpecFrom,
  TimezoneSchema,
  type Clock,
  type JsonObject,
  type NewScheduleRun,
  type ScheduleListFilter,
  type ScheduleRecord,
  type ScheduleRunListFilter,
  type ScheduleRunPatch,
  type ScheduleRunRecord,
  type ScheduleSpec,
  type ScheduleSpecInput,
  type Store,
  type StoreTransaction,
} from '@otheater/core';
import { assertCronExpression, computeNextFire } from './next-fire.js';

/** What a new schedule needs. The time zone is always explicit. */
export interface CreateScheduleInput {
  /** The workflow or task the schedule starts. */
  readonly target: string;
  readonly spec: ScheduleSpecInput;
  readonly timezone: string;
  readonly rules?: JsonObject;
  /** Create it paused: it is kept but does not fire until `resume`. */
  readonly paused?: boolean;
  /** `after_reset`: the reset known right now (epoch ms), when there is one. */
  readonly resetsAt?: number | null;
}

/** What `update` may change; the next moment is calculated again when the spec or the zone changes. */
export interface UpdateScheduleInput {
  readonly spec?: ScheduleSpecInput;
  readonly timezone?: string;
  readonly rules?: JsonObject;
  readonly resetsAt?: number | null;
}

/** How to look for the next moment again. */
export interface RecomputeOptions {
  /** The moment is strictly after this one (epoch ms). Default: the clock now. After a run, pass the `scheduledFor` it handled. */
  readonly after?: number;
  /** `after_reset`: the reset known right now (epoch ms). */
  readonly resetsAt?: number | null;
  /** `interval`: when the previous execution ended. Default: the end of the last finished or failed run of the schedule. */
  readonly lastEndedAt?: number | null;
}

export interface ScheduleRepositoryDeps {
  readonly store: Pick<Store, 'transaction' | 'schedules' | 'scheduleRuns'>;
  readonly clock: Pick<Clock, 'now'>;
}

/**
 * The schedules and the history of their moments, over the store (Phase 9b, P1). It keeps the
 * calendar rules next to the rows: it validates what the user wrote (time zone, cron expression,
 * a `once` in the past), calculates the next moment with {@link computeNextFire} and writes it
 * with the change, in one transaction, so what is stored survives a restart. It fires nothing: the
 * loop (P6) reads `dueBy`, runs the target and calls back {@link recompute} and {@link recordRun}.
 * [proposta] Everything not in the plan of the phase.
 */
export class ScheduleRepository {
  readonly #store: ScheduleRepositoryDeps['store'];
  readonly #clock: ScheduleRepositoryDeps['clock'];

  constructor(deps: ScheduleRepositoryDeps) {
    this.#store = deps.store;
    this.#clock = deps.clock;
  }

  /**
   * What {@link create} would save, without writing anything (the draft the Producer confirms,
   * P10): the same validation (`InvalidInput`) and the same next moment, `null` when there is none.
   */
  preview(input: CreateScheduleInput): {
    readonly spec: ScheduleSpec;
    readonly timezone: string;
    readonly nextFireAt: number | null;
  } {
    const spec = parseOrThrow(ScheduleSpecSchema, input.spec, 'schedule spec');
    const timezone = parseOrThrow(TimezoneSchema, input.timezone, 'time zone');
    const now = this.#clock.now();
    this.#validate(spec, timezone, now);
    const next = computeNextFire({ spec, timezone, after: now, resetsAt: input.resetsAt });
    return { spec, timezone, nextFireAt: next ?? null };
  }

  /** Creates a schedule with its next moment already calculated. */
  async create(input: CreateScheduleInput): Promise<ScheduleRecord> {
    const { spec, timezone, nextFireAt } = this.preview(input);
    return this.#store.transaction((tx) =>
      tx.schedules.create({
        target: input.target,
        spec,
        timezone,
        ...(input.rules === undefined ? {} : { rules: input.rules }),
        state: input.paused === true ? 'paused' : 'active',
        nextFireAt,
      }),
    );
  }

  get(id: string): Promise<ScheduleRecord | undefined> {
    return this.#store.schedules.get(id);
  }

  list(filter?: ScheduleListFilter): Promise<readonly ScheduleRecord[]> {
    return this.#store.schedules.list(filter);
  }

  /** The active schedules whose moment is at or before `now` (default: the clock now), the next due first. */
  due(now: number = this.#clock.now()): Promise<readonly ScheduleRecord[]> {
    return this.#store.schedules.list({ states: ['active'], dueBy: now });
  }

  /** Changes the spec, the zone or the rules; a new spec or zone calculates the next moment again. */
  async update(id: string, input: UpdateScheduleInput): Promise<ScheduleRecord> {
    const now = this.#clock.now();
    return this.#store.transaction(async (tx) => {
      const current = mustExist(await tx.schedules.get(id), 'Schedule', id);
      const spec =
        input.spec === undefined
          ? scheduleSpecFrom(current.kind, current.params)
          : parseOrThrow(ScheduleSpecSchema, input.spec, 'schedule spec');
      const timezone =
        input.timezone === undefined
          ? current.timezone
          : parseOrThrow(TimezoneSchema, input.timezone, 'time zone');
      const moves = input.spec !== undefined || input.timezone !== undefined;
      if (moves) this.#validate(spec, timezone, now);
      const next = moves
        ? computeNextFire({
            spec,
            timezone,
            after: now,
            lastEndedAt: await this.#lastEndedAt(tx, id),
            resetsAt: input.resetsAt,
          })
        : undefined;
      return tx.schedules.update(id, {
        ...(input.spec === undefined ? {} : { spec }),
        ...(input.timezone === undefined ? {} : { timezone }),
        ...(input.rules === undefined ? {} : { rules: input.rules }),
        ...(moves ? { nextFireAt: next ?? null } : {}),
      });
    });
  }

  /** Stops the schedule from firing, keeping it and its next moment. */
  pause(id: string): Promise<ScheduleRecord> {
    return this.#store.transaction((tx) => tx.schedules.update(id, { state: 'paused' }));
  }

  /**
   * Makes the schedule fire again. The next moment is calculated from now, except for a `once`
   * whose instant passed while it was paused: that one keeps its instant, now overdue, and the
   * loop decides what to do with it (fire, or record it as `missed`).
   */
  async resume(
    id: string,
    options: { readonly resetsAt?: number | null } = {},
  ): Promise<ScheduleRecord> {
    const now = this.#clock.now();
    return this.#store.transaction(async (tx) => {
      const current = mustExist(await tx.schedules.get(id), 'Schedule', id);
      const spec = scheduleSpecFrom(current.kind, current.params);
      const next =
        spec.kind === 'once'
          ? spec.at
          : computeNextFire({
              spec,
              timezone: current.timezone,
              after: now,
              lastEndedAt: await this.#lastEndedAt(tx, id),
              resetsAt: options.resetsAt,
            });
      return tx.schedules.update(id, { state: 'active', nextFireAt: next ?? null });
    });
  }

  /** Removes the schedule and its runs. */
  remove(id: string): Promise<void> {
    return this.#store.transaction((tx) => tx.schedules.remove(id));
  }

  /** Writes the next moment as is (`null` for none). */
  setNextFire(id: string, nextFireAt: number | null): Promise<ScheduleRecord> {
    return this.#store.transaction((tx) => tx.schedules.update(id, { nextFireAt }));
  }

  /**
   * Calculates the next moment again and writes it. A `once` with no moment left is `completed`;
   * any other kind with none (an `after_reset` waiting for the next reset) is left `active` with
   * `nextFireAt` null. A `completed` schedule is returned as it is.
   */
  async recompute(id: string, options: RecomputeOptions = {}): Promise<ScheduleRecord> {
    const after = options.after ?? this.#clock.now();
    return this.#store.transaction(async (tx) => {
      const current = mustExist(await tx.schedules.get(id), 'Schedule', id);
      if (current.state === 'completed') return current;
      const spec = scheduleSpecFrom(current.kind, current.params);
      const next = computeNextFire({
        spec,
        timezone: current.timezone,
        after,
        lastEndedAt:
          options.lastEndedAt === undefined ? await this.#lastEndedAt(tx, id) : options.lastEndedAt,
        resetsAt: options.resetsAt,
      });
      if (next === undefined && spec.kind === 'once') {
        return tx.schedules.update(id, { state: 'completed', nextFireAt: null });
      }
      return tx.schedules.update(id, { nextFireAt: next ?? null });
    });
  }

  /** Records one moment of a schedule (it must exist). */
  recordRun(input: NewScheduleRun): Promise<ScheduleRunRecord> {
    return this.#store.transaction(async (tx) => {
      mustExist(await tx.schedules.get(input.scheduleId), 'Schedule', input.scheduleId);
      return tx.scheduleRuns.create(input);
    });
  }

  /** Moves an open run (`fired` or `deferred`) on, or fills in its details. */
  updateRun(id: string, patch: ScheduleRunPatch): Promise<ScheduleRunRecord> {
    return this.#store.transaction((tx) => tx.scheduleRuns.update(id, patch));
  }

  getRun(id: string): Promise<ScheduleRunRecord | undefined> {
    return this.#store.scheduleRuns.get(id);
  }

  listRuns(filter?: ScheduleRunListFilter): Promise<readonly ScheduleRunRecord[]> {
    return this.#store.scheduleRuns.list(filter);
  }

  #validate(spec: ScheduleSpec, timezone: string, now: number): void {
    if (spec.kind === 'cron') assertCronExpression(spec.expression, timezone);
    if (spec.kind === 'once' && spec.at <= now) {
      throw new InvalidInput('A once schedule must be in the future');
    }
  }

  /** When the last execution of the schedule ended (finished or failed), for the `interval`. */
  async #lastEndedAt(tx: StoreTransaction, scheduleId: string): Promise<number | null> {
    const [last] = await tx.scheduleRuns.list({
      scheduleId,
      states: ['finished', 'failed'],
      newestFirst: true,
      limit: 1,
    });
    return last?.finishedAt ?? null;
  }
}
