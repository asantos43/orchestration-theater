// SPDX-License-Identifier: MPL-2.0
import type {
  ApiClient,
  ConnectionState,
  TerminalOutgoing,
  TerminalSocket,
} from '@otheater/client';
import type { TerminalInfo, TerminalServerMessage } from '@otheater/protocol';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useActiveScenarioId } from '../active-scenario.js';
import { Badge } from '../components/ui.js';
import { useIndicationRegistry } from '../components/chat/chat-context.js';
import { useTerminalConfig } from './config.js';
import {
  DEFAULT_TERMINAL_WEB_CONFIG,
  freshOutput,
  inputChunks,
  inputModeFor,
  LineEditor,
  sessionNames,
  snippetOf,
  type TerminalWebConfig,
} from './model.js';
import { TermState, TermToolbar } from './parts.js';
import { useTerminalRuntime } from './runtime.js';
import type { TerminalView } from './xterm-view.js';

/** The color of a line the page writes on the screen (not the session's output). */
const WARN = (text: string): string => `\r\n\x1b[33m${text}\x1b[0m\r\n`;
const ERR = (text: string): string => `\r\n\x1b[31m${text}\x1b[0m\r\n`;
const FALLBACK_SIZE = { cols: 80, rows: 24 } as const;

/**
 * The "Terminal" tab in the `api` data mode (P13b of docs/32): the sessions of the scenario on screen
 * over `WS /v1/scenarios/{id}/terminal`, drawn by xterm.js. One socket per scenario while the tab is
 * open; closing the tab detaches and the sessions go on running in the daemon.
 */
export function ApiTerminal(props: { readonly client: ApiClient }) {
  const { t } = useTranslation();
  const scenarioId = useActiveScenarioId();
  const config = useTerminalConfig(props.client);
  if (scenarioId === undefined) {
    return (
      <>
        <TermState cwd="—" mode={config?.mode ?? DEFAULT_TERMINAL_WEB_CONFIG.mode} />
        <div className="term-screen">
          <div className="tl-m">{t('terminal.noScenario')}</div>
        </div>
      </>
    );
  }
  return (
    <LiveTerminal
      key={scenarioId}
      client={props.client}
      scenarioId={scenarioId}
      config={config ?? DEFAULT_TERMINAL_WEB_CONFIG}
      loaded={config !== undefined}
    />
  );
}

function sortSessions(list: readonly TerminalInfo[]): readonly TerminalInfo[] {
  return [...list].sort((a, b) => a.startedAt - b.startedAt);
}

function upsert(list: readonly TerminalInfo[], info: TerminalInfo): readonly TerminalInfo[] {
  return list.some((s) => s.id === info.id)
    ? list.map((s) => (s.id === info.id ? info : s))
    : sortSessions([...list, info]);
}

let opened = 0;

function LiveTerminal(props: {
  readonly client: ApiClient;
  readonly scenarioId: string;
  readonly config: TerminalWebConfig;
  readonly loaded: boolean;
}) {
  const { t } = useTranslation();
  const registry = useIndicationRegistry();
  const runtime = useTerminalRuntime();
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [sessions, setSessions] = useState<readonly TerminalInfo[]>([]);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [current, setCurrent] = useState<string | undefined>(undefined);
  const [selection, setSelection] = useState('');

  const host = useRef<HTMLDivElement>(null);
  const view = useRef<TerminalView | undefined>(undefined);
  const pending = useRef<string[]>([]);
  const socket = useRef<TerminalSocket | undefined>(undefined);
  const have = useRef(0);
  const editor = useRef(new LineEditor());
  const asked = useRef<string | undefined>(undefined);
  // The sessions this page asked to attach to and the daemon has not answered yet (the socket counts
  // a session only once `attached` comes back).
  const requested = useRef(new Set<string>());
  // The listeners are registered once; they read the latest render through this ref.
  const live = useRef({ sessions, hidden, current, config: props.config, t });
  live.current = { sessions, hidden, current, config: props.config, t };

  const write = (data: string): void => {
    if (data === '') return;
    if (view.current === undefined) pending.current.push(data);
    else view.current.write(data);
  };

  const send = (frame: TerminalOutgoing): boolean => {
    try {
      socket.current?.send(frame);
      return socket.current !== undefined;
    } catch (error) {
      write(ERR(error instanceof Error ? error.message : String(error)));
      return false;
    }
  };

  const fresh = (): void => {
    have.current = 0;
    editor.current.reset();
    pending.current = [];
    view.current?.reset();
  };

  const isAttached = (id: string): boolean =>
    requested.current.has(id) || (socket.current?.attached.includes(id) ?? false);

  const detach = (id: string | undefined): void => {
    if (id === undefined || !isAttached(id)) return;
    requested.current.delete(id);
    send({ type: 'detach', terminalId: id });
  };

  const attach = (id: string): void => {
    const previous = live.current.current;
    if (previous !== id) detach(previous);
    live.current.current = id;
    setCurrent(id);
    setSelection('');
    fresh();
    requested.current.add(id);
    send({ type: 'attach', terminalId: id });
  };

  const onMessage = (message: TerminalServerMessage): void => {
    const now = live.current;
    switch (message.type) {
      case 'sessions': {
        const list = sortSessions(message.sessions);
        setSessions(list);
        if (now.current !== undefined && list.some((s) => s.id === now.current)) return;
        const visible = list.filter((s) => !now.hidden.has(s.id));
        const first = visible.find((s) => s.state === 'running') ?? visible[0];
        if (first !== undefined) attach(first.id);
        return;
      }
      case 'opened': {
        setSessions((list) => upsert(list, message.terminal));
        if (message.clientId === undefined || message.clientId !== asked.current) return;
        asked.current = undefined;
        detach(now.current);
        live.current.current = message.terminal.id;
        setCurrent(message.terminal.id);
        fresh();
        view.current?.focus();
        return;
      }
      case 'attached': {
        requested.current.delete(message.terminal.id);
        setSessions((list) => upsert(list, message.terminal));
        if (message.terminal.id !== now.current) return;
        fresh();
        const size = view.current?.fit();
        const info = message.terminal;
        if (
          size !== undefined &&
          info.state === 'running' &&
          info.pty &&
          (size.cols !== info.cols || size.rows !== info.rows)
        ) {
          send({ type: 'resize', terminalId: info.id, cols: size.cols, rows: size.rows });
        }
        return;
      }
      case 'output': {
        if (message.terminalId !== now.current) return;
        const next = freshOutput(have.current, message.offset, message.data);
        have.current = next.have;
        write(next.data);
        return;
      }
      case 'resized': {
        setSessions((list) =>
          list.map((s) =>
            s.id === message.terminalId ? { ...s, cols: message.cols, rows: message.rows } : s,
          ),
        );
        return;
      }
      case 'exit': {
        setSessions((list) =>
          list.map((s) =>
            s.id === message.terminalId
              ? { ...s, state: 'exited', exitCode: message.exitCode, signal: message.signal }
              : s,
          ),
        );
        if (message.terminalId === now.current) {
          write(
            WARN(
              message.exitCode === null
                ? now.t('terminal.exitedSignal', { signal: message.signal ?? '?' })
                : now.t('terminal.exitedCode', { code: message.exitCode }),
            ),
          );
        }
        return;
      }
      case 'error': {
        if (message.terminalId !== undefined) requested.current.delete(message.terminalId);
        if (message.terminalId === undefined || message.terminalId === now.current) {
          write(ERR(message.error.message));
        }
        return;
      }
    }
  };
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;

  const onData = (data: string): void => {
    const now = live.current;
    const session = now.sessions.find((s) => s.id === now.current);
    if (session?.state !== 'running') return;
    const lines =
      inputModeFor(now.config.input, session) === 'raw'
        ? [data]
        : (() => {
            const step = editor.current.feed(data);
            write(step.echo);
            return step.send;
          })();
    for (const line of lines) {
      for (const chunk of inputChunks(line)) {
        send({ type: 'input', terminalId: session.id, data: chunk });
      }
    }
  };
  const onDataRef = useRef(onData);
  onDataRef.current = onData;

  // The screen: made once, when the box is on the page.
  useEffect(() => {
    const el = host.current;
    if (el === null) return undefined;
    let gone = false;
    let made: TerminalView | undefined;
    const subs: (() => void)[] = [];
    void Promise.resolve(runtime.createView(el)).then((created) => {
      if (gone) {
        created.dispose();
        return;
      }
      made = created;
      view.current = created;
      for (const data of pending.current) created.write(data);
      pending.current = [];
      subs.push(
        created.onData((data) => {
          onDataRef.current(data);
        }),
        created.onSelection(() => {
          setSelection(created.selection());
        }),
        created.onResize((size) => {
          const now = live.current;
          const session = now.sessions.find((s) => s.id === now.current);
          // A session with no pseudo-terminal has no size to change (`resized` says `applied: false`).
          if (session?.state !== 'running' || !session.pty) return;
          if (session.cols === size.cols && session.rows === size.rows) return;
          send({ type: 'resize', terminalId: session.id, cols: size.cols, rows: size.rows });
        }),
      );
      created.fit();
    });
    return () => {
      gone = true;
      for (const stop of subs) stop();
      made?.dispose();
      view.current = undefined;
    };
    // `createView` is read once: another screen would lose what is on this one.
  }, []);

  // The socket: one per scenario while the tab is open. Only `app.terminal: off` (once read) keeps
  // it shut, so the configuration arriving does not open a second one.
  const shut = props.loaded && props.config.mode === 'off';
  useEffect(() => {
    if (shut) return undefined;
    const made = props.client.terminal(props.scenarioId, runtime.socket);
    socket.current = made;
    const stops = [
      made.onState((state) => {
        setConnection(state);
      }),
      made.onMessage((message) => {
        onMessageRef.current(message);
      }),
    ];
    made.start();
    return () => {
      for (const stop of stops) stop();
      made.close();
      if (socket.current === made) socket.current = undefined;
    };
    // The options of the runtime are read when the socket is made.
  }, [props.client, props.scenarioId, shut]);

  const off = props.config.mode === 'off';
  const visible = sessions.filter((s) => !hidden.has(s.id));
  const names = sessionNames(visible, (n) => t('terminal.shellName', { n }));
  const session = visible.find((s) => s.id === current);
  const ready = connection === 'open' && !off;

  const status = (() => {
    if (!ready && !off) {
      return <Badge tone="warn">{t(`terminal.connection.${connection}`)}</Badge>;
    }
    if (session === undefined) return null;
    if (session.state === 'running') return <Badge tone="run">{t('terminal.running')}</Badge>;
    return (
      <Badge tone={session.exitCode === 0 ? '' : 'err'}>
        {session.exitCode === null
          ? t('terminal.exitedSignal', { signal: session.signal ?? '?' })
          : t('terminal.exitedCode', { code: session.exitCode })}
      </Badge>
    );
  })();

  return (
    <>
      <TermToolbar
        tabs={visible.map((s) => ({
          id: s.id,
          name: names.get(s.id) ?? s.label,
          running: s.state === 'running',
        }))}
        current={current}
        onTab={(id) => {
          if (id !== current) attach(id);
          view.current?.focus();
        }}
        onNew={() => {
          opened += 1;
          const clientId = `web-${String(Date.now())}-${String(opened)}`;
          asked.current = clientId;
          const size = view.current?.fit() ?? FALLBACK_SIZE;
          send({ type: 'open', cols: size.cols, rows: size.rows, clientId });
        }}
        onClose={() => {
          if (session === undefined) return;
          if (session.state === 'running') {
            requested.current.delete(session.id);
            send({ type: 'close', terminalId: session.id });
          } else detach(session.id);
          const nextHidden = new Set(hidden).add(session.id);
          setHidden(nextHidden);
          live.current.hidden = nextHidden;
          const rest = visible.filter((s) => s.id !== session.id);
          const next = rest.find((s) => s.state === 'running') ?? rest[0];
          live.current.current = undefined;
          setCurrent(undefined);
          fresh();
          if (next !== undefined) attach(next.id);
        }}
        mode={props.config.mode}
        canIndicate={selection.trim() !== ''}
        onIndicate={() => {
          const snippet = snippetOf(
            selection,
            props.config.snippetMaxLines,
            props.config.snippetKeep,
          );
          if (snippet === undefined) return;
          registry.add({
            kind: 'terminal_snippet',
            label: t('terminal.snippetLabel', {
              name: session === undefined ? 'terminal' : (names.get(session.id) ?? session.label),
              count: snippet.lines.length,
            }),
            detail: snippet.first,
            tab: 'terminal',
            content: snippet.content,
          });
          view.current?.clearSelection();
          setSelection('');
        }}
        onStop={() => {
          if (session?.state !== 'running') {
            write(WARN(t('terminal.noProcess')));
            return;
          }
          // A pseudo-terminal turns Ctrl+C into SIGINT for the foreground process; with no
          // pseudo-terminal there is no signal frame, so the session (and its processes) is closed.
          if (session.pty) send({ type: 'input', terminalId: session.id, data: '\x03' });
          else send({ type: 'close', terminalId: session.id });
          view.current?.focus();
        }}
        onClear={() => {
          view.current?.clear();
          view.current?.focus();
        }}
        disabled={!ready}
      />
      <TermState cwd={props.scenarioId} mode={props.config.mode} status={status} />
      <div className="term-screen xt" id="term-screen">
        <div className="term-host" ref={host}></div>
        {ready && visible.length === 0 ? (
          <div className="term-empty tl-m">{t('terminal.empty')}</div>
        ) : null}
        {off ? <div className="term-empty tl-m">{t('terminal.detail.off')}</div> : null}
      </div>
    </>
  );
}
