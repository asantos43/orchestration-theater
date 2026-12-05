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
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishActiveScenarioId } from '../active-scenario.js';
import { ApiContext } from '../api-context.js';
import { createWebI18n } from '../i18n.js';
import { IndicationsContext } from '../components/chat/chat-context.js';
import { BrowserPane } from '../panes/BrowserPane.js';
import { click, createTestSession, FakeDaemon, query, settle } from '../test-support.js';
import { BrowserRuntimeContext } from './runtime.js';

/**
 * The Browser tab of the web (P16 of docs/32) over a fake daemon and a fake `WebSocket`: the ticket,
 * the first picture, the control of the Producer and what the mouse and the keyboard send.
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

const PAGE = { url: 'http://localhost:3000/login', title: 'Sign in' };

function stateOf(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'state',
    scenarioId: 'S1',
    mode: 'control',
    control: 'agent',
    page: PAGE,
    available: true,
    ...over,
  };
}

function frameOf(seq: number): Record<string, unknown> {
  return { type: 'frame', seq, width: 1280, height: 720, mimeType: 'image/jpeg', data: 'AAAA' };
}

let ticketsAsked = 0;

function browserDaemon(config: Record<string, unknown> = {}): FetchLike {
  const daemon = new FakeDaemon();
  return (url, init) => {
    const { pathname } = new URL(url);
    if (init.method === 'POST' && pathname === '/v1/browser-tickets') {
      ticketsAsked += 1;
      return Promise.resolve(Response.json({ ticket: 't'.repeat(32), expiresInMs: 60_000 }));
    }
    if (pathname === '/v1/config') {
      return Promise.resolve(Response.json({ config, redactedPaths: [] }));
    }
    return daemon.fetch(url, init);
  };
}

interface Mounted {
  readonly container: HTMLElement;
  readonly sockets: TestSocket[];
  unmount(): void;
}

let mounted: Mounted | undefined;
/** The tray of the chat, as the tab sees it; a new one for each test. */
let tray: IndicationRegistry = createIndicationRegistry();

/** happy-dom lays nothing out: the picture is drawn 640x360 at the corner, for a frame of 1280x720. */
const PICTURE_BOX = {
  left: 0,
  top: 0,
  right: 640,
  bottom: 360,
  width: 640,
  height: 360,
  x: 0,
  y: 0,
} as DOMRect;

let restoreBox: (() => void) | undefined;

beforeEach(() => {
  tray = createIndicationRegistry();
  const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(PICTURE_BOX);
  restoreBox = () => {
    spy.mockRestore();
  };
});

afterEach(() => {
  restoreBox?.();
  ticketsAsked = 0;
  mounted?.unmount();
  mounted = undefined;
  publishActiveScenarioId(undefined);
});

async function mount(fetch: FetchLike, scenarioId: string | null = 'S1'): Promise<Mounted> {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  publishActiveScenarioId(scenarioId ?? undefined);
  const sockets: TestSocket[] = [];
  class Made extends TestSocket {
    constructor(url: string) {
      super();
      this.url = url;
      sockets.push(this);
    }
  }
  const webSocket: WebSocketConstructor = Made;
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
            <IndicationsContext.Provider value={tray}>
              <BrowserRuntimeContext.Provider value={{ socket: { webSocket, initialDelayMs: 1 } }}>
                <BrowserPane />
              </BrowserRuntimeContext.Provider>
            </IndicationsContext.Provider>
          </ApiContext.Provider>
        </I18nextProvider>
      </StrictMode>,
    );
  });
  const result: Mounted = {
    container,
    sockets,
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
  await settle(() => app.sockets.some((s) => s.readyState === 0), 'a browser socket');
  const socket = app.sockets.find((s) => s.readyState === 0);
  if (socket === undefined) throw new Error('no socket');
  act(() => {
    socket.open();
  });
  return socket;
}

function buttons(app: Mounted): { take: HTMLButtonElement; release: HTMLButtonElement } {
  const [take, release] = [...app.container.querySelectorAll<HTMLButtonElement>('.rowbar > .btn')];
  if (take === undefined || release === undefined) throw new Error('no control buttons');
  return { take, release };
}

function fire(target: Element, event: Event): void {
  act(() => {
    target.dispatchEvent(event);
  });
}

function mouse(type: string, init: MouseEventInit = {}): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, ...init });
}

/** The tab with the daemon's state and a first picture, and the Producer holding the page. */
async function holding(config: Record<string, unknown> = {}): Promise<{
  app: Mounted;
  socket: TestSocket;
  view: HTMLElement;
}> {
  const app = await mount(browserDaemon(config));
  const socket = await connect(app);
  socket.receive(stateOf());
  socket.receive(frameOf(1));
  click(buttons(app).take);
  socket.receive({ type: 'control', holder: 'producer', reason: 'taken' });
  return { app, socket, view: query(app.container, '.br-view') };
}

describe('the Browser tab in the api mode', () => {
  it('asks for a ticket for the scenario, opens the socket and asks for the frames', async () => {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    expect(socket.url).toContain('/v1/scenarios/S1/browser');
    expect(ticketsAsked).toBeGreaterThan(0);
    expect(socket.frames('watch')).toHaveLength(1);
  });

  it('shows the page and the last picture of the screencast', async () => {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    socket.receive(stateOf());
    socket.receive(frameOf(1));
    socket.receive(frameOf(2));
    const picture = query(app.container, '.br-frame') as HTMLImageElement;
    expect(picture.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA');
    expect((query(app.container, '.br-url') as HTMLInputElement).value).toBe(PAGE.url);
    expect(app.container.querySelector('.br-cap')?.textContent).toContain('1280×720');
  });

  it('says there is no page yet, and cannot take the control of nothing', async () => {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    socket.receive(stateOf({ page: null }));
    expect(app.container.querySelector('.br-frame')).toBeNull();
    expect(app.container.textContent).toContain('has not opened a page');
    expect(buttons(app).take.disabled).toBe(true);
  });

  it('says the daemon cannot show the screen when it cannot', async () => {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    socket.receive(stateOf({ available: false }));
    expect(app.container.querySelector('.br-cap')?.textContent).toContain('cannot show the screen');
  });

  it('sends nothing of the mouse and the keyboard while the agent holds the page', async () => {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    socket.receive(stateOf());
    socket.receive(frameOf(1));
    const view = query(app.container, '.br-view');
    const picture = query(app.container, '.br-frame');
    fire(picture, mouse('mousedown', { clientX: 320, clientY: 180 }));
    fire(view, new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }));
    expect(socket.frames('mouse')).toHaveLength(0);
    expect(socket.frames('key')).toHaveLength(0);
  });

  it('takes the control, and gives it back, with the buttons', async () => {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    socket.receive(stateOf());
    socket.receive(frameOf(1));
    const { take, release } = buttons(app);
    expect(take.disabled).toBe(false);
    expect(release.disabled).toBe(true);
    click(take);
    expect(socket.frames('take')).toHaveLength(1);
    socket.receive({ type: 'control', holder: 'producer', reason: 'taken' });
    expect(buttons(app).take.disabled).toBe(true);
    expect(buttons(app).release.disabled).toBe(false);
    expect(app.container.querySelector('.br-cap')?.textContent).toContain('you are in control');
    click(buttons(app).release);
    expect(socket.frames('release')).toHaveLength(1);
    socket.receive({ type: 'control', holder: 'agent', reason: 'released' });
    expect(buttons(app).take.disabled).toBe(false);
  });

  it('sends the mouse in the pixels of the frame while the Producer holds the page', async () => {
    const { app, socket, view } = await holding();
    const picture = query(app.container, '.br-frame');
    fire(picture, mouse('mousedown', { clientX: 320, clientY: 180, button: 2, detail: 2 }));
    fire(picture, mouse('mouseup', { clientX: 320, clientY: 180, button: 2 }));
    expect(socket.frames('mouse')).toEqual([
      { type: 'mouse', action: 'down', x: 640, y: 360, button: 'right', clickCount: 2 },
      { type: 'mouse', action: 'up', x: 640, y: 360, button: 'right', clickCount: 1 },
    ]);
    // happy-dom's WheelEvent is no MouseEvent (it has no clientX), so a wheel is a mouse event of
    // the type 'wheel' with the deltas set by hand.
    const wheel = mouse('wheel', { clientX: 640, clientY: 0 });
    Object.defineProperties(wheel, { deltaX: { value: 0 }, deltaY: { value: 120 } });
    fire(view, wheel);
    expect(socket.frames('mouse').at(-1)).toMatchObject({
      action: 'wheel',
      x: 1280,
      y: 0,
      deltaY: 120,
    });
  });

  it('lets few `mouse move` through', async () => {
    const { app, socket } = await holding();
    const picture = query(app.container, '.br-frame');
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(10_000);
    fire(picture, mouse('mousemove', { clientX: 10, clientY: 10 }));
    now.mockReturnValue(10_010);
    fire(picture, mouse('mousemove', { clientX: 20, clientY: 20 }));
    now.mockReturnValue(10_100);
    fire(picture, mouse('mousemove', { clientX: 30, clientY: 30 }));
    now.mockRestore();
    expect(socket.frames('mouse').map((m) => [m.action, m.x])).toEqual([
      ['move', 20],
      ['move', 60],
    ]);
  });

  it('sends the keys as the browser names them and what is pasted as text', async () => {
    const { socket, view } = await holding();
    fire(view, new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    fire(view, new KeyboardEvent('keyup', { key: 'Enter', bubbles: true, cancelable: true }));
    fire(view, new KeyboardEvent('keydown', { key: 'Dead', bubbles: true, cancelable: true }));
    expect(socket.frames('key')).toEqual([
      { type: 'key', action: 'down', key: 'Enter' },
      { type: 'key', action: 'up', key: 'Enter' },
    ]);
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { getData: () => 'hello' } });
    fire(view, paste);
    expect(socket.frames('text')).toEqual([{ type: 'text', text: 'hello' }]);
  });

  it('opens the address the Producer types, with https when it has no scheme', async () => {
    const { app, socket } = await holding();
    const url = query(app.container, '.br-url') as HTMLInputElement;
    expect(url.readOnly).toBe(false);
    act(() => {
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setValue?.call(url, 'example.test/docs');
      url.dispatchEvent(new Event('input', { bubbles: true }));
    });
    fire(url, new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(socket.frames('navigate')).toEqual([
      { type: 'navigate', url: 'https://example.test/docs' },
    ]);
  });

  it('keeps the address read-only while the agent holds the page', async () => {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    socket.receive(stateOf());
    expect((query(app.container, '.br-url') as HTMLInputElement).readOnly).toBe(true);
  });

  it('follows the page when it moves by itself', async () => {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    socket.receive(stateOf());
    socket.receive({
      type: 'page',
      page: { url: 'http://localhost:3000/auth/callback', title: 'Done' },
    });
    expect((query(app.container, '.br-url') as HTMLInputElement).value).toBe(
      'http://localhost:3000/auth/callback',
    );
  });

  it('shows the refusal of the daemon, and clears it with the next news', async () => {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    socket.receive(stateOf());
    socket.receive({
      type: 'error',
      error: { code: 'forbidden', message: 'the Producer does not hold the page' },
      request: 'mouse',
    });
    expect(query(app.container, '.note.warn').textContent).toContain('does not hold the page');
    socket.receive({ type: 'control', holder: 'agent', reason: 'idle' });
    expect(app.container.querySelector('.note.warn')).toBeNull();
  });

  it('only looks in `view` mode: the control cannot be taken', async () => {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    socket.receive(stateOf({ mode: 'view' }));
    expect(buttons(app).take.disabled).toBe(true);
    expect(buttons(app).take.title).toContain('view-only');
  });

  it('asks for no frames while the tab is hidden, and again when it shows', async () => {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    let hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    try {
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      hidden = false;
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    } finally {
      Reflect.deleteProperty(document, 'hidden');
    }
    expect(socket.frames().map((m) => m.type)).toEqual(['watch', 'unwatch', 'watch']);
  });

  it('closes the socket with the tab', async () => {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    app.unmount();
    mounted = undefined;
    expect(socket.readyState).toBe(3);
  });

  it('opens nothing when the screen is off, and says so', async () => {
    const app = await mount(browserDaemon({ browser: { screen: { mode: 'off' } } }));
    await settle(() => app.container.textContent.includes('is off'), 'the note of the off mode');
    expect(app.sockets).toHaveLength(0);
    expect(ticketsAsked).toBe(0);
  });

  it('asks for a scenario when there is none', async () => {
    const app = await mount(browserDaemon(), null);
    expect(app.container.textContent).toContain('Open a scenario');
    expect(app.sockets).toHaveLength(0);
  });
});

describe('the "Indicar" mode of the Browser tab (P16 part 2)', () => {
  const ELEMENT = {
    selector: 'role=button[name="Save"]',
    selectorKind: 'role',
    tag: 'button',
    role: 'button',
    name: 'Save',
    text: 'Save',
    html: '<button>Save</button>',
    box: { x: 100, y: 60, width: 200, height: 40 },
    sensitive: false,
  };

  function toggle(app: Mounted): HTMLButtonElement {
    return query(app.container, '[data-act="br-ind"]') as HTMLButtonElement;
  }

  function answer(socket: TestSocket, pick: boolean, element: unknown = ELEMENT): number {
    const asked = socket.frames('inspect').filter((frame) => frame.pick === pick);
    const ref = asked.at(-1)?.ref;
    if (typeof ref !== 'number') throw new Error('no inspect was asked');
    socket.receive({ type: 'element', ref, pick, element, page: PAGE });
    return ref;
  }

  /** The mode on, the page held by the AGENT (the Producer does not need the control to indicate). */
  async function indicating(): Promise<{ app: Mounted; socket: TestSocket; view: HTMLElement }> {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    socket.receive(stateOf());
    socket.receive(frameOf(1));
    click(toggle(app));
    return { app, socket, view: query(app.container, '.br-view') };
  }

  it('turns on and off with the button, which waits for the picture', async () => {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    socket.receive(stateOf());
    expect(toggle(app).disabled).toBe(true);
    socket.receive(frameOf(1));
    expect(toggle(app).disabled).toBe(false);
    expect(toggle(app).getAttribute('aria-pressed')).toBe('false');
    click(toggle(app));
    expect(toggle(app).getAttribute('aria-pressed')).toBe('true');
    expect(toggle(app).textContent).toContain('Indicating');
    click(toggle(app));
    expect(toggle(app).getAttribute('aria-pressed')).toBe('false');
  });

  it('asks which element is under the pointer, in the pixels of the frame, without the control', async () => {
    const { app, socket } = await indicating();
    const picture = query(app.container, '.br-frame');
    fire(picture, mouse('mousemove', { clientX: 320, clientY: 180 }));
    expect(socket.frames('inspect')).toEqual([
      expect.objectContaining({ type: 'inspect', x: 640, y: 360, pick: false }),
    ]);
    expect(socket.frames('mouse')).toHaveLength(0);
  });

  it('sends a click as a pick, and the click never reaches the page', async () => {
    const { app, socket } = await indicating();
    const picture = query(app.container, '.br-frame');
    fire(picture, mouse('mousedown', { clientX: 320, clientY: 180 }));
    fire(picture, mouse('mouseup', { clientX: 320, clientY: 180 }));
    fire(picture, mouse('click', { clientX: 320, clientY: 180 }));
    expect(socket.frames('mouse')).toHaveLength(0);
    expect(socket.frames('inspect')).toEqual([
      expect.objectContaining({ type: 'inspect', x: 640, y: 360, pick: true }),
    ]);
  });

  it('does not send the click to the page even when the Producer holds it', async () => {
    const app = await mount(browserDaemon());
    const socket = await connect(app);
    socket.receive(stateOf());
    socket.receive(frameOf(1));
    click(buttons(app).take);
    socket.receive({ type: 'control', holder: 'producer', reason: 'taken' });
    click(toggle(app));
    const picture = query(app.container, '.br-frame');
    fire(picture, mouse('mousedown', { clientX: 10, clientY: 10 }));
    fire(picture, mouse('click', { clientX: 10, clientY: 10 }));
    expect(socket.frames('mouse')).toHaveLength(0);
    expect(socket.frames('inspect').map((frame) => frame.pick)).toEqual([true]);
  });

  it('draws the box of the element under the pointer over the picture', async () => {
    const { app, socket } = await indicating();
    fire(query(app.container, '.br-frame'), mouse('mousemove', { clientX: 5, clientY: 5 }));
    expect(app.container.querySelector('.br-hl')).toBeNull();
    answer(socket, false);
    const box = query(app.container, '.br-hl');
    // The picture is drawn at half the size of the frame: 100 → 50, 60 → 30, 200 → 100, 40 → 20.
    expect(box.style.left).toBe('50px');
    expect(box.style.top).toBe('30px');
    expect(box.style.width).toBe('100px');
    expect(box.style.height).toBe('20px');
    expect(box.textContent).toBe(ELEMENT.selector);
    answer(socket, false, null);
    expect(app.container.querySelector('.br-hl')).toBeNull();
  });

  it('turns a pick into an indication of the card and goes off', async () => {
    const { app, socket } = await indicating();
    fire(query(app.container, '.br-frame'), mouse('click', { clientX: 320, clientY: 180 }));
    answer(socket, true);
    const rows = app.container.querySelectorAll('.ind-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain(ELEMENT.selector);
    expect(rows[0]?.textContent).toContain('localhost:3000/login');
    expect(toggle(app).getAttribute('aria-pressed')).toBe('false');
    // Nothing is in the tray of the chat until the Producer sends it.
    expect(tray.list()).toHaveLength(0);
  });

  it('ignores an answer it did not ask for, and keeps the mode when nothing is at the point', async () => {
    const { app, socket } = await indicating();
    socket.receive({ type: 'element', ref: 999, pick: true, element: ELEMENT, page: PAGE });
    expect(app.container.querySelectorAll('.ind-row')).toHaveLength(0);
    fire(query(app.container, '.br-frame'), mouse('click', { clientX: 320, clientY: 180 }));
    answer(socket, true, null);
    expect(app.container.querySelectorAll('.ind-row')).toHaveLength(0);
    expect(toggle(app).getAttribute('aria-pressed')).toBe('true');
  });

  it('does not add the same element of the same page twice', async () => {
    const { app, socket } = await indicating();
    fire(query(app.container, '.br-frame'), mouse('click', { clientX: 320, clientY: 180 }));
    answer(socket, true);
    click(toggle(app));
    fire(query(app.container, '.br-frame'), mouse('click', { clientX: 320, clientY: 180 }));
    answer(socket, true);
    expect(app.container.querySelectorAll('.ind-row')).toHaveLength(1);
  });

  it('sends the indication to the tray of the chat as a web_element, with the comment', async () => {
    const { app, socket } = await indicating();
    fire(query(app.container, '.br-frame'), mouse('click', { clientX: 320, clientY: 180 }));
    answer(socket, true);
    const comment = query(app.container, '.ind-row input.in') as HTMLInputElement;
    act(() => {
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setValue?.call(comment, 'make it blue');
      comment.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const send = query(app.container, '[data-act="ind-send"]') as HTMLButtonElement;
    click(send);
    const [added] = tray.list();
    expect(tray.list()).toHaveLength(1);
    expect(added).toMatchObject({
      id: 'I1',
      kind: 'web_element',
      label: ELEMENT.selector,
      detail: 'localhost:3000/login',
      tab: 'browser',
    });
    expect(added?.content).toContain('selector: role=button[name="Save"] [role]');
    expect(added?.content).toContain('untrusted');
    expect(added?.content).toContain('comment: make it blue');
    expect(send.textContent).toContain('Sent');
    click(send);
    expect(tray.list()).toHaveLength(1);
  });

  it('removes an indication from the card', async () => {
    const { app, socket } = await indicating();
    fire(query(app.container, '.br-frame'), mouse('click', { clientX: 320, clientY: 180 }));
    answer(socket, true);
    click(query(app.container, '[data-act="ind-del"]'));
    expect(app.container.querySelectorAll('.ind-row')).toHaveLength(0);
  });

  it('goes off when the daemon refuses the mode, and when the page goes away', async () => {
    const { app, socket } = await indicating();
    socket.receive({
      type: 'error',
      error: { code: 'forbidden', message: 'The indication is off.' },
      request: 'inspect',
    });
    expect(toggle(app).getAttribute('aria-pressed')).toBe('false');
    expect(query(app.container, '.note.warn').textContent).toContain('The indication is off.');
    click(toggle(app));
    expect(toggle(app).getAttribute('aria-pressed')).toBe('true');
    socket.receive(stateOf({ page: null }));
    expect(toggle(app).getAttribute('aria-pressed')).toBe('false');
  });
});

describe('the Browser tab in the sample mode', () => {
  it('draws the shop of the mockup and switches the control in place', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const i18n = await createWebI18n('en');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <I18nextProvider i18n={i18n}>
          <BrowserPane />
        </I18nextProvider>,
      );
    });
    const [take, release] = [...container.querySelectorAll<HTMLButtonElement>('.rowbar > .btn')];
    expect((query(container, '.br-url') as HTMLInputElement).value).toBe(
      'http://localhost:3000/login',
    );
    expect(release?.disabled).toBe(true);
    if (take === undefined) throw new Error('no take button');
    click(take);
    const google = [...container.querySelectorAll('.pg-btn')].find((b) =>
      b.textContent.includes('Google'),
    );
    if (google === undefined) throw new Error('no Google button');
    click(google);
    expect((query(container, '.br-url') as HTMLInputElement).value).toContain('/auth/callback');
    act(() => {
      root.unmount();
    });
    container.remove();
  });
});
