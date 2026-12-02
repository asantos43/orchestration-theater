// SPDX-License-Identifier: MPL-2.0
import {
  actionResultLines,
  missingSecretsOf,
  pluginsApiOf,
  safeText,
  secretCommand,
  secretRows,
  stateOf,
  type ApiClient,
  type PluginsApi,
} from '@otheater/client';
import type { ApiPlugin } from '@otheater/protocol';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { useDaemonStores, useStoreState } from '../../api-context.js';
import { Card } from '../../components/Card.js';
import { Badge } from '../../components/ui.js';
import { useSidebarScenarios } from '../../scenario-items.js';
import { useTuiTranslate } from '../../tui-translate.js';
import { CommandError, LiveSwitch, PaneState } from '../shared/pane-state.js';
import { eventMatcher, useEventSignal } from '../shared/use-events.js';
import { messageOf, useLoad } from '../shared/use-load.js';
import { PanelBlock } from './panel-blocks.js';

const LIST_EVENTS = eventMatcher([
  'plugin.installed',
  'plugin.removed',
  'plugin.enabled',
  'plugin.disabled',
]);

const EFFECT_TONE = {
  read: 'ok',
  local_write: 'warn',
  network: 'warn',
  external_write: 'err',
} as const;

/** The secrets a plugin said were missing in a project, by `plugin\u0000project` (reset when its server starts). */
function useMissingSecrets(): Readonly<Record<string, readonly string[]>> {
  const state = useStoreState(useDaemonStores()?.events);
  return useMemo(() => {
    const missing: Record<string, readonly string[]> = {};
    for (const event of state?.events ?? []) {
      const payload = event.payload as Record<string, unknown>;
      const plugin = typeof payload.plugin === 'string' ? payload.plugin : undefined;
      const project = typeof payload.project === 'string' ? payload.project : undefined;
      if (plugin === undefined) continue;
      const pair = `${plugin}\u0000${project ?? ''}`;
      if (event.type === 'plugin.secret_missing') {
        const found = missingSecretsOf(payload);
        if (found !== undefined) missing[pair] = found.secrets;
      } else if (event.type === 'plugin.server_started') {
        missing[pair] = [];
      }
    }
    return missing;
  }, [state]);
}

interface Line {
  readonly tone: 'ok' | 'warn' | 'error';
  readonly text: string;
}

function PluginCard(props: {
  readonly plugin: ApiPlugin;
  readonly project: string | undefined;
  readonly api: PluginsApi;
  readonly missing: readonly string[];
  readonly onChanged: () => void;
}) {
  const { t, i18n } = useTranslation();
  const tui = useTuiTranslate();
  const { plugin, project, api } = props;
  const language = i18n.language;
  const state = stateOf(plugin, project);
  const [asking, setAsking] = useState<'enable' | 'disable' | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<readonly Line[]>([]);
  const [error, setError] = useState<string | undefined>(undefined);

  const detail = useLoad(
    () => api.detail(plugin.id, language),
    [api, plugin.id, plugin.manifestHash, language],
  );
  const own = useMemo(() => eventMatcher([], [`plugin.${plugin.id}.`]), [plugin.id]);
  const signal = useEventSignal(own);
  const panel = useLoad(
    state === 'active' && project !== undefined
      ? () => api.panel(plugin.id, project, language)
      : undefined,
    [api, plugin.id, project, language, state, signal],
  );

  const run = useCallback(
    async (job: () => Promise<void>) => {
      setBusy(true);
      setError(undefined);
      try {
        await job();
      } catch (failure) {
        setError(tui('plugins.result.failed', { message: messageOf(failure) }));
      } finally {
        setBusy(false);
      }
    },
    [tui],
  );

  const answered = detail.state.status === 'ready' ? detail.state.data : undefined;
  const secrets = secretRows(answered, props.missing);
  const asked = state === 'needs_approval' ? 'plugins.enable.again' : 'plugins.enable.question';
  const label = state === 'active' ? t('plugins.active') : t('plugins.inactive');

  const approve = () => {
    if (project === undefined || answered === undefined) return;
    void run(async () => {
      await api.enable(plugin.id, project, answered.currentManifestHash);
      setAsking(undefined);
      setLines([
        { tone: 'ok', text: tui('plugins.result.enabled', { plugin: plugin.id, project }) },
      ]);
      props.onChanged();
    });
  };
  const turnOff = () => {
    if (project === undefined) return;
    void run(async () => {
      await api.disable(plugin.id, project);
      setAsking(undefined);
      setLines([
        { tone: 'ok', text: tui('plugins.result.disabled', { plugin: plugin.id, project }) },
      ]);
      props.onChanged();
    });
  };
  const act = (action: { readonly label: string; readonly tool: string }) => {
    if (project === undefined) return;
    void run(async () => {
      const result = await api.action(plugin.id, action.tool, project);
      setLines(actionResultLines(action.label, result, tui));
    });
  };

  return (
    <Card
      id={`plugins.${plugin.id}`}
      title={plugin.id}
      aside={
        plugin.problem !== null ? (
          <Badge tone="err">{tui('plugins.state.broken')}</Badge>
        ) : state === 'needs_approval' ? (
          <Badge tone="warn">{tui('plugins.state.needs_approval')}</Badge>
        ) : (
          plugin.version
        )
      }
    >
      <p>
        {plugin.description === null ? null : <>{safeText(plugin.description)} </>}
        <LiveSwitch
          on={state === 'active'}
          label={label}
          disabled={busy || project === undefined || state === 'broken'}
          onChange={(next) => {
            setLines([]);
            setAsking(next ? 'enable' : 'disable');
          }}
        />
      </p>
      {plugin.problem === null ? null : (
        <p className="note err">
          {tui('plugins.detail.problem', { problem: safeText(plugin.problem) })}
        </p>
      )}
      {project === undefined ? <p className="faint">{tui('plugins.scope.none')}</p> : null}

      {asking === 'enable' && answered !== undefined && project !== undefined ? (
        <div className="note warn" role="alert">
          <b>{tui(asked, { plugin: plugin.id, version: answered.version, project })}</b>
          <ul className="panel-blocks">
            {answered.activation.map((line, index) => (
              <li key={index}>{safeText(line)}</li>
            ))}
          </ul>
          <div className="actions end">
            <button
              className="btn sm"
              onClick={() => {
                setAsking(undefined);
              }}
            >
              {t('work.cancel')}
            </button>
            <button className="btn pri sm" disabled={busy} onClick={approve}>
              {t('plugins.approve')}
            </button>
          </div>
        </div>
      ) : null}
      {asking === 'enable' && answered === undefined ? (
        <p className="pane-state">{tui('plugins.detail.loading')}</p>
      ) : null}
      {asking === 'disable' && project !== undefined ? (
        <div className="note warn" role="alert">
          <span>{t('plugins.disableQuestion', { plugin: plugin.id, project })}</span>
          <span className="sp"></span>
          <button
            className="btn sm"
            onClick={() => {
              setAsking(undefined);
            }}
          >
            {t('work.cancel')}
          </button>
          <button className="btn pri sm" disabled={busy} onClick={turnOff}>
            {t('work.yes')}
          </button>
        </div>
      ) : null}

      {answered === undefined ? null : (
        <div className="tools-l">
          {answered.summary.tools.map((tool) => (
            <div key={tool.name}>
              <code>{safeText(tool.name)}</code>
              <span className="faint">{tool.roles.map(safeText).join(', ')}</span>
              <Badge tone={EFFECT_TONE[tool.effects]}>
                {t(`plugins.effect.${tool.effects}`)}
                {tool.requiresProducerApproval ? ` · ${t('plugins.asksProducer')}` : ''}
              </Badge>
            </div>
          ))}
        </div>
      )}
      {detail.state.status === 'error' ? (
        <p className="pane-state err">
          {tui('plugins.detail.failed', { message: detail.state.message })}
        </p>
      ) : null}

      {secrets.length === 0 ? null : (
        <div className="panel-blocks">
          <h4>{tui('plugins.secrets.title')}</h4>
          <div className="kvs">
            {secrets.map((secret) => (
              <SecretLine
                key={secret.name}
                name={secret.name}
                missing={secret.missing}
                missingLabel={tui('plugins.secrets.missing')}
              />
            ))}
          </div>
          <p className="faint">{tui('plugins.secrets.hint')}</p>
          {secrets.map((secret) => (
            <code key={secret.name}>{secretCommand(plugin.id, secret.name, project)}</code>
          ))}
        </div>
      )}

      {state === 'active' ? (
        <PaneState state={panel.state} onRetry={panel.reload}>
          {(data) => (
            <div className="panel-blocks">
              {data.blocks.length === 0 ? (
                <p className="dim">{tui('plugins.panel.noBlocks')}</p>
              ) : null}
              {data.blocks.map((block, index) => (
                <PanelBlock key={index} block={block} busy={busy} onAction={act} />
              ))}
            </div>
          )}
        </PaneState>
      ) : null}
      {lines.map((line, index) => (
        <p
          key={index}
          className={`note ${line.tone === 'error' ? 'err' : line.tone}`}
          role="status"
        >
          {line.text}
        </p>
      ))}
      <CommandError message={error} />
    </Card>
  );
}

function SecretLine(props: {
  readonly name: string;
  readonly missing: boolean;
  readonly missingLabel: string;
}) {
  return (
    <>
      <span className="mono">{props.name}</span>
      <span>{props.missing ? <Badge tone="warn">{props.missingLabel}</Badge> : null}</span>
    </>
  );
}

/**
 * The Plugins tab over the daemon: the installed plugins, a switch per plugin for the project
 * picked in the bar (turning one on shows what it asks for and waits for the approval, as the TUI
 * and `ot plugin enable` do), the secrets it lacks with the command that sets them, and the panel
 * its manifest declares, drawn from data. [proposta] Install and remove stay in the terminal (no
 * route does them), and the project is picked here because the web has no selected scenario yet.
 */
export function LivePlugins(props: { readonly client: ApiClient }) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const api = useMemo(() => pluginsApiOf(props.client), [props.client]);
  const signal = useEventSignal(LIST_EVENTS);
  const { state, reload } = useLoad(() => api.list(), [api, signal]);
  const scenarios = useSidebarScenarios();
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const project = chosen ?? scenarios.items[0]?.id;
  const missing = useMissingSecrets();

  return (
    <PaneState state={state} onRetry={reload}>
      {(plugins) => (
        <>
          <div className="cfg-head">
            <b>{t('plugins.installed', { total: plugins.length })}</b>
            <span className="sp"></span>
            <select
              title={t('plugins.project')}
              value={project ?? ''}
              onChange={(event) => {
                setChosen(event.target.value);
              }}
            >
              {project === undefined ? <option value="">{t('plugins.noProject')}</option> : null}
              {scenarios.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
          {plugins.length === 0 ? <p className="pane-state">{tui('plugins.empty')}</p> : null}
          <div className="plugins">
            {plugins.map((plugin) => (
              <PluginCard
                key={plugin.id}
                plugin={plugin}
                project={project}
                api={api}
                missing={missing[`${plugin.id}\u0000${project ?? ''}`] ?? []}
                onChanged={reload}
              />
            ))}
          </div>
        </>
      )}
    </PaneState>
  );
}
