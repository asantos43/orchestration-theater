// SPDX-License-Identifier: MPL-2.0
import {
  agendaApiOf,
  canPause,
  canResume,
  dateText,
  nextText,
  safeText,
  spanText,
  type ApiClient,
} from '@otheater/client';
import type { ApiSchedule, ApiScheduleRun } from '@otheater/protocol';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { useTuiTranslate } from '../../tui-translate.js';
import { CommandError, PaneState } from '../shared/pane-state.js';
import { eventMatcher, useEventSignal } from '../shared/use-events.js';
import { useCommand, useLoad } from '../shared/use-load.js';
import { AgendaTable, type AgendaRowView } from './agenda-table.js';

/** Every moment of a task (fired, skipped, finished...) and every change of the list. */
const AGENDA_EVENTS = eventMatcher([], ['schedule.']);

interface Entry {
  readonly schedule: ApiSchedule;
  readonly last: ApiScheduleRun | undefined;
}

/** The part of the trigger that goes next to its kind, as the mockup writes it. */
function expressionOf(schedule: ApiSchedule): string {
  const { trigger, timezone } = schedule;
  switch (trigger.kind) {
    case 'once':
      return dateText(trigger.at, timezone);
    case 'cron':
      return safeText(trigger.expression);
    case 'interval':
      return spanText(trigger.everyMs);
    case 'after_reset': {
      const parts = [safeText(trigger.profileId)];
      if (trigger.window !== undefined) parts.push(safeText(trigger.window));
      if (trigger.delayMs > 0) parts.push(`+${spanText(trigger.delayMs)}`);
      return parts.join(' ');
    }
  }
}

interface Line {
  readonly tone: 'ok' | 'warn';
  readonly text: string;
}

/**
 * The Agenda tab over the daemon: the scheduled tasks with the switch that pauses and resumes,
 * "Rodar agora", the next moment and the last run, the same table of the mockup. It reads again on
 * every `schedule.*` event. Pausing and running ask first, as in the TUI. [proposta] Creating and
 * deleting a task stay in the terminal (`ot schedule add|rm`, as in the TUI tab), so there is no
 * "+ Nova tarefa" button here, only a line saying so; and the column "Janela" is left out because
 * the daemon has no field for it.
 */
export function LiveAgenda(props: { readonly client: ApiClient }) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const api = useMemo(() => agendaApiOf(props.client), [props.client]);
  const signal = useEventSignal(AGENDA_EVENTS);
  const { state, reload } = useLoad(async () => {
    const list = await api.list();
    const runs = await Promise.all(list.map((schedule) => api.runs(schedule.id, 1)));
    return list.map((schedule, index): Entry => ({ schedule, last: runs[index]?.[0] }));
  }, [api, signal]);
  const command = useCommand();
  const [asking, setAsking] = useState<
    { readonly id: string; readonly action: 'pause' | 'run' } | undefined
  >(undefined);
  const [line, setLine] = useState<Line | undefined>(undefined);

  const run = (job: () => Promise<Line>) => {
    setLine(undefined);
    setAsking(undefined);
    void command.run(async () => {
      setLine(await job());
      reload();
    });
  };

  return (
    <PaneState state={state} onRetry={reload}>
      {(entries) => {
        const rows: AgendaRowView[] = entries.map(({ schedule, last }) => ({
          id: schedule.id,
          name: safeText(schedule.target),
          kind: schedule.trigger.kind,
          expression: expressionOf(schedule),
          next: nextText(schedule, tui),
          state: schedule.state,
          ...(last === undefined
            ? {}
            : {
                last: {
                  state: last.state,
                  when: dateText(last.firedAt ?? last.scheduledFor, schedule.timezone),
                },
              }),
        }));
        const find = (id: string) => entries.find((entry) => entry.schedule.id === id)?.schedule;
        const target = (schedule: ApiSchedule) => ({ target: safeText(schedule.target) });
        const zones = [...new Set(entries.map((entry) => entry.schedule.timezone))];
        const asked = asking === undefined ? undefined : find(asking.id);

        const toggle = (row: AgendaRowView) => {
          const schedule = find(row.id);
          if (schedule === undefined) return;
          if (canPause(schedule)) {
            setLine(undefined);
            setAsking({ id: schedule.id, action: 'pause' });
          } else if (canResume(schedule)) {
            run(async () => {
              await api.resume(schedule.id);
              return { tone: 'ok', text: tui('agenda.result.resumed', target(schedule)) };
            });
          }
        };
        const runNow = (row: AgendaRowView) => {
          if (find(row.id) === undefined) return;
          setLine(undefined);
          setAsking({ id: row.id, action: 'run' });
        };
        const confirm = () => {
          if (asked === undefined || asking === undefined) return;
          if (asking.action === 'pause') {
            run(async () => {
              await api.pause(asked.id);
              return { tone: 'ok', text: tui('agenda.result.paused', target(asked)) };
            });
          } else {
            run(async () => {
              const started = await api.runNow(asked.id);
              return started > 0
                ? { tone: 'ok', text: tui('agenda.result.ran', target(asked)) }
                : { tone: 'warn', text: tui('agenda.result.notStarted', target(asked)) };
            });
          }
        };

        return (
          <>
            <div className="cfg-head">
              <b>{t('agenda.count', { total: entries.length })}</b>
              <span className="sp"></span>
              <span className="faint">{t('agenda.terminalHint')}</span>
            </div>
            {asked === undefined || asking === undefined ? null : (
              <div className="note warn" role="alert">
                <span>
                  {t(
                    asking.action === 'pause' ? 'agenda.askPause' : 'agenda.askRun',
                    target(asked),
                  )}
                </span>
                <span className="sp"></span>
                <button
                  className="btn sm"
                  onClick={() => {
                    setAsking(undefined);
                  }}
                >
                  {t('work.cancel')}
                </button>
                <button className="btn pri sm" disabled={command.busy} onClick={confirm}>
                  {t('work.yes')}
                </button>
              </div>
            )}
            {line === undefined ? null : (
              <p className={`note ${line.tone}`} role="status">
                {line.text}
              </p>
            )}
            <CommandError message={command.error} />
            {entries.length === 0 ? (
              <p className="pane-state">{tui('agenda.empty')}</p>
            ) : (
              <AgendaTable
                rows={rows}
                aside={
                  zones.length === 0
                    ? t('agenda.cardAside')
                    : t('agenda.zoneAside', { zone: zones.join(', ') })
                }
                busy={command.busy}
                onToggle={toggle}
                onRun={runNow}
              />
            )}
          </>
        );
      }}
    </PaneState>
  );
}
