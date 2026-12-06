// SPDX-License-Identifier: MPL-2.0
import {
  accountBody,
  accountFormStart,
  accountProblem,
  accountProvider,
  addedNoticeText,
  addLoginModeOf,
  asksProvider,
  modelsAfterLoginOf,
  noticeTermsText,
  opensModelsAfterLogin,
  quotaShowOf,
  windowCell,
  type AccountForm,
  type QuotaShowMode,
} from '@otheater/client';
import type { AddProfileBody, ApiProfile, StartProfileLoginResult } from '@otheater/protocol';
import { useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { useDaemonStores } from '../../api-context.js';
import { Card } from '../../components/Card.js';
import { Badge } from '../../components/ui.js';
import { useTuiTranslate } from '../../tui-translate.js';
import { Row } from './sample-pages.js';
import {
  drainProfile,
  lastEventId,
  useLoginEnd,
  type LoginEnd,
  type PageTools,
} from './actions.js';
import { LoginPanel } from './login-panel.js';
import { ModelsPanel, useModelsFlow } from './models-panel.js';
import type { SettingsData } from './use-settings.js';

interface LoginRun {
  readonly info: StartProfileLoginResult;
  /** The id of the last event when it started: the end of this login is the first one after it. */
  readonly since: number;
  /** The account was added just before this login (the list of models opens in every mode). */
  readonly added: boolean;
}

function ProfileCard(props: {
  readonly profile: ApiProfile;
  readonly tools: PageTools;
  readonly onLogin: (profileId: string) => void;
  /** The button Models: `undefined` when the daemon has no routes of the assistant. */
  readonly onModels: ((profileId: string) => void) | undefined;
  /** `ui.quota.show`: whether the windows say what is left or what was used (N443). */
  readonly show: QuotaShowMode;
}) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const { profile: record, hasSecret, quota } = props.profile;
  const { tools, show } = props;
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
            {windowCell(quota, '5h', show)} · {windowCell(quota, '7d', show)}{' '}
            <small className="faint" title={tui(`settings.sections.subscriptionsQuota.${show}`)}>
              {t(`quotaShown.${show}`)}
            </small>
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
            {windowCell(quota, '5h', show)} · {windowCell(quota, '7d', show)}{' '}
            <small className="faint" title={tui(`settings.sections.subscriptionsQuota.${show}`)}>
              {t(`quotaShown.${show}`)}
            </small>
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
          {props.onModels === undefined ? null : (
            <button
              className="btn sm"
              disabled={tools.busy}
              onClick={() => {
                props.onModels?.(id);
              }}
            >
              {t('settings.subscriptions.models')}
            </button>
          )}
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

/**
 * The form that adds an account: the pure form of the client, with the fields of the mockup's `.form`.
 * The Subscriptions page and the Accounts step of the setup assistant (N444) both draw it.
 */
export function AddAccount(props: {
  readonly initial: AccountForm;
  readonly tools: PageTools;
  readonly config: SettingsData['config'];
  readonly onClose: () => void;
  /** Starts the login of the account just added. */
  readonly onLogin: (profileId: string) => void;
  /** The account just added is logged in already: its list of models opens at once. */
  readonly onLoggedIn: (profileId: string) => void;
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
      } else if (result.profile.kind === 'token_plan' && result.login === 'logged_in') {
        // Logged in already: the list of models opens at once (N324, part B2).
        props.onLoggedIn(result.profile.id);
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
 * The state of the form that adds an account: `open` asks which clients are ready on the machine and
 * starts the form with the first (a note says so when none is). The Subscriptions page and the Accounts
 * step of the setup assistant (N444) both use it.
 */
export function useAccountForm(tools: PageTools): {
  readonly form: AccountForm | undefined;
  readonly open: () => void;
  readonly close: () => void;
} {
  const { t } = useTranslation();
  const [form, setForm] = useState<AccountForm | undefined>(undefined);
  const open = () => {
    void tools.act(async () => {
      const clients = await tools.api.clients();
      const next = accountFormStart(clients.filter((c) => c.installed).map((c) => c.client));
      if (next === undefined) tools.say(t('settings.subscriptions.noClient'), 'warn');
      else setForm(next);
    });
  };
  return {
    form,
    open,
    close: () => {
      setForm(undefined);
    },
  };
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
  const accountForm = useAccountForm(tools);
  const form = accountForm.form;
  const [login, setLogin] = useState<LoginRun | undefined>(undefined);
  const ended = useLoginEnd(login?.info.profileId, login?.since);
  const models = useModelsFlow(tools, props.data);
  const { config, executors } = props.data;

  // The stream said the login ended: say how, close the panel and, as `ui.settingsTab.modelsAfterLogin`
  // says, open the list of models. An effect, so the render stays pure.
  const onLoginEnded = useEffectEvent((end: LoginEnd, run: LoginRun) => {
    const profileId = run.info.profileId;
    tools.say(
      end.worked
        ? tui('settings.login.completed', { profile: profileId })
        : tui('settings.login.failed', {
            profile: profileId,
            reason: tui(`settings.login.reason.${end.reason}`),
          }),
      end.worked ? 'ok' : end.reason === 'cancelled' ? 'warn' : 'err',
    );
    setLogin(undefined);
    if (
      models.available &&
      opensModelsAfterLogin({
        mode: modelsAfterLoginOf(config.config),
        profileId,
        added: run.added,
        worked: end.worked,
        executors,
      })
    ) {
      models.openAfterLogin(profileId, end.worked);
    }
  });
  useEffect(() => {
    if (ended !== undefined && login !== undefined) onLoginEnded(ended, login);
  }, [ended, login]);

  const startLogin = (profileId: string, added = false) => {
    void tools.act(async () => {
      const since = lastEventId(stores);
      const info = await tools.api.startLogin(profileId);
      setLogin({ info, since, added });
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
      {models.pick === undefined ? null : (
        <ModelsPanel
          pick={models.pick}
          busy={tools.busy}
          onToggle={models.toggle}
          onEffort={models.toggleEffort}
          onSave={models.save}
          onSkip={models.skip}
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
            show={quotaShowOf(config.config)}
            onModels={
              models.available
                ? (profileId) => {
                    void models.open(profileId, { asked: true });
                  }
                : undefined
            }
          />
        ))}
        {form === undefined ? (
          <button className="addcard" disabled={tools.busy} onClick={accountForm.open}>
            {t('settings.subscriptions.add')}
            <br />
            <small className="faint">{t('settings.subscriptions.addHint')}</small>
          </button>
        ) : (
          <AddAccount
            initial={form}
            tools={tools}
            config={props.data.config}
            onClose={accountForm.close}
            onLogin={(profileId) => {
              startLogin(profileId, true);
            }}
            onLoggedIn={(profileId) => {
              if (models.available) void models.open(profileId);
            }}
          />
        )}
      </div>
    </>
  );
}
