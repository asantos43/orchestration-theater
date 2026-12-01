// SPDX-License-Identifier: MPL-2.0
import {
  Conflict,
  scheduleSpecFrom,
  type Clock,
  type EventLog,
  type Notifier,
  type PlayRegistry,
  type ScheduleRecord,
  type ScheduleRunRecord,
} from '@otheater/core';
import type { DaemonEventPayloads, DaemonEventType, ScheduleFireOrigin } from '@otheater/protocol';
import { isTaskId } from '@otheater/workflows';
import type { DaemonConfig } from '../config.js';
import type { KeepAwakeManager } from '../keep-awake/index.js';
import type { Logger } from '../logger.js';
import { situationText, writeSituation, type SituationCorrelation } from '../situations.js';
import type { WorkflowLibrary } from '../workflows/library.js';
import {
  combineLimits,
  definitionLimits,
  resolveScheduleCeiling,
  type RunLimits,
} from '../workflows/limits.js';
import type { WorkflowRuntime } from '../workflows/runtime.js';
import { computeNextFire } from './next-fire.js';
import { resolveSchedulePolicy, type SchedulePolicy } from './policy.js';
import { OPEN_QUOTA_GATE, type QuotaGate } from './quota-gate.js';
import type { ScheduleRepository } from './schedule-repository.js';
import type { ScheduledTaskPort } from './task-port.js';

/**
 * The scheduler (architecture 5.15 and 5.20, Phase 9b P6): a loop that fires the workflow of a
 * schedule when its moment comes, with the rules the plan asks for. Every key is [proposta].
 *
 * - **On time.** A moment found within `schedule.missed.grace` of its time is fired as it is.
 * - **Missed.** A later moment (the daemon was down, or asleep) is a missed one. Inside
 *   `schedule.missed.window` the mode decides: `run_once` (default) runs the latest and records
 *   the earlier ones as `missed`, `skip` records them all, `run_all` runs them one after the other.
 *   Outside the window the moment is recorded as `missed` and skipped.
 * - **Overlap.** A moment that finds the previous run still going follows `schedule.overlap`:
 *   `skip` (default) drops it, `queue` holds it for the end of the previous one, `replace` cancels
 *   the previous run (the same three answers a binding gives with `on_busy`).
 * - **Quota.** While every subscription is exhausted a moment waits for the reset, up to
 *   `schedule.quota.max_delay`; past it, the moment is skipped and the Producer is told.
 * - Each moment is a row of `schedule_runs`, and each turn of it is an event.
 * - **The target** is a workflow of the library or a task (`isTaskId`, P15b). A task is started by
 *   `deps.taskRunner`, the path of `run_task`: its run is `run-<task>-<n>`, with its folder and its
 *   `task.run.*` events, and that id is what `schedule_runs.workflow_run` keeps. Every rule above
 *   (window, overlap, quota, limits, keep-awake, events) is the same for both.
 *
 * The state is the store's, never the process's: `fired` is written BEFORE the workflow starts, so a
 * crash in between leaves a `fired` row with no play, which the next look turns into `failed`. The
 * id of the workflow run is deterministic (`sch-<schedule>-<moment>`), so a second start of the
 * same moment is a `Conflict`, never a second run. (A task has the id of the task service,
 * `run-<task>-<n>`, known only after the start.)
 *
 * Everything runs one thing at a time (a promise chain), so a `fire` from the route and a tick of
 * the loop never interleave. An error in one schedule is logged and the loop goes on.
 */

/** The shortest wait of the loop, so an overdue schedule that cannot be handled does not spin. */
const MIN_SLEEP_MS = 250;
/** [proposta] The longest an idle loop (no active schedule) sleeps; `wake` ends it earlier. */
const IDLE_MAX_MS = 3_600_000;
/** An upper bound for finding the latest moment of a cron after the cap of `max_moments`. */
const MOMENT_SCAN_LIMIT = 100_000;
/** The reason of a deferred run starts with its kind, so a restart reads it back without a column. */
const QUEUE_PREFIX = 'queue:';
const QUOTA_PREFIX = 'quota:';
const CATCH_UP_PREFIX = 'catch_up:';

export interface SchedulerDeps {
  readonly clock: Clock;
  readonly repository: Pick<
    ScheduleRepository,
    'get' | 'list' | 'due' | 'setNextFire' | 'recompute' | 'recordRun' | 'updateRun' | 'listRuns'
  >;
  /** `schedule.*`, read at each look so a change of the config takes effect without a restart. */
  readonly settings: () => DaemonConfig['schedule'];
  readonly runtime: Pick<WorkflowRuntime, 'start' | 'cancel'>;
  readonly library: Pick<WorkflowLibrary, 'resolve'>;
  /**
   * Starts the runs of the schedules whose target is a task (P15b). Absent: such a moment fails to
   * start (`schedule.run_failed`, phase `start`).
   */
  readonly taskRunner?: Pick<ScheduledTaskPort, 'start'> | undefined;
  readonly plays: Pick<PlayRegistry, 'get'>;
  readonly events: Pick<EventLog, 'append'>;
  readonly logger: Logger;
  /** Tells the Producer of a run that failed or of a moment lost to the quota; absent: only events. */
  readonly notifier?: Pick<Notifier, 'notify'> | undefined;
  /** Holds the machine awake while a scheduled run goes on (P4); absent: no hold. */
  readonly keepAwake?: Pick<KeepAwakeManager, 'acquire' | 'releaseAll'> | undefined;
  /** What the quota says; absent: the quota never holds a run. */
  readonly quota?: QuotaGate | undefined;
  /** Called after the next moment of some schedule changed (P9 writes the trigger of the system). */
  readonly onNextFireChanged?: (() => Promise<void> | void) | undefined;
}

type Lease = Awaited<ReturnType<KeepAwakeManager['acquire']>>;

/** What `#launch` did with a moment. `waiting` is a deferred run that stays deferred. */
type LaunchOutcome = 'fired' | 'skipped' | 'deferred' | 'waiting' | 'failed';

/** The id of the workflow run of a moment: stable, so a repeat is a `Conflict`. */
export function scheduledRunId(scheduleId: string, scheduledFor: number): string {
  return `sch-${scheduleId.toLowerCase()}-${String(scheduledFor)}`;
}

function lateOf(now: number, scheduledFor: number): number {
  return Math.max(0, Math.trunc(now - scheduledFor));
}

function limited(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export class SchedulerService {
  readonly #deps: SchedulerDeps;
  readonly #quota: QuotaGate;
  #chain: Promise<unknown> = Promise.resolve();
  #running = false;
  #loop: Promise<void> | undefined;
  #stopSignal: AbortController | undefined;
  #sleepSignal: AbortController | undefined;
  /** The keep-awake leases of the runs in flight, by workflow run id. */
  readonly #leases = new Map<string, Lease>();
  /** The deferred runs whose `schedule.deferred` was written (once each, not at every look). */
  readonly #announced = new Set<string>();
  #changed = false;
  /** A `wake` that came while the loop was busy: the next sleep is skipped. */
  #wakePending = false;

  constructor(deps: SchedulerDeps) {
    this.#deps = deps;
    this.#quota = deps.quota ?? OPEN_QUOTA_GATE;
  }

  // ---- life ----

  /** Looks at what the previous daemon left, then starts the loop. Idempotent. */
  async start(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      await this.#exclusive(() => this.#reconcile());
    } catch (error) {
      this.#deps.logger.warn(
        { err: situationText(error, 300) },
        'the scheduler could not reconcile',
      );
    }
    const stop = new AbortController();
    this.#stopSignal = stop;
    this.#loop = this.#run(stop.signal);
  }

  /** Stops the loop and gives the machine back. Safe to call twice. */
  async stop(): Promise<void> {
    if (!this.#running) return;
    this.#running = false;
    this.#stopSignal?.abort();
    this.#sleepSignal?.abort();
    await this.#loop;
    this.#loop = undefined;
    await this.#chain.catch(() => undefined);
    this.#leases.clear();
    await this.#deps.keepAwake?.releaseAll();
  }

  /** Makes the loop look now (the `scheduled_tasks` hook of the wake-up manager). Idempotent. */
  wake(): void {
    this.#wakePending = true;
    this.#sleepSignal?.abort();
  }

  /** One look: ended runs, deferred moments, due moments. Returns how many runs it started. */
  tick(): Promise<number> {
    return this.#exclusive(() => this.#tick());
  }

  /**
   * `ot run [task]` and `POST /v1/schedules/fire`. With no task it is a look (what is due runs).
   * With a task (the id of a schedule, any case) that schedule fires now, whatever its moment.
   * Returns how many runs started, or `undefined` for a schedule that does not exist.
   */
  fire(task?: string): Promise<number | undefined> {
    return this.#exclusive(async () => {
      if (task === undefined) return this.#tick();
      const schedule = await this.#deps.repository.get(task.trim().toUpperCase());
      if (schedule === undefined) return undefined;
      const now = this.#deps.clock.now();
      if (schedule.state === 'paused') {
        await this.#record(schedule, now, 'skipped', 'the schedule is paused', now);
        await this.#emit('schedule.skipped', {
          schedule: schedule.id,
          scheduledFor: now,
          reason: 'paused',
        });
        return 0;
      }
      if (schedule.state === 'completed') return 0;
      const policy = resolveSchedulePolicy(this.#deps.settings(), schedule);
      const outcome = await this.#launch(schedule, now, 'manual', policy);
      if (outcome === 'fired' && schedule.kind === 'interval') {
        await this.#deps.repository.setNextFire(schedule.id, null);
        this.#changed = true;
      }
      await this.#flushChanged();
      return outcome === 'fired' ? 1 : 0;
    });
  }

  // ---- the loop ----

  async #run(signal: AbortSignal): Promise<void> {
    let idleMs = 0;
    while (!signal.aborted) {
      let waitMs = this.#deps.settings().check_every;
      try {
        await this.#exclusive(() => this.#tick());
        const next = await this.#waitMs();
        waitMs = next.waitMs;
        // With no active schedule the loop backs off (doubling up to `IDLE_MAX_MS`), so an idle
        // daemon does not look every `check_every`; a `wake` or a schedule brings it back at once.
        idleMs = next.idle ? Math.min(IDLE_MAX_MS, Math.max(waitMs, idleMs * 2)) : 0;
        if (next.idle) waitMs = idleMs;
      } catch (error) {
        this.#deps.logger.error(
          { err: situationText(error, 300) },
          'a look of the scheduler failed',
        );
      }
      if (this.#wakePending) {
        this.#wakePending = false;
        continue;
      }
      const sleep = new AbortController();
      this.#sleepSignal = sleep;
      try {
        await this.#deps.clock.sleep(waitMs, AbortSignal.any([signal, sleep.signal]));
      } catch {
        // Woken (`wake`) or stopped: the loop condition tells which.
      }
      this.#wakePending = false;
    }
  }

  /** Until the earliest moment, but never more than `check_every` (so deferred runs get looked at). */
  async #waitMs(): Promise<{ readonly waitMs: number; readonly idle: boolean }> {
    const everyMs = this.#deps.settings().check_every;
    const now = this.#deps.clock.now();
    const active = await this.#deps.repository.list({ states: ['active'] });
    let wait = everyMs;
    for (const schedule of active) {
      if (schedule.nextFireAt === null) continue;
      wait = Math.min(wait, Math.max(0, schedule.nextFireAt - now));
    }
    return { waitMs: Math.max(MIN_SLEEP_MS, wait), idle: active.length === 0 };
  }

  #exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#chain.then(work, work);
    this.#chain = next.catch(() => undefined);
    return next;
  }

  async #flushChanged(): Promise<void> {
    if (!this.#changed) return;
    this.#changed = false;
    try {
      await this.#deps.onNextFireChanged?.();
    } catch (error) {
      this.#deps.logger.warn(
        { err: situationText(error, 300) },
        'the trigger of the system was not updated',
      );
    }
  }

  // ---- reconcile and tick ----

  /** At the start: what the previous daemon left, and the moments of paused schedules that passed. */
  async #reconcile(): Promise<void> {
    const now = this.#deps.clock.now();
    await this.#reap();
    const paused = await this.#deps.repository.list({ states: ['paused'] });
    for (const schedule of paused) {
      const moment = schedule.nextFireAt;
      if (moment === null || moment > now) continue;
      const seen = await this.#deps.repository.listRuns({
        scheduleId: schedule.id,
        from: moment,
        to: moment,
        limit: 1,
      });
      if (seen.length > 0) continue;
      const run = await this.#record(schedule, moment, 'skipped', 'the schedule was paused', now);
      await this.#emit('schedule.skipped', {
        schedule: schedule.id,
        scheduledFor: moment,
        reason: 'paused',
        run: run.id,
      });
    }
    await this.#tick();
    this.#changed = true;
    await this.#flushChanged();
  }

  async #tick(): Promise<number> {
    const { repository } = this.#deps;
    const now = this.#deps.clock.now();
    let started = 0;
    await this.#guard('reap', () => this.#reap());
    await this.#guard('after_reset', () => this.#refreshAfterReset());
    await this.#guard('interval', () => this.#unstickIntervals());
    started += (await this.#guard('deferred', () => this.#processDeferred())) ?? 0;
    for (const schedule of await repository.due(now)) {
      started +=
        (await this.#guard(`due ${schedule.id}`, () => this.#handleDue(schedule, now))) ?? 0;
    }
    await this.#flushChanged();
    return started;
  }

  /** Runs one part of a look; an error is logged and the rest of the look goes on. */
  async #guard<T>(what: string, work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (error) {
      this.#deps.logger.error(
        { err: situationText(error, 300), what },
        'the scheduler could not finish a step',
      );
      return undefined;
    }
  }

  // ---- runs that ended ----

  /** Looks at the `fired` rows: the ones whose workflow run ended get their final state. */
  async #reap(): Promise<void> {
    const fired = await this.#deps.repository.listRuns({ states: ['fired'] });
    for (const run of fired) {
      await this.#guard(`reap ${run.id}`, () => this.#reapOne(run));
    }
  }

  async #reapOne(run: ScheduleRunRecord): Promise<void> {
    const workflowRun = run.workflowRunId;
    const now = this.#deps.clock.now();
    if (workflowRun === null) {
      await this.#closeFailed(run, null, 'start', 'the run was left with no workflow run', now);
      return;
    }
    const play = await this.#deps.plays.get(workflowRun);
    if (play === undefined) {
      // `fired` is written before the start: a crash in between leaves this.
      await this.#closeFailed(run, null, 'start', 'the workflow run never started', now);
      return;
    }
    if (play.finishedAt === null) {
      await this.#holdFor(run, workflowRun);
      return;
    }
    const endedAt = play.finishedAt;
    const schedule = await this.#deps.repository.get(run.scheduleId);
    if (play.state === 'done') {
      await this.#deps.repository.updateRun(run.id, { state: 'finished', finishedAt: endedAt });
      await this.#release(workflowRun);
      await this.#emit('schedule.run_finished', {
        schedule: run.scheduleId,
        run: run.id,
        workflowRun,
        scheduledFor: run.scheduledFor,
        durationMs: Math.max(0, Math.trunc(endedAt - (run.firedAt ?? run.scheduledFor))),
      });
      return;
    }
    await this.#closeFailed(
      run,
      workflowRun,
      'run',
      `the workflow run ended ${play.state}`,
      endedAt,
      schedule,
    );
  }

  /** After a restart a run still going has no lease: take one again, so the machine stays awake. */
  async #holdFor(run: ScheduleRunRecord, workflowRun: string): Promise<void> {
    if (this.#leases.has(workflowRun) || this.#deps.keepAwake === undefined) return;
    this.#leases.set(workflowRun, await this.#deps.keepAwake.acquire(`schedule ${run.scheduleId}`));
  }

  async #release(workflowRun: string): Promise<void> {
    const lease = this.#leases.get(workflowRun);
    if (lease === undefined) return;
    this.#leases.delete(workflowRun);
    await lease.release();
  }

  /** Closes a `fired` or `deferred` run as `failed`: the row, the lease, the event and the message. */
  async #closeFailed(
    run: ScheduleRunRecord,
    workflowRun: string | null,
    phase: 'start' | 'run',
    reason: string,
    at: number,
    known?: ScheduleRecord,
    tell = true,
  ): Promise<void> {
    const text = limited(reason, 500);
    await this.#deps.repository.updateRun(run.id, {
      state: 'failed',
      finishedAt: at,
      reason: text,
    });
    if (workflowRun !== null) await this.#release(workflowRun);
    await this.#emit('schedule.run_failed', {
      schedule: run.scheduleId,
      run: run.id,
      ...(workflowRun === null ? {} : { workflowRun }),
      scheduledFor: run.scheduledFor,
      phase,
      reason: text,
    });
    if (!tell) return;
    const schedule = known ?? (await this.#deps.repository.get(run.scheduleId));
    await this.#notify(
      schedule,
      `Scheduled run failed: ${run.scheduleId}`,
      `The run of ${schedule?.target ?? run.scheduleId} did not end well (${phase}): ${text}`,
      'error',
    );
  }

  // ---- schedules with no next moment ----

  /** `after_reset`: with no moment yet, asks the quota when the next window resets. */
  async #refreshAfterReset(): Promise<void> {
    const waiting = (
      await this.#deps.repository.list({ kind: 'after_reset', states: ['active'] })
    ).filter((schedule) => schedule.nextFireAt === null);
    if (waiting.length === 0) return;
    const resetsAt = (await this.#quota.nextReset?.()) ?? null;
    if (resetsAt === null) return;
    const now = this.#deps.clock.now();
    for (const schedule of waiting) {
      const next = await this.#deps.repository.recompute(schedule.id, { after: now, resetsAt });
      if (next.nextFireAt !== null) this.#changed = true;
    }
  }

  /**
   * An `interval` counts from the END of its last run, so while a run is open it has no next moment.
   * When nothing is open any more it is counted from there (or from now when the run was dropped).
   */
  async #unstickIntervals(): Promise<void> {
    const { repository } = this.#deps;
    const now = this.#deps.clock.now();
    const stuck = (await repository.list({ kind: 'interval', states: ['active'] })).filter(
      (schedule) => schedule.nextFireAt === null,
    );
    for (const schedule of stuck) {
      const open = await repository.listRuns({
        scheduleId: schedule.id,
        states: ['fired', 'deferred'],
        limit: 1,
      });
      if (open.length > 0) continue;
      const [last] = await repository.listRuns({
        scheduleId: schedule.id,
        newestFirst: true,
        limit: 1,
      });
      await repository.recompute(schedule.id, {
        after: now,
        lastEndedAt: last?.finishedAt ?? now,
      });
      this.#changed = true;
    }
  }

  // ---- deferred moments ----

  /** The runs put off (quota, queue, catch-up) get another try, oldest moment first. */
  async #processDeferred(): Promise<number> {
    const { repository } = this.#deps;
    const deferred = [...(await repository.listRuns({ states: ['deferred'] }))].sort(
      (a, b) => a.scheduledFor - b.scheduledFor || a.seq - b.seq,
    );
    let started = 0;
    for (const run of deferred) {
      const done = await this.#guard(`deferred ${run.id}`, async () => {
        const schedule = await repository.get(run.scheduleId);
        const now = this.#deps.clock.now();
        if (schedule?.state !== 'active') {
          const paused = schedule?.state === 'paused';
          await repository.updateRun(run.id, {
            state: 'skipped',
            finishedAt: now,
            reason: paused ? 'the schedule was paused' : 'the schedule is gone',
          });
          if (paused) {
            await this.#emit('schedule.skipped', {
              schedule: run.scheduleId,
              scheduledFor: run.scheduledFor,
              reason: 'paused',
              run: run.id,
            });
          }
          return 0;
        }
        const policy = resolveSchedulePolicy(this.#deps.settings(), schedule);
        const outcome = await this.#launch(
          schedule,
          run.scheduledFor,
          originOf(run.reason),
          policy,
          run,
        );
        return outcome === 'fired' ? 1 : 0;
      });
      started += done ?? 0;
    }
    return started;
  }

  // ---- a due moment ----

  async #handleDue(schedule: ScheduleRecord, now: number): Promise<number> {
    const moment = schedule.nextFireAt;
    if (moment === null) return 0;
    const policy = resolveSchedulePolicy(this.#deps.settings(), schedule);
    let result: { started: number; held: boolean };
    if (now - moment <= policy.graceMs) {
      const outcome = await this.#launch(schedule, moment, 'time', policy);
      result = {
        started: outcome === 'fired' ? 1 : 0,
        held: outcome === 'fired' || outcome === 'deferred' || outcome === 'waiting',
      };
    } else {
      const moments = this.#missedMoments(schedule, moment, now, policy);
      result = await this.#handleMissed(schedule, moments, now, policy);
    }
    await this.#advance(schedule, now, result.held);
    return result.started;
  }

  /** The moments a late schedule missed, oldest first. Only a `cron` has more than one. */
  #missedMoments(
    schedule: ScheduleRecord,
    first: number,
    now: number,
    policy: SchedulePolicy,
  ): readonly number[] {
    if (schedule.kind !== 'cron') return [first];
    const spec = scheduleSpecFrom(schedule.kind, schedule.params);
    const moments = [first];
    let cursor = first;
    let scanned = 0;
    // Up to the cap every moment is kept; after it only the latest one is looked for, so the
    // newest moment is always handled however long the daemon was down.
    while (scanned < MOMENT_SCAN_LIMIT) {
      scanned += 1;
      const next = computeNextFire({ spec, timezone: schedule.timezone, after: cursor });
      if (next === undefined || next > now) break;
      cursor = next;
      if (moments.length < policy.maxMoments) moments.push(next);
      else moments[moments.length - 1] = next;
    }
    return moments;
  }

  async #handleMissed(
    schedule: ScheduleRecord,
    moments: readonly number[],
    now: number,
    policy: SchedulePolicy,
  ): Promise<{ started: number; held: boolean }> {
    const inside: number[] = [];
    for (const moment of moments) {
      if (now - moment > policy.missedWindowMs) {
        await this.#dropMissed(schedule, moment, now, policy, 'missed_window');
      } else {
        inside.push(moment);
      }
    }
    if (inside.length === 0) return { started: 0, held: false };
    if (policy.missedMode === 'skip') {
      for (const moment of inside) await this.#dropMissed(schedule, moment, now, policy, 'mode');
      return { started: 0, held: false };
    }
    const toRun = policy.missedMode === 'run_once' ? inside.slice(-1) : inside;
    for (const moment of inside.filter((m) => !toRun.includes(m))) {
      await this.#dropMissed(schedule, moment, now, policy, 'superseded');
    }
    let started = 0;
    let held = false;
    for (const [index, moment] of toRun.entries()) {
      if (index === 0) {
        await this.#emit('schedule.missed', {
          schedule: schedule.id,
          scheduledFor: moment,
          lateMs: lateOf(now, moment),
          windowMs: policy.missedWindowMs,
          mode: policy.missedMode,
          decision: 'run',
        });
        const outcome = await this.#launch(schedule, moment, 'missed', policy);
        if (outcome === 'fired') started += 1;
        held = held || outcome === 'fired' || outcome === 'deferred' || outcome === 'waiting';
        continue;
      }
      // `run_all`: the rest wait for the one before them.
      const run = await this.#record(
        schedule,
        moment,
        'deferred',
        `${CATCH_UP_PREFIX} a late moment that runs after the one before it`,
        undefined,
      );
      await this.#emit('schedule.missed', {
        schedule: schedule.id,
        scheduledFor: moment,
        lateMs: lateOf(now, moment),
        windowMs: policy.missedWindowMs,
        mode: policy.missedMode,
        decision: 'queue',
        run: run.id,
      });
      await this.#announceDeferred(run, 'catch_up', null, null);
      held = true;
    }
    return { started, held };
  }

  /** A late moment that does not run: recorded as `missed`, with its events. */
  async #dropMissed(
    schedule: ScheduleRecord,
    moment: number,
    now: number,
    policy: SchedulePolicy,
    why: 'missed_window' | 'mode' | 'superseded',
  ): Promise<void> {
    const reason =
      why === 'missed_window'
        ? `later than the window of ${String(policy.missedWindowMs)} ms`
        : why === 'mode'
          ? 'schedule.missed.mode is skip'
          : 'a later moment of the same schedule ran instead';
    const run = await this.#record(schedule, moment, 'missed', reason, now);
    await this.#emit('schedule.missed', {
      schedule: schedule.id,
      scheduledFor: moment,
      lateMs: lateOf(now, moment),
      windowMs: policy.missedWindowMs,
      mode: policy.missedMode,
      decision: 'skip',
      run: run.id,
    });
    if (why === 'missed_window') {
      await this.#emit('schedule.skipped', {
        schedule: schedule.id,
        scheduledFor: moment,
        reason: 'missed_window',
        run: run.id,
      });
    }
  }

  /** The moment was handled: the schedule looks to the next one. */
  async #advance(schedule: ScheduleRecord, now: number, held: boolean): Promise<void> {
    const { repository } = this.#deps;
    const current = await repository.get(schedule.id);
    if (current?.state !== 'active') return;
    if (schedule.kind === 'interval') {
      if (held) await repository.setNextFire(schedule.id, null);
      else await repository.recompute(schedule.id, { after: now, lastEndedAt: now });
    } else {
      await repository.recompute(schedule.id, { after: now });
    }
    this.#changed = true;
  }

  // ---- the launch of one moment ----

  /**
   * Starts the workflow of a moment, or says why not. `existing` is a deferred run that is trying
   * again: it is updated in place instead of a new row being written.
   */
  async #launch(
    schedule: ScheduleRecord,
    scheduledFor: number,
    origin: ScheduleFireOrigin,
    policy: SchedulePolicy,
    existing?: ScheduleRunRecord,
  ): Promise<LaunchOutcome> {
    const { repository } = this.#deps;
    const now = this.#deps.clock.now();

    // 1. The previous run still going (the same three answers as `on_busy` of a binding).
    const live = await repository.listRuns({ scheduleId: schedule.id, states: ['fired'] });
    if (live.length > 0) {
      if (existing !== undefined) return 'waiting';
      if (policy.overlap === 'skip') {
        const run = await this.#record(
          schedule,
          scheduledFor,
          'skipped',
          'the previous run is still going',
          now,
        );
        await this.#emit('schedule.skipped', {
          schedule: schedule.id,
          scheduledFor,
          reason: 'overlap',
          run: run.id,
        });
        return 'skipped';
      }
      if (policy.overlap === 'queue') {
        const run = await this.#record(
          schedule,
          scheduledFor,
          'deferred',
          `${QUEUE_PREFIX} the previous run is still going`,
          undefined,
        );
        await this.#announceDeferred(run, 'queue', null, null);
        return 'deferred';
      }
      for (const previous of live) await this.#replace(previous, now);
    }

    // 2. The quota: wait for the reset, up to the maximum.
    const gate = await this.#quota.status();
    if (gate.exhausted) {
      const base = existing?.createdAt ?? now;
      const deadline = policy.quotaMaxDelayMs === null ? null : base + policy.quotaMaxDelayMs;
      const tooLate =
        deadline !== null &&
        (now >= deadline || (gate.resetsAt !== null && gate.resetsAt > deadline));
      if (tooLate) {
        await this.#giveUpOnQuota(schedule, scheduledFor, existing, now, deadline);
        return 'skipped';
      }
      const run =
        existing ??
        (await this.#record(
          schedule,
          scheduledFor,
          'deferred',
          `${QUOTA_PREFIX} every subscription is exhausted`,
          undefined,
        ));
      await this.#announceDeferred(run, 'quota', gate.resetsAt, deadline);
      return existing === undefined ? 'deferred' : 'waiting';
    }

    // 3. What to start.
    if (isTaskId(schedule.target)) {
      return this.#launchTask(schedule, scheduledFor, origin, policy, existing, now);
    }
    const { rules } = policy;
    if (rules.scenario === undefined) {
      return this.#failToStart(
        schedule,
        scheduledFor,
        existing,
        'the schedule names no scenario (rules.scenario)',
      );
    }
    let definition: unknown;
    try {
      const record = await this.#deps.library.resolve(schedule.target, rules.versionRange);
      if (record === undefined) {
        return await this.#failToStart(
          schedule,
          scheduledFor,
          existing,
          `no version of ${schedule.target} matches "${rules.versionRange}"`,
        );
      }
      definition = record.definition;
    } catch (error) {
      return this.#failToStart(
        schedule,
        scheduledFor,
        existing,
        `the library could not read ${schedule.target}: ${situationText(error, 200) ?? 'error'}`,
      );
    }

    // 4. Start: the row first, so a crash in between is a `fired` row with no play.
    const workflowRun = scheduledRunId(schedule.id, scheduledFor);
    const run =
      existing === undefined
        ? await this.#record(schedule, scheduledFor, 'fired', null, undefined, workflowRun, now)
        : await this.#deps.repository.updateRun(existing.id, {
            state: 'fired',
            firedAt: now,
            workflowRunId: workflowRun,
            reason: null,
          });
    const lease = await this.#deps.keepAwake?.acquire(`schedule ${schedule.id}`);
    if (lease !== undefined) this.#leases.set(workflowRun, lease);
    const limits = this.#limitsOf(definition);
    try {
      const started = await this.#deps.runtime.start({
        runId: workflowRun,
        scenarioId: rules.scenario,
        definition,
        limits,
        ...(rules.inputs === undefined ? {} : { inputs: rules.inputs }),
      });
      if (!started.ok) {
        await this.#closeFailed(
          run,
          workflowRun,
          'start',
          `${started.refusal}: ${started.detail}`,
          this.#deps.clock.now(),
          schedule,
        );
        return 'failed';
      }
    } catch (error) {
      const text =
        error instanceof Conflict
          ? 'the run of this moment already exists'
          : (situationText(error, 300) ?? 'the workflow could not start');
      await this.#closeFailed(run, workflowRun, 'start', text, this.#deps.clock.now(), schedule);
      return 'failed';
    }
    await this.#emit('schedule.fired', {
      schedule: schedule.id,
      target: schedule.target,
      scheduledFor,
      run: run.id,
      origin,
      lateMs: lateOf(now, scheduledFor),
    });
    await this.#emit('schedule.run_started', {
      schedule: schedule.id,
      run: run.id,
      workflowRun,
      target: schedule.target,
      scheduledFor,
    });
    return 'fired';
  }

  /**
   * The limits of a run (P5): the ones of the definition combined with `schedule.budget.*`, whose
   * gaps the preset fills (`combineLimits` by `schedule.budget.combine`).
   */
  #limitsOf(definition: unknown): RunLimits {
    const settings = this.#deps.settings();
    return combineLimits(
      definitionLimits(limitsOfDefinition(definition)),
      resolveScheduleCeiling(
        { maxDurationMs: settings.budget.max_duration, usd: settings.budget.usd },
        settings.preset,
      ),
      settings.budget.combine,
    );
  }

  /**
   * Starts the run of a task (P15b). The id of the run, `run-<task>-<n>`, is the task service's: it
   * is known only after the start, so the row is written `fired` with no run first (a crash in
   * between is closed as `failed` by the next look) and gets the id after.
   */
  async #launchTask(
    schedule: ScheduleRecord,
    scheduledFor: number,
    origin: ScheduleFireOrigin,
    policy: SchedulePolicy,
    existing: ScheduleRunRecord | undefined,
    now: number,
  ): Promise<LaunchOutcome> {
    const runner = this.#deps.taskRunner;
    if (runner === undefined) {
      return this.#failToStart(
        schedule,
        scheduledFor,
        existing,
        `this daemon cannot start the task ${schedule.target}`,
      );
    }
    const { rules } = policy;
    const run =
      existing === undefined
        ? await this.#record(schedule, scheduledFor, 'fired', null, undefined, undefined, now)
        : await this.#deps.repository.updateRun(existing.id, {
            state: 'fired',
            firedAt: now,
            reason: null,
          });
    const lease = await this.#deps.keepAwake?.acquire(`schedule ${schedule.id}`);
    let workflowRun: string;
    try {
      const started = await runner.start(schedule.target, rules.inputs, {
        versionRange: policy.rules.versionRange,
        limits: (definition) => this.#limitsOf(definition),
      });
      workflowRun = started.runId;
    } catch (error) {
      await lease?.release();
      const text = situationText(error, 300) ?? 'the task could not start';
      await this.#closeFailed(run, null, 'start', text, this.#deps.clock.now(), schedule);
      return 'failed';
    }
    if (lease !== undefined) this.#leases.set(workflowRun, lease);
    await this.#deps.repository.updateRun(run.id, { workflowRunId: workflowRun });
    await this.#emit('schedule.fired', {
      schedule: schedule.id,
      target: schedule.target,
      scheduledFor,
      run: run.id,
      origin,
      lateMs: lateOf(now, scheduledFor),
    });
    await this.#emit('schedule.run_started', {
      schedule: schedule.id,
      run: run.id,
      workflowRun,
      target: schedule.target,
      scheduledFor,
    });
    return 'fired';
  }

  /** `overlap: replace`: the previous run is cancelled and its row closed as `failed`. */
  async #replace(previous: ScheduleRunRecord, now: number): Promise<void> {
    if (previous.workflowRunId !== null) {
      await this.#deps.runtime.cancel(previous.workflowRunId, 'replaced');
    }
    await this.#closeFailed(
      previous,
      previous.workflowRunId,
      'run',
      'replaced by a later moment of the same schedule',
      now,
      undefined,
      false,
    );
  }

  async #giveUpOnQuota(
    schedule: ScheduleRecord,
    scheduledFor: number,
    existing: ScheduleRunRecord | undefined,
    now: number,
    deadline: number | null,
  ): Promise<void> {
    const reason =
      deadline === null
        ? 'the quota did not come back'
        : `the quota did not come back before ${new Date(deadline).toISOString()}`;
    const run =
      existing === undefined
        ? await this.#record(schedule, scheduledFor, 'skipped', reason, now)
        : await this.#deps.repository.updateRun(existing.id, {
            state: 'skipped',
            finishedAt: now,
            reason,
          });
    await this.#emit('schedule.skipped', {
      schedule: schedule.id,
      scheduledFor,
      reason: 'quota',
      run: run.id,
      detail: reason,
    });
    await this.#notify(
      schedule,
      `Scheduled run skipped: ${schedule.id}`,
      `The moment of ${schedule.target} was skipped: ${reason}.`,
      'warning',
    );
  }

  async #failToStart(
    schedule: ScheduleRecord,
    scheduledFor: number,
    existing: ScheduleRunRecord | undefined,
    reason: string,
  ): Promise<LaunchOutcome> {
    const now = this.#deps.clock.now();
    const run =
      existing ?? (await this.#record(schedule, scheduledFor, 'deferred', 'starting', undefined));
    await this.#closeFailed(run, null, 'start', reason, now, schedule);
    return 'failed';
  }

  // ---- records, events, messages ----

  /** Writes one row of `schedule_runs`. `finishedAt` is `now` for a moment that does not run. */
  #record(
    schedule: Pick<ScheduleRecord, 'id'>,
    scheduledFor: number,
    state: 'fired' | 'skipped' | 'deferred' | 'missed',
    reason: string | null,
    finishedAt: number | undefined,
    workflowRunId?: string,
    firedAt?: number,
  ): Promise<ScheduleRunRecord> {
    return this.#deps.repository.recordRun({
      scheduleId: schedule.id,
      scheduledFor,
      state,
      ...(reason === null ? {} : { reason }),
      ...(finishedAt === undefined ? {} : { finishedAt }),
      ...(workflowRunId === undefined ? {} : { workflowRunId }),
      ...(firedAt === undefined ? {} : { firedAt }),
    });
  }

  /** `schedule.deferred`, once for each run (a retry that stays deferred is silent). */
  async #announceDeferred(
    run: ScheduleRunRecord,
    reason: 'quota' | 'queue' | 'catch_up',
    until: number | null,
    deadline: number | null,
  ): Promise<void> {
    const key = `${run.id}:${reason}`;
    if (this.#announced.has(key)) return;
    this.#announced.add(key);
    await this.#emit('schedule.deferred', {
      schedule: run.scheduleId,
      scheduledFor: run.scheduledFor,
      reason,
      run: run.id,
      until,
      deadline,
    });
  }

  #emit<T extends DaemonEventType>(
    type: T,
    payload: DaemonEventPayloads[T],
    correlation?: SituationCorrelation,
  ): Promise<void> {
    return writeSituation(this.#deps.events, this.#deps.logger, type, payload, correlation);
  }

  async #notify(
    schedule: ScheduleRecord | undefined,
    title: string,
    body: string,
    severity: 'warning' | 'error',
  ): Promise<void> {
    const scenarioId = schedule === undefined ? undefined : parseRulesScenario(schedule);
    await this.#deps.notifier?.notify({
      kind: 'failed',
      severity,
      title: limited(title, 200),
      body: limited(body, 4000),
      // [proposal, P6c] the scenario is also the `project` of the message, as in the runtime, so the
      // plugin channel can reach the plugins active in it; without it a failed schedule told no one.
      ...(scenarioId === undefined ? {} : { scenarioId, project: scenarioId }),
    });
  }
}

function parseRulesScenario(schedule: ScheduleRecord): string | undefined {
  const scenario = schedule.rules.scenario;
  if (typeof scenario === 'string' && scenario.length > 0) return scenario;
  // A task is its own scenario (P15b).
  return isTaskId(schedule.target) ? schedule.target : undefined;
}

function originOf(reason: string | null): ScheduleFireOrigin {
  if (reason?.startsWith(QUOTA_PREFIX) === true) return 'quota';
  if (reason?.startsWith(QUEUE_PREFIX) === true) return 'queue';
  if (reason?.startsWith(CATCH_UP_PREFIX) === true) return 'missed';
  return 'time';
}

/** The `limits` block of a definition as written (it is validated later, by the runtime). */
function limitsOfDefinition(definition: unknown): Readonly<Record<string, unknown>> | undefined {
  if (typeof definition !== 'object' || definition === null) return undefined;
  const limits = (definition as { readonly limits?: unknown }).limits;
  return typeof limits === 'object' && limits !== null
    ? (limits as Readonly<Record<string, unknown>>)
    : undefined;
}
