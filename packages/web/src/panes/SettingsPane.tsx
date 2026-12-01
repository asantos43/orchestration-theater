// SPDX-License-Identifier: MPL-2.0
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../components/Card.js';
import { Badge } from '../components/ui.js';
import { useShell } from '../context.js';
import { SETTINGS_SUBS } from '../defaults.js';
import {
  SAMPLE_DIRECTORY,
  SAMPLE_EXECUTORS,
  SAMPLE_LIMITS,
  SAMPLE_ROLE_ORDERS,
  type SampleRoleOrder,
} from '../sample.js';

function Row(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="row">
      <span className="muted">{props.label}</span>
      <span>{props.children}</span>
    </div>
  );
}

function SubscriptionCards() {
  const { t } = useTranslation();
  const act = (key: string) => <button className="btn sm">{t(key)}</button>;
  return (
    <div className="prof">
      <Card
        id="settings.profile.claude"
        title="claude-code/empresa"
        aside={<Badge tone="ok">{t('settings.subscriptions.active')}</Badge>}
      >
        <Row label={t('settings.subscriptions.client')}>{t('clients.claude')}</Row>
        <Row label={t('settings.subscriptions.kind')}>
          {t('sample.settings.subscriptions.claude.kind')}
        </Row>
        <Row label={t('settings.subscriptions.directory')}>
          <span className="mono faint">{SAMPLE_DIRECTORY}</span>
        </Row>
        <Row label={t('settings.subscriptions.windows')}>62% · 31%</Row>
        <div className="act">
          {act('settings.subscriptions.relogin')}
          {act('settings.subscriptions.drain')}
          <button className="btn sm danger">{t('settings.subscriptions.remove')}</button>
        </div>
      </Card>
      <Card
        id="settings.profile.minimax"
        title="opencode/minimax-api"
        aside={<Badge tone="info">{t('settings.subscriptions.api')}</Badge>}
      >
        <Row label={t('settings.subscriptions.client')}>{t('clients.opencode')}</Row>
        <Row label={t('settings.subscriptions.provider')}>MiniMax</Row>
        <Row label={t('settings.subscriptions.key')}>
          <span className="mono faint">{t('sample.settings.subscriptions.minimax.key')}</span>
        </Row>
        <Row label={t('settings.subscriptions.ceilings')}>
          {t('sample.settings.subscriptions.minimax.ceilings')}
        </Row>
        <Row label={t('settings.subscriptions.onExceed')}>
          <select defaultValue="next">
            <option value="next">{t('settings.subscriptions.exceed.next')}</option>
            <option value="wait">{t('settings.subscriptions.exceed.wait')}</option>
            <option value="ask">{t('settings.subscriptions.exceed.ask')}</option>
          </select>
        </Row>
        <div className="act">
          <button className="btn sm">{t('settings.subscriptions.swapKey')}</button>
          <button className="btn sm danger">{t('settings.subscriptions.remove')}</button>
        </div>
      </Card>
      <button className="addcard">
        {t('settings.subscriptions.add')}
        <br />
        <small className="faint">{t('settings.subscriptions.addHint')}</small>
      </button>
    </div>
  );
}

function ExecutorsCard() {
  const { t } = useTranslation();
  return (
    <Card
      id="settings.executors"
      title={t('settings.executors.title')}
      aside={t('settings.executors.aside')}
      bodyClassName="tw"
    >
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
          {SAMPLE_EXECUTORS.map((executor) => (
            <tr key={executor.id}>
              <td>
                <b>{executor.id}</b>
              </td>
              <td>{t(`clients.${executor.client}`)}</td>
              <td className={executor.valid ? undefined : 'faint'}>
                {executor.valid ? executor.profile : t('settings.executors.removed')}
              </td>
              <td>
                {executor.valid ? (
                  <select defaultValue={executor.model}>
                    <option>{executor.model}</option>
                  </select>
                ) : (
                  '—'
                )}
              </td>
              <td>
                {executor.valid ? (
                  <select defaultValue={executor.effort}>
                    <option value={executor.effort}>{t(`efforts.${executor.effort}`)}</option>
                  </select>
                ) : (
                  '—'
                )}
              </td>
              <td>
                <Badge tone={executor.valid ? 'ok' : 'err'}>
                  {executor.valid ? t('settings.executors.valid') : t('settings.executors.invalid')}
                </Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ marginTop: '12px' }}>
        <button className="btn sm">{t('settings.executors.add')}</button>
      </div>
    </Card>
  );
}

function RoleCard(props: { readonly order: SampleRoleOrder }) {
  const { t } = useTranslation();
  const [onLimit, setOnLimit] = useState(props.order.onLimit);
  return (
    <Card
      id={`settings.role.${props.order.role}`}
      title={t(`settings.roles.names.${props.order.role}`)}
    >
      <ul className="ord">
        {props.order.executors.map((executor, index) => (
          <li key={executor.id}>
            <span className="grip">⋮⋮</span>
            <span className="n">{index + 1}</span>
            {executor.id}
            <Badge tone="ok">{t('settings.roles.ok')}</Badge>
          </li>
        ))}
      </ul>
      <div className="seg">
        <button
          className={onLimit === 'next' ? 'on' : undefined}
          onClick={() => {
            setOnLimit('next');
          }}
        >
          {t('settings.roles.next')}
        </button>
        <button
          className={onLimit === 'wait' ? 'on' : undefined}
          onClick={() => {
            setOnLimit('wait');
          }}
        >
          {t('settings.roles.wait')}
        </button>
      </div>
      {props.order.role === 'critic' ? (
        <p className="faint" style={{ fontSize: '11.5px', margin: '8px 0 0' }}>
          {t('settings.roles.waitHint')}
        </p>
      ) : null}
    </Card>
  );
}

function LimitsCard() {
  const { t } = useTranslation();
  return (
    <Card id="settings.limits" title={t('settings.limits.title')}>
      <div className="form">
        {SAMPLE_LIMITS.map((limit) => (
          <label key={limit.id}>
            {t(`settings.limits.${limit.id}.label`)}
            <input type="number" defaultValue={limit.value} />
            <small>{t(`settings.limits.${limit.id}.hint`)}</small>
          </label>
        ))}
      </div>
    </Card>
  );
}

/** The "Settings" tab: the page bar and four example pages. P7 and P9 make them real. */
export function SettingsPane() {
  const { t } = useTranslation();
  const shell = useShell();
  return (
    <>
      <div className="cfg-head">
        <div className="subnav" id="subnav">
          {SETTINGS_SUBS.map((sub) => (
            <button
              key={sub}
              className={shell.settingsSub === sub ? 'on' : undefined}
              data-sub={sub}
              onClick={() => {
                shell.setSettingsSub(sub);
              }}
            >
              {t(`settings.subs.${sub}`)}
            </button>
          ))}
        </div>
        <span className="sp"></span>
        <select title={t('settings.scope.title')}>
          <option>{t('settings.scope.global')}</option>
          <option>{t('settings.scope.override', { name: 'loja-api' })}</option>
          <option>{t('settings.scope.override', { name: 'app-mobile' })}</option>
        </select>
        <button className="btn pri sm">{t('settings.save')}</button>
      </div>

      <div className="sub-pane on" data-subpane={shell.settingsSub}>
        {shell.settingsSub === 'subscriptions' ? <SubscriptionCards /> : null}
        {shell.settingsSub === 'executors' ? <ExecutorsCard /> : null}
        {shell.settingsSub === 'roles' ? (
          <div className="roles">
            {SAMPLE_ROLE_ORDERS.map((order) => (
              <RoleCard key={order.role} order={order} />
            ))}
          </div>
        ) : null}
        {shell.settingsSub === 'limits' ? <LimitsCard /> : null}
      </div>
    </>
  );
}
