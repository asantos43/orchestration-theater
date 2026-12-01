// SPDX-License-Identifier: MPL-2.0
import { useTranslation } from 'react-i18next';
import { Card, CardsToolbar } from '../components/Card.js';
import { Badge } from '../components/ui.js';
import { SAMPLE_ROLE_ROWS, SAMPLE_SIGNAL_ROWS, SAMPLE_SUBSCRIPTIONS } from '../sample.js';

export const USAGE_CARDS = [
  'usage.by-role',
  'usage.by-subscription',
  'usage.signal-sources',
] as const;

/** The "Usage" tab: example tables of the mockup. P7 fills it with the real data. */
export function UsagePane() {
  const { t } = useTranslation();
  return (
    <>
      <CardsToolbar ids={USAGE_CARDS} />
      <Card id="usage.by-role" title={t('usage.byRole.title')} bodyClassName="tw">
        <table>
          <thead>
            <tr>
              <th>{t('usage.byRole.role')}</th>
              <th>{t('usage.byRole.executor')}</th>
              <th>{t('usage.byRole.tokens')}</th>
              <th>{t('usage.byRole.cache')}</th>
              <th>{t('usage.byRole.time')}</th>
            </tr>
          </thead>
          <tbody>
            {SAMPLE_ROLE_ROWS.map((row) => (
              <tr key={row.id}>
                <td>{t(`roles.${row.id}`)}</td>
                <td>{row.executor}</td>
                <td>{row.tokens}</td>
                <td>{row.cache}</td>
                <td>{row.minutes === null ? '—' : t('units.minutes', { minutes: row.minutes })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card id="usage.by-subscription" title={t('usage.bySubscription.title')} bodyClassName="tw">
        <table>
          <thead>
            <tr>
              <th>{t('usage.bySubscription.profile')}</th>
              <th>{t('usage.bySubscription.kind')}</th>
              <th>{t('usage.bySubscription.sessions')}</th>
              <th>{t('usage.bySubscription.usage')}</th>
              <th title={t('usage.bySubscription.costHint')}>{t('usage.bySubscription.cost')}</th>
            </tr>
          </thead>
          <tbody>
            {SAMPLE_SUBSCRIPTIONS.map((sub) => (
              <tr key={sub.key}>
                <td>{sub.id}</td>
                <td>
                  <Badge tone={sub.kind === 'api' ? 'info' : ''}>
                    {t(`usage.bySubscription.kinds.${sub.kind}`)}
                  </Badge>
                </td>
                <td>{t(`sample.subs.${sub.key}.sessions`)}</td>
                <td>{t(`sample.subs.${sub.key}.usage`)}</td>
                <td className={sub.kind === 'api' ? undefined : 'muted'}>
                  {t(`sample.subs.${sub.key}.cost`)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card id="usage.signal-sources" title={t('usage.signals.title')} bodyClassName="tw">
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
            {SAMPLE_SIGNAL_ROWS.map((row) => (
              <tr key={row.id}>
                <td>{row.profile}</td>
                <td>
                  {row.labeled ? `${t(`sample.usage.signals.${row.id}`)} ` : null}
                  <span className="mono">{row.source}</span>
                </td>
                <td>{row.read}</td>
                <td>
                  <Badge tone={row.confidence}>{t(`usage.signals.${row.confidence}`)}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
