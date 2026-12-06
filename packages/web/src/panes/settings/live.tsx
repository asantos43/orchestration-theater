// SPDX-License-Identifier: MPL-2.0
import {
  ApiRequestError,
  flatten,
  limitsDraftEdit,
  mergeEdits,
  rolesDraftEdits,
  type RolesDraft,
} from '@otheater/client';
import type { ConfigEditBody } from '@otheater/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { Card } from '../../components/Card.js';
import { useShell } from '../../context.js';
import { useSidebarScenarios } from '../../scenario-items.js';
import { useTuiTranslate } from '../../tui-translate.js';
import { PaneState } from '../shared/pane-state.js';
import { failureText, type PageTools, type Tone } from './actions.js';
import { LiveExecutors } from './executors.js';
import { SettingsHeader } from './header.js';
import { LiveLimits } from './limits.js';
import { LiveRoles, type RolesEditorEnv } from './roles.js';
import { accountsOfProfiles, rolesConfigOf } from './roles-config.js';
import { LiveSubscriptions } from './subscriptions.js';
import { limitsOf, useSettingsApi, useSettingsData, type SettingsData } from './use-settings.js';
import { Row } from './sample-pages.js';
import type { ApiClient } from '@otheater/client';

interface Message {
  readonly text: string;
  readonly tone: Tone;
}

/** The override of one scenario, as `path = value` lines (read only: the TUI shows it the same way). */
function ScenarioOverride(props: { readonly overrides: Readonly<Record<string, unknown>> }) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const rows = flatten(props.overrides);
  return (
    <Card id="settings.override" title={t('settings.override.title')}>
      {rows.length === 0 ? (
        <p className="pane-state">{tui('settings.empty.overrides')}</p>
      ) : (
        rows.map(([path, value]) => (
          <Row key={path} label={path}>
            <span className="mono">{value}</span>
          </Row>
        ))
      )}
      <p className="faint">{tui('settings.result.readOnly')}</p>
    </Card>
  );
}

/** What the Roles page needs to edit the lists: the Executors, the accounts it offers and the keys of `web.roles`. */
function rolesEditorOf(data: SettingsData, tools: PageTools): RolesEditorEnv {
  const config = rolesConfigOf(data.config.config);
  return {
    tools,
    executors: data.executors,
    accounts: accountsOfProfiles(data.profiles, config.addAccounts),
    config,
  };
}

/**
 * The Settings tab over the daemon: the four pages, the scope (global, or the read-only override of
 * one scenario) and the Save button, which writes what the Roles and Limits pages changed in one
 * configuration edit that the daemon validates. [proposta] Nothing is written when a field is wrong.
 */
export function LiveSettings(props: { readonly client: ApiClient }) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const shell = useShell();
  const api = useSettingsApi(props.client);
  const { state, reload } = useSettingsData(api);
  const scenarios = useSidebarScenarios();
  const [scope, setScope] = useState('global');
  const [rolesDraft, setRolesDraft] = useState<RolesDraft>({});
  const [limitsDraft, setLimitsDraft] = useState<Readonly<Record<string, string>>>({});
  const [invalid, setInvalid] = useState<readonly string[]>([]);
  const [message, setMessage] = useState<Message | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [overrides, setOverrides] = useState<Readonly<Record<string, unknown>> | undefined>(
    undefined,
  );
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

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
  const tools: PageTools = { api, client: props.client, say, act, busy, reload };

  // The override of a scenario is read when it is chosen.
  useEffect(() => {
    if (scope === 'global') {
      setOverrides(undefined);
      return;
    }
    let current = true;
    api.scenarioOverride(scope).then(
      (value) => {
        if (current) setOverrides(value);
      },
      (failure: unknown) => {
        if (current) say(failureText(failure, tui), 'err');
      },
    );
    return () => {
      current = false;
    };
  }, [api, scope, say, tui]);

  const dirty = Object.keys(rolesDraft).length > 0 || Object.keys(limitsDraft).length > 0;

  const save = (data: {
    roles: Parameters<typeof rolesDraftEdits>[0];
    limits: Readonly<Record<string, unknown>>;
  }) => {
    const limits = limitsDraftEdit(data.limits, limitsDraft);
    if (limits.invalid.length > 0) {
      setInvalid(limits.invalid);
      say(t('settings.saveInvalid', { keys: limits.invalid.join(', ') }), 'err');
      shell.setSettingsSub('limits');
      return;
    }
    setInvalid([]);
    const edit: ConfigEditBody | undefined = mergeEdits([
      ...rolesDraftEdits(data.roles, rolesDraft),
      ...(limits.edit === undefined ? [] : [limits.edit]),
    ]);
    if (edit === undefined) {
      setRolesDraft({});
      setLimitsDraft({});
      say(t('settings.saveNothing'), 'warn');
      return;
    }
    void act(async () => {
      try {
        const result = await api.putConfig(edit);
        const keys = [...result.hot, ...result.restart].join(', ');
        say(
          result.restart.length > 0
            ? tui('settings.result.restart', { keys })
            : tui('settings.result.hot', { keys }),
          'ok',
        );
        setRolesDraft({});
        setLimitsDraft({});
        reload();
      } catch (failure) {
        if (failure instanceof ApiRequestError && failure.code === 'invalid_input') {
          say(tui('settings.result.invalid', { message: failure.message }), 'err');
          return;
        }
        throw failure;
      }
    });
  };

  const global = scope === 'global';
  const scopeSelect = (
    <select
      title={t('settings.scope.title')}
      value={scope}
      onChange={(event) => {
        setScope(event.target.value);
      }}
    >
      <option value="global">{t('settings.scope.global')}</option>
      {scenarios.items.map((item) => (
        <option key={item.id} value={item.id}>
          {t('settings.scope.override', { name: item.name })}
        </option>
      ))}
    </select>
  );

  return (
    <PaneState state={state} onRetry={reload}>
      {(data) => (
        <>
          <SettingsHeader
            scope={scopeSelect}
            save={
              <button
                className="btn pri sm"
                disabled={busy || !global || !dirty}
                onClick={() => {
                  save({ roles: data.roles, limits: limitsOf(data.config) });
                }}
              >
                {t('settings.save')}
              </button>
            }
          />
          {message === undefined ? null : (
            <p className={`note ${message.tone}`} role="status">
              {message.text}
            </p>
          )}
          <div className="sub-pane on" data-subpane={shell.settingsSub}>
            {!global ? (
              overrides === undefined ? null : (
                <ScenarioOverride overrides={overrides} />
              )
            ) : (
              <>
                {shell.settingsSub === 'subscriptions' ? (
                  <LiveSubscriptions data={data} tools={tools} />
                ) : null}
                {shell.settingsSub === 'executors' ? (
                  <LiveExecutors executors={data.executors} tools={tools} />
                ) : null}
                {shell.settingsSub === 'roles' ? (
                  <LiveRoles
                    roles={data.roles}
                    draft={rolesDraft}
                    onDraft={setRolesDraft}
                    editor={rolesEditorOf(data, tools)}
                  />
                ) : null}
                {shell.settingsSub === 'limits' ? (
                  <LiveLimits
                    limits={limitsOf(data.config)}
                    draft={limitsDraft}
                    invalid={invalid}
                    onDraft={(next) => {
                      setLimitsDraft(next);
                      setInvalid([]);
                    }}
                  />
                ) : null}
              </>
            )}
          </div>
        </>
      )}
    </PaneState>
  );
}
