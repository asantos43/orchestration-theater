// SPDX-License-Identifier: MPL-2.0
import type { ApiSchedule, ApiScheduleRun } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import {
  AGENDA_SECTION_IDS as SECTION_IDS,
  canPause,
  canResume,
  clampCursor,
  agendaDetailRows as detailRows,
  historyLine,
  lastText,
  nextText,
  runTone,
  stateTone,
  taskLine,
  triggerText,
  type Translate,
} from './model.js';

/** A `t` that shows the key and the options, so a test reads what was asked for. */
const t: Translate = (key, options) => {
  const params = Object.entries(options ?? {})
    .filter(([name]) => name !== 'defaultValue')
    .map(([name, value]) => `${name}=${String(value)}`)
    .join(' ');
  return params === '' ? key : `${key} ${params}`;
};

/** 2026-11-30 12:00 UTC, that is 09:00 in São Paulo (UTC-3, no summer time in 2026). */
const NOON = Date.UTC(2026, 10, 30, 12, 0);
const ZONE = 'America/Sao_Paulo';

function schedule(overrides: Partial<ApiSchedule> = {}): ApiSchedule {
  return {
    id: 'SCH1',
    target: 'nightly',
    trigger: { kind: 'cron', expression: '0 9 * * *' },
    timezone: ZONE,
    state: 'active',
    rules: { scenario: 'S1' },
    nextFireAt: NOON,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function run(overrides: Partial<ApiScheduleRun> = {}): ApiScheduleRun {
  return {
    id: 'SCR1',
    scheduleId: 'SCH1',
    scheduledFor: NOON,
    firedAt: NOON + 1000,
    finishedAt: null,
    state: 'finished',
    reason: null,
    workflowRunId: null,
    ...overrides,
  };
}

describe('the sections of the tab Agenda', () => {
  it('are named after the tab, so no other tab shares an id', () => {
    expect(SECTION_IDS).toEqual(['agenda.tasks', 'agenda.detail', 'agenda.history']);
  });
});

describe('what a task may do', () => {
  it('pauses only an active task and resumes only a paused one', () => {
    expect(canPause({ state: 'active' })).toBe(true);
    expect(canPause({ state: 'paused' })).toBe(false);
    expect(canPause({ state: 'completed' })).toBe(false);
    expect(canResume({ state: 'paused' })).toBe(true);
    expect(canResume({ state: 'active' })).toBe(false);
    expect(canResume({ state: 'completed' })).toBe(false);
  });

  it('keeps the cursor inside the list, and at 0 in an empty one', () => {
    expect(clampCursor(-3, 4)).toBe(0);
    expect(clampCursor(2, 4)).toBe(2);
    expect(clampCursor(9, 4)).toBe(3);
    expect(clampCursor(5, 0)).toBe(0);
  });
});

describe('triggerText', () => {
  it('says each kind of trigger, the moments in the zone of the schedule', () => {
    expect(triggerText(schedule({ trigger: { kind: 'once', at: NOON } }), t)).toBe(
      'agenda.trigger.once at=2026-11-30 09:00',
    );
    expect(triggerText(schedule(), t)).toBe('agenda.trigger.cron expression=0 9 * * *');
    expect(triggerText(schedule({ trigger: { kind: 'interval', everyMs: 90 * 60_000 } }), t)).toBe(
      'agenda.trigger.interval every=1h 30m',
    );
    expect(
      triggerText(schedule({ trigger: { kind: 'after_reset', profileId: 'work', delayMs: 0 } }), t),
    ).toBe('agenda.trigger.afterReset profile=work delay=0m');
    expect(
      triggerText(
        schedule({
          trigger: { kind: 'after_reset', profileId: 'work', window: '5h', delayMs: 600_000 },
        }),
        t,
      ),
    ).toBe('agenda.trigger.afterResetWindow profile=work window=5h delay=10m');
  });

  it('does not let an expression draw a control sequence', () => {
    const text = triggerText(
      schedule({ trigger: { kind: 'cron', expression: '@daily\u001b[2J' } }),
      t,
    );
    expect(text).not.toContain('\u001b');
  });
});

describe('nextText', () => {
  it('shows the date of an active task in its zone', () => {
    expect(nextText(schedule(), t)).toBe('2026-11-30 09:00');
  });

  it('says a paused task is not firing, whatever moment the daemon still holds', () => {
    expect(nextText(schedule({ state: 'paused' }), t)).toBe('agenda.next.paused');
  });

  it('says there is no next moment when the daemon gives none', () => {
    expect(nextText(schedule({ nextFireAt: null }), t)).toBe('agenda.next.none');
    expect(nextText(schedule({ state: 'completed', nextFireAt: null }), t)).toBe(
      'agenda.next.none',
    );
  });
});

describe('lastText and taskLine', () => {
  it('says the task never ran when it has no history', () => {
    expect(lastText(undefined, ZONE, t)).toBe('agenda.row.lastNone');
  });

  it('takes the moment it fired, or the moment it was meant for when it did not', () => {
    expect(lastText(run(), ZONE, t)).toBe(
      'agenda.row.last state=agenda.runState.finished when=2026-11-30 09:00',
    );
    expect(lastText(run({ firedAt: null, state: 'skipped' }), ZONE, t)).toBe(
      'agenda.row.last state=agenda.runState.skipped when=2026-11-30 09:00',
    );
  });

  it('puts the workflow, the state, the next moment and the last run in one line', () => {
    expect(taskLine(schedule(), run(), t)).toBe(
      [
        'nightly',
        'agenda.state.active',
        'agenda.row.next when=2026-11-30 09:00',
        'agenda.row.last state=agenda.runState.finished when=2026-11-30 09:00',
      ].join('  '),
    );
    expect(taskLine(schedule({ state: 'paused' }), undefined, t)).toBe(
      [
        'nightly',
        'agenda.state.paused',
        'agenda.row.next when=agenda.next.paused',
        'agenda.row.lastNone',
      ].join('  '),
    );
  });

  it('cleans a target that came with control characters', () => {
    const line = taskLine(schedule({ target: 'night\u001b]0;x\u0007ly\n' }), undefined, t);
    expect(line).not.toContain('\u001b');
    expect(line).not.toContain('\u0007');
    expect(line).not.toContain('\n');
  });
});

describe('the tones', () => {
  it('colors the state of a task', () => {
    expect(stateTone('active')).toBe('ok');
    expect(stateTone('paused')).toBe('warn');
    expect(stateTone('completed')).toBe('dim');
  });

  it('colors what came of a moment', () => {
    expect(runTone('finished')).toBe('ok');
    expect(runTone('failed')).toBe('error');
    expect(runTone('skipped')).toBe('warn');
    expect(runTone('deferred')).toBe('warn');
    expect(runTone('missed')).toBe('warn');
    expect(runTone('fired')).toBe('text');
  });
});

describe('detailRows', () => {
  it('says the workflow, the scenario, the trigger, the next moment and the rules', () => {
    const rows = detailRows(schedule({ rules: { scenario: 'S1', overlap: 'skip' } }), t);
    expect(rows.map((row) => row.text)).toEqual([
      'agenda.detail.target target=nightly',
      'agenda.detail.scenario scenario=S1',
      `agenda.detail.trigger trigger=agenda.trigger.cron expression=0 9 * * * timezone=${ZONE}`,
      'agenda.detail.next next=2026-11-30 09:00',
      'agenda.detail.rules overlap=skip missed=agenda.detail.ruleDefault',
    ]);
    expect(rows.at(-1)?.tone).toBe('dim');
  });

  it('leaves the scenario row out when the task has none', () => {
    const rows = detailRows(schedule({ rules: {} }), t);
    expect(rows.some((row) => row.text.startsWith('agenda.detail.scenario'))).toBe(false);
    expect(rows.at(-1)?.text).toBe(
      'agenda.detail.rules overlap=agenda.detail.ruleDefault missed=agenda.detail.ruleDefault',
    );
  });
});

describe('historyLine', () => {
  it('shows the moment, what came of it, the reason and the run it started', () => {
    expect(
      historyLine(run({ state: 'skipped', reason: 'paused', workflowRunId: null }), ZONE, t),
    ).toBe('2026-11-30 09:00  agenda.runState.skipped  agenda.history.reason reason=paused');
    expect(historyLine(run({ workflowRunId: 'R1' }), ZONE, t)).toBe(
      '2026-11-30 09:00  agenda.runState.finished  agenda.history.run id=R1',
    );
  });

  it('shows the moment and the state alone when there is no more to say', () => {
    expect(historyLine(run({ reason: '' }), ZONE, t)).toBe(
      '2026-11-30 09:00  agenda.runState.finished',
    );
  });

  it('cleans a reason that came with control characters', () => {
    const line = historyLine(run({ reason: 'bad\u001b[31m\nreason' }), ZONE, t);
    expect(line).not.toContain('\u001b');
    expect(line).not.toContain('\n');
  });
});
