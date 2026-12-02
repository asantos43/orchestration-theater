// SPDX-License-Identifier: MPL-2.0
import { noReadingKey, shownQuotaPercent, type QuotaShowMode } from '@otheater/client';
import type { ApiQuotaStatus, ApiQuotaWindow } from '@otheater/protocol';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui.js';
import { SAMPLE_QUOTA_CARDS, WARN_PERCENT } from '../../sample.js';
import { formatReset } from '../format.js';

/*
 * The "Cota por assinatura" card of the Overview (`.quotas > .q` of the mockup): one box per
 * account with its windows. In `sample` mode the boxes are the mockup's four; with the daemon they
 * are the accounts the quota store knows.
 */

/** The body of the card in the `sample` data mode, as the mockup draws it. */
export function SampleQuotaBody() {
  const { t } = useTranslation();
  return (
    <div className="quotas">
      {SAMPLE_QUOTA_CARDS.map((card) => (
        <div key={card.key} className="q">
          <div className="h">
            {card.id}{' '}
            <Badge tone={card.tone}>{t(`sample.overview.quotas.${card.key}.badge`)}</Badge>
          </div>
          {card.windows.map((window) => (
            <WindowRows
              key={window.id}
              label={t(`sample.overview.quotas.${card.key}.${window.id}.label`)}
              value={t(`sample.overview.quotas.${card.key}.${window.id}.value`)}
              bar={window.percent}
              barClass={window.warn === true ? 'w' : window.api === true ? 'a' : undefined}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

function WindowRows(props: {
  readonly label: string;
  readonly value: string;
  readonly bar: number | undefined;
  readonly barClass: string | undefined;
}) {
  return (
    <>
      <div className="w">
        <span>{props.label}</span>
        <span>{props.value}</span>
      </div>
      {props.bar === undefined ? null : (
        <div className="bar">
          <i
            {...(props.barClass === undefined ? {} : { className: props.barClass })}
            style={{ width: String(props.bar) + '%' }}
          ></i>
        </div>
      )}
    </>
  );
}

/** [proposta] The badge of a state: the mockup's `ok` and `perto`; `esgotada` in red; no reading in grey. */
const BADGE_OF_STATE: Readonly<Record<ApiQuotaStatus['state'], BadgeTone>> = {
  ok: 'ok',
  near_limit: 'warn',
  exhausted: 'err',
  unknown: '',
};

function windowLabelKey(window: string): string | undefined {
  if (window === '5h') return 'overview.quotas.window.fiveHour';
  if (window === '7d') return 'overview.quotas.window.week';
  return undefined;
}

function ApiWindow(props: {
  readonly window: ApiQuotaWindow;
  readonly exhausted: boolean;
  readonly show: QuotaShowMode;
  readonly now: number;
}) {
  const { t, i18n } = useTranslation();
  const { window } = props;
  const shown = shownQuotaPercent(window.usedPercent, props.show);
  const key = windowLabelKey(window.window);
  const reset =
    window.resetsAt === null
      ? ''
      : ` · ${t('overview.quotas.reset', { time: formatReset(window.resetsAt, props.now, i18n.language) })}`;
  const value = `${t(`overview.quotas.show.${props.show}`, { percent: shown })}${reset}`;
  const used = Math.min(100, Math.round(window.usedPercent));
  const tone = props.exhausted ? 'e' : used >= WARN_PERCENT ? 'w' : undefined;
  return (
    <WindowRows
      label={key === undefined ? window.window : t(key)}
      value={value}
      bar={shown}
      barClass={tone}
    />
  );
}

/** The body of the card with the daemon's data: the quota of each account, from the stores. */
export function ApiQuotaBody(props: {
  readonly quotas: readonly ApiQuotaStatus[];
  readonly show: QuotaShowMode;
  readonly now: number;
}) {
  const { t } = useTranslation();
  if (props.quotas.length === 0) return <p className="pane-note">{t('overview.quotas.empty')}</p>;
  return (
    <div className="quotas">
      {props.quotas.map((status) => (
        <div key={status.profile} className="q">
          <div className="h">
            {status.profile}{' '}
            <Badge tone={BADGE_OF_STATE[status.state]}>
              {t(`overview.quotas.state.${status.state}`)}
            </Badge>
          </div>
          {status.windows.length === 0 ? (
            <div className="w">
              <span>{t(`overview.quotas.${noReadingKey(status.profile)}`)}</span>
            </div>
          ) : (
            status.windows.map((window) => (
              <ApiWindow
                key={window.window}
                window={window}
                exhausted={status.state === 'exhausted'}
                show={props.show}
                now={props.now}
              />
            ))
          )}
        </div>
      ))}
    </div>
  );
}
