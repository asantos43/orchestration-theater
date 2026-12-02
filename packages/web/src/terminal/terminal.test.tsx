// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import {
  createIndicationRegistry,
  type FetchLike,
  type IndicationRegistry,
  type WebSocketConstructor,
  type WebSocketEventLike,
  type WebSocketLike,
} from '@otheater/client';
import type { TerminalInfo } from '@otheater/protocol';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { publishActiveScenarioId } from '../active-scenario.js';
import { ApiContext } from '../api-context.js';
import { IndicationsContext } from '../components/chat/chat-context.js';
import { createWebI18n } from '../i18n.js';
import { TerminalPane } from '../panes/TerminalPane.js';
import { click, createTestSession, FakeDaemon, query, settle } from '../test-support.js';
import { TerminalRuntimeContext } from './runtime.js';
import type { TerminalSize, TerminalView } from './xterm-view.js';

/**
 * The Terminal tab of the web (P13b of docs/32) over a fake daemon, a fake `WebSocket` and a fake
 * screen (the DOM of the tests has no canvas for xterm.js): the sessions, the replay by offset, the
 * line editor of a session with no pseudo-terminal, the frames of the buttons and the indication.
 */

class TestSocket implements WebSocketLike {
  readyState = 0;
  url = '';
  readonly sent: string[] = [];
  readonly #listeners = new Map<string, ((event: WebSocketEventLike) => void)[]>();

  addEventListener(type: string, listener: (event: WebSocketEventLike) => void): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }

  send(data: string): void {
    if (this.readyState !== 1) throw new Error('the fake socket is not open');
    this.sent.push(data);
  }

  close(code?: number): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.#emit('close', { code: code ?? 1005, reason: '' });
  }

  open(): void {
    this.readyState = 1;
    this.#emit('open', {});
  }

  receive(frame: unknown): void {
    act(() => {
      this.#emit('message', { data: JSON.stringify(frame) });
    });
  }

  frames(type?: string): Record<string, unknown>[] {
    return this.sent
      .map((frame) => JSON.parse(frame) as Record<string, unknown>)
      .filter((frame) => type === undefined || frame.type === type);
  }

  #emit(type: string, event: WebSocketEventLike): void {
    for (const listener of this.#listeners.get(type) ?? []) listener(event);
  }
}

/** A screen that keeps what is written and lets the test type, select and resize. */
class FakeView implements TerminalView {
  written = '';
  resets = 0;
  clears = 0;
  disposed = false;
  size: TerminalSize = { cols: 100, rows: 30 };
  #selection = '';
  readonly #data = new Set<(data: string) => void>();
  readonly #select = new Set<() => void>();
  readonly #resize = new Set<(size: TerminalSize) => void>();

  write(data: string): void {
    this.written += data;
  }
  reset(): void {
    this.resets += 1;
    this.written = '';
  }
  clear(): void {
    this.clears += 1;
  }
  focus(): void {
    // Nothing to focus in the fake.
  }
  fit(): TerminalSize | undefined {
    return this.size;
  }
  selection(): string {
    return this.#selection;
  }
  clearSelection(): void {
    this.#selection = '';
  }
  onData(listener: (data: string) => void): () => void {
    this.#data.add(listener);
    return () => this.#data.delete(listener);
  }
  onSelection(listener: () => void): () => void {
    this.#select.add(listener);
    return () => this.#select.delete(listener);
  }
  onResize(listener: (size: TerminalSize) => void): () => void {
    this.#resize.add(listener);
    return () => this.#resize.delete(listener);
  }
  dispose(): void {
    this.disposed = true;
  }

  type(data: string): void {
    act(() => {
      for (const listener of this.#data) listener(data);
    });
  }
  select(text: string): void {
    this.#selection = text;
    act(() => {
      for (const listener of this.#select) listener();
    });
  }
  resize(size: TerminalSize): void {
    this.size = size;
    act(() => {
      for (const listener of this.#resize) listener(size);
    });
  }
}

function info(id: string, over: Partial<TerminalInfo> = {}): TerminalInfo {
  return {
    id,
    scenarioId: 'S1',
    origin: 'producer',
    label: 'shell',
    state: 'running',
    exitCode: null,
    signal: null,
    cols: 100,
    rows: 30,
    pty: false,
    place: 'sandbox',
    startedAt: 1,
    outputBytes: 0,
    ...over,
  };
}

/** How many times the fake daemon answered `GET /v1/config`. */
let configServed = 0;

function terminalDaemon(config: Record<string, unknown> = {}): FetchLike {
  const daemon = new FakeDaemon();
  return (url, init) => {
    const { pathname } = new URL(url);
    if (init.method === 'POST' && pathname === '/v1/terminal-tickets') {
      return Promise.resolve(Response.json({ ticket: 't'.repeat(32), expiresInMs: 60_000 }));
    }
    if (pathname === '/v1/config') {
      configServed += 1;
      return Promise.resolve(Response.json({ config, redactedPaths: [] }));
    }
    return daemon.fetch(url, init);
  };
}

interface Mounted {
  readonly container: HTMLElement;
  readonly sockets: TestSocket[];
  readonly views: FakeView[];
  readonly registry: IndicationRegistry;
  unmount(): void;
}

let mounted: Mounted | undefined;

afterEach(() => {
  configServed = 0;
  mounted?.unmount();
  mounted = undefined;
  publishActiveScenarioId(undefined);
});

async function mount(fetch: FetchLike, scenarioId: string | undefined = 'S1'): Promise<Mounted> {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  publishActiveScenarioId(scenarioId);
  const sockets: TestSocket[] = [];
  class Made extends TestSocket {
    constructor(url: string) {
      super();
      this.url = url;
      sockets.push(this);
    }
  }
  const webSocket: WebSocketConstructor = Made;
  const views: FakeView[] = [];
  const registry = createIndicationRegistry();
  const session = createTestSession(fetch);
  const i18n = await createWebI18n('en');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(
      <StrictMode>
        <I18nextProvider i18n={i18n}>
          <ApiContext.Provider value={session}>
            <TerminalRuntimeContext.Provider
              value={{
                socket: { webSocket, initialDelayMs: 1 },
                createView: () => {
                  const view = new FakeView();
                  views.push(view);
                  return view;
                },
              }}
            >
              <IndicationsContext.Provider value={registry}>
                <TerminalPane />
              </IndicationsContext.Provider>
            </TerminalRuntimeContext.Provider>
          </ApiContext.Provider>
        </I18nextProvider>
      </StrictMode>,
    );
  });
  const result: Mounted = {
    container,
    sockets,
    views,
    registry,
    unmount() {
      act(() => {
        root.unmount();
      });
      session.stores.close();
      container.remove();
    },
  };
  mounted = result;
  return result;
}

/** The socket that stays open (StrictMode makes and closes a first one), opened. */
async function connect(app: Mounted): Promise<TestSocket> {
  await settle(() => app.sockets.some((s) => s.readyState === 0), 'a terminal socket');
  const socket = app.sockets.find((s) => s.readyState === 0);
  if (socket === undefined) throw new Error('no socket');
  act(() => {
    socket.open();
  });
  return socket;
}

function screen(app: Mounted): FakeView {
  const view = app.views.find((v) => !v.disposed);
  if (view === undefined) throw new Error('no screen');
  return view;
}

/** The buttons of the bar after the session tabs: new, close, indicate, stop, clear. */
function bar(app: Mounted): HTMLButtonElement[] {
  return [...app.container.querySelectorAll<HTMLButtonElement>('.rowbar > button')];
}

/** One button of the bar, by its position in `bar`. */
function barButton(app: Mounted, index: number): HTMLButtonElement {
  const button = bar(app)[index];
  if (button === undefined) throw new Error(`no button ${String(index)} in the bar`);
  return button;
}

function tabs(app: Mounted): string[] {
  return [...app.container.querySelectorAll('#term-tabs button')].map((b) => b.textContent);
}

describe('the Terminal tab in the api mode', () => {
  it('asks for a ticket for the scenario and attaches to the first running session', async () => {
    const app = await mount(terminalDaemon({ app: { terminal: 'sandbox' } }));
    const socket = await connect(app);
    expect(socket.url).toContain('/v1/scenarios/S1/terminal');
    socket.receive({
      type: 'sessions',
      sessions: [
        info('T2', { origin: 'actor', label: 'D2', state: 'exited', exitCode: 0, startedAt: 1 }),
        info('T1', { startedAt: 2 }),
      ],
    });
    expect(socket.frames('attach')).toEqual([{ type: 'attach', terminalId: 'T1' }]);
    await settle(() => tabs(app).length === 2, 'the session tabs');
    // In the order they started: the Actor's session first, by its role; the shell by its number.
    expect(tabs(app)[0]).toBe('D2');
    expect(tabs(app)[1]).toMatch(/ ●$/);
    expect(app.container.querySelector('#term-tabs button.on')?.textContent).toContain('●');
  });

  it('writes the buffer once, even when it comes again after a reconnection', async () => {
    const app = await mount(terminalDaemon());
    const socket = await connect(app);
    socket.receive({ type: 'sessions', sessions: [info('T1')] });
    socket.receive({ type: 'attached', terminal: info('T1') });
    await settle(() => app.views.some((v) => !v.disposed), 'the screen');
    socket.receive({ type: 'output', terminalId: 'T1', offset: 0, data: 'hello ' });
    socket.receive({ type: 'output', terminalId: 'T1', offset: 6, data: 'world' });
    socket.receive({ type: 'output', terminalId: 'T1', offset: 0, data: 'hello world' });
    socket.receive({ type: 'output', terminalId: 'T2', offset: 0, data: 'other' });
    expect(screen(app).written).toBe('hello world');
  });

  it('edits a line on the page for a session with no pseudo-terminal', async () => {
    const app = await mount(terminalDaemon());
    const socket = await connect(app);
    socket.receive({ type: 'sessions', sessions: [info('T1', { pty: false })] });
    socket.receive({ type: 'attached', terminal: info('T1', { pty: false }) });
    await settle(() => app.views.some((v) => !v.disposed), 'the screen');
    const view = screen(app);
    view.type('lsx');
    view.type('\x7f');
    expect(view.written).toBe('lsx\b \b');
    expect(socket.frames('input')).toEqual([]);
    view.type('\r');
    expect(socket.frames('input')).toEqual([{ type: 'input', terminalId: 'T1', data: 'ls\n' }]);
  });

  it('sends each key to a session with a pseudo-terminal, and Ctrl+C on Stop', async () => {
    const app = await mount(terminalDaemon());
    const socket = await connect(app);
    socket.receive({ type: 'sessions', sessions: [info('T1', { pty: true })] });
    socket.receive({ type: 'attached', terminal: info('T1', { pty: true }) });
    await settle(() => app.views.some((v) => !v.disposed), 'the screen');
    screen(app).type('l');
    expect(socket.frames('input')).toEqual([{ type: 'input', terminalId: 'T1', data: 'l' }]);
    expect(screen(app).written).toBe('');
    click(barButton(app, 3));
    expect(socket.frames('input').at(-1)).toEqual({
      type: 'input',
      terminalId: 'T1',
      data: '\x03',
    });
  });

  it('closes a session with no pseudo-terminal on Stop', async () => {
    const app = await mount(terminalDaemon());
    const socket = await connect(app);
    socket.receive({ type: 'sessions', sessions: [info('T1')] });
    await settle(() => tabs(app).length === 1, 'the tab');
    click(barButton(app, 3));
    expect(socket.frames('close')).toEqual([{ type: 'close', terminalId: 'T1' }]);
  });

  it('opens a session with the size of the screen and moves to it', async () => {
    const app = await mount(terminalDaemon());
    const socket = await connect(app);
    socket.receive({ type: 'sessions', sessions: [info('T1')] });
    await settle(() => app.views.some((v) => !v.disposed) && tabs(app).length === 1, 'the tab');
    click(barButton(app, 0));
    const open = socket.frames('open')[0];
    expect(open).toMatchObject({ type: 'open', cols: 100, rows: 30 });
    const clientId = String(open?.clientId);
    socket.receive({ type: 'opened', terminal: info('T3', { startedAt: 5 }), clientId });
    expect(socket.frames('detach')).toEqual([{ type: 'detach', terminalId: 'T1' }]);
    await settle(() => tabs(app).length === 2, 'two tabs');
    expect(app.container.querySelector('#term-tabs button.on')).toBe(
      app.container.querySelectorAll('#term-tabs button')[1],
    );
    // An `opened` of another page is listed and does not take the screen.
    socket.receive({ type: 'opened', terminal: info('T4', { startedAt: 6 }), clientId: 'other' });
    await settle(() => tabs(app).length === 3, 'three tabs');
    expect(socket.frames('detach')).toHaveLength(1);
  });

  it('moves between sessions and resizes the one on screen', async () => {
    const app = await mount(terminalDaemon());
    const socket = await connect(app);
    socket.receive({
      type: 'sessions',
      sessions: [info('T1', { startedAt: 1 }), info('T2', { startedAt: 2, pty: true })],
    });
    socket.receive({ type: 'attached', terminal: info('T1') });
    await settle(() => tabs(app).length === 2 && app.views.some((v) => !v.disposed), 'the tabs');
    click(app.container.querySelectorAll('#term-tabs button')[1] as HTMLButtonElement);
    expect(socket.frames('detach')).toEqual([{ type: 'detach', terminalId: 'T1' }]);
    expect(socket.frames('attach').at(-1)).toEqual({ type: 'attach', terminalId: 'T2' });
    socket.receive({ type: 'attached', terminal: info('T2', { pty: true, cols: 80, rows: 24 }) });
    // The screen is wider than the session: the page asks for its size.
    expect(socket.frames('resize').at(-1)).toEqual({
      type: 'resize',
      terminalId: 'T2',
      cols: 100,
      rows: 30,
    });
    socket.receive({ type: 'resized', terminalId: 'T2', cols: 100, rows: 30, applied: true });
    screen(app).resize({ cols: 120, rows: 40 });
    expect(socket.frames('resize').at(-1)).toEqual({
      type: 'resize',
      terminalId: 'T2',
      cols: 120,
      rows: 40,
    });
  });

  it('shows the end of a session and closes the tab of an ended one by detaching', async () => {
    const app = await mount(terminalDaemon());
    const socket = await connect(app);
    socket.receive({
      type: 'sessions',
      sessions: [info('T1', { startedAt: 1 }), info('T2', { startedAt: 2 })],
    });
    socket.receive({ type: 'attached', terminal: info('T1') });
    await settle(() => tabs(app).length === 2 && app.views.some((v) => !v.disposed), 'the tabs');
    socket.receive({ type: 'exit', terminalId: 'T1', exitCode: 2, signal: null });
    expect(screen(app).written).toContain('\x1b[33m');
    await settle(() => !(tabs(app)[0] ?? '').includes('●'), 'the ended session');
    click(query(app.container, '#term-close'));
    expect(socket.frames('close')).toEqual([]);
    expect(socket.frames('detach')).toEqual([{ type: 'detach', terminalId: 'T1' }]);
    expect(socket.frames('attach').at(-1)).toEqual({ type: 'attach', terminalId: 'T2' });
    await settle(() => tabs(app).length === 1, 'one tab');
  });

  it('turns a selection into a terminal_snippet indication', async () => {
    const app = await mount(terminalDaemon({ terminal: { snippet: { max_lines: 2 } } }));
    const socket = await connect(app);
    socket.receive({ type: 'sessions', sessions: [info('T1')] });
    await settle(() => app.views.some((v) => !v.disposed) && tabs(app).length === 1, 'the tab');
    const indicate = query(app.container, '#term-ind') as HTMLButtonElement;
    expect(indicate.disabled).toBe(true);
    screen(app).select('one\n\n two \nFAIL tests/login.spec.ts\n');
    await settle(() => !indicate.disabled, 'the indicate button');
    // `terminal.snippet.max_lines: 2` keeps the last two lines (`keep: tail`, the default).
    let ticks = 0;
    await settle(() => configServed > 0 && (ticks += 1) > 3, 'the configuration');
    click(indicate);
    const [added] = app.registry.list();
    expect(added).toMatchObject({
      kind: 'terminal_snippet',
      tab: 'terminal',
      detail: 'two',
      content: 'two\nFAIL tests/login.spec.ts',
    });
    expect(indicate.disabled).toBe(true);
  });

  it('opens no socket with app.terminal off', async () => {
    const app = await mount(terminalDaemon({ app: { terminal: 'off' } }));
    await settle(() => app.container.querySelector('#term-state') !== null, 'the state');
    await settle(
      () =>
        app.sockets.every((s) => s.readyState === 3) && app.container.textContent.includes('off'),
      'the closed tab',
    );
    expect(bar(app)[0]?.disabled).toBe(true);
  });

  it('says there is no scenario when none is picked', async () => {
    const app = await mount(terminalDaemon(), undefined);
    expect(app.container.querySelector('.term-screen')).not.toBeNull();
    expect(app.sockets).toEqual([]);
  });
});
