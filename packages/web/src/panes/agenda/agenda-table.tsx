// SPDX-License-Identifier: MPL-2.0
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/Card.js';
import { Badge, type BadgeTone } from '../../components/ui.js';
import { LiveSwitch } from '../shared/pane-state.js';

export type TaskState = 'active' | 'paused' | 'completed';
export type RunState = 'fired' | 'skipped' | 'deferred' | 'missed' | 'finished' | 'failed';
export type TriggerKind = 'once' | 'cron' | 'interval' | 'after_reset';

/** What the table draws of one task; the two data modes fill it from their own source. */
export interface AgendaRowView {
  readonly id: string;
  readonly name: string;
  readonly kind: TriggerKind;
  readonly expression: string;
  readonly next: string;
  /** The window of the task (the mockup's column); `undefined` when the daemon has none to show. */
  readonly window?: string;
  readonly state: TaskState;
  /** The last run, with the moment already written; `undefined` when the task never ran. */
  readonly last?: { readonly state: RunState; readonly when: string };
}

/** The colors of the mockup (`AST` and `ARUN` of the page). */
const STATE_TONE: Readonly<Record<TaskState, BadgeTone>> = {
  active: 'ok',
  paused: 'warn',
  completed: '',
};
const RUN_TONE: Readonly<Record<RunState, BadgeTone>> = {
  fired: 'info',
  skipped: 'warn',
  deferred: 'info',
  missed: 'err',
  finished: 'ok',
  failed: 'err',
};

/**
 * The card "Tarefas agendadas" of the mockup: the table with the switch, the trigger, the next
 * run, the state, the last run and the "run now" button. Both data modes use it, so the `sample`
 * mode and the daemon look the same. The column "Janela" shows only when a row brings one.
 */
export function AgendaTable(props: {
  readonly rows: readonly AgendaRowView[];
  readonly aside: string;
  readonly busy?: boolean;
  readonly onToggle: (row: AgendaRowView) => void;
  readonly onRun: (row: AgendaRowView) => void;
}) {
  const { t } = useTranslation();
  const withWindow = props.rows.some((row) => row.window !== undefined);
  return (
    <Card id="agenda.tasks" title={t('agenda.cardTitle')} aside={props.aside} bodyClassName="tw">
      <table>
        <thead>
          <tr>
            <th>{t('agenda.col.active')}</th>
            <th>{t('agenda.col.task')}</th>
            <th>{t('agenda.col.trigger')}</th>
            <th>{t('agenda.col.next')}</th>
            {withWindow ? <th>{t('agenda.col.window')}</th> : null}
            <th>{t('agenda.col.state')}</th>
            <th>{t('agenda.col.last')}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row) => (
            <tr key={row.id}>
              <td>
                <LiveSwitch
                  on={row.state === 'active'}
                  label={t('agenda.toggle')}
                  disabled={row.state === 'completed' || props.busy === true}
                  style={row.state === 'completed' ? { opacity: 0.4 } : undefined}
                  onChange={() => {
                    props.onToggle(row);
                  }}
                />
              </td>
              <td>
                <b>{row.name}</b>
              </td>
              <td>
                {t(`agenda.triggerKind.${row.kind}`)}{' '}
                <span className="mono faint" style={{ fontSize: '11.5px' }}>
                  {row.expression}
                </span>
              </td>
              <td>{row.next}</td>
              {withWindow ? (
                <td className="mono" style={{ fontSize: '12px' }}>
                  {row.window ?? ''}
                </td>
              ) : null}
              <td>
                <Badge tone={STATE_TONE[row.state]}>{t(`agenda.state.${row.state}`)}</Badge>
              </td>
              <td>
                {row.last === undefined ? (
                  <span className="faint" style={{ fontSize: '11.5px' }}>
                    {t('agenda.never')}
                  </span>
                ) : (
                  <>
                    <Badge tone={RUN_TONE[row.last.state]}>
                      {t(`agenda.runState.${row.last.state}`)}
                    </Badge>{' '}
                    <span className="faint" style={{ fontSize: '11.5px' }}>
                      {row.last.when}
                    </span>
                  </>
                )}
              </td>
              <td className="right">
                <button
                  className="btn sm"
                  disabled={props.busy === true}
                  onClick={() => {
                    props.onRun(row);
                  }}
                >
                  {t('agenda.runNow')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
