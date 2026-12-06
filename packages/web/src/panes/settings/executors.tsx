// SPDX-License-Identifier: MPL-2.0
import { DEFAULT_EFFORTS } from '@otheater/client';
import type { ApiExecutor } from '@otheater/protocol';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { Card } from '../../components/Card.js';
import { Badge } from '../../components/ui.js';
import { useShell } from '../../context.js';
import { useTuiTranslate } from '../../tui-translate.js';
import { failureText, type PageTools } from './actions.js';

/**
 * The Executors page over the daemon: the table of the mockup with what the daemon holds. [proposta]
 * Model is read-only here (the assistant and the model list make the Executors). The effort is a
 * select per row (N446, issue #629; the owner on 2026-12-06): picking another effort asks for a
 * confirmation and then calls `POST /v1/executors/effort`, which registers the Executor at the new
 * effort (id `<alias>-<effort>@<account>`), puts it where the old one was in every role and takes the
 * old one out; the result is said in the message bar of the tab. Without the route in the settings
 * API the effort stays as text.
 */

/** The effort an Executor row can be changed to: the usual levels, and the one it has now. */
function effortChoices(current: string): readonly string[] {
  return DEFAULT_EFFORTS.includes(current as (typeof DEFAULT_EFFORTS)[number])
    ? DEFAULT_EFFORTS
    : [current, ...DEFAULT_EFFORTS];
}

export function LiveExecutors(props: {
  readonly executors: readonly ApiExecutor[];
  readonly tools: PageTools;
}) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const shell = useShell();
  const { tools } = props;
  // Bound: the API may be an object whose methods use `this`.
  const change = tools.api.changeExecutorEffort?.bind(tools.api);
  const [pending, setPending] = useState<{ readonly id: string; readonly effort: string }>();

  const effortLabel = (effort: string): string => t(`efforts.${effort}`, { defaultValue: effort });

  const confirm = () => {
    if (pending === undefined || change === undefined) return;
    const { id, effort } = pending;
    setPending(undefined);
    void tools.act(async () => {
      try {
        const result = await change(id, effort);
        tools.say(
          t(
            result.merged ? 'settings.executors.effortMerged' : 'settings.executors.effortChanged',
            { from: result.from, to: result.to, effort: effortLabel(result.effort) },
          ),
          'ok',
        );
        tools.reload();
      } catch (error) {
        tools.say(
          t('settings.executors.effortFailed', { id, message: failureText(error, tui) }),
          'err',
        );
      }
    });
  };

  return (
    <Card
      id="settings.executors"
      title={t('settings.executors.title')}
      aside={t('settings.executors.aside')}
      bodyClassName="tw"
    >
      {pending === undefined ? null : (
        <div className="note warn" role="alert">
          <span>
            {t('settings.executors.confirmEffort', {
              id: pending.id,
              effort: effortLabel(pending.effort),
            })}
          </span>
          <span className="sp"></span>
          <button className="btn sm danger" disabled={tools.busy} onClick={confirm}>
            {t('work.yes')}
          </button>
          <button
            className="btn sm"
            onClick={() => {
              setPending(undefined);
            }}
          >
            {t('work.cancel')}
          </button>
        </div>
      )}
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
              const effort = executor.effort;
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
                    {!valid || effort === null ? (
                      '—'
                    ) : change === undefined ? (
                      effortLabel(effort)
                    ) : (
                      <select
                        aria-label={t('settings.executors.effortOf', { id: executor.id })}
                        value={pending?.id === executor.id ? pending.effort : effort}
                        disabled={tools.busy}
                        onChange={(event) => {
                          const next = event.target.value;
                          setPending(
                            next === effort ? undefined : { id: executor.id, effort: next },
                          );
                        }}
                      >
                        {effortChoices(effort).map((choice) => (
                          <option key={choice} value={choice}>
                            {effortLabel(choice)}
                          </option>
                        ))}
                      </select>
                    )}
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
