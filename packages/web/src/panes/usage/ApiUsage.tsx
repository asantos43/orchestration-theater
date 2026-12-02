// SPDX-License-Identifier: MPL-2.0
import type { TFunction } from 'i18next';
import {
  DEFAULT_USAGE_SETTINGS,
  USAGE_GROUPS,
  formatTokens,
  formatUsd,
  type ApiClient,
  type BudgetView,
  type DaemonStores,
  type UsageGroup,
  type UsageView,
} from '@otheater/client';
import type { ApiQuotaStatus } from '@otheater/protocol';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStoreState } from '../../api-context.js';
import { Card } from '../../components/Card.js';
import { Badge } from '../../components/ui.js';
import { WARN_PERCENT } from '../../sample.js';
import { formatClock, formatReset } from '../format.js';
import { useNow } from '../overview/use-overview.js';
import { useUsage, type UsageLoad } from './use-usage.js';

/*
 * The Usage with the daemon's data (P8 of docs/32): the consumption by account, Executor, play or
 * session (`GET /v1/usage`), the spending caps (`GET /v1/budget`) and the sources of the quota
 * signal (the quota store). The same reading as the TUI's Usage tab; the three cards keep the
 * ids of the mockup's cards.
 */

function Totals(props: { readonly usage: UsageView }) {
  const { t } = useTranslation();
  const { totals } = props.usage;
  return (
    <>
      <div className="usage-totals">
        <span>
          {t('usage.totals.tokens', {
            turns: totals.turns,
            input: formatTokens(totals.inputTokens),
            output: formatTokens(totals.outputTokens),
            cached: formatTokens(totals.cachedTokens),
          })}
        </span>
        <span>
          {t('usage.totals.money', {
            real: formatUsd(totals.realUsd),
            api: formatUsd(totals.apiEquivalentUsd),
          })}
        </span>
      </div>
      {totals.complete ? null : (
        <p className="pane-note warn">
          {t('usage.totals.incomplete', { count: totals.unknownCostTurns })}
        </p>
      )}
    </>
  );
}

function GroupsTable(props: { readonly usage: UsageView; readonly groupBy: UsageGroup }) {
  const { t } = useTranslation();
  const { usage } = props;
  if (props.groupBy === 'none') return <p className="pane-note">{t('usage.groups.off')}</p>;
  if (usage.rows.length === 0) return <p className="pane-note">{t('usage.groups.empty')}</p>;
  return (
    <div className="tw">
      <table>
        <thead>
          <tr>
            <th>{t(`usage.groups.by.${props.groupBy}`)}</th>
            <th>{t('usage.groups.turns')}</th>
            <th>{t('usage.groups.tokens')}</th>
            <th>{t('usage.groups.cache')}</th>
            <th>{t('usage.groups.real')}</th>
            <th title={t('usage.bySubscription.costHint')}>{t('usage.groups.api')}</th>
          </tr>
        </thead>
        <tbody>
          {usage.rows.map((row) => (
            <tr key={row.key ?? ''}>
              <td>{row.key ?? t('usage.groups.noKey')}</td>
              <td>{row.totals.turns}</td>
              <td>
                {formatTokens(row.totals.inputTokens)} / {formatTokens(row.totals.outputTokens)}
              </td>
              <td>{formatTokens(row.totals.cachedTokens)}</td>
              <td>{formatUsd(row.totals.realUsd)}</td>
              <td className="muted">{formatUsd(row.totals.apiEquivalentUsd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BudgetTable(props: { readonly budget: BudgetView; readonly now: number }) {
  const { t, i18n } = useTranslation();
  const { budget } = props;
  if (budget.caps.length === 0) return <p className="pane-note">{t('usage.budget.empty')}</p>;
  return (
    <>
      {budget.exceeded.map((item) => (
        <p key={item.profile} className="pane-note warn">
          {t('usage.budget.profileExceeded', {
            profile: item.profile,
            time: formatReset(item.resetsAt, props.now, i18n.language),
          })}
        </p>
      ))}
      <div className="tw">
        <table>
          <thead>
            <tr>
              <th>{t('usage.budget.scopeTitle')}</th>
              <th>{t('usage.budget.period.title')}</th>
              <th>{t('usage.budget.spent')}</th>
              <th>{t('usage.budget.remaining')}</th>
              <th>{t('usage.budget.state')}</th>
            </tr>
          </thead>
          <tbody>
            {budget.caps.map((cap) => (
              <tr key={`${cap.scope}/${cap.id ?? ''}/${cap.period}`}>
                <td>
                  {t(`usage.budget.scope.${cap.scope}`)}
                  {cap.id === undefined ? '' : ` ${cap.id}`}
                </td>
                <td>{t(`usage.budget.period.${cap.period}`)}</td>
                <td>
                  {formatUsd(cap.spentUsd)} / {formatUsd(cap.limitUsd)}
                  <div className="bar cap">
                    <i
                      className={cap.exceeded ? 'e' : cap.percent >= WARN_PERCENT ? 'w' : undefined}
                      style={{ width: `${String(cap.percent)}%` }}
                    ></i>
                  </div>
                </td>
                <td>{formatUsd(cap.remainingUsd)}</td>
                <td>
                  {cap.exceeded ? <Badge tone="err">{t('usage.budget.exceeded')}</Badge> : null}
                  {cap.blockedByUnknownCost ? (
                    <Badge tone="warn">{t('usage.budget.blocked')}</Badge>
                  ) : null}
                  {cap.endsAt === undefined
                    ? null
                    : ` ${t('usage.budget.resets', { time: formatReset(cap.endsAt, props.now, i18n.language) })}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function SignalsTable(props: { readonly quotas: readonly ApiQuotaStatus[] }) {
  const { t } = useTranslation();
  const rows = props.quotas.flatMap((status) =>
    status.windows.map((window) => ({ profile: status.profile, window })),
  );
  if (rows.length === 0) return <p className="pane-note">{t('usage.signals.empty')}</p>;
  return (
    <table>
      <thead>
        <tr>
          <th>{t('usage.signals.profile')}</th>
          <th>{t('usage.signals.source')}</th>
          <th>{t('usage.signals.lastRead')}</th>
          <th>{t('usage.signals.confidence')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ profile, window }) => (
          <tr key={`${profile}/${window.window}`}>
            <td>{profile}</td>
            <td>
              {window.window} <span className="mono">{window.source}</span>
            </td>
            <td>{formatClock(window.observedAt)}</td>
            <td>
              <Badge tone={window.fresh ? 'ok' : 'warn'}>
                {t(window.fresh ? 'usage.signals.ok' : 'usage.signals.stale')}
              </Badge>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function failedText(load: Extract<UsageLoad, { status: 'error' }>, t: TFunction) {
  if (load.code === 'network') return t('usage.failed.network');
  if (load.code === 'unavailable') return t('usage.failed.unavailable');
  return t('usage.failed.other', { code: load.code });
}

export function ApiUsage(props: { readonly stores: DaemonStores; readonly client: ApiClient }) {
  const { t } = useTranslation();
  const [groupBy, setGroupBy] = useState<UsageGroup>(DEFAULT_USAGE_SETTINGS.groupBy);
  const reader = useUsage(props.client, groupBy, DEFAULT_USAGE_SETTINGS.refreshSeconds);
  const now = useNow(true, 30_000);
  const quotaState = useStoreState(props.stores.quotas);
  const quotas = useMemo(
    () =>
      Object.values(quotaState?.byProfile ?? {}).sort((a, b) => a.profile.localeCompare(b.profile)),
    [quotaState],
  );
  const { load } = reader;
  const shown = load.status === 'ready' ? load : load.status === 'error' ? load.kept : undefined;

  return (
    <>
      <Card
        id="usage.by-role"
        title={t('usage.totals.title')}
        aside={
          shown === undefined ? undefined : t('usage.updated', { time: formatClock(shown.at) })
        }
      >
        <div className="usage-toolbar">
          {USAGE_GROUPS.map((group) => (
            <button
              key={group}
              className={group === groupBy ? 'btn sm' : 'btn ghost sm'}
              aria-pressed={group === groupBy}
              onClick={() => {
                setGroupBy(group);
              }}
            >
              {group === 'none' ? t('usage.groups.titleNone') : t(`usage.groups.by.${group}`)}
            </button>
          ))}
          <button className="btn ghost sm" onClick={reader.refresh}>
            {t('usage.refresh')}
          </button>
        </div>
        {load.status === 'error' ? <p className="pane-note err">{failedText(load, t)}</p> : null}
        {shown === undefined ? (
          load.status === 'loading' ? (
            <p className="pane-note">{t('usage.loading')}</p>
          ) : null
        ) : (
          <>
            <Totals usage={shown.usage} />
            <GroupsTable usage={shown.usage} groupBy={groupBy} />
          </>
        )}
      </Card>
      <Card id="usage.by-subscription" title={t('usage.budget.title')} bodyClassName="tw">
        {shown === undefined ? (
          <p className="pane-note">
            {t(load.status === 'loading' ? 'usage.loading' : 'usage.empty')}
          </p>
        ) : (
          <BudgetTable budget={shown.budget} now={now} />
        )}
      </Card>
      <Card id="usage.signal-sources" title={t('usage.signals.title')} bodyClassName="tw">
        <SignalsTable quotas={quotas} />
      </Card>
    </>
  );
}
