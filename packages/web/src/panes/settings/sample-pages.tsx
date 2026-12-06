// SPDX-License-Identifier: MPL-2.0
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/Card.js';
import { Badge } from '../../components/ui.js';
import { roleName } from '../../role-name.js';
import {
  SAMPLE_DIRECTORY,
  SAMPLE_EXECUTORS,
  SAMPLE_LIMITS,
  SAMPLE_ROLE_ORDERS,
  type SampleRoleOrder,
} from '../../sample.js';

/** The directory of the second Claude Code account in the mockup's example data. */
const SAMPLE_PERSONAL_DIRECTORY = 'profiles/claude-code/pessoal';

export function Row(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="row">
      <span className="muted">{props.label}</span>
      <span>{props.children}</span>
    </div>
  );
}

export function SampleSubscriptionCards() {
  const { t } = useTranslation();
  const act = (key: string) => <button className="btn sm">{t(key)}</button>;
  const remove = <button className="btn sm danger">{t('settings.subscriptions.remove')}</button>;
  const plan = (id: 'claude' | 'personal') => (
    <Card
      id={`settings.profile.${id}`}
      title={id === 'claude' ? 'claude-code/empresa' : 'claude-code/pessoal'}
      aside={
        id === 'claude' ? (
          <Badge tone="ok">{t('settings.subscriptions.active')}</Badge>
        ) : (
          <Badge tone="warn">{t('sample.settings.subscriptions.personal.badge')}</Badge>
        )
      }
    >
      <Row label={t('settings.subscriptions.client')}>{t('clients.claude')}</Row>
      <Row label={t('settings.subscriptions.kind')}>
        {t(`sample.settings.subscriptions.${id}.kind`)}
      </Row>
      <Row label={t('settings.subscriptions.directory')}>
        <span className="mono faint">
          {id === 'claude' ? SAMPLE_DIRECTORY : SAMPLE_PERSONAL_DIRECTORY}
        </span>
      </Row>
      <Row label={t('settings.subscriptions.windows')}>
        {id === 'claude' ? '62% · 31%' : '91% · 58%'}
      </Row>
      <div className="act">
        {act('settings.subscriptions.relogin')}
        {act('settings.subscriptions.drain')}
        {remove}
      </div>
    </Card>
  );
  return (
    <div className="prof">
      {plan('claude')}
      {plan('personal')}
      <Card
        id="settings.profile.codex"
        title="codex/conta-1"
        aside={<Badge tone="ok">{t('settings.subscriptions.active')}</Badge>}
      >
        <Row label={t('settings.subscriptions.client')}>{t('clients.codex')}</Row>
        <Row label={t('settings.subscriptions.kind')}>
          {t('sample.settings.subscriptions.codex.kind')}
        </Row>
        <Row label={t('sample.settings.subscriptions.codex.credential')}>
          <span className="mono faint">{t('sample.settings.subscriptions.codex.file')}</span>
        </Row>
        <Row label={t('sample.settings.subscriptions.codex.windows')}>34% · 22%</Row>
        <div className="act">
          {act('settings.subscriptions.relogin')}
          {act('settings.subscriptions.drain')}
          {remove}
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
        <Row label={t('sample.settings.subscriptions.minimax.spent')}>
          {t('sample.settings.subscriptions.minimax.spentValue')}
        </Row>
        <Row label={t('sample.settings.subscriptions.minimax.notice')}>
          {t('sample.settings.subscriptions.minimax.noticeValue')}
        </Row>
        <Row label={t('settings.subscriptions.onExceed')}>
          <select defaultValue="next">
            <option value="next">{t('settings.subscriptions.exceed.next')}</option>
            <option value="wait">{t('settings.subscriptions.exceed.wait')}</option>
            <option value="ask">{t('settings.subscriptions.exceed.ask')}</option>
          </select>
        </Row>
        <Row label={t('sample.settings.subscriptions.minimax.running')}>
          <select defaultValue="handoff">
            <option value="handoff">{t('sample.settings.subscriptions.minimax.handoff')}</option>
            <option value="finish">{t('sample.settings.subscriptions.minimax.finish')}</option>
            <option value="ask">{t('sample.settings.subscriptions.minimax.askStop')}</option>
          </select>
        </Row>
        <div className="act">
          <button className="btn sm">{t('settings.subscriptions.swapKey')}</button>
          {remove}
        </div>
      </Card>
      <Card
        id="settings.profile.local"
        title="opencode/local"
        aside={<Badge>{t('sample.settings.subscriptions.local.badge')}</Badge>}
      >
        <Row label={t('settings.subscriptions.client')}>{t('clients.opencode')}</Row>
        <Row label={t('sample.settings.subscriptions.local.server')}>
          <span className="mono faint">{t('sample.settings.subscriptions.local.serverValue')}</span>
        </Row>
        <Row label={t('sample.settings.subscriptions.local.model')}>
          {t('sample.settings.subscriptions.local.modelValue')}
        </Row>
        <Row label={t('sample.settings.subscriptions.local.slots')}>2</Row>
        <div className="act">
          {act('sample.settings.subscriptions.local.test')}
          {remove}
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

export function SampleExecutorsCard() {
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

function SampleRoleCard(props: { readonly order: SampleRoleOrder }) {
  const { t } = useTranslation();
  const [onLimit, setOnLimit] = useState(props.order.onLimit);
  return (
    <Card id={`settings.role.${props.order.role}`} title={roleName(t, props.order.role)}>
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

export function SampleLimitsCard() {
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

/** The roles page of the mockup, over the example data (the `sample` data mode). */
export function SampleRolesPage() {
  return (
    <div className="roles">
      {SAMPLE_ROLE_ORDERS.map((order) => (
        <SampleRoleCard key={order.role} order={order} />
      ))}
    </div>
  );
}
