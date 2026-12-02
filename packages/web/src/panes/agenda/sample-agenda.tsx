// SPDX-License-Identifier: MPL-2.0
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SAMPLE_TASKS } from '../../sample.js';
import { AgendaTable, type AgendaRowView, type RunState, type TaskState } from './agenda-table.js';

interface Local {
  readonly state: TaskState;
  readonly run: RunState;
  /** The moment of the last run when the person ran the task here; the example's own when not. */
  readonly now: boolean;
}

/** The "Agenda" tab of the mockup over the example data (the `sample` data mode). */
export function SampleAgenda() {
  const { t } = useTranslation();
  const [local, setLocal] = useState<Readonly<Record<string, Local>>>(() =>
    Object.fromEntries(
      SAMPLE_TASKS.map((task) => [task.id, { state: task.state, run: task.run, now: false }]),
    ),
  );
  const rows: AgendaRowView[] = SAMPLE_TASKS.map((task) => {
    const own = local[task.id] ?? { state: task.state, run: task.run, now: false };
    return {
      id: task.id,
      name: t(`agenda.sample.${task.id}.name`),
      kind: task.trigger,
      expression: t(`agenda.sample.${task.id}.expr`),
      next: t(`agenda.sample.${task.id}.next`),
      window: t(`agenda.sample.${task.id}.window`),
      state: own.state,
      last: {
        state: own.run,
        when: own.now ? t('agenda.sample.now') : t(`agenda.sample.${task.id}.last`),
      },
    };
  });
  const change = (id: string, patch: Partial<Local>) => {
    setLocal((before) => {
      const task = SAMPLE_TASKS.find((item) => item.id === id);
      const current = before[id] ?? {
        state: task?.state ?? 'active',
        run: task?.run ?? 'fired',
        now: false,
      };
      return { ...before, [id]: { ...current, ...patch } };
    });
  };
  return (
    <>
      <div className="cfg-head">
        <b>{t('agenda.count', { total: SAMPLE_TASKS.length })}</b>
        <span className="sp"></span>
        <button className="btn pri sm">{t('agenda.newTask')}</button>
      </div>
      <AgendaTable
        rows={rows}
        aside={t('agenda.cardAside')}
        onToggle={(row) => {
          if (row.state === 'completed') return;
          change(row.id, { state: row.state === 'active' ? 'paused' : 'active' });
        }}
        onRun={(row) => {
          change(row.id, { run: 'fired', now: true });
        }}
      />
    </>
  );
}
