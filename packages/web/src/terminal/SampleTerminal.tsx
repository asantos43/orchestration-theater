// SPDX-License-Identifier: MPL-2.0
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../components/ui.js';
import { useIndicationRegistry } from '../components/chat/chat-context.js';
import { snippetOf } from './model.js';
import { TermPrompt, TermState, TermToolbar } from './parts.js';
import {
  SAMPLE_TERMINAL_ANSWERS,
  SAMPLE_TERMINAL_CWD,
  SAMPLE_TERMINAL_MODE,
  SAMPLE_TERMINAL_PROMPT,
  SAMPLE_TERMINAL_SESSIONS,
  SAMPLE_TERMINAL_WORKTREE,
  type SampleLine,
} from './sample-terminal.js';

interface Session {
  readonly id: string;
  readonly name: string;
  readonly pid: number | null;
  readonly lines: readonly SampleLine[];
}

/**
 * The "Terminal" tab in the `sample` data mode: the "1. Terminal" screen of the mockup, with its two
 * example sessions and its little shell (`ls`, `pwd`, `git status`, `pnpm test`, `clear`, the
 * history on the arrows). Nothing goes to a daemon.
 */
export function SampleTerminal() {
  const { t } = useTranslation();
  const registry = useIndicationRegistry();
  const [sessions, setSessions] = useState<readonly Session[]>(() =>
    SAMPLE_TERMINAL_SESSIONS.map((s) => ({
      id: s.id,
      name: s.nameKey === undefined ? (s.name ?? s.id) : t(s.nameKey),
      pid: s.pid,
      lines: s.lines,
    })),
  );
  const [cur, setCur] = useState(0);
  const [mode, setMode] = useState<'sandbox' | 'host'>(SAMPLE_TERMINAL_MODE);
  const [buf, setBuf] = useState('');
  const [selection, setSelection] = useState('');
  const history = useRef<{ list: string[]; at: number }>({ list: [], at: 0 });
  const made = useRef(SAMPLE_TERMINAL_SESSIONS.length);
  const screen = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const focusNext = useRef(false);
  const session = sessions[cur] ?? sessions[0];

  const update = (change: (s: Session) => Session): void => {
    setSessions((all) => all.map((s, i) => (i === cur ? change(s) : s)));
  };
  const focusSoon = (): void => {
    focusNext.current = true;
  };

  useLayoutEffect(() => {
    const el = screen.current;
    if (el !== null) el.scrollTop = el.scrollHeight;
    if (focusNext.current) {
      focusNext.current = false;
      input.current?.focus({ preventScroll: true });
    }
  });

  // A selection inside the screen can become an indication (`terminal_snippet`).
  useEffect(() => {
    const onChange = (): void => {
      const s = document.getSelection();
      const el = screen.current;
      if (el === null || s === null || s.isCollapsed || s.anchorNode === null) return;
      if (!el.contains(s.anchorNode)) return;
      setSelection(s.toString());
    };
    document.addEventListener('selectionchange', onChange);
    return () => {
      document.removeEventListener('selectionchange', onChange);
    };
  }, []);

  if (session === undefined) return null;

  const run = (raw: string): void => {
    const cmd = raw.trim();
    if (cmd === '') return;
    history.current.list.push(cmd);
    history.current.at = history.current.list.length;
    if (cmd === 'clear') {
      update((s) => ({ ...s, lines: [] }));
      return;
    }
    const answer = SAMPLE_TERMINAL_ANSWERS[cmd] ?? [
      { k: 'e', text: `bash: ${cmd.split(' ')[0] ?? cmd}: ${t('sample.terminal.notFound')}` },
    ];
    update((s) => ({ ...s, lines: [...s.lines, { k: 'cmd', text: cmd }, ...answer] }));
  };

  const onKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    const h = history.current;
    if (event.key === 'Enter') {
      event.preventDefault();
      run(buf);
      setBuf('');
    } else if (event.key === 'ArrowUp' && h.list.length > 0) {
      event.preventDefault();
      h.at = Math.max(0, h.at - 1);
      setBuf(h.list[h.at] ?? '');
    } else if (event.key === 'ArrowDown' && h.list.length > 0) {
      event.preventDefault();
      h.at = Math.min(h.list.length, h.at + 1);
      setBuf(h.list[h.at] ?? '');
    }
    focusSoon();
  };

  const indicate = (): void => {
    const snippet = snippetOf(selection);
    if (snippet === undefined) return;
    registry.add({
      kind: 'terminal_snippet',
      label: t('terminal.snippetLabel', { name: session.name, count: snippet.lines.length }),
      detail: snippet.first,
      tab: 'terminal',
      content: snippet.content,
    });
    setSelection('');
    document.getSelection()?.removeAllRanges();
  };

  const text = (line: SampleLine): string => ('key' in line ? t(line.key) : line.text);

  return (
    <>
      <TermToolbar
        tabs={sessions.map((s) => ({ id: s.id, name: s.name, running: s.pid !== null }))}
        current={session.id}
        onTab={(id) => {
          setCur(
            Math.max(
              0,
              sessions.findIndex((s) => s.id === id),
            ),
          );
          focusSoon();
        }}
        onNew={() => {
          made.current += 1;
          const n = made.current;
          setSessions((all) => [
            ...all,
            { id: `s${String(n)}`, name: `shell ${String(n)}`, pid: null, lines: [] },
          ]);
          setCur(sessions.length);
          focusSoon();
        }}
        onClose={() => {
          if (sessions.length < 2) return;
          setSessions((all) => all.filter((_, i) => i !== cur));
          setCur(Math.max(0, cur - 1));
        }}
        mode={mode}
        onMode={setMode}
        canIndicate={selection.trim() !== ''}
        onIndicate={indicate}
        onStop={() => {
          update((s) =>
            s.pid === null
              ? { ...s, lines: [...s.lines, { k: 'w', key: 'terminal.noProcess' }] }
              : {
                  ...s,
                  pid: null,
                  lines: [
                    ...s.lines,
                    { k: 'm', text: '^C' },
                    { k: 'w', text: t('terminal.interrupted', { pid: s.pid }) },
                  ],
                },
          );
          focusSoon();
        }}
        onClear={() => {
          update((s) => ({ ...s, lines: [] }));
          focusSoon();
        }}
      />
      <TermState
        cwd={SAMPLE_TERMINAL_CWD}
        mode={mode}
        status={
          session.pid === null ? null : (
            <Badge tone="run">{t('terminal.pidRunning', { pid: session.pid })}</Badge>
          )
        }
      />
      <div
        className="term-screen"
        id="term-screen"
        ref={screen}
        onClick={() => {
          if (document.getSelection()?.toString() === '') {
            input.current?.focus({ preventScroll: true });
          }
        }}
      >
        {session.lines.map((line, i) =>
          line.k === 'cmd' ? (
            <div key={i}>
              <TermPrompt prompt={SAMPLE_TERMINAL_PROMPT} where={SAMPLE_TERMINAL_WORKTREE} />
              {text(line)}
            </div>
          ) : (
            <div key={i} className={`tl-${line.k}`}>
              {text(line)}
            </div>
          ),
        )}
        <div className="term-line">
          <TermPrompt prompt={SAMPLE_TERMINAL_PROMPT} where={SAMPLE_TERMINAL_WORKTREE} />
          <span id="term-buf">{buf}</span>
          <span className="tcur"></span>
          <input
            className="term-in"
            id="term-in"
            ref={input}
            aria-label={t('terminal.inputLabel')}
            autoComplete="off"
            spellCheck={false}
            value={buf}
            onChange={(event) => {
              setBuf(event.target.value);
            }}
            onKeyDown={onKey}
          />
        </div>
      </div>
    </>
  );
}
