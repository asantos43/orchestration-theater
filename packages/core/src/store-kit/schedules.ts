// SPDX-License-Identifier: MPL-2.0
import { Conflict } from '../errors.js';
import type { Clock } from '../ports/clock.js';
import {
  NewScheduleRunSchema,
  NewScheduleSchema,
  SCHEDULE_RUN_FINAL_STATES,
  ScheduleRunPatchSchema,
  ScheduleRunRecordSchema,
  SchedulePatchSchema,
  ScheduleRecordSchema,
  type NewSchedule,
  type NewScheduleRun,
  type ScheduleListFilter,
  type SchedulePatch,
  type ScheduleRecord,
  type ScheduleRegistry,
  type ScheduleRunListFilter,
  type ScheduleRunPatch,
  type ScheduleRunRecord,
  type ScheduleRunRegistry,
  type ScheduleRunState,
} from '../ports/schedules.js';
import { scheduleParamsOf } from '../schedule/spec.js';
import type { RecordTable, TableSpec } from './record-table.js';
import { nextSeq } from './sequence.js';
import { applyPatch, eqTerms, inTerm, mustExist, parseOrThrow } from './support.js';

export const SCHEDULES_SPEC: TableSpec<ScheduleRecord> = {
  name: 'schedules',
  schema: ScheduleRecordSchema,
  key: ['id'],
  json: ['params', 'rules'],
};

export const SCHEDULE_RUNS_SPEC: TableSpec<ScheduleRunRecord> = {
  name: 'schedule_runs',
  schema: ScheduleRunRecordSchema,
  key: ['id'],
  json: [],
};

/** `ScheduleRegistry` over a {@link RecordTable}. */
export class TableScheduleRegistry implements ScheduleRegistry {
  constructor(
    private readonly table: RecordTable<ScheduleRecord>,
    private readonly runs: RecordTable<ScheduleRunRecord>,
    private readonly clock: Pick<Clock, 'now'>,
  ) {}

  async create(input: NewSchedule): Promise<ScheduleRecord> {
    const given = parseOrThrow(NewScheduleSchema, input, 'schedule');
    const now = this.clock.now();
    const seq = await nextSeq(this.table);
    const record: ScheduleRecord = {
      id: `SCH${String(seq)}`,
      seq,
      target: given.target,
      kind: given.spec.kind,
      params: scheduleParamsOf(given.spec),
      timezone: given.timezone,
      state: given.state ?? 'active',
      rules: given.rules ?? {},
      nextFireAt: given.nextFireAt ?? null,
      createdAt: now,
      updatedAt: now,
    };
    await this.table.insert(record);
    return record;
  }

  get(id: string): Promise<ScheduleRecord | undefined> {
    return this.table.get({ id });
  }

  list(filter: ScheduleListFilter = {}): Promise<readonly ScheduleRecord[]> {
    return this.table.select({
      eq: eqTerms({ target: filter.target, kind: filter.kind }),
      in: inTerm('state', filter.states),
      ranges: filter.dueBy === undefined ? {} : { nextFireAt: { lte: filter.dueBy } },
      orderBy: [{ field: 'nextFireAt' }, { field: 'seq' }],
    });
  }

  async update(id: string, patch: SchedulePatch): Promise<ScheduleRecord> {
    const given = parseOrThrow(SchedulePatchSchema, patch, 'schedule patch');
    const current = mustExist(await this.table.get({ id }), 'Schedule', id);
    if (current.state === 'completed') throw new Conflict(`Schedule ${id} is already completed`);
    const { spec, ...fields } = given;
    const next: ScheduleRecord = {
      ...applyPatch(current, fields),
      ...(spec === undefined ? {} : { kind: spec.kind, params: scheduleParamsOf(spec) }),
      updatedAt: this.clock.now(),
    };
    await this.table.replace(next);
    return next;
  }

  async remove(id: string): Promise<void> {
    mustExist(await this.table.get({ id }), 'Schedule', id);
    // The history goes with the schedule: its id may be numbered again and must not inherit it.
    const history = await this.runs.select({ eq: { scheduleId: id }, orderBy: [{ field: 'seq' }] });
    for (const run of history) await this.runs.delete({ id: run.id });
    await this.table.delete({ id });
  }
}

/** The times a run in `state` must carry: when it fired and when it ended, defaulted to `now`. */
function stampedTimes(
  state: ScheduleRunState,
  times: { firedAt: number | null; finishedAt: number | null },
  now: number,
): { firedAt: number | null; finishedAt: number | null } {
  const fires = state === 'fired' || state === 'finished' || state === 'failed';
  const ends = state === 'finished' || state === 'failed';
  return {
    firedAt: times.firedAt ?? (fires ? now : null),
    finishedAt: times.finishedAt ?? (ends ? now : null),
  };
}

/** `ScheduleRunRegistry` over a {@link RecordTable}. */
export class TableScheduleRunRegistry implements ScheduleRunRegistry {
  constructor(
    private readonly table: RecordTable<ScheduleRunRecord>,
    private readonly clock: Pick<Clock, 'now'>,
  ) {}

  async create(input: NewScheduleRun): Promise<ScheduleRunRecord> {
    const given = parseOrThrow(NewScheduleRunSchema, input, 'schedule run');
    const now = this.clock.now();
    const seq = await nextSeq(this.table);
    const record: ScheduleRunRecord = {
      id: `SCR${String(seq)}`,
      seq,
      scheduleId: given.scheduleId,
      scheduledFor: given.scheduledFor,
      ...stampedTimes(
        given.state,
        { firedAt: given.firedAt ?? null, finishedAt: given.finishedAt ?? null },
        now,
      ),
      state: given.state,
      reason: given.reason ?? null,
      workflowRunId: given.workflowRunId ?? null,
      createdAt: now,
      updatedAt: now,
    };
    await this.table.insert(record);
    return record;
  }

  get(id: string): Promise<ScheduleRunRecord | undefined> {
    return this.table.get({ id });
  }

  list(filter: ScheduleRunListFilter = {}): Promise<readonly ScheduleRunRecord[]> {
    const bounds = {
      ...(filter.from === undefined ? {} : { gte: filter.from }),
      ...(filter.to === undefined ? {} : { lte: filter.to }),
    };
    const newest = filter.newestFirst === true;
    return this.table.select({
      eq: eqTerms({ scheduleId: filter.scheduleId }),
      in: inTerm('state', filter.states),
      ranges: Object.keys(bounds).length === 0 ? {} : { scheduledFor: bounds },
      orderBy: [
        { field: 'scheduledFor', desc: newest },
        { field: 'seq', desc: newest },
      ],
      ...(filter.limit === undefined ? {} : { limit: filter.limit }),
    });
  }

  async update(id: string, patch: ScheduleRunPatch): Promise<ScheduleRunRecord> {
    const given = parseOrThrow(ScheduleRunPatchSchema, patch, 'schedule run patch');
    const current = mustExist(await this.table.get({ id }), 'Schedule run', id);
    if (SCHEDULE_RUN_FINAL_STATES.includes(current.state)) {
      throw new Conflict(`Schedule run ${id} is already ${current.state}`);
    }
    const merged = applyPatch(current, given);
    const next: ScheduleRunRecord = {
      ...merged,
      ...stampedTimes(merged.state, merged, this.clock.now()),
      updatedAt: this.clock.now(),
    };
    await this.table.replace(next);
    return next;
  }
}
