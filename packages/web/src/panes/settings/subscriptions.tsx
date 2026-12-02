// SPDX-License-Identifier: MPL-2.0
import {
  accountBody,
  accountFormStart,
  accountProblem,
  accountProvider,
  addedNoticeText,
  addLoginModeOf,
  asksProvider,
  noticeTermsText,
  windowCell,
  type AccountForm,
} from '@otheater/client';
import type { AddProfileBody, ApiProfile, StartProfileLoginResult } from '@otheater/protocol';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { useDaemonStores } from '../../api-context.js';
import { Card } from '../../components/Card.js';
import { Badge } from '../../components/ui.js';
import { useTuiTranslate } from '../../tui-translate.js';
import { Row } from './sample-pages.js';
import { drainProfile, lastEventId, useLoginEnd, type PageTools } from './actions.js';
import { LoginPanel } from './login-panel.js';
import type { SettingsData } from './use-settings.js';

interface LoginRun {
  readonly info: StartProfileLoginResult;
  /** The id of the last event when it started: the end of this login is the first one after it. */
  readonly since: number;
}

function ProfileCard(props: {
  readonly profile: ApiProfile;
  readonly tools: PageTools;
  readonly onLogin: (profileId: string) => void;
}) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const { profile: record, hasSecret, quota } = props.profile;
  const { tools } = props;
  const [confirming, setConfirming] = useState(false);
  const plan = record.kind === 'token_plan';
  const draining = record.state === 'draining';
  const id = record.id;

  const drain = () => {
    void tools.act(async () => {
      const result = await drainProfile(tools.client, id);
      tools.say(
        t('settings.subscriptions.drained', { profile: id, sessions: result.sessions }),
        'ok',
      );
      tools.reload();
    });
  };
  const remove = () => {
    setConfirming(false);
    void tools.act(async () => {
      await tools.api.removeProfile(id);
      tools.say(tui('settings.result.removed', { profile: id }), 'ok');
      tools.reload();
    });
  };

  return (
    <Card
      id={`settings.profile.${id}`}
      title={id}
      aside={
        draining ? (
          <Badge tone="warn">{tui('settings.profile.draining')}</Badge>
        ) : plan ? (
          <Badge tone="ok">{t('settings.subscriptions.active')}</Badge>
        ) : (
          <Badge tone="info">{t('settings.subscriptions.api')}</Badge>
        )
      }
    >
      <Row label={t('settings.subscriptions.client')}>
        {t(`clients.${record.client}`, { defaultValue: record.client })}
      </Row>
      {plan ? (
        <>
          <Row label={t('settings.subscriptions.kind')}>{tui('accountForm.kind.token_plan')}</Row>
          <Row label={t('settings.subscriptions.directory')}>
            <span className="mono faint">{record.dir}</span>
          </Row>
          <Row label={t('settings.subscriptions.windows')}>
            {windowCell(quota, '5h')} · {windowCell(quota, '7d')}
          </Row>
        </>
      ) : (
        <>
          <Row label={t('settings.subscriptions.provider')}>{record.provider}</Row>
          <Row label={t('settings.subscriptions.key')}>
            <span className="mono faint">
              {hasSecret ? t('settings.subscriptions.keyStored') : tui('settings.profile.noSecret')}
            </span>
          </Row>
          <Row label={t('settings.subscriptions.windows')}>
            {windowCell(quota, '5h')} · {windowCell(quota, '7d')}
          </Row>
        </>
      )}
      {confirming ? (
        <div className="note warn" role="alert">
          <span>{tui('settings.prompt.confirmRemove', { profile: id })}</span>
          <span className="sp"></span>
          <button className="btn sm danger" onClick={remove}>
            {t('work.yes')}
          </button>
          <button
            className="btn sm"
            onClick={() => {
              setConfirming(false);
            }}
          >
            {t('work.cancel')}
          </button>
        </div>
      ) : (
        <div className="act">
          {plan ? (
            <button
              className="btn sm"
              disabled={tools.busy}
              onClick={() => {
                props.onLogin(id);
              }}
            >
              {t('settings.subscriptions.relogin')}
            </button>
          ) : null}
          {draining ? null : (
            <button className="btn sm" disabled={tools.busy} onClick={drain}>
              {t('settings.subscriptions.drain')}
            </button>
          )}
          <button
            className="btn sm danger"
            disabled={tools.busy}
            onClick={() => {
              setConfirming(true);
            }}
          >
            {t('settings.subscriptions.remove')}
          </button>
        </div>
      )}
    </Card>
  );
}

/** The form that adds an account: the pure form of the client, with the fields of the mockup's `.form`. */
function AddAccount(props: {
  readonly initial: AccountForm;
  readonly tools: PageTools;
  readonly config: SettingsData['config'];
  readonly onClose: () => void;
  readonly onLogin: (profileId: string) => void;
}) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const { tools } = props;
  const [form, setForm] = useState(props.initial);
  const [pending, setPending] = useState<{ body: AddProfileBody; question: string } | undefined>(
    undefined,
  );
  const edit = (patch: Partial<AccountForm>) => {
    setForm({ ...form, ...patch, problem: undefined });
  };

  const send = (body: AddProfileBody) => {
    void tools.act(async () => {
      const result = await tools.api.addProfile(body);
      if (result.status === 'needs_notice') {
        setPending({
          body,
          question: tui('settings.prompt.confirmNotice', {
            provider: result.notice.provider,
            existing: result.notice.existing.join(', '),
            terms: noticeTermsText(tui, result.notice.termsUrl, false),
          }),
        });
        return;
      }
      setPending(undefined);
      const added = tui('settings.result.added', { profile: result.profile.id });
      const notice = addedNoticeText(tui, result.notice);
      tools.say(
        notice === undefined ? added : `${added} ${notice}`,
        notice === undefined ? 'ok' : 'warn',
      );
      tools.reload();
      props.onClose();
      // `profiles.add.login`: a subscription with no login yet is offered it at once, unless `off`.
      if (
        result.profile.kind === 'token_plan' &&
        result.login !== 'logged_in' &&
        addLoginModeOf(props.config.config) !== 'off'
      ) {
        props.onLogin(result.profile.id);
      }
    });
  };
  const submit = () => {
    const body = accountBody(form);
    if (body === undefined) {
      setForm({
        ...form,
        field: accountProblem(form) ?? form.field,
        problem: accountProblem(form),
      });
      return;
    }
    send(body);
  };
  const wrong = (field: AccountForm['field']) => form.problem === field;

  return (
    <Card id="settings.addAccount" title={tui('accountForm.title')}>
      <div className="form">
        <label>
          {tui('accountForm.field.client')}
          <select
            value={form.client}
            aria-invalid={wrong('client')}
            onChange={(event) => {
              edit({ client: event.target.value });
            }}
          >
            {form.clients.map((client) => (
              <option key={client} value={client}>
                {t(`clients.${client}`, { defaultValue: client })}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tui('accountForm.field.name')}
          <input
            type="text"
            value={form.name}
            aria-invalid={wrong('name')}
            onChange={(event) => {
              edit({ name: event.target.value.trim(), nameDefault: false });
            }}
          />
          {wrong('name') ? <small className="err">{tui('accountForm.problem.name')}</small> : null}
        </label>
        <label>
          {tui('accountForm.field.kind')}
          <select
            value={form.kind}
            onChange={(event) => {
              edit({ kind: event.target.value === 'api' ? 'api' : 'token_plan' });
            }}
          >
            <option value="token_plan">{tui('accountForm.kind.token_plan')}</option>
            <option value="api">{tui('accountForm.kind.api')}</option>
          </select>
        </label>
        {asksProvider(form.client) ? (
          <label>
            {tui('accountForm.field.provider')}
            <input
              type="text"
              value={form.provider}
              aria-invalid={wrong('provider')}
              onChange={(event) => {
                edit({ provider: event.target.value.trim() });
              }}
            />
            {wrong('provider') ? (
              <small className="err">{tui('accountForm.problem.provider')}</small>
            ) : null}
          </label>
        ) : (
          <small className="faint">
            {tui('accountForm.providerOwn', { provider: accountProvider(form) })}
          </small>
        )}
        {form.kind === 'api' ? (
          <label>
            {tui('accountForm.field.apiKey')}
            <input
              type="password"
              autoComplete="off"
              value={form.apiKey}
              aria-invalid={wrong('apiKey')}
              onChange={(event) => {
                edit({ apiKey: event.target.value });
              }}
            />
            {wrong('apiKey') ? (
              <small className="err">{tui('accountForm.problem.apiKey')}</small>
            ) : null}
          </label>
        ) : null}
      </div>
      {pending === undefined ? null : (
        <div className="note warn" role="alert">
          <span>{pending.question}</span>
          <span className="sp"></span>
          <button
            className="btn pri sm"
            disabled={tools.busy}
            onClick={() => {
              send({ ...pending.body, acceptNotice: true });
            }}
          >
            {t('settings.subscriptions.addAnyway')}
          </button>
        </div>
      )}
      <div className="actions end">
        <button className="btn sm" onClick={props.onClose}>
          {t('work.cancel')}
        </button>
        <button className="btn pri sm" disabled={tools.busy} onClick={submit}>
          {t('settings.subscriptions.addSubmit')}
        </button>
      </div>
    </Card>
  );
}

/**
 * The Subscriptions page over the daemon: one card per account (drain, remove with a question,
 * sign in again), the form that adds one, and the sign-in panel while a login runs. [proposta] The
 * mockup's ceiling, "on exceed" and "swap key" controls have no route behind them, so the cards
 * leave them out.
 */
export function LiveSubscriptions(props: {
  readonly data: SettingsData;
  readonly tools: PageTools;
}) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const stores = useDaemonStores();
  const { tools } = props;
  const [form, setForm] = useState<AccountForm | undefined>(undefined);
  const [login, setLogin] = useState<LoginRun | undefined>(undefined);
  const ended = useLoginEnd(login?.info.profileId, login?.since);
  const [shown, setShown] = useState<string | undefined>(undefined);
  if (
    ended !== undefined &&
    login !== undefined &&
    shown !== `${login.info.profileId}:${String(login.since)}`
  ) {
    // The stream said the login ended: say how, and close the panel (once for this login).
    setShown(`${login.info.profileId}:${String(login.since)}`);
    tools.say(
      ended.worked
        ? tui('settings.login.completed', { profile: login.info.profileId })
        : tui('settings.login.failed', {
            profile: login.info.profileId,
            reason: tui(`settings.login.reason.${ended.reason}`),
          }),
      ended.worked ? 'ok' : ended.reason === 'cancelled' ? 'warn' : 'err',
    );
    setLogin(undefined);
  }

  const startLogin = (profileId: string) => {
    void tools.act(async () => {
      const since = lastEventId(stores);
      const info = await tools.api.startLogin(profileId);
      setLogin({ info, since });
    });
  };
  const openForm = () => {
    void tools.act(async () => {
      const clients = await tools.api.clients();
      const next = accountFormStart(clients.filter((c) => c.installed).map((c) => c.client));
      if (next === undefined) tools.say(t('settings.subscriptions.noClient'), 'warn');
      else setForm(next);
    });
  };

  const profiles = props.data.profiles.filter((p) => p.profile.state !== 'removed');
  return (
    <>
      {login === undefined ? null : (
        <LoginPanel
          info={login.info}
          tools={tools}
          onClose={() => {
            setLogin(undefined);
          }}
        />
      )}
      {profiles.length === 0 && form === undefined ? (
        <p className="pane-state">{t('settings.subscriptions.empty')}</p>
      ) : null}
      <div className="prof">
        {profiles.map((profile) => (
          <ProfileCard
            key={profile.profile.id}
            profile={profile}
            tools={tools}
            onLogin={startLogin}
          />
        ))}
        {form === undefined ? (
          <button className="addcard" disabled={tools.busy} onClick={openForm}>
            {t('settings.subscriptions.add')}
            <br />
            <small className="faint">{t('settings.subscriptions.addHint')}</small>
          </button>
        ) : (
          <AddAccount
            initial={form}
            tools={tools}
            config={props.data.config}
            onClose={() => {
              setForm(undefined);
            }}
            onLogin={startLogin}
          />
        )}
      </div>
    </>
  );
}
