// SPDX-License-Identifier: MPL-2.0
import type { SetupPlan } from '@otheater/protocol';
import { useTranslation } from 'react-i18next';
import {
  clientLabelKey,
  groupByRole,
  reviewExecutor,
  splitHead,
  splitNotes,
  type LeftOut,
} from './review.js';

/** The role as a person reads it (`roles.*`), or its id for a role the locale does not name. */
function useRoleName(): (role: string) => string {
  const { t } = useTranslation();
  return (role) => t(`roles.${role}`, { defaultValue: role });
}

/** The page Confirmar: the Executors of each role in a table, the models left out folded, the other notes in one box. */
export function ReviewRoles(props: { readonly plan: SetupPlan }) {
  const { t } = useTranslation();
  const roleName = useRoleName();
  const { plan } = props;
  const known = new Map(plan.executors.map((executor) => [executor.id, executor]));
  const { leftOut, others } = splitNotes(plan);
  return (
    <>
      <div className="tw">
        <table className="rev-roles">
          <thead>
            <tr>
              <th>{t('setup.review.col.role')}</th>
              <th>{t('setup.review.col.executor')}</th>
              <th>{t('setup.review.col.model')}</th>
              <th>{t('setup.review.col.effort')}</th>
              <th>{t('setup.review.col.account')}</th>
            </tr>
          </thead>
          {plan.roles.map((role) => (
            <tbody key={role.role} data-role={role.role}>
              {role.executors.length === 0 ? (
                <tr>
                  <td className="rev-role">
                    <b>{roleName(role.role)}</b>
                  </td>
                  <td colSpan={4} className="faint">
                    {t('setup.review.roleEmpty')}
                  </td>
                </tr>
              ) : (
                role.executors.map((id, at) => {
                  const executor = reviewExecutor(id, known);
                  return (
                    <tr key={id}>
                      {at === 0 ? (
                        <td className="rev-role" rowSpan={role.executors.length}>
                          <b>{roleName(role.role)}</b>
                        </td>
                      ) : null}
                      <td title={id}>
                        {t(`clients.${clientLabelKey(executor.client)}`, {
                          defaultValue: executor.client,
                        })}
                      </td>
                      <td className="mono">{executor.model}</td>
                      <td>
                        {executor.effort === null
                          ? '—'
                          : t(`efforts.${executor.effort}`, { defaultValue: executor.effort })}
                      </td>
                      <td className="mono" title={executor.profileId}>
                        {executor.account}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          ))}
        </table>
      </div>
      {leftOut.length === 0 ? null : <LeftOutBlock items={leftOut} />}
      {others.length === 0 ? null : (
        <div className={others.some((note) => note.severity === 'warning') ? 'note warn' : 'note'}>
          <ul className="rev-notes">
            {others.map((note, at) => (
              <li key={`${note.code}-${String(at)}`}>{note.message}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** "Fora do alcance (N)": folded, by role, with the one line that says how a model comes in. */
function LeftOutBlock(props: { readonly items: readonly LeftOut[] }) {
  const { t } = useTranslation();
  const roleName = useRoleName();
  const { items } = props;
  return (
    <details className="rev-out">
      <summary>{t('setup.review.outOfReach.title', { count: items.length })}</summary>
      <p className="rev-hint">
        {t('setup.review.outOfReach.hint')}
        {items.some((item) => item.reason === 'expand_off')
          ? ` ${t('setup.review.outOfReach.hintExpandOff')}`
          : ''}
      </p>
      {groupByRole(items).map((group) => (
        <div className="rev-out-role" key={group.role} data-role={group.role}>
          <b>{roleName(group.role)}</b>
          <ul>
            {group.items.map((item) => {
              const { model, effort } = splitHead(item.head);
              return (
                <li key={item.head}>
                  <span className="mono">{model}</span>
                  {effort === null ? null : (
                    <span className="faint">
                      {' · '}
                      {t(`efforts.${effort}`, { defaultValue: effort })}
                    </span>
                  )}
                  {item.reason === 'expand_off' ? (
                    <span className="badge warn">{t('setup.review.outOfReach.expandOff')}</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </details>
  );
}
