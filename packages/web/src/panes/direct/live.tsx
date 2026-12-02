// SPDX-License-Identifier: MPL-2.0
import {
  WORKSPACE_CHOICES,
  conversationLines,
  dateText,
  directApiOf,
  lastActorText,
  openBody,
  openNew,
  type ApiClient,
  type DirectApi,
} from '@otheater/client';
import type { ApiDirectSession } from '@otheater/protocol';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { Card } from '../../components/Card.js';
import type { BadgeTone } from '../../components/ui.js';
import { useSidebarScenarios } from '../../scenario-items.js';
import { useTuiTranslate } from '../../tui-translate.js';
import { TextRows } from '../bundles/bundles-table.js';
import { CommandError, PaneState } from '../shared/pane-state.js';
import { eventMatcher, useEventSignal } from '../shared/use-events.js';
import { useCommand, useLoad } from '../shared/use-load.js';
import {
  DirectBoard,
  WorkspaceSeg,
  type DirectRowView,
  type DirectWorkspaceView,
} from './direct-board.js';

/** A session opened, a turn that went by, a close or a promotion. */
const DIRECT_EVENTS = eventMatcher([], ['direct.']);

const STATE_TONE: Readonly<Record<ApiDirectSession['state'], BadgeTone>> = {
  idle: 'info',
  running: 'run',
  closed: '',
};

const LINE_CLASS = {
  plain: 'text',
  actor: 'text',
  producer: 'title',
  dim: 'dim',
  ok: 'ok',
  warn: 'warn',
  error: 'error',
} as const;

/** The zone the dates of a session are written in: the one of this browser. */
function localZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

interface Line {
  readonly tone: 'ok' | 'warn';
  readonly text: string;
}

/** The conversation of one session and the line that writes to the Actor (or runs a `/command`). */
function Talk(props: {
  readonly api: DirectApi;
  readonly id: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const signal = useEventSignal(DIRECT_EVENTS);
  const { state, reload } = useLoad(() => props.api.get(props.id), [props.api, props.id, signal]);
  const command = useCommand();
  const [text, setText] = useState('');
  const send = () => {
    const value = text.trim();
    if (value === '') return;
    void command
      .run(async () => {
        await (value.startsWith('/')
          ? props.api.command(props.id, value)
          : props.api.send(props.id, value));
        setText('');
      })
      .then(reload);
  };
  return (
    <Card
      id="direct.talk"
      title={t('direct.talkTitle', { id: props.id })}
      aside={
        <button className="btn sm" onClick={props.onClose}>
          {t('work.close')}
        </button>
      }
    >
      <PaneState state={state} onRetry={reload}>
        {(detail) => (
          <TextRows
            rows={conversationLines(detail.items, 96, tui).map((line) => ({
              tone: LINE_CLASS[line.tone],
              text: line.text,
            }))}
          />
        )}
      </PaneState>
      <div className="rowbar" style={{ margin: '10px 0 0' }}>
        <input
          className="in"
          style={{ flex: 1, minWidth: '200px' }}
          placeholder={t('direct.talkPlaceholder')}
          aria-label={t('direct.talkPlaceholder')}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') send();
          }}
        />
        <button className="btn pri sm" disabled={command.busy || text.trim() === ''} onClick={send}>
          {t('work.send')}
        </button>
      </div>
      <CommandError message={command.error} />
    </Card>
  );
}

/**
 * The Sessão direta tab over the daemon (N394): opens a session with an Actor of a scenario, lists
 * the sessions of that scenario, stops the turn, closes (asking first), writes to the Actor and
 * forwards the result to the demand queue or to a piece, with the same model and routes as the
 * TUI. [proposta] The web has no selected scenario, so the form has its own scenario picker; the
 * workspace has a fourth choice, "the configured one" (`direct_session.workspace`), the default,
 * which the TUI also starts at.
 */
export function LiveDirect(props: { readonly client: ApiClient }) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const api = useMemo(() => directApiOf(props.client), [props.client]);
  const scenarios = useSidebarScenarios();
  const signal = useEventSignal(DIRECT_EVENTS);
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const scenario = picked ?? scenarios.items[0]?.id;
  const executors = useLoad(() => api.executors(), [api]);
  const sessions = useLoad(
    () => (scenario === undefined ? Promise.resolve([]) : api.list(scenario)),
    [api, scenario, signal],
  );
  const command = useCommand();
  const [executor, setExecutor] = useState('');
  const [workspace, setWorkspace] = useState<DirectWorkspaceView | undefined>(undefined);
  const [text, setText] = useState('');
  const [line, setLine] = useState<Line | undefined>(undefined);
  const [confirming, setConfirming] = useState(false);
  const [closing, setClosing] = useState<string | undefined>(undefined);
  const [talking, setTalking] = useState<string | undefined>(undefined);

  const ids = executors.state.status === 'ready' ? executors.state.data.map((item) => item.id) : [];

  const run = (job: () => Promise<Line>, after?: () => void) => {
    setLine(undefined);
    void command.run(async () => {
      setLine(await job());
      after?.();
      sessions.reload();
    });
  };

  const open = (confirm: boolean) => {
    if (scenario === undefined) {
      setLine({ tone: 'warn', text: tui('direct.status.needScenario') });
      return;
    }
    const form = {
      ...openNew(ids),
      executorAt: ids.indexOf(executor),
      workspaceAt: WORKSPACE_CHOICES.indexOf(workspace),
    };
    run(async () => {
      const result = await api.open(scenario, openBody(form, confirm));
      if (result.status === 'confirm') {
        setConfirming(true);
        return { tone: 'warn', text: tui('direct.form.confirmScenario') };
      }
      setConfirming(false);
      const session = result.session;
      if (session !== undefined && text.trim() !== '') await api.send(session.id, text.trim());
      setText('');
      return { tone: 'ok', text: tui('direct.status.opened', { id: session?.id ?? '' }) };
    });
  };

  const act = (action: 'stop' | 'close' | 'demand' | 'piece' | 'talk', row: DirectRowView) => {
    setLine(undefined);
    if (action === 'talk') {
      setTalking(talking === row.id ? undefined : row.id);
    } else if (action === 'close') {
      setClosing(row.id);
    } else if (action === 'stop') {
      run(async () =>
        (await api.cancel(row.id)).cancelled
          ? { tone: 'ok', text: tui('direct.status.cancelled') }
          : { tone: 'warn', text: tui('direct.status.noTurn') },
      );
    } else {
      run(async () => {
        const detail = await api.get(row.id);
        if (lastActorText(detail.items) === undefined) {
          return { tone: 'warn', text: tui('direct.status.nothingToPromote') };
        }
        const target = action === 'demand' ? 'demand' : 'piece';
        const done = await api.promote(row.id, target);
        return { tone: 'ok', text: tui(`direct.status.promoted.${target}`, { ref: done.ref }) };
      });
    }
  };

  const confirmClose = () => {
    if (closing === undefined) return;
    const id = closing;
    run(
      async () => {
        const done = await api.close(id);
        return {
          tone: 'ok',
          text: tui(`direct.status.closed.${done.work}`, { branch: done.branch ?? '' }),
        };
      },
      () => {
        setClosing(undefined);
        setTalking((before) => (before === id ? undefined : before));
      },
    );
  };

  return (
    <PaneState state={sessions.state} onRetry={sessions.reload}>
      {(list) => {
        const zone = localZone();
        const rows: DirectRowView[] = list.map((session) => ({
          id: session.id,
          executor: session.executor,
          workspace: tui(`direct.workspace.${session.workspace}`),
          state: tui(`direct.state.${session.state}`),
          tone: STATE_TONE[session.state],
          opened: dateText(session.openedAt, zone),
          active: session.state !== 'closed',
        }));
        return (
          <DirectBoard
            rows={rows}
            busy={command.busy}
            withTalk
            onAction={act}
            notes={
              <>
                {closing === undefined ? null : (
                  <div className="note warn" role="alert">
                    <span>{t('direct.askClose', { id: closing })}</span>
                    <span className="sp"></span>
                    <button
                      className="btn sm"
                      onClick={() => {
                        setClosing(undefined);
                      }}
                    >
                      {t('work.cancel')}
                    </button>
                    <button className="btn pri sm" disabled={command.busy} onClick={confirmClose}>
                      {t('work.yes')}
                    </button>
                  </div>
                )}
                {line === undefined ? null : (
                  <p className={`note ${line.tone}`} role="status">
                    {line.text}
                  </p>
                )}
                <CommandError message={command.error} />
                {talking === undefined ? null : (
                  <Talk
                    api={api}
                    id={talking}
                    onClose={() => {
                      setTalking(undefined);
                    }}
                  />
                )}
              </>
            }
            form={
              <Card id="direct.open" title={t('direct.openTitle')}>
                {scenario === undefined ? (
                  <p className="pane-state">{tui('direct.tab.noScenario')}</p>
                ) : (
                  <>
                    <div className="form">
                      <label>
                        {t('direct.field.scenario')}
                        <select
                          value={scenario}
                          onChange={(event) => {
                            setPicked(event.target.value);
                            setClosing(undefined);
                            setTalking(undefined);
                          }}
                        >
                          {scenarios.items.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        {t('direct.field.executor')}
                        <select
                          value={executor}
                          onChange={(event) => {
                            setExecutor(event.target.value);
                          }}
                        >
                          <option value="">{tui('direct.form.firstExecutor')}</option>
                          {ids.map((id) => (
                            <option key={id} value={id}>
                              {id}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        {t('direct.field.workspace')}
                        <WorkspaceSeg
                          value={workspace}
                          onChange={setWorkspace}
                          extra={
                            <button
                              className={workspace === undefined ? 'on' : undefined}
                              onClick={() => {
                                setWorkspace(undefined);
                              }}
                            >
                              {t('direct.workspace.configured')}
                            </button>
                          }
                        />
                      </label>
                    </div>
                    <textarea
                      className="in"
                      rows={3}
                      style={{ marginTop: '12px' }}
                      placeholder={t('direct.placeholder')}
                      value={text}
                      onChange={(event) => {
                        setText(event.target.value);
                      }}
                    />
                    <div className="actions" style={{ marginTop: '10px' }}>
                      <button
                        className="btn pri sm"
                        disabled={command.busy}
                        onClick={() => {
                          open(confirming);
                        }}
                      >
                        {confirming ? t('direct.openConfirm') : t('direct.open')}
                      </button>
                      {confirming ? (
                        <button
                          className="btn sm"
                          onClick={() => {
                            setConfirming(false);
                            setLine(undefined);
                          }}
                        >
                          {t('work.cancel')}
                        </button>
                      ) : null}
                    </div>
                  </>
                )}
              </Card>
            }
          />
        );
      }}
    </PaneState>
  );
}
