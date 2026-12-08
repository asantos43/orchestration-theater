// SPDX-License-Identifier: MPL-2.0
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient, useApiConnection, useDaemonStores } from '../api-context.js';
import { useChatRuntime } from '../components/chat/chat-context.js';
import { scenarioHash } from '../keymap/scenario-route.js';
import { SAMPLE_DAEMON_ADDRESS } from '../sample.js';
import { useSidebarScenarios, type SidebarScenario } from '../scenario-items.js';
import { callBridge, readQuickChatBridge, type DesktopQuickChatBridge } from './desktop-bridge.js';
import { readLastScenario, rememberLastScenario } from './last-scenario.js';
import {
  sendQuickMessage,
  QuickSendError,
  type QuickDestination,
  type QuickTiming,
} from './send-quick.js';
import { useQuickMode } from './use-quick-mode.js';

/*
 * The quick chat screen (Phase 13, P6c): the route `#/quick`, the same page the app loads in its
 * small window (about 640 x 200 px), designed in the mockup (`#demo=quick*`, P6a). One text box,
 * one destination and a button. The message goes where `app.quick_chat.target` says (`new_chat`,
 * `last_scenario`, `ask`); the picker changes the destination of the current message only, never
 * the key (N459 item 8). The text never leaves this page but in the message itself: the app gets
 * the destination through the bridge, never the text.
 */

/** [proposta] The height the screen asks the window for: the box alone, and with the picker open (px). */
export const QUICK_HEIGHT_PX = 200;
export const QUICK_PICK_HEIGHT_PX = 352;

/** A destination as the screen holds it: the new chat has no name until the send. */
type Destination =
  | { readonly kind: 'new' }
  | { readonly kind: 'scenario'; readonly item: Pick<SidebarScenario, 'id' | 'name'> };

const NEW_CHAT: Destination = { kind: 'new' };

/** Key names and the close glyph: the same in every language, so not in the locale files. */
const KEY_ENTER = 'Enter';
const KEY_SHIFT_ENTER = 'Shift+Enter';
const KEY_ESC = 'Esc';
const KEY_UP = '↑';
const KEY_DOWN = '↓';
const CLOSE_GLYPH = '×';

function clock(language: string): string {
  try {
    return new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }).format(
      new Date(),
    );
  } catch {
    return '';
  }
}

function sameDestination(a: Destination | undefined, b: Destination | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  if (a.kind === 'new' || b.kind === 'new') return a.kind === b.kind;
  return a.item.id === b.item.id;
}

/** A sentence from the daemon or the client, without its closing full stop (the template adds it). */
function trimmed(text: string): string {
  return text.trim().replace(/[.\s]+$/, '');
}

export interface QuickChatProps {
  /** Timings of the send; the page uses the defaults, a test shortens them. */
  readonly timing?: Partial<QuickTiming> | undefined;
  /** The bridge of the app; by default the one the app put in the window, if any. */
  readonly bridge?: DesktopQuickChatBridge | undefined;
}

export function QuickChat(props: QuickChatProps) {
  const { t, i18n } = useTranslation();
  const client = useApiClient();
  const stores = useDaemonStores();
  const connection = useApiConnection();
  const runtime = useChatRuntime();
  const scenarios = useSidebarScenarios();
  const { mode, loaded: modeLoaded } = useQuickMode(client);
  const [bridge] = useState<DesktopQuickChatBridge | undefined>(
    () => props.bridge ?? readQuickChatBridge(),
  );

  const [text, setText] = useState('');
  const [phase, setPhase] = useState<'edit' | 'sending' | 'error'>('edit');
  const [error, setError] = useState('');
  const [choice, setChoice] = useState<Destination | undefined>(undefined);
  const [picking, setPicking] = useState(false);
  const [pickIndex, setPickIndex] = useState(0);
  const [need, setNeed] = useState(false);
  const [restored, setRestored] = useState(false);
  const [sentTo, setSentTo] = useState<{ label: string; scenarioId: string } | undefined>(
    undefined,
  );
  const [forcedOnline, setForcedOnline] = useState(false);
  const [sendingTo, setSendingTo] = useState('');

  const area = useRef<HTMLTextAreaElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const closedByEscape = useRef(false);
  const mounted = useRef(true);
  const openedChat = useRef<{ key: string; destination: string } | undefined>(undefined);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // ---- where the message goes ---------------------------------------------------------------

  const lastId = readLastScenario();
  const storeReady = stores === undefined || scenarios.loaded;
  const lastItem = scenarios.items.find((item) => item.id === lastId);
  const defaultDestination = useMemo<Destination | undefined>(() => {
    if (mode === 'ask') return undefined;
    if (mode === 'last_scenario' && lastItem !== undefined) {
      return { kind: 'scenario', item: { id: lastItem.id, name: lastItem.name } };
    }
    // [proposta] `last_scenario` with nothing used yet (or the last one archived): a new chat.
    return NEW_CHAT;
  }, [mode, lastItem]);
  const destination = choice ?? defaultDestination;
  const needsChoice = mode === 'ask' && destination === undefined;

  const options = useMemo<readonly Destination[]>(
    () => [
      NEW_CHAT,
      ...scenarios.items.map((item): Destination => ({
        kind: 'scenario',
        item: { id: item.id, name: item.name },
      })),
    ],
    [scenarios.items],
  );

  const labelOf = useCallback(
    (to: Destination): string => (to.kind === 'new' ? t('quick.newChat') : to.item.name),
    [t],
  );

  // ---- the daemon ---------------------------------------------------------------------------

  const unreachable = client === undefined || connection === 'retrying' || connection === 'closed';
  const offline = unreachable && !forcedOnline;
  useEffect(() => {
    if (connection === 'open') setForcedOnline(false);
  }, [connection]);
  const address = client === undefined ? SAMPLE_DAEMON_ADDRESS : new URL(client.url).host;

  const retry = useCallback((): void => {
    if (client === undefined) return;
    client.status().then(
      () => {
        if (mounted.current) setForcedOnline(true);
      },
      () => {
        // Still no daemon: the note stays.
      },
    );
  }, [client]);

  // ---- the app: height, draft and focus -----------------------------------------------------

  const hasText = text.trim() !== '';
  useEffect(() => {
    if (bridge !== undefined)
      callBridge(() => {
        bridge.draft(hasText);
      });
  }, [bridge, hasText]);
  useEffect(() => {
    if (bridge !== undefined) {
      const height = picking ? QUICK_PICK_HEIGHT_PX : QUICK_HEIGHT_PX;
      callBridge(() => {
        bridge.setHeight(height);
      });
    }
  }, [bridge, picking]);

  const focusBox = useCallback((): void => {
    const box = area.current;
    if (box === null) return;
    box.focus({ preventScroll: true });
    box.setSelectionRange(box.value.length, box.value.length);
  }, []);

  useEffect(() => {
    focusBox();
  }, [focusBox]);

  useEffect(() => {
    // The app hides the window and shows it again: the page lives on, so the draft is still here.
    const shown = (): void => {
      if (document.visibilityState === 'hidden') return;
      if (closedByEscape.current && area.current?.value.trim() !== '') setRestored(true);
      closedByEscape.current = false;
      if (area.current !== null && !area.current.readOnly) focusBox();
    };
    document.addEventListener('visibilitychange', shown);
    window.addEventListener('focus', shown);
    return () => {
      document.removeEventListener('visibilitychange', shown);
      window.removeEventListener('focus', shown);
    };
  }, [focusBox]);

  // ---- the picker ---------------------------------------------------------------------------

  const openPicker = useCallback(
    (warn: boolean): void => {
      const index = options.findIndex((option) => sameDestination(option, destination));
      setPickIndex(index < 0 ? 0 : index);
      setNeed(warn);
      setPicking(true);
    },
    [options, destination],
  );

  const closePicker = useCallback((): void => {
    setPicking(false);
    setNeed(false);
    requestAnimationFrame(() => chip.current?.focus());
  }, []);

  const choose = useCallback(
    (index: number): void => {
      const picked = options[index];
      if (picked === undefined) return;
      setChoice(picked);
      setPicking(false);
      setNeed(false);
      requestAnimationFrame(focusBox);
    },
    [options, focusBox],
  );

  useEffect(() => {
    if (picking) list.current?.focus();
  }, [picking]);

  // ---- send ---------------------------------------------------------------------------------

  const send = useCallback(async (): Promise<void> => {
    if (phase === 'sending' || offline || !hasText || client === undefined) return;
    if (!modeLoaded || !storeReady) return;
    if (destination === undefined) {
      openPicker(true);
      return;
    }
    const target: QuickDestination =
      destination.kind === 'new'
        ? { kind: 'new', name: t('quick.newChatName', { time: clock(i18n.language) }) }
        : { kind: 'scenario', id: destination.item.id, name: destination.item.name };
    // The same key after a failure: a chat that was opened is reused, not opened again.
    const signature = target.kind === 'new' ? 'new' : target.id;
    const pending = openedChat.current;
    const key = pending?.destination === signature ? pending.key : crypto.randomUUID();
    openedChat.current = { key, destination: signature };
    setPhase('sending');
    setError('');
    setSentTo(undefined);
    setSendingTo(
      target.kind === 'new'
        ? t('quick.destNew', { name: target.name })
        : t('quick.destScenario', { name: target.name }),
    );
    try {
      const sent = await sendQuickMessage({
        client,
        destination: target,
        text,
        idempotencyKey: key,
        socket: runtime.socket,
        timing: props.timing,
      });
      openedChat.current = undefined;
      rememberLastScenario(sent.scenarioId);
      if (!mounted.current) return;
      setText('');
      setChoice(undefined);
      setRestored(false);
      setPhase('edit');
      const label = target.name;
      if (bridge !== undefined) {
        callBridge(() => {
          bridge.sent({
            mode,
            target: target.kind === 'new' ? 'new_chat' : 'scenario',
            scenarioId: sent.scenarioId,
            label,
          });
        });
      } else {
        setSentTo({ label, scenarioId: sent.scenarioId });
      }
    } catch (failure) {
      if (!mounted.current) return;
      // The text stays in the box (N459 item 2): nothing here clears it.
      const reason = failure instanceof QuickSendError ? failure.reason : 'open';
      const said =
        failure instanceof QuickSendError
          ? failure.detail
          : failure instanceof Error
            ? failure.message
            : '';
      setError(t(`quick.errors.${reason}`, { detail: trimmed(said) || t('quick.errors.unknown') }));
      setPhase('error');
    }
  }, [
    phase,
    offline,
    hasText,
    client,
    modeLoaded,
    storeReady,
    destination,
    openPicker,
    t,
    i18n.language,
    text,
    runtime.socket,
    props.timing,
    bridge,
    mode,
  ]);

  // ---- keys ---------------------------------------------------------------------------------

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      if (picking) {
        closePicker();
        return;
      }
      if (phase === 'sending' || bridge === undefined) return;
      closedByEscape.current = true;
      callBridge(() => {
        bridge.close();
      });
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [picking, phase, bridge, closePicker]);

  const onBoxKey = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void send();
  };

  const onListKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const last = options.length - 1;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setPickIndex((now) =>
        event.key === 'ArrowDown' ? (now + 1) % options.length : (now + last) % options.length,
      );
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setPickIndex(event.key === 'Home' ? 0 : last);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(pickIndex);
    }
  };

  // ---- the screen ---------------------------------------------------------------------------

  const busy = phase === 'sending';
  const height = picking ? QUICK_PICK_HEIGHT_PX : QUICK_HEIGHT_PX;
  const kindWord = (item: SidebarScenario): string => t(`quick.kinds.${item.kind}`);

  const header = (
    <div className="qk-tit">
      <span className="lg" aria-hidden="true">
        {t('brand.logo')}
      </span>
      <span className="t">{t('quick.title')}</span>
      {restored ? <span className="badge">{t('quick.draftBadge')}</span> : null}
      {offline ? (
        <span className="badge err">{t('quick.noDaemon')}</span>
      ) : (
        <span className="badge ok">{t('quick.connected')}</span>
      )}
      {bridge === undefined ? null : (
        <button
          type="button"
          className="wb"
          title={t('quick.closeTitle')}
          aria-label={t('quick.closeLabel')}
          onClick={() => {
            if (busy) return;
            closedByEscape.current = true;
            callBridge(() => {
              bridge.close();
            });
          }}
        >
          {CLOSE_GLYPH}
        </button>
      )}
    </div>
  );

  let body;
  if (picking) {
    body = (
      <>
        <div className="qk-pickh">
          <b>{t('quick.pick.title')}</b>
          <span>
            <span className="qk-kbd">{KEY_UP}</span> <span className="qk-kbd">{KEY_DOWN}</span>{' '}
            {t('quick.pick.move')}
          </span>
          <span>
            <span className="qk-kbd">{KEY_ENTER}</span> {t('quick.pick.confirm')}
          </span>
          <span>
            <span className="qk-kbd">{KEY_ESC}</span> {t('quick.pick.back')}
          </span>
        </div>
        {need ? (
          <div className="note warn qk-pickw" role="alert">
            {t('quick.pick.need')}
          </div>
        ) : null}
        <div
          className="qk-pick"
          ref={list}
          role="listbox"
          tabIndex={0}
          aria-label={t('quick.pick.list')}
          aria-activedescendant={`qk-o${String(pickIndex)}`}
          onKeyDown={onListKey}
        >
          {options.map((option, index) => {
            const chosen = sameDestination(option, destination);
            const item =
              option.kind === 'scenario'
                ? scenarios.items.find((candidate) => candidate.id === option.item.id)
                : undefined;
            const isLast =
              mode === 'last_scenario' && option.kind === 'scenario' && option.item.id === lastId;
            return (
              <div key={option.kind === 'new' ? 'new' : option.item.id}>
                {index === 1 ? (
                  <div className="sp-h" role="presentation">
                    {t('quick.pick.scenarios')}
                  </div>
                ) : null}
                <div
                  id={`qk-o${String(index)}`}
                  className={`pal-i${index === pickIndex ? ' on' : ''}`}
                  role="option"
                  aria-selected={chosen}
                  onClick={() => {
                    choose(index);
                  }}
                >
                  <small>{item === undefined ? t('quick.pick.newTag') : kindWord(item)}</small>
                  <span>
                    {labelOf(option)}
                    <span className="sub">
                      {item === undefined ? t('quick.pick.newSub') : item.status}
                      {isLast ? ` · ${t('quick.pick.lastUsed')}` : ''}
                    </span>
                  </span>
                  {chosen ? <span className="qk-kbd">{t('quick.pick.chosen')}</span> : null}
                </div>
              </div>
            );
          })}
        </div>
      </>
    );
  } else {
    let note = null;
    if (offline) {
      note = (
        <div className="note err" role="alert">
          <span>{t('quick.offline', { address })}</span>
        </div>
      );
    } else if (phase === 'error') {
      note = (
        <div className="note err" role="alert">
          <span>{error}</span>
        </div>
      );
    } else if (sentTo !== undefined) {
      note = (
        <div className="note ok" role="status">
          <span>{t('quick.sentTo', { label: sentTo.label })}</span>
          <span className="sp" />
          <a className="btn sm" href={scenarioHash(sentTo.scenarioId)}>
            {t('quick.openSent')}
          </a>
        </div>
      );
    }
    const chipLabel =
      needsChoice || destination === undefined ? (
        t('quick.chooseDestination')
      ) : (
        <>
          {t('quick.to')} <b>{labelOf(destination)}</b>
          {mode === 'last_scenario' &&
          destination.kind === 'scenario' &&
          destination.item.id === lastId &&
          choice === undefined ? (
            <span className="faint"> {t('quick.lastTag')}</span>
          ) : null}
        </>
      );
    body = (
      <div className="qk-body">
        {note}
        <textarea
          ref={area}
          className="qk-ta"
          aria-label={t('quick.textLabel')}
          placeholder={t('quick.placeholder')}
          spellCheck={false}
          readOnly={busy}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setRestored(false);
            setSentTo(undefined);
            if (phase === 'error') setPhase('edit');
          }}
          onKeyDown={onBoxKey}
        />
        <div className="qk-foot">
          <button
            ref={chip}
            type="button"
            className={`chip qk-to${needsChoice ? ' need' : ''}`}
            aria-haspopup="listbox"
            aria-expanded={false}
            title={t('quick.chipTitle')}
            disabled={busy}
            onClick={() => {
              openPicker(false);
            }}
          >
            {chipLabel} ▾
          </button>
          {busy ? (
            <span className="qk-hints" role="status">
              <span>
                <i className="qk-spin" />
                {t('quick.sendingTo', { destination: sendingTo })}
              </span>
            </span>
          ) : (
            <span className="qk-hints">
              <span>
                <span className="qk-kbd">{KEY_ENTER}</span> {t('quick.hints.enter')}
              </span>
              <span>
                <span className="qk-kbd">{KEY_SHIFT_ENTER}</span> {t('quick.hints.shift')}
              </span>
              {bridge === undefined ? null : (
                <span>
                  <span className="qk-kbd">{KEY_ESC}</span> {t('quick.hints.esc')}
                </span>
              )}
            </span>
          )}
          {busy ? (
            <button type="button" className="btn pri sm" disabled>
              <i className="qk-spin" />
              {t('quick.sending')}
            </button>
          ) : offline ? (
            <button
              type="button"
              className="btn sm"
              disabled={client === undefined}
              onClick={retry}
            >
              {t('quick.retry')}
            </button>
          ) : (
            <button
              type="button"
              className="btn pri sm"
              disabled={!hasText || !modeLoaded || !storeReady}
              onClick={() => {
                void send();
              }}
            >
              {phase === 'error' ? t('quick.sendAgain') : t('quick.send')}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`qk-root${bridge === undefined ? '' : ' embedded'}`}>
      <div
        className={`qk-win${picking ? ' pick' : ''}`}
        role="dialog"
        aria-label={picking ? t('quick.pick.dialog') : t('quick.title')}
        style={{ height: `${String(height)}px` }}
      >
        {header}
        {body}
      </div>
    </div>
  );
}
