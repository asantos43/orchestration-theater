// SPDX-License-Identifier: MPL-2.0
import { modelsAfterLoginOf, opensModelsAfterLogin, type SettingsApi } from '@otheater/client';
import type { ApiClient } from '@otheater/client';
import type { ApiConfig, SetupDetectedProfile, StartProfileLoginResult } from '@otheater/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../api-context.js';
import { errorText } from '../components/chat/texts.js';
import {
  failureText,
  type LoginEnd,
  type PageTools,
  type Tone,
} from '../panes/settings/actions.js';
import { ModelsPanel, useModelsFlow } from '../panes/settings/models-panel.js';
import { AddAccount, useAccountForm } from '../panes/settings/subscriptions.js';
import { useLoad } from '../panes/shared/use-load.js';
import { useTuiTranslate } from '../tui-translate.js';
import '../styles/setup.css';
import type { WizardApi } from './api.js';
import { LoginBox } from './LoginBox.js';
import { accountReady, accountState } from './wizard.js';

/*
 * The Accounts step of the setup assistant (N444, issue #628): the account is added, logged in and its
 * models chosen without leaving the dialog. The pieces are the ones of the Settings tab: the form that
 * adds an account (`AddAccount`), the list of models with the effort of each (`ModelsPanel`, N446) and
 * the rules of the client (`modelsAfterLoginOf`, `opensModelsAfterLogin`, `registerModels`). The login
 * is the assistant's own `LoginBox`, the one the accounts of the list already used. After each change
 * the step reads the detection again, so the new account shows in the list.
 */

export interface AccountsStepProps {
  readonly api: WizardApi;
  readonly profiles: readonly SetupDetectedProfile[];
  readonly logged: ReadonlySet<string>;
  readonly pending: ReadonlyMap<
    string,
    { readonly info: StartProfileLoginResult; readonly since: number }
  >;
  readonly loginNote: string | undefined;
  /** `true` in the `sample` data mode: no stream says a login ended. */
  readonly simulated: boolean;
  readonly onLogin: (profileId: string) => void;
  readonly onLoginEnd: (profileId: string, end: LoginEnd) => void;
  readonly onLoginCancel: (profileId: string) => void;
  /** Reads the detection of the run again (the accounts, as they are in the daemon now). */
  readonly reread: () => Promise<void>;
  /** The person asked for the Settings tab: the wizard closes (the run stays in the daemon). */
  readonly onOpenSettings: () => void;
}

const NO_CONFIG: ApiConfig = { config: {}, redactedPaths: [] };

/** The accounts that are known, one row each, with the login of the one that is running. */
function AccountRows(
  props: AccountsStepProps & { readonly onEnd: AccountsStepProps['onLoginEnd'] },
) {
  const { t } = useTranslation();
  const { api, pending } = props;
  const noPending = new Set<string>(pending.keys());
  return (
    <>
      {props.profiles.length === 0 ? (
        <div className="note warn" role="status">
          <span>{t('setup.accounts.none')}</span>
        </div>
      ) : (
        props.profiles.map((profile) => {
          const state = accountState(profile, props.logged, noPending);
          const login = pending.get(profile.profileId);
          const shown = login === undefined ? state : 'pending';
          const tone = accountReady(shown) ? 'ok' : shown === 'pending' ? 'run' : 'warn';
          return (
            <div className="cli-row" key={profile.profileId}>
              <span>
                <b>{profile.profileId}</b>{' '}
                <span className="faint">{t(`setup.accounts.kind.${profile.kind}`)}</span>
              </span>
              <span className="actions">
                <span className={`badge ${tone}`}>{t(`setup.accounts.state.${shown}`)}</span>
                {profile.kind === 'api' || accountReady(shown) || login !== undefined ? null : (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => {
                      props.onLogin(profile.profileId);
                    }}
                  >
                    {t('setup.accounts.login')}
                  </button>
                )}
              </span>
              {profile.kind === 'api' && shown === 'logged_out' ? (
                <span className="d">{t('setup.accounts.needsKey')}</span>
              ) : null}
              {login === undefined ? null : (
                <div style={{ gridColumn: '1 / -1' }}>
                  <LoginBox
                    info={login.info}
                    api={api.login}
                    since={login.since}
                    simulated={props.simulated}
                    onEnd={(end) => {
                      props.onEnd(profile.profileId, end);
                    }}
                    onCancel={() => {
                      props.onLoginCancel(profile.profileId);
                    }}
                  />
                </div>
              )}
            </div>
          );
        })
      )}
      {props.loginNote === undefined ? null : (
        <div className="note err" role="alert">
          <span>{props.loginNote}</span>
        </div>
      )}
    </>
  );
}

/** What stays secondary: the Settings tab is for later, and opening it closes the assistant. */
function SettingsNote(props: { readonly onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="note" style={{ marginTop: 10 }}>
      <span>{t('setup.accounts.settingsNote')}</span>
      <span className="sp"></span>
      <button type="button" className="btn sm" onClick={props.onOpen}>
        {t('setup.accounts.openSettings')}
      </button>
    </div>
  );
}

/** The step with the form, the login and the list of models: needs the daemon (the Settings API). */
function LiveAccounts(
  props: AccountsStepProps & { readonly settings: SettingsApi; readonly client: ApiClient },
) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const { settings, client, reread } = props;
  const [message, setMessage] = useState<{ text: string; tone: Tone } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // The accounts added by this step: the list of models opens after their login in every mode.
  const added = useRef(new Set<string>());
  const { state: loadedConfig } = useLoad(() => settings.config(), [settings]);
  const config = loadedConfig.status === 'ready' ? loadedConfig.data : NO_CONFIG;

  const say = useCallback((text: string, tone: Tone) => {
    setMessage({ text, tone });
  }, []);
  const act = useCallback(
    async (command: () => Promise<void>) => {
      setBusy(true);
      try {
        await command();
      } catch (failure) {
        if (alive.current) say(failureText(failure, tui), 'err');
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [say, tui],
  );
  /** The detection is read again; a failure to do so is said on the step. */
  const refresh = useCallback(async () => {
    try {
      await reread();
    } catch (failure) {
      if (alive.current)
        say(t('setup.accounts.rereadFailed', { reason: errorText(failure) }), 'warn');
    }
  }, [reread, say, t]);
  const tools: PageTools = {
    api: settings,
    client,
    say,
    act,
    busy,
    reload: () => {
      void refresh();
    },
  };
  const form = useAccountForm(tools);
  const models = useModelsFlow(tools, { config });

  const loginEnded = (profileId: string, end: LoginEnd) => {
    props.onLoginEnd(profileId, end);
    if (!end.worked) return;
    void (async () => {
      await refresh();
      // `undefined` (the Executors could not be read) is the same as before the first read: no list for `empty`.
      const executors = await settings.executors().catch(() => undefined);
      if (!alive.current || !models.available) return;
      if (
        opensModelsAfterLogin({
          mode: modelsAfterLoginOf(config.config),
          profileId,
          added: added.current.has(profileId),
          worked: true,
          executors,
        })
      ) {
        models.openAfterLogin(profileId, true);
      }
    })();
  };

  return (
    <>
      <AccountRows {...props} onEnd={loginEnded} />
      {message === undefined ? null : (
        <p className={`note ${message.tone}`} role="status">
          {message.text}
        </p>
      )}
      {models.pick === undefined ? null : (
        <ModelsPanel
          pick={models.pick}
          busy={busy}
          onToggle={models.toggle}
          onEffort={models.toggleEffort}
          onSave={models.save}
          onSkip={models.skip}
        />
      )}
      {form.form === undefined ? (
        <button type="button" className="btn sm" disabled={busy} onClick={form.open}>
          {t('setup.accounts.add')}
        </button>
      ) : (
        <AddAccount
          initial={form.form}
          tools={tools}
          config={config}
          onClose={form.close}
          onLogin={(profileId) => {
            added.current.add(profileId);
            // The new account is read first, so its row exists when the login box opens in it.
            void refresh().then(() => {
              if (alive.current) props.onLogin(profileId);
            });
          }}
          onLoggedIn={(profileId) => {
            added.current.add(profileId);
            if (models.available) void models.open(profileId);
          }}
        />
      )}
      <SettingsNote onOpen={props.onOpenSettings} />
    </>
  );
}

/** The page of the step Contas. */
export function AccountsStep(props: AccountsStepProps) {
  const { t } = useTranslation();
  const client = useApiClient();
  const settings = props.api.settings;
  return (
    <div>
      <p className="cmp">{t('setup.accounts.intro')}</p>
      {settings === undefined || client === undefined ? (
        <>
          <AccountRows {...props} onEnd={props.onLoginEnd} />
          <SettingsNote onOpen={props.onOpenSettings} />
        </>
      ) : (
        <LiveAccounts {...props} settings={settings} client={client} />
      )}
    </div>
  );
}
