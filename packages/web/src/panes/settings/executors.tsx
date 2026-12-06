// SPDX-License-Identifier: MPL-2.0
import type { ApiExecutor } from '@otheater/protocol';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { Card } from '../../components/Card.js';
import { Badge } from '../../components/ui.js';
import { useShell } from '../../context.js';

/**
 * The Executors page over the daemon: the table of the mockup with what the daemon holds. [proposta]
 * Model and effort are read-only here (the mockup draws selects): no route edits an Executor, and
 * the TUI tab shows the same list without editing it; the assistant makes them.
 */
export function LiveExecutors(props: { readonly executors: readonly ApiExecutor[] }) {
  const { t } = useTranslation();
  const shell = useShell();
  return (
    <Card
      id="settings.executors"
      title={t('settings.executors.title')}
      aside={t('settings.executors.aside')}
      bodyClassName="tw"
    >
      {props.executors.length === 0 ? (
        <div className="pane-state">
          <p>{t('settings.executors.empty')}</p>
          <button
            className="btn sm"
            onClick={() => {
              shell.setSettingsSub('subscriptions');
            }}
          >
            {t('settings.executors.emptyGo')}
          </button>
        </div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>{t('settings.executors.id')}</th>
              <th>{t('settings.executors.client')}</th>
              <th>{t('settings.executors.profile')}</th>
              <th>{t('settings.executors.model')}</th>
              <th>{t('settings.executors.effort')}</th>
              <th>{t('settings.executors.state')}</th>
            </tr>
          </thead>
          <tbody>
            {props.executors.map((executor) => {
              const valid = executor.validity === 'valid';
              return (
                <tr key={executor.id}>
                  <td>
                    <b>{executor.id}</b>
                  </td>
                  <td>{t(`clients.${executor.client}`, { defaultValue: executor.client })}</td>
                  <td className={valid ? undefined : 'faint'}>
                    {valid ? executor.profile : t('settings.executors.removed')}
                  </td>
                  <td>{valid ? executor.model : '—'}</td>
                  <td>
                    {valid && executor.effort !== null
                      ? t(`efforts.${executor.effort}`, { defaultValue: executor.effort })
                      : '—'}
                  </td>
                  <td>
                    <Badge tone={valid ? 'ok' : 'err'}>
                      {valid ? t('settings.executors.valid') : t('settings.executors.invalid')}
                    </Badge>
                    {executor.invalidReason === null ? null : (
                      <small className="faint"> {executor.invalidReason}</small>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}
