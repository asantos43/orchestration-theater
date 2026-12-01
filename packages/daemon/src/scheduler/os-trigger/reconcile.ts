// SPDX-License-Identifier: MPL-2.0
import {
  OsTriggerError,
  type Clock,
  type OsTrigger,
  type OsTriggerCommand,
  type ScheduleListFilter,
  type ScheduleRecord,
} from '@otheater/core';
import { SCHEDULE_OS_TRIGGER_MODES, type ScheduleOsTriggerMode } from '../../config.js';
import { situationText, type SituationSink } from '../../situations.js';
import { FIRES, type OsTriggerNoLogin } from './no-login.js';
import { ringMinute } from './time.js';

/** The id of the one trigger of `next_due`. */
export const NEXT_DUE_TRIGGER_ID = 'next';

/** How far ahead of now a trigger rings at the earliest: a moment already past asks for the next minute. */
export const DEFAULT_OS_TRIGGER_LEAD_MS = 60_000;

/** The id of the trigger of one schedule in `per_task` (`SCH12` is `sch12`). */
export const perTaskTriggerId = (scheduleId: string): string => scheduleId.toLowerCase();

/**
 * [proposta] The mode of one schedule: its own `rules.os_trigger` when it is one of the modes,
 * else the global `schedule.os_trigger`. A schedule with `off` is left out of every trigger.
 */
export function effectiveOsTriggerMode(
  schedule: Pick<ScheduleRecord, 'rules'>,
  global: ScheduleOsTriggerMode,
): ScheduleOsTriggerMode {
  const own = schedule.rules.os_trigger;
  return SCHEDULE_OS_TRIGGER_MODES.find((mode) => mode === own) ?? global;
}

/** One trigger the system should hold. */
export interface DesiredTrigger {
  readonly id: string;
  /** The moment the schedules ask for (epoch ms), before it is moved to a minute in the future. */
  readonly at: number;
  /** The schedule it is for (`per_task` only). */
  readonly schedule?: string;
  /** `ot run <task>` for one schedule; `ot run` (whatever is due) for the shared one. */
  readonly task?: string;
}

/**
 * What the system should hold now, from the schedules and the mode. Pure. `next_due`: one trigger,
 * at the earliest next moment of the schedules that follow it; `per_task`: one per active schedule
 * with a next moment; `off`: none. Paused and completed schedules, and those with no next moment,
 * have no trigger.
 */
export function desiredTriggers(
  schedules: readonly ScheduleRecord[],
  global: ScheduleOsTriggerMode,
): readonly DesiredTrigger[] {
  const desired: DesiredTrigger[] = [];
  let next: number | undefined;
  for (const schedule of schedules) {
    if (schedule.state !== 'active' || schedule.nextFireAt === null) continue;
    const mode = effectiveOsTriggerMode(schedule, global);
    if (mode === 'off') continue;
    if (mode === 'per_task') {
      desired.push({
        id: perTaskTriggerId(schedule.id),
        at: schedule.nextFireAt,
        schedule: schedule.id,
        task: schedule.id,
      });
    } else {
      next = next === undefined ? schedule.nextFireAt : Math.min(next, schedule.nextFireAt);
    }
  }
  if (next !== undefined) desired.unshift({ id: NEXT_DUE_TRIGGER_ID, at: next });
  return desired;
}

export interface OsTriggerServiceDeps {
  /** The adapter of this platform; `undefined` where there is none (then every reconcile that has work reports it, once). */
  readonly trigger: OsTrigger | undefined;
  readonly schedules: { list(filter?: ScheduleListFilter): Promise<readonly ScheduleRecord[]> };
  readonly clock: Pick<Clock, 'now'>;
  /** The mode now (`schedule.os_trigger`); read on every reconcile, so a change of the setting is picked up. */
  readonly mode: () => ScheduleOsTriggerMode;
  /** What the trigger runs: `ot run`, or `ot run <task>`. */
  readonly commandFor: (task?: string) => OsTriggerCommand;
  /** The `PATH` of the shell that started the daemon, for the job (a user job has a minimal one). */
  readonly path?: string | undefined;
  /**
   * What the trigger does with no login (Phase 10b, P4; see `osTriggerNoLogin`), read on every
   * reconcile: `off` leaves the system with no trigger and writes `daemon.notice`
   * `os_trigger_off`; `logon` makes the triggers ring with nobody logged on; `undefined` is the
   * user's own trigger of Phase 9b.
   */
  readonly noLogin?: (() => OsTriggerNoLogin | undefined) | undefined;
  readonly situations?: SituationSink | undefined;
  /** Default {@link DEFAULT_OS_TRIGGER_LEAD_MS}. */
  readonly leadMs?: number | undefined;
}

export interface OsTriggerReconcileResult {
  /** Triggers written or rewritten. */
  readonly set: readonly string[];
  /** Triggers taken out (leftovers: a schedule that ended, a mode that changed). */
  readonly removed: readonly string[];
  /** Operations that failed (each is an event `schedule.os_trigger_failed`). */
  readonly failed: number;
}

type FailAction = 'set' | 'remove' | 'list';

/**
 * Keeps the wake-up triggers of the system equal to what the schedules ask for (Phase 9b, P9; N358).
 * `reconcile` is called when the schedules change, when a moment fires and at start: it lists what
 * the system holds, takes out what is not wanted (also the leftovers of another mode), and writes
 * what is, only the triggers whose definition changed. A failure of the system never throws: it is
 * the event `schedule.os_trigger_failed` (the schedules still fire while the daemon is up) and the
 * same failure is not announced twice in a row. Calls run one after the other.
 *
 * [N] `osTriggerId` is a column of `wakeups`, not of `schedules`: the triggers here are named by the
 * schedule (`per_task`) or `next`, so nothing has to be stored to find them again.
 */
export class OsTriggerService {
  readonly #deps: OsTriggerServiceDeps;
  readonly #lastFailure = new Map<string, string>();
  /** Why the trigger is off (the `detail` of the notice), when the system refused for lack of rights. */
  #denied: { readonly subject: string; readonly detail: string } | undefined;
  /** The notice of the last `off` told, so the same reason is told once. */
  #offTold: string | undefined;
  #chain: Promise<unknown> = Promise.resolve();

  constructor(deps: OsTriggerServiceDeps) {
    this.#deps = deps;
  }

  reconcile(): Promise<OsTriggerReconcileResult> {
    const run = this.#chain.then(() => this.#reconcile());
    this.#chain = run.catch(() => undefined);
    return run;
  }

  async #reconcile(): Promise<OsTriggerReconcileResult> {
    const { trigger } = this.#deps;
    const global = this.#deps.mode();
    const schedules = await this.#deps.schedules.list({ states: ['active'] });
    const wanted0 = desiredTriggers(schedules, global);
    const noLogin = this.#deps.noLogin?.();
    const off: { readonly subject: string; readonly detail: string } | undefined =
      noLogin?.kind === 'off' ? noLogin : this.#denied;
    // `off`: nothing is wanted of the system (what it holds from before is still taken out), and the
    // daemon says why once; its own scheduler fires the schedules (D11).
    if (off !== undefined && wanted0.length > 0) this.#tellOff(off);
    const desired = off === undefined ? wanted0 : [];
    const logon = noLogin?.kind === 'logon' ? noLogin.logon : undefined;
    const system = trigger?.kind ?? 'none';
    if (trigger === undefined) {
      if (desired.length > 0) {
        this.#fail('none', 'set', undefined, 'there is no wake-up trigger for this platform');
      }
      return { set: [], removed: [], failed: desired.length > 0 ? 1 : 0 };
    }

    const set: string[] = [];
    const removed: string[] = [];
    let failed = 0;

    let existing: readonly { readonly id: string }[] = [];
    try {
      existing = await trigger.list();
      this.#ok('list');
    } catch (error) {
      failed += 1;
      this.#fail(system, 'list', undefined, error);
    }

    const wanted = new Set(desired.map((item) => item.id));
    for (const { id } of existing) {
      if (wanted.has(id)) continue;
      try {
        await trigger.remove(id);
        this.#ok(`remove:${id}`);
        removed.push(id);
      } catch (error) {
        failed += 1;
        this.#fail(system, 'remove', id, error);
      }
    }

    const now = this.#deps.clock.now();
    const earliest = now + (this.#deps.leadMs ?? DEFAULT_OS_TRIGGER_LEAD_MS);
    for (const item of desired) {
      const at = ringMinute(Math.max(item.at, earliest));
      try {
        const result = await trigger.set({
          id: item.id,
          at,
          command: this.#deps.commandFor(item.task),
          path: this.#deps.path,
          ...(logon === undefined ? {} : { logon }),
        });
        this.#ok(`set:${item.id}`);
        if (!result.changed) continue;
        set.push(item.id);
        this.#deps.situations?.record('schedule.os_trigger_set', {
          system,
          trigger: item.id,
          at,
          ...(item.schedule === undefined ? {} : { schedule: item.schedule }),
        });
      } catch (error) {
        failed += 1;
        // With the logon of no session, a refusal for lack of rights is not going to pass at the
        // next try: the trigger goes off for this run, with the notice, and the rest is not tried.
        if (logon !== undefined && error instanceof OsTriggerError && error.code === 'denied') {
          this.#denied = {
            subject: 'service.windows_logon',
            detail: `the task of the ${logon.type} logon needs the administrator; ${FIRES} (${failureText(error)})`,
          };
          this.#tellOff(this.#denied);
          break;
        }
        this.#fail(system, 'set', item.id, error);
      }
    }
    return { set, removed, failed };
  }

  #tellOff(off: { readonly subject: string; readonly detail: string }): void {
    const key = `${off.subject}|${off.detail}`;
    if (this.#offTold === key) return;
    this.#offTold = key;
    this.#deps.situations?.record('daemon.notice', {
      kind: 'os_trigger_off',
      subject: off.subject,
      detail: situationText(off.detail, 400) ?? null,
    });
  }

  #ok(key: string): void {
    this.#lastFailure.delete(key);
  }

  #fail(
    system: 'systemd' | 'task' | 'launchd' | 'fake' | 'none',
    action: FailAction,
    id: string | undefined,
    error: unknown,
  ): void {
    const text = situationText(failureText(error), 400) ?? 'unknown error';
    const key = id === undefined ? action : `${action}:${id}`;
    if (this.#lastFailure.get(key) === text) return;
    this.#lastFailure.set(key, text);
    this.#deps.situations?.record('schedule.os_trigger_failed', {
      system,
      action,
      error: text,
      ...(id === undefined ? {} : { trigger: id }),
    });
  }
}

function failureText(error: unknown): string {
  if (error instanceof OsTriggerError) {
    return error.detail === '' ? error.message : `${error.message}: ${error.detail}`;
  }
  return error instanceof Error ? error.message : String(error);
}
