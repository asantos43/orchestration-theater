// SPDX-License-Identifier: MPL-2.0
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../api-context.js';
import { useShell } from '../context.js';
import { LiveSettings } from './settings/live.js';
import { SettingsHeader } from './settings/header.js';
import {
  SampleExecutorsCard,
  SampleLimitsCard,
  SampleRolesPage,
  SampleSubscriptionCards,
} from './settings/sample-pages.js';

/** The `sample` data mode: the page bar and the four pages of the mockup, over example data. */
function SampleSettings() {
  const { t } = useTranslation();
  const shell = useShell();
  return (
    <>
      <SettingsHeader
        scope={
          <select title={t('settings.scope.title')}>
            <option>{t('settings.scope.global')}</option>
            <option>{t('settings.scope.override', { name: 'loja-api' })}</option>
            <option>{t('settings.scope.override', { name: 'app-mobile' })}</option>
          </select>
        }
        save={<button className="btn pri sm">{t('settings.save')}</button>}
      />
      <div className="sub-pane on" data-subpane={shell.settingsSub}>
        {shell.settingsSub === 'subscriptions' ? <SampleSubscriptionCards /> : null}
        {shell.settingsSub === 'executors' ? <SampleExecutorsCard /> : null}
        {shell.settingsSub === 'roles' ? <SampleRolesPage /> : null}
        {shell.settingsSub === 'limits' ? <SampleLimitsCard /> : null}
      </div>
    </>
  );
}

/**
 * The "Settings" tab. With the daemon (`api` mode) it shows and edits its accounts, Executors,
 * roles and limits (P9 of docs/32); with no daemon (`sample` mode) it keeps the mockup's example
 * pages, unchanged.
 */
export function SettingsPane() {
  const client = useApiClient();
  return client === undefined ? <SampleSettings /> : <LiveSettings client={client} />;
}
