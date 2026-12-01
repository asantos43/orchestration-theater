// SPDX-License-Identifier: MPL-2.0
import type { ApiSchedule, ApiScheduleRun } from '@otheater/protocol';
import { dateText, spanText } from '../tabs/directives/view.js';
import { safeText, type Translate } from '../tabs/plugins/model.js';

/**
 * What the tab Agenda turns data into (P12 of Phase 9b), with no screen in it: the line of a
 * scheduled task (state, next moment, last run), the rows of its details and the line of each
 * moment of its history. Every string that came from the schedule (the target, the expression, the
 * profile, the rules, the reason of a run) is text of someone else for the terminal of the
 * Producer, so it goes through {@link safeText} before it is drawn. The moments are drawn in the
 * time zone of the schedule, as `ot schedule show` does.
 */

export type { Translate };

/** The sections of the tab, in the order they are drawn. The ids name the tab, so no other tab shares one. */
export const AGENDA_SECTION_IDS = ['agenda.tasks', 'agenda.detail', 'agenda.history'] as const;
export type AgendaSection = (typeof AGENDA_SECTION_IDS)[number];

export type AgendaRowTone = 'text' | 'dim' | 'ok' | 'warn' | 'error';

export interface AgendaRow {
  readonly text: string;
  readonly tone: AgendaRowTone;
}

// ---- What a task may do ---------------------------------------------------------------------------------

/** A task that fires can be paused; a paused or completed one cannot. */
export function canPause(schedule: Pick<ApiSchedule, 'state'>): boolean {
  return schedule.state === 'active';
}

/** Only a paused task is resumed (a completed one has no moment left). */
export function canResume(schedule: Pick<ApiSchedule, 'state'>): boolean {
  return schedule.state === 'paused';
}

/** The cursor kept inside the list (an empty list has the position 0, which selects nothing). */
export function clampCursor(cursor: number, length: number): number {
  return Math.min(Math.max(0, cursor), Math.max(0, length - 1));
}

// ---- Texts of a task ------------------------------------------------------------------------------------

/** The trigger in a phrase, the moments in the time zone of the schedule. */
export function triggerText(
  schedule: Pick<ApiSchedule, 'trigger' | 'timezone'>,
  tr: Translate,
): string {
  const { trigger, timezone } = schedule;
  switch (trigger.kind) {
    case 'once':
      return tr('agenda.trigger.once', { at: dateText(trigger.at, timezone) });
    case 'cron':
      return tr('agenda.trigger.cron', { expression: safeText(trigger.expression) });
    case 'interval':
      return tr('agenda.trigger.interval', { every: spanText(trigger.everyMs) });
    case 'after_reset': {
      const delay = trigger.delayMs === 0 ? '0m' : spanText(trigger.delayMs);
      return trigger.window === undefined
        ? tr('agenda.trigger.afterReset', { profile: safeText(trigger.profileId), delay })
        : tr('agenda.trigger.afterResetWindow', {
            profile: safeText(trigger.profileId),
            window: safeText(trigger.window),
            delay,
          });
    }
  }
}

/**
 * The next moment: the date, or why there is none. A paused task does not fire (whatever moment the
 * daemon still holds for it), and a task with no moment left (done, or waiting for a reset it does
 * not know yet) says so.
 */
export function nextText(
  schedule: Pick<ApiSchedule, 'state' | 'nextFireAt' | 'timezone'>,
  tr: Translate,
): string {
  if (schedule.state === 'paused') return tr('agenda.next.paused');
  if (schedule.nextFireAt === null) return tr('agenda.next.none');
  return dateText(schedule.nextFireAt, schedule.timezone);
}

/** The moment a run was about: when it really fired, or else the moment it was meant for. */
function runMoment(run: ApiScheduleRun): number {
  return run.firedAt ?? run.scheduledFor;
}

/** The last run of a task in a few words (`last finished 2026-11-30 09:00`), or that none ran. */
export function lastText(run: ApiScheduleRun | undefined, timezone: string, tr: Translate): string {
  if (run === undefined) return tr('agenda.row.lastNone');
  return tr('agenda.row.last', {
    state: tr(`agenda.runState.${run.state}`),
    when: dateText(runMoment(run), timezone),
  });
}

/** The line of a task in the list: the workflow, its state, the next moment and the last run. */
export function taskLine(
  schedule: ApiSchedule,
  last: ApiScheduleRun | undefined,
  tr: Translate,
): string {
  return [
    safeText(schedule.target),
    tr(`agenda.state.${schedule.state}`),
    tr('agenda.row.next', { when: nextText(schedule, tr) }),
    lastText(last, schedule.timezone, tr),
  ].join('  ');
}

/** The color of the state of a task. */
export function stateTone(state: ApiSchedule['state']): AgendaRowTone {
  if (state === 'active') return 'ok';
  if (state === 'paused') return 'warn';
  return 'dim';
}

/** The color of the state of one run. */
export function runTone(state: ApiScheduleRun['state']): AgendaRowTone {
  switch (state) {
    case 'finished':
      return 'ok';
    case 'failed':
      return 'error';
    case 'skipped':
    case 'deferred':
    case 'missed':
      return 'warn';
    case 'fired':
      return 'text';
  }
}

/** A rule of the schedule as text; the rules a task does not set follow the configuration. */
function ruleText(schedule: Pick<ApiSchedule, 'rules'>, name: string, tr: Translate): string {
  const value = schedule.rules[name];
  return typeof value === 'string' && value !== ''
    ? safeText(value)
    : tr('agenda.detail.ruleDefault');
}

/** The rows of the details of the task under the cursor (the keys line is the tab's own). */
export function agendaDetailRows(schedule: ApiSchedule, tr: Translate): AgendaRow[] {
  const rows: AgendaRow[] = [
    { text: tr('agenda.detail.target', { target: safeText(schedule.target) }), tone: 'text' },
  ];
  const scenario = schedule.rules.scenario;
  if (typeof scenario === 'string' && scenario !== '') {
    rows.push({
      text: tr('agenda.detail.scenario', { scenario: safeText(scenario) }),
      tone: 'text',
    });
  }
  rows.push(
    {
      text: tr('agenda.detail.trigger', {
        trigger: triggerText(schedule, tr),
        timezone: safeText(schedule.timezone),
      }),
      tone: 'text',
    },
    { text: tr('agenda.detail.next', { next: nextText(schedule, tr) }), tone: 'text' },
    {
      text: tr('agenda.detail.rules', {
        overlap: ruleText(schedule, 'overlap', tr),
        missed: ruleText(schedule, 'missed_mode', tr),
      }),
      tone: 'dim',
    },
  );
  return rows;
}

/** One moment of the history: when, what came of it, why (when the daemon says) and the run it started. */
export function historyLine(run: ApiScheduleRun, timezone: string, tr: Translate): string {
  const parts = [dateText(runMoment(run), timezone), tr(`agenda.runState.${run.state}`)];
  if (run.reason !== null && run.reason !== '') {
    parts.push(tr('agenda.history.reason', { reason: safeText(run.reason) }));
  }
  if (run.workflowRunId !== null) {
    parts.push(tr('agenda.history.run', { id: safeText(run.workflowRunId) }));
  }
  return parts.join('  ');
}
