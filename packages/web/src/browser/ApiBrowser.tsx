// SPDX-License-Identifier: MPL-2.0
import type { ApiClient, BrowserOutgoing, BrowserSocket, ConnectionState } from '@otheater/client';
import type { BrowserServerMessage } from '@otheater/protocol';
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
  type WheelEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useActiveScenarioId } from '../active-scenario.js';
import { Badge } from '../components/ui.js';
import {
  addressToOpen,
  buttonName,
  INITIAL_SCREEN,
  keyToSend,
  moveGate,
  pagePoint,
  reduceScreen,
  type ScreenModel,
} from './model.js';
import { BrowserBar, BrowserNote } from './parts.js';
import { useBrowserRuntime, useBrowserScreenMode } from './runtime.js';

/** The longest silence between two `mouse move` frames the page sends, in milliseconds. [proposta] */
const MOVE_GAP_MS = 40;

/**
 * The "Browser" tab in the `api` data mode (P16 of docs/32): the page the agent works in, as the
 * frames of `WS /v1/scenarios/{id}/browser`, with the mouse and the keyboard of the Producer when
 * the Producer takes the control. One socket per scenario while the tab is open; closing the tab
 * gives the control back, and the page goes on in the daemon.
 */
export function ApiBrowser(props: { readonly client: ApiClient }) {
  const { t } = useTranslation();
  const scenarioId = useActiveScenarioId();
  const mode = useBrowserScreenMode(props.client);
  if (scenarioId === undefined) return <BrowserNote text={t('browser.noScenario')} />;
  // Nothing is opened before the daemon says whether the screen is on.
  if (mode === undefined) return null;
  if (mode === 'off') return <BrowserNote text={t('browser.off')} />;
  return <LiveBrowser key={scenarioId} client={props.client} scenarioId={scenarioId} />;
}

function LiveBrowser(props: { readonly client: ApiClient; readonly scenarioId: string }) {
  const { t } = useTranslation();
  const runtime = useBrowserRuntime();
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [screen, setScreen] = useState<ScreenModel>(INITIAL_SCREEN);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const socket = useRef<BrowserSocket | undefined>(undefined);
  const view = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const gate = useRef(moveGate(MOVE_GAP_MS));

  const send = (message: BrowserOutgoing): void => {
    try {
      socket.current?.send(message);
      setProblem(undefined);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };

  useEffect(() => {
    const made = props.client.browser(props.scenarioId, runtime.socket);
    socket.current = made;
    const stops = [
      made.onState((state) => {
        setConnection(state);
      }),
      made.onMessage((message: BrowserServerMessage) => {
        setScreen((model) => reduceScreen(model, message));
      }),
    ];
    made.start();
    // Remembered by the socket until it opens, and sent again after a drop.
    made.send({ type: 'watch' });
    // A tab nobody sees does not pay for a screencast.
    const onVisibility = (): void => {
      try {
        made.send({ type: document.hidden ? 'unwatch' : 'watch' });
      } catch {
        // The next drop and reconnection sends the right one again.
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      for (const stop of stops) stop();
      made.close();
      if (socket.current === made) socket.current = undefined;
    };
    // The options of the runtime are read when the socket is made.
  }, [props.client, props.scenarioId]);

  const mine = screen.control === 'producer';
  const canTake = screen.mode === 'control' && screen.page !== null && !mine;
  const frame = screen.frame;

  const pointAt = (event: { clientX: number; clientY: number }) => {
    const box = picture.current?.getBoundingClientRect();
    if (box === undefined || frame === undefined) return undefined;
    return pagePoint(event, box, frame);
  };

  const onMouse = (action: 'down' | 'up') => (event: MouseEvent) => {
    if (!mine) return;
    const at = pointAt(event);
    if (at === undefined) return;
    event.preventDefault();
    if (action === 'down') view.current?.focus();
    send({
      type: 'mouse',
      action,
      ...at,
      button: buttonName(event.button),
      clickCount: Math.min(Math.max(event.detail, 1), 3),
    });
  };
  const onMove = (event: MouseEvent): void => {
    if (!mine || !gate.current(Date.now())) return;
    const at = pointAt(event);
    if (at !== undefined) send({ type: 'mouse', action: 'move', ...at });
  };
  const onWheel = (event: WheelEvent): void => {
    if (!mine) return;
    const at = pointAt(event);
    if (at === undefined) return;
    send({
      type: 'mouse',
      action: 'wheel',
      ...at,
      deltaX: Math.round(event.deltaX),
      deltaY: Math.round(event.deltaY),
    });
  };
  const onKey = (action: 'down' | 'up') => (event: KeyboardEvent) => {
    if (!mine) return;
    const key = keyToSend(event.key);
    if (key === undefined) return;
    event.preventDefault();
    send({ type: 'key', action, key });
  };
  const onPaste = (event: ClipboardEvent): void => {
    if (!mine) return;
    const text = event.clipboardData.getData('text');
    if (text === '') return;
    event.preventDefault();
    send({ type: 'text', text });
  };

  const connected = connection === 'open';
  const status = (() => {
    if (!connected) return <Badge tone="warn">{t(`browser.connection.${connection}`)}</Badge>;
    if (!screen.available) return <Badge tone="warn">{t('browser.unavailable')}</Badge>;
    if (screen.page === null) return <Badge>{t('browser.noPage')}</Badge>;
    if (mine) return <Badge tone="run">{t('browser.youControl')}</Badge>;
    if (frame === undefined) return <Badge>{t('browser.waiting')}</Badge>;
    return (
      <Badge tone="run">{t('browser.live', { width: frame.width, height: frame.height })}</Badge>
    );
  })();

  return (
    <>
      <BrowserBar
        holder={screen.control}
        canTake={connected && canTake}
        canGive={connected && mine}
        view={screen.mode === 'view'}
        onTake={() => {
          send({ type: 'take' });
        }}
        onRelease={() => {
          send({ type: 'release' });
        }}
      />
      <div className="br">
        <AddressBar
          url={screen.page?.url ?? ''}
          title={screen.page?.title ?? ''}
          editable={connected && mine}
          onGo={(typed) => {
            const url = addressToOpen(typed);
            if (url !== undefined) send({ type: 'navigate', url });
          }}
        />
        <div
          ref={view}
          className={mine ? 'br-view mine' : 'br-view'}
          tabIndex={mine ? 0 : -1}
          aria-label={t('browser.viewLabel')}
          onMouseDown={onMouse('down')}
          onMouseUp={onMouse('up')}
          onMouseMove={onMove}
          onWheel={onWheel}
          onKeyDown={onKey('down')}
          onKeyUp={onKey('up')}
          onPaste={onPaste}
          onContextMenu={(event) => {
            if (mine) event.preventDefault();
          }}
        >
          {frame === undefined ? (
            <div className="br-empty">
              {screen.page === null ? t('browser.emptyNoPage') : t('browser.emptyWaiting')}
            </div>
          ) : (
            <img
              ref={picture}
              className="br-frame"
              src={frame.src}
              alt={screen.page?.title ?? ''}
              draggable={false}
              width={frame.width}
              height={frame.height}
            />
          )}
          <span className="br-cap">{status}</span>
        </div>
      </div>
      {(problem ?? screen.error) === undefined ? null : (
        <div className="note warn" role="alert">
          {problem ?? screen.error}
        </div>
      )}
    </>
  );
}

/** The address of the page. Editable while the Producer holds it; Enter opens what was typed. */
function AddressBar(props: {
  readonly url: string;
  readonly title: string;
  readonly editable: boolean;
  readonly onGo: (typed: string) => void;
}) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState<string | undefined>(undefined);
  // The page moved by itself (a link, the agent): the address follows, unless the Producer is typing.
  useEffect(() => {
    setTyped(undefined);
  }, [props.url]);
  return (
    <div className="br-bar">
      <input
        className="in br-url"
        aria-label={t('browser.address')}
        placeholder={t('browser.addressPlaceholder')}
        readOnly={!props.editable}
        title={props.title}
        value={typed ?? props.url}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && props.editable && typed !== undefined) {
            props.onGo(typed);
          }
        }}
      />
    </div>
  );
}
