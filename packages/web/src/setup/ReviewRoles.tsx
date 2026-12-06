// SPDX-License-Identifier: MPL-2.0
import type { SetupEffortStartMode } from '@otheater/client';
import type { SetupPlan } from '@otheater/protocol';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  RoleEditor,
  type EditorAccount,
  type ModelsReader,
} from '../panes/settings/role-editor.js';
import { itemsOf } from '../panes/settings/role-editor-model.js';
import {
  clientLabelKey,
  executorsOfPlan,
  groupByRole,
  roleIdsOf,
  reviewExecutor,
  splitHead,
  splitNotes,
  withRoleEdit,
  type LeftOut,
  type ReviewEdits,
} from './review.js';

/** The role as a person reads it (`roles.*`), or its id for a role the locale does not name. */
function useRoleName(): (role: string) => string {
  const { t } = useTranslation();
  return (role) => t(`roles.${role}`, { defaultValue: role });
}

/** What the page Confirmar needs to let the lists be edited (N448); without it the table only shows. */
export interface ReviewEditor {
  /** The lists edited so far: written only when the person confirms. */
  readonly edits: ReviewEdits;
  readonly onEdits: (edits: ReviewEdits) => void;
  readonly accounts: readonly EditorAccount[];
  readonly models: ModelsReader | undefined;
  readonly addAt: 'end' | 'start';
  /** `ui.setup.effortStart` (N449): the effort a model starts with when added. */
  readonly effortStart?: SetupEffortStartMode;
  readonly disabled: boolean;
}

/**
 * The page Confirmar: the Executors of each role in a table, which the role editor edits (Editar of
 * each role; N448), the models left out folded, the other notes in one box. The edits stay in the page
 * until Confirmar.
 */
export function ReviewRoles(props: { readonly plan: SetupPlan; readonly editor?: ReviewEditor }) {
  const { t } = useTranslation();
  const roleName = useRoleName();
  const { plan, editor } = props;
  const [open, setOpen] = useState<string | undefined>(undefined);
  const known = new Map(plan.executors.map((executor) => [executor.id, executor]));
  const executors = executorsOfPlan(plan);
  const { leftOut, others } = splitNotes(plan);
  const edits = editor?.edits ?? {};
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
          {plan.roles.map((role) => {
            const ids = roleIdsOf(plan, role.role, edits);
            const edited = edits[role.role] !== undefined;
            const roleCell = (
              <>
                <b>{roleName(role.role)}</b>
                {edited ? <span className="badge warn">{t('setup.review.edited')}</span> : null}
                {editor === undefined ? null : (
                  <button
                    type="button"
                    className="btn sm rev-edit"
                    aria-expanded={open === role.role}
                    disabled={editor.disabled}
                    onClick={() => {
                      setOpen(open === role.role ? undefined : role.role);
                    }}
                  >
                    {t(open === role.role ? 'setup.review.editDone' : 'setup.review.edit')}
                  </button>
                )}
              </>
            );
            return (
              <tbody key={role.role} data-role={role.role}>
                {ids.length === 0 ? (
                  <tr>
                    <td className="rev-role">{roleCell}</td>
                    <td colSpan={4} className="faint">
                      {t('setup.review.roleEmpty')}
                    </td>
                  </tr>
                ) : (
                  ids.map((id, at) => {
                    const executor = reviewExecutor(id, known);
                    return (
                      <tr key={id}>
                        {at === 0 ? (
                          <td className="rev-role" rowSpan={ids.length}>
                            {roleCell}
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
                {editor !== undefined && open === role.role ? (
                  <tr className="rev-editor">
                    <td colSpan={5}>
                      <RoleEditor
                        role={role.role}
                        items={edits[role.role] ?? itemsOf(role.executors, executors)}
                        executors={executors}
                        accounts={editor.accounts}
                        models={editor.models}
                        addAt={editor.addAt}
                        effortStart={editor.effortStart ?? 'preset'}
                        disabled={editor.disabled}
                        onItems={(items) => {
                          editor.onEdits(withRoleEdit(plan, edits, role.role, items));
                        }}
                      />
                    </td>
                  </tr>
                ) : null}
              </tbody>
            );
          })}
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
