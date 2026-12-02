// SPDX-License-Identifier: MPL-2.0
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { Card } from '../../components/Card.js';
import { Badge, type BadgeTone } from '../../components/ui.js';

export type DirectWorkspaceView = 'worktree' | 'readonly' | 'scenario';

/** What the table draws of one session; the two data modes fill it from their own source. */
export interface DirectRowView {
  readonly id: string;
  /** The Executor and the profile, as the mockup writes them. */
  readonly executor: string;
  readonly workspace: string;
  readonly state: string;
  readonly tone: BadgeTone;
  readonly opened: string;
  /** A session that can still be stopped and closed; the others can be forwarded. */
  readonly active: boolean;
}

export type DirectAction = 'stop' | 'close' | 'demand' | 'piece' | 'talk';

/** The `seg` of the workspace of a session, in the order of the mockup. */
export function WorkspaceSeg(props: {
  readonly value: DirectWorkspaceView | undefined;
  readonly onChange: (value: DirectWorkspaceView) => void;
  readonly extra?: ReactNode;
}) {
  const { t } = useTranslation();
  const ids: readonly DirectWorkspaceView[] = ['worktree', 'readonly', 'scenario'];
  return (
    <span>
      <div className="seg">
        {props.extra}
        {ids.map((id) => (
          <button
            key={id}
            className={id === props.value ? 'on' : undefined}
            onClick={() => {
              props.onChange(id);
            }}
          >
            {t(`direct.workspace.${id}`)}
          </button>
        ))}
      </div>
    </span>
  );
}

/**
 * The tab Sessão direta of the mockup: the note, the card that opens a session (`form`, the part
 * the two data modes draw differently), what the mode wants to say in between (`notes`) and the
 * card with the table of sessions. `withTalk` is the extra button of the daemon mode.
 */
export function DirectBoard(props: {
  readonly form: ReactNode;
  readonly notes?: ReactNode;
  readonly rows: readonly DirectRowView[];
  readonly busy?: boolean;
  readonly withTalk?: boolean;
  readonly onAction: (action: DirectAction, row: DirectRowView) => void;
}) {
  const { t } = useTranslation();
  const button = (action: DirectAction, row: DirectRowView, label: string, danger = false) => (
    <button
      className={danger ? 'btn sm danger' : 'btn sm'}
      disabled={props.busy === true}
      onClick={() => {
        props.onAction(action, row);
      }}
    >
      {label}
    </button>
  );
  return (
    <>
      <div className="note info">{t('direct.note')}</div>
      {props.form}
      {props.notes}
      <Card
        id="direct.sessions"
        title={t('direct.sessionsTitle')}
        aside={t('direct.count', { n: props.rows.length })}
        bodyClassName="tw"
      >
        {props.rows.length === 0 ? (
          <span className="faint">{t('direct.empty')}</span>
        ) : (
          <table>
            <thead>
              <tr>
                <th>{t('direct.col.executor')}</th>
                <th>{t('direct.col.workspace')}</th>
                <th>{t('direct.col.state')}</th>
                <th>{t('direct.col.opened')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {props.rows.map((row) => (
                <tr key={row.id}>
                  <td className="mono" style={{ fontSize: '12px' }}>
                    {row.executor}
                  </td>
                  <td>{row.workspace}</td>
                  <td>
                    <Badge tone={row.tone}>{row.state}</Badge>
                  </td>
                  <td>{row.opened}</td>
                  <td className="right">
                    <div className="actions end">
                      {row.active ? (
                        <>
                          {props.withTalk === true ? button('talk', row, t('direct.talk')) : null}
                          {button('stop', row, t('direct.stop'))}
                          {button('close', row, t('direct.close'))}
                        </>
                      ) : (
                        <>
                          {button('demand', row, t('direct.toDemand'))}
                          {button('piece', row, t('direct.toPiece'))}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
