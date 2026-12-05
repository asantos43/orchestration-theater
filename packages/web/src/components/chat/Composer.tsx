// SPDX-License-Identifier: MPL-2.0
import {
  bindAttachments,
  completionOf,
  draftsInText,
  indicationDraft,
  indicationMarker,
  isShellLine,
  markerFor,
  nextMarkerNumber,
  suggestionsFor,
  typingCommandName,
  type ApiClient,
  type AttachmentDraft,
  type ChatSession,
  type ChatState,
  type DictationResult,
  type Indication,
} from '@otheater/client';
import { API_ROUTES, type ApiSlashCommand } from '@otheater/protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent, KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { DictationBar } from '../../dictation/DictationBar.js';
import { useDictation } from '../../dictation/use-dictation.js';
import { useOptionalKeymapUi } from '../../keymap/KeymapProvider.js';
import { useIndicationRegistry, useIndications } from './chat-context.js';
import { DirectorBar } from './DirectorBar.js';
import { errorText } from './texts.js';
import type { ChatSettings } from './use-chat-settings.js';
import { newIdempotencyKey, type DirectorControl } from './use-director.js';

export interface ComposerProps {
  readonly client: ApiClient | undefined;
  readonly scenarioId: string | undefined;
  readonly session: ChatSession | undefined;
  readonly state: ChatState;
  readonly settings: ChatSettings;
  readonly director: DirectorControl;
}

const NO_COMMANDS: readonly ApiSlashCommand[] = [];
const TRAY_CLASS: Readonly<Record<Indication['kind'], string>> = {
  web_element: 't-web',
  code_snippet: 't-code',
  terminal_snippet: 't-term',
};

/** The microphone of the mockup (`ICON_MIC`). */
function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}

/** What is already in the box, then the dictated text, with one space between them when needed. */
function withDictated(before: string, dictated: string): string {
  return before === '' || /\s$/.test(before) ? before + dictated : `${before} ${dictated}`;
}

/** The name a draft shows on its chip: the file, or the first line of the pasted text. */
function draftName(draft: AttachmentDraft): string {
  const { body } = draft;
  if ('path' in body) return body.path.split(/[\\/]/).pop() ?? body.path;
  return body.name ?? body.text.split('\n')[0]?.slice(0, 40) ?? '';
}

/**
 * The text box of the chat (`.composer`): the message, the `/` commands that fit what is typed, the
 * `@` file prompt, long pastes as markers, the indications of the tray that go with the next message,
 * the queue of what waits for the Director, and the line of the Director (model, effort, Executor).
 * Enter sends; Shift+Enter breaks the line; Esc gives up a confirmation or stops the reply (`ui.chat.esc`).
 * A `!` line runs in the worktree and takes no attachment. Everything it sends goes through the
 * `ChatSession`, the same one the TUI uses.
 */
export function Composer(props: ComposerProps) {
  const { t, i18n } = useTranslation();
  const { client, scenarioId, session, state, settings, director } = props;
  const registry = useIndicationRegistry();
  const indications = useIndications();
  const [text, setText] = useState('');
  const [drafts, setDrafts] = useState<readonly AttachmentDraft[]>([]);
  const [error, setError] = useState<string | undefined>(undefined);
  const [sending, setSending] = useState(false);
  const [path, setPath] = useState<string | undefined>(undefined);
  const [commands, setCommands] = useState<readonly ApiSlashCommand[]>(NO_COMMANDS);
  const [picked, setPicked] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const pathInput = useRef<HTMLInputElement>(null);
  const sequence = useRef(0);
  const caret = useRef<number | undefined>(undefined);
  const ready = client !== undefined && scenarioId !== undefined && session !== undefined;
  const lang = i18n.language.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en';

  // ---- The `/` commands ------------------------------------------------------------------------
  const suggesting =
    ready && settings.chat.suggestions > 0 && !dismissed && typingCommandName(text);
  useEffect(() => {
    if (!suggesting) return undefined;
    let live = true;
    client
      .call(API_ROUTES.listCommands, { query: { scenario: scenarioId, lang } })
      .then((result) => {
        if (live) setCommands(result.commands);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [suggesting, client, scenarioId, lang]);
  const suggestions = useMemo(
    () => (suggesting ? suggestionsFor(commands, text, settings.chat.suggestions) : []),
    [suggesting, commands, text, settings.chat.suggestions],
  );
  const at = Math.min(picked, Math.max(0, suggestions.length - 1));

  // ---- Writing into the box --------------------------------------------------------------------
  useEffect(() => {
    const where = caret.current;
    const node = area.current;
    if (where === undefined || node === null) return;
    caret.current = undefined;
    node.focus();
    node.setSelectionRange(where, where);
  }, [text]);

  const insertAtCaret = useCallback(
    (value: string): void => {
      const node = area.current;
      const start = node?.selectionStart ?? text.length;
      const end = node?.selectionEnd ?? start;
      caret.current = start + value.length;
      setText(text.slice(0, start) + value + text.slice(end));
      setDismissed(false);
    },
    [text],
  );

  const addDraft = useCallback(
    (kind: AttachmentDraft['kind'], body: AttachmentDraft['body']): void => {
      const number = nextMarkerNumber(sequence.current, drafts);
      sequence.current = number;
      const marker = markerFor(kind, number);
      setDrafts([...drafts, { marker, number, kind, body }]);
      insertAtCaret(`${marker} `);
    },
    [drafts, insertAtCaret],
  );

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    const { paste } = settings.input;
    if (paste.mode !== 'marker') return;
    const pasted = event.clipboardData.getData('text/plain');
    if (pasted === '') return;
    if (pasted.split('\n').length <= paste.lines && pasted.length <= paste.chars) return;
    event.preventDefault();
    addDraft('text', { text: pasted, name: `pasted-${String(sequence.current + 1)}.txt` });
  };

  const openPath = (): void => {
    setPath('');
    setTimeout(() => pathInput.current?.focus(), 0);
  };
  const closePath = (literal: boolean): void => {
    setPath(undefined);
    if (literal) insertAtCaret('@');
    else area.current?.focus();
  };
  const addPath = (): void => {
    const value = (path ?? '').trim();
    setPath(undefined);
    if (value === '') {
      area.current?.focus();
      return;
    }
    addDraft('file', { path: value, mode: 'copy' });
  };

  const onChange = (value: string, position: number): void => {
    // An `@` typed at the start or after a space asks for a file: the prompt takes its place.
    if (
      ready &&
      value.length === text.length + 1 &&
      value[position - 1] === '@' &&
      (position === 1 || /\s/.test(value[position - 2] ?? ''))
    ) {
      caret.current = position - 1;
      setText(value.slice(0, position - 1) + value.slice(position));
      openPath();
      return;
    }
    setText(value);
    setPicked(0);
    setDismissed(false);
    setError(undefined);
  };

  // ---- Sending ---------------------------------------------------------------------------------
  const upload = useCallback(
    (body: AttachmentDraft['body']) => {
      if (client === undefined || scenarioId === undefined) {
        return Promise.reject(new Error(t('chat.noConnection')));
      }
      return client.call(API_ROUTES.addAttachment, {
        params: { scenarioId },
        body,
        headers: { 'idempotency-key': newIdempotencyKey() },
      });
    },
    [client, scenarioId, t],
  );

  // `body` is the box, unless a dictation that ends in "send" hands over the box plus what it heard.
  const send = async (body: string = text): Promise<void> => {
    if (session === undefined || sending || body.trim() === '') return;
    setError(undefined);
    setSending(true);
    try {
      const used = draftsInText(body, drafts);
      if (isShellLine(body)) {
        // Before any upload: a `!` command takes no attachment, and a draft sent now would be orphaned.
        if (used.length > 0) throw new Error(t('chat.shellNoAttachments'));
        session.submit(body);
      } else {
        // A command (`/x`) is not a message: nothing goes with it, and the tray waits for the next one.
        const carries = !/^\/\S/.test(body);
        const tray = carries ? indications : [];
        const bound = await bindAttachments(
          { text: body, attachments: [...used, ...tray.map(indicationDraft)] },
          upload,
        );
        session.submit(bound.text, bound.attachments);
        registry.clear(tray.map((item) => item.id));
      }
      setText('');
      setDrafts([]);
      setDismissed(false);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setSending(false);
    }
  };

  // ---- Dictation (P14) -------------------------------------------------------------------------
  const onDictated = (result: DictationResult): void => {
    if (result.mode === 'send') {
      const next = withDictated(text, result.text);
      setText(next);
      void send(next);
      return;
    }
    const node = area.current;
    const start = node?.selectionStart ?? text.length;
    insertAtCaret(withDictated(text.slice(0, start), result.text).slice(start));
  };
  const dictation = useDictation({
    client,
    scenarioId,
    language: lang,
    onText: onDictated,
  });
  const keymap = useOptionalKeymapUi();
  const dictateLabel = keymap?.labelOf('chat.dictate');
  const dictateKey =
    dictateLabel === undefined || dictateLabel === '' ? 'Alt+Shift+D' : dictateLabel;
  const dictating = dictation.view.phase === 'recording';

  const stopReply = (): void => {
    try {
      session?.stop();
    } catch (failure) {
      setError(errorText(failure));
    }
  };

  const confirm = (yes: boolean): void => {
    if (session === undefined || state.confirm === undefined) return;
    if (!yes) {
      session.cancelConfirm();
      return;
    }
    try {
      session.sendCommand(state.confirm.text, true);
    } catch (failure) {
      setError(errorText(failure));
    }
  };

  const complete = (): boolean => {
    const chosen = suggestions[at];
    if (chosen === undefined) return false;
    setText(completionOf(chosen));
    setPicked(0);
    return true;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (suggestions.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setPicked((at + step + suggestions.length) % suggestions.length);
        return;
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
        event.preventDefault();
        complete();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setDismissed(true);
        return;
      }
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (state.confirm !== undefined) confirm(true);
      else void send();
      return;
    }
    if (event.key === 'Escape') {
      if (state.confirm !== undefined) {
        event.preventDefault();
        confirm(false);
      } else if (state.busy && settings.chat.esc === 'stop') {
        event.preventDefault();
        stopReply();
      }
    }
  };

  const queued = state.entries.filter((entry) => entry.who === 'you' && entry.queued === true);
  const chips = draftsInText(text, drafts);
  const placeholder = ready ? t('chat.placeholder') : t('chat.noScenarioPlaceholder');

  return (
    <div className="composer">
      {suggestions.length === 0 ? null : (
        <div className="chat-sugg" role="listbox" aria-label={t('chat.commands')}>
          {suggestions.map((command, index) => (
            <button
              key={command.id}
              type="button"
              role="option"
              aria-selected={index === at}
              className={index === at ? 'on' : undefined}
              onMouseDown={(event) => {
                event.preventDefault();
                setText(completionOf(command));
                setPicked(0);
                area.current?.focus();
              }}
            >
              <span className="nm">
                {command.name}
                {command.args === '' ? '' : ` ${command.args}`}
              </span>
              <span className="ds">{command.description}</span>
            </button>
          ))}
        </div>
      )}
      {state.confirm === undefined ? null : (
        <div className="chat-confirm" role="alertdialog" aria-label={t('chat.confirm.title')}>
          <span className="sp">{state.confirm.prompt}</span>
          <button
            type="button"
            className="btn pri sm"
            onClick={() => {
              confirm(true);
            }}
          >
            {t('chat.confirm.yes')}
          </button>
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              confirm(false);
            }}
          >
            {t('chat.confirm.no')}
          </button>
        </div>
      )}
      <div className="tray" id="tray" hidden={indications.length === 0}>
        {indications.length === 0 ? null : (
          <>
            <div className="tray-h">
              <b>{t('chat.tray.title')}</b>
              <span className="muted">{t('chat.tray.hint')}</span>
              <span className="badge">{indications.length}</span>
              <span className="sp" />
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => {
                  registry.clear();
                }}
              >
                {t('chat.tray.clear')}
              </button>
            </div>
            <div className="cx">
              {indications.map((item) => (
                <span
                  key={item.id}
                  className={`tchip ${TRAY_CLASS[item.kind]}`}
                  title={item.detail === '' ? item.label : item.detail}
                >
                  <button
                    type="button"
                    className="tid"
                    style={{ border: 0, cursor: 'pointer' }}
                    title={t('chat.tray.insert', { id: item.id })}
                    onClick={() => {
                      insertAtCaret(`${indicationMarker(item)} `);
                    }}
                  >
                    {item.id}
                  </button>
                  <span className="tn">
                    {t(`chat.tray.kind.${item.kind}`)} · {item.label}
                  </span>
                  <button
                    type="button"
                    className="x"
                    aria-label={t('chat.tray.remove', { id: item.id })}
                    onClick={() => {
                      registry.remove(item.id);
                    }}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="queue" id="queue" hidden={queued.length === 0}>
        {queued.length === 0 ? null : (
          <>
            <div className="queue-h">
              <b>{t('chat.queue.title')}</b>
              <span className="muted">
                {t(settings.chat.queue === 'hold' ? 'chat.queue.holdHint' : 'chat.queue.sentHint')}
              </span>
              <span className="badge">{queued.length}</span>
            </div>
            <ul className="ord">
              {queued.map((entry, index) => (
                <li key={entry.id}>
                  <span className="n">{index + 1}</span>
                  <span className="qt">{entry.body.kind === 'text' ? entry.body.text : ''}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <div className="box" id="cbox">
        {chips.length === 0 ? null : (
          <div className="cx a" id="cx-att">
            {chips.map((draft) => (
              <span key={draft.marker} className="tchip">
                <span className="tid">{draft.marker}</span>
                <span className="tn">{draftName(draft)}</span>
                <button
                  type="button"
                  className="x"
                  aria-label={t('chat.attachment.remove', { marker: draft.marker })}
                  onClick={() => {
                    setText(text.split(draft.marker).join('').replace(/ {2,}/g, ' '));
                    setDrafts(drafts.filter((other) => other.marker !== draft.marker));
                  }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        {path === undefined ? null : (
          <div className="chat-path">
            <input
              ref={pathInput}
              type="text"
              value={path}
              placeholder={t('chat.pathPrompt')}
              aria-label={t('chat.pathPrompt')}
              onChange={(event) => {
                setPath(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addPath();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  closePath(path === '');
                }
              }}
            />
            <button type="button" className="btn pri sm" onClick={addPath}>
              {t('chat.pathAdd')}
            </button>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                closePath(false);
              }}
            >
              {t('chat.pathCancel')}
            </button>
          </div>
        )}
        <DictationBar
          view={dictation.view}
          onStopMode={dictation.onStopMode()}
          showPartial={dictation.showPartial()}
          onStop={dictation.stop}
          onCancel={dictation.cancel}
          onRetry={dictation.toggle}
          onClose={dictation.dismiss}
        />
        <textarea
          ref={area}
          value={text}
          disabled={!ready}
          placeholder={placeholder}
          aria-label={t('chat.messageLabel')}
          onChange={(event) => {
            onChange(event.target.value, event.target.selectionStart);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <div className="tools" id="ctools">
          <span>
            {ready ? t('chat.targetLive', { name: scenarioId }) : t('chat.noScenarioTarget')}
          </span>
          <span>·</span>
          <button type="button" className="btn ghost sm" disabled={!ready} onClick={openPath}>
            {t('chat.file')}
          </button>
          <span>·</span>
          <span>{t('chat.commands')}</span>
          <button
            type="button"
            className={dictating ? 'ib rec' : 'ib'}
            id="dict-btn"
            aria-pressed={dictating}
            title={t(dictating ? 'dictation.micStop' : 'dictation.mic', { key: dictateKey })}
            aria-label={t(dictating ? 'dictation.micStop' : 'dictation.mic', { key: dictateKey })}
            disabled={
              !ready || dictation.view.phase === 'starting' || dictation.view.phase === 'finishing'
            }
            onClick={dictation.toggle}
          >
            <MicIcon />
          </button>
          {error === undefined ? null : (
            <span className="chat-err" role="alert">
              {error}
            </span>
          )}
          {state.busy ? (
            <button type="button" className="btn stop sm" disabled={!ready} onClick={stopReply}>
              {t('chat.stopReply')}
            </button>
          ) : null}
          <button
            type="button"
            className="btn pri sm"
            disabled={!ready || sending || text.trim() === ''}
            onClick={() => {
              void send();
            }}
          >
            {state.busy ? t('chat.enqueue') : t('chat.send')}
          </button>
        </div>
        {ready ? (
          <DirectorBar
            view={director.view}
            run={director.run}
            queued={queued.length}
            onFailure={setError}
          />
        ) : null}
      </div>
    </div>
  );
}
