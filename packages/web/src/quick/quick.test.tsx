// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import type { WebSocketConstructor, WebSocketEventLike, WebSocketLike } from '@otheater/client';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ApiContext } from '../api-context.js';
import { ChatRuntimeContext } from '../components/chat/chat-context.js';
import { createWebI18n } from '../i18n.js';
import { scenarioHash } from '../keymap/scenario-route.js';
import {
  createTestSession,
  fakeScenario,
  FakeDaemon,
  keydown,
  query,
  settle,
} from '../test-support.js';
import { readQuickChatBridge, type DesktopQuickChatBridge } from './desktop-bridge.js';
import { readLastScenario, rememberLastScenario } from './last-scenario.js';
import { QuickChat, QUICK_HEIGHT_PX, QUICK_PICK_HEIGHT_PX } from './QuickChat.js';
import { quickChatModeFromConfig, type QuickChatMode } from './quick-config.js';
import { isQuickHash } from './quick-route.js';

/**
 * The quick chat screen (`#/quick`, Phase 13, P6c) over a fake daemon and a fake `WebSocket`: the
 * route, the keys, the three modes of `app.quick_chat.target`, the picker, the error that keeps the
 * text, and the bridge with the app (what `sent` carries, and that the text never does).
 */

class TestSocket implements WebSocketLike {
  readyState = 0;
  readonly sent: string[] = [];
  /** Answers a `message` frame that has a `clientId` with `message_accepted`, as the daemon does. */
  autoAck = true;
  readonly #listeners = new Map<string, ((event: WebSocketEventLike) => void)[]>();

  constructor(readonly url: string) {}

  addEventListener(type: string, listener: (event: WebSocketEventLike) => void): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }

  send(data: string): void {
    if (this.readyState !== 1) throw new Error('the fake socket is not open');
    this.sent.push(data);
    const frame = JSON.parse(data) as { type?: string; clientId?: unknown };
    if (this.autoAck && frame.type === 'message' && typeof frame.clientId === 'string') {
      const { clientId } = frame;
      setTimeout(() => {
        this.receive({ type: 'message_accepted', eventId: null, clientId });
      }, 0);
    }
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
    this.#emit('message', { data: JSON.stringify(frame) });
  }

  frames(type: string): Record<string, unknown>[] {
    return this.sent
      .map((frame) => JSON.parse(frame) as Record<string, unknown>)
      .filter((frame) => frame.type === type);
  }

  #emit(type: string, event: WebSocketEventLike): void {
    for (const listener of this.#listeners.get(type) ?? []) listener(event);
  }
}

interface BridgeSpy extends DesktopQuickChatBridge {
  sent: Mock<DesktopQuickChatBridge['sent']>;
  close: Mock<DesktopQuickChatBridge['close']>;
  draft: Mock<DesktopQuickChatBridge['draft']>;
  setHeight: Mock<DesktopQuickChatBridge['setHeight']>;
}

function makeBridge(): BridgeSpy {
  return {
    sent: vi.fn<DesktopQuickChatBridge['sent']>(),
    close: vi.fn<DesktopQuickChatBridge['close']>(),
    draft: vi.fn<DesktopQuickChatBridge['draft']>(),
    setHeight: vi.fn<DesktopQuickChatBridge['setHeight']>(),
  };
}

const SECRET_TEXT = 'a message that must never reach the app';

interface Mounted {
  readonly container: HTMLElement;
  readonly daemon: FakeDaemon;
  readonly sockets: TestSocket[];
  /** The bodies `POST /v1/scenarios` got. */
  readonly opened: { type?: string; name?: string }[];
  readonly bridge: BridgeSpy | undefined;
  unmount(): void;
}

interface MountOptions {
  readonly mode?: QuickChatMode | 'unset';
  readonly bridge?: boolean;
  /** `false`: no daemon (the page in the `sample` data mode, or one the app cannot reach). */
  readonly daemon?: boolean;
  /** How long the quick chat waits for `message_accepted`. */
  readonly ackTimeoutMs?: number;
  /** `false`: the fake daemon does not confirm a message by itself (the test does, or does not). */
  readonly autoAck?: boolean;
  /** Makes `POST /v1/scenarios` fail with a 500. */
  readonly openFails?: boolean;
}

let mounted: Mounted | undefined;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  delete (window as { otheaterDesktop?: unknown }).otheaterDesktop;
});

async function mountQuick(options: MountOptions = {}): Promise<Mounted> {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const sockets: TestSocket[] = [];
  class Made extends TestSocket {
    constructor(url: string) {
      super(url);
      this.autoAck = options.autoAck !== false;
      sockets.push(this);
    }
  }
  const webSocket: WebSocketConstructor = Made;
  const daemon = new FakeDaemon();
  daemon.head = 1;
  daemon.scenarios = [
    fakeScenario('S1', { name: 'Loja' }),
    fakeScenario('S2', { name: 'Blog', kind: 'task' }),
  ];
  if (options.mode !== 'unset') {
    daemon.config = { app: { quick_chat: { target: options.mode ?? 'new_chat' } } };
  }
  const opened: { type?: string; name?: string }[] = [];
  daemon.routes.push((call) => {
    if (call.method === 'POST' && call.url.pathname === '/v1/chat-tickets') {
      return Response.json({ ticket: 't'.repeat(32), expiresInMs: 60_000 });
    }
    if (call.method === 'POST' && call.url.pathname === '/v1/scenarios') {
      if (options.openFails === true) return new Response('down', { status: 500 });
      const body = call.body as { type?: string; name?: string };
      opened.push(body);
      return Response.json({
        scenario: fakeScenario('N1', { kind: 'chat', name: body.name ?? 'Chat' }),
        cursor: 1,
        lastEventId: 1,
      });
    }
    return undefined;
  });
  const session =
    options.daemon === false ? undefined : createTestSession(daemon.fetch.bind(daemon));
  const bridge = options.bridge === true ? makeBridge() : undefined;
  const i18n = await createWebI18n('en');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(
      <I18nextProvider i18n={i18n}>
        <ApiContext.Provider value={session}>
          <ChatRuntimeContext.Provider value={{ socket: { webSocket, initialDelayMs: 1 } }}>
            <QuickChat
              bridge={bridge}
              timing={{ ackTimeoutMs: options.ackTimeoutMs ?? 2_000, connectTimeoutMs: 2_000 }}
            />
          </ChatRuntimeContext.Provider>
        </ApiContext.Provider>
      </I18nextProvider>,
    );
  });
  const result: Mounted = {
    container,
    daemon,
    sockets,
    opened,
    bridge,
    unmount() {
      act(() => {
        root.unmount();
      });
      session?.stores.close();
      container.remove();
    },
  };
  mounted = result;
  return result;
}

function area(app: Mounted): HTMLTextAreaElement {
  return query(app.container, '.qk-ta') as HTMLTextAreaElement;
}

function sendButton(app: Mounted): HTMLButtonElement {
  return query(app.container, '.qk-foot .btn') as HTMLButtonElement;
}

function chip(app: Mounted): HTMLElement {
  return query(app.container, '.qk-to');
}

/** Writes into the text box as a person does: the value, the caret and an `input` event. */
function write(app: Mounted, value: string): void {
  const node = area(app);
  act(() => {
    // The setter of the prototype, so React sees the change (it watches the one of the node).
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(node, value);
    node.setSelectionRange(value.length, value.length);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function press(node: Element, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => {
    node.dispatchEvent(event);
  });
  return event;
}

function clickOn(node: Element): void {
  act(() => {
    node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/** Writes the text and waits until the screen knows the mode and the scenarios (the button wakes). */
async function typeReady(app: Mounted, value: string): Promise<void> {
  write(app, value);
  await settle(() => !sendButton(app).disabled, 'the send button');
}

/** Waits for the chat socket number `index` and opens it, as the daemon does. */
async function openSocket(app: Mounted, index = 0): Promise<TestSocket> {
  await settle(() => app.sockets.length > index, 'a chat socket');
  const socket = app.sockets[index];
  if (socket === undefined) throw new Error('no socket');
  act(() => {
    socket.open();
  });
  return socket;
}

function options(app: Mounted): HTMLElement[] {
  return Array.from(app.container.querySelectorAll<HTMLElement>('[role="option"]'));
}

function optionNamed(app: Mounted, name: string): HTMLElement {
  const found = options(app).find((node) => node.textContent.includes(name));
  if (found === undefined) throw new Error(`No option named ${name}`);
  return found;
}

describe('the route', () => {
  it('is #/quick, with or without the closing slash', () => {
    expect(isQuickHash('#/quick')).toBe(true);
    expect(isQuickHash('#/quick/')).toBe(true);
    expect(isQuickHash('')).toBe(false);
    expect(isQuickHash('#/s/S1')).toBe(false);
    expect(isQuickHash('#/quickly')).toBe(false);
  });

  it('shows only the quick chat screen: no side bar, no tabs', async () => {
    const app = await mountQuick();
    expect(app.container.querySelector('.qk-win')).not.toBeNull();
    expect(app.container.querySelector('[role="tablist"]')).toBeNull();
    expect(app.container.querySelector('aside')).toBeNull();
    expect(app.container.querySelector('nav')).toBeNull();
  });
});

describe('app.quick_chat.target', () => {
  it('reads the key tolerantly: unknown or malformed is new_chat', () => {
    expect(quickChatModeFromConfig({ app: { quick_chat: { target: 'ask' } } })).toBe('ask');
    expect(quickChatModeFromConfig({ app: { quick_chat: { target: 'last_scenario' } } })).toBe(
      'last_scenario',
    );
    expect(quickChatModeFromConfig({ app: { quick_chat: { target: 'new_chat' } } })).toBe(
      'new_chat',
    );
    expect(quickChatModeFromConfig({})).toBe('new_chat');
    expect(quickChatModeFromConfig({ app: 3 })).toBe('new_chat');
    expect(quickChatModeFromConfig({ app: { quick_chat: 'ask' } })).toBe('new_chat');
    expect(quickChatModeFromConfig({ app: { quick_chat: { target: 'nowhere' } } })).toBe(
      'new_chat',
    );
  });
});

describe('the keys', () => {
  it('Enter sends and does not break the line', async () => {
    const app = await mountQuick({ bridge: true });
    await typeReady(app, 'hello');
    const event = press(area(app), { key: 'Enter' });
    expect(event.defaultPrevented).toBe(true);
    const socket = await openSocket(app);
    await settle(() => app.bridge?.sent.mock.calls.length === 1, 'the send');
    expect(socket.frames('message')).toEqual([
      { type: 'message', text: 'hello', clientId: expect.any(String) as unknown },
    ]);
  });

  it('Shift+Enter breaks the line and sends nothing', async () => {
    const app = await mountQuick({ bridge: true });
    await typeReady(app, 'hello');
    const event = press(area(app), { key: 'Enter', shiftKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(app.sockets).toHaveLength(0);
    expect(app.daemon.requests.some((request) => request.method === 'POST')).toBe(false);
    expect(app.bridge?.sent).not.toHaveBeenCalled();
    expect(area(app).value).toBe('hello');
  });

  it('Enter during an IME composition does not send', async () => {
    const app = await mountQuick({ bridge: true });
    await typeReady(app, 'hello');
    press(area(app), { key: 'Enter', isComposing: true });
    expect(app.sockets).toHaveLength(0);
    expect(app.daemon.requests.some((request) => request.method === 'POST')).toBe(false);
  });

  it('does not send an empty text', async () => {
    const app = await mountQuick({ bridge: true });
    write(app, '   ');
    press(area(app), { key: 'Enter' });
    expect(sendButton(app).disabled).toBe(true);
    expect(app.daemon.requests.some((request) => request.method === 'POST')).toBe(false);
  });

  it('Esc asks the app to close, with the bridge', async () => {
    const app = await mountQuick({ bridge: true });
    keydown({ key: 'Escape' });
    expect(app.bridge?.close).toHaveBeenCalledTimes(1);
  });

  it('Esc does nothing without the bridge (a plain browser)', async () => {
    const app = await mountQuick();
    write(app, 'hello');
    keydown({ key: 'Escape' });
    expect(area(app).value).toBe('hello');
    expect(app.container.querySelector('.qk-win')).not.toBeNull();
  });

  it('Esc with the picker open closes the picker and not the window', async () => {
    const app = await mountQuick({ bridge: true });
    await typeReady(app, 'hello');
    clickOn(chip(app));
    expect(app.container.querySelector('[role="listbox"]')).not.toBeNull();
    keydown({ key: 'Escape' });
    expect(app.container.querySelector('[role="listbox"]')).toBeNull();
    expect(app.bridge?.close).not.toHaveBeenCalled();
    keydown({ key: 'Escape' });
    expect(app.bridge?.close).toHaveBeenCalledTimes(1);
  });
});

describe('the modes', () => {
  it('new_chat (the default) opens a generic chat and sends to it', async () => {
    const app = await mountQuick({ bridge: true });
    await typeReady(app, SECRET_TEXT);
    clickOn(sendButton(app));
    const socket = await openSocket(app);
    await settle(() => app.bridge?.sent.mock.calls.length === 1, 'the send');
    expect(app.opened).toHaveLength(1);
    expect(app.opened[0]?.type).toBe('chat');
    expect(app.opened[0]?.name).toMatch(/^Quick chat /);
    const key = app.daemon.requests
      .find((request) => request.method === 'POST' && request.path === '/v1/scenarios')
      ?.headers.get('idempotency-key');
    expect(key).toBeTruthy();
    expect(socket.url).toContain('/v1/scenarios/N1/chat');
    expect(socket.frames('message')).toEqual([
      { type: 'message', text: SECRET_TEXT, clientId: expect.any(String) as unknown },
    ]);
    expect(readLastScenario()).toBe('N1');
  });

  it('with no key set, the default is new_chat', async () => {
    const app = await mountQuick({ mode: 'unset', bridge: true });
    await typeReady(app, 'hello');
    clickOn(sendButton(app));
    await openSocket(app);
    await settle(() => app.bridge?.sent.mock.calls.length === 1, 'the send');
    expect(app.opened).toHaveLength(1);
  });

  it('last_scenario sends to the last scenario used, without opening a chat', async () => {
    rememberLastScenario('S2');
    const app = await mountQuick({ mode: 'last_scenario', bridge: true });
    await settle(() => chip(app).textContent.includes('Blog'), 'the destination');
    await typeReady(app, 'hello');
    clickOn(sendButton(app));
    const socket = await openSocket(app);
    await settle(() => app.bridge?.sent.mock.calls.length === 1, 'the send');
    expect(app.opened).toHaveLength(0);
    expect(socket.url).toContain('/v1/scenarios/S2/chat');
    expect(app.bridge?.sent.mock.calls[0]?.[0]).toEqual({
      mode: 'last_scenario',
      target: 'scenario',
      scenarioId: 'S2',
      label: 'Blog',
    });
  });

  it('last_scenario with none used yet falls back to a new chat', async () => {
    const app = await mountQuick({ mode: 'last_scenario', bridge: true });
    await typeReady(app, 'hello');
    clickOn(sendButton(app));
    await openSocket(app);
    await settle(() => app.bridge?.sent.mock.calls.length === 1, 'the send');
    expect(app.opened).toHaveLength(1);
    expect(app.bridge?.sent.mock.calls[0]?.[0].mode).toBe('last_scenario');
    expect(app.bridge?.sent.mock.calls[0]?.[0].target).toBe('new_chat');
  });

  it('ask has no destination until chosen: sending without one shows the warning', async () => {
    const app = await mountQuick({ mode: 'ask', bridge: true });
    await typeReady(app, 'hello');
    expect(chip(app).classList.contains('need')).toBe(true);
    press(area(app), { key: 'Enter' });
    expect(app.container.querySelector('[role="listbox"]')).not.toBeNull();
    expect(app.container.querySelector('.note.warn')).not.toBeNull();
    expect(app.sockets).toHaveLength(0);
    expect(app.daemon.requests.some((request) => request.method === 'POST')).toBe(false);
    // Choosing a destination closes the picker and lets the message go there.
    clickOn(optionNamed(app, 'Loja'));
    expect(app.container.querySelector('[role="listbox"]')).toBeNull();
    expect(chip(app).textContent).toContain('Loja');
    expect(area(app).value).toBe('hello');
    press(area(app), { key: 'Enter' });
    const socket = await openSocket(app);
    await settle(() => app.bridge?.sent.mock.calls.length === 1, 'the send');
    expect(socket.url).toContain('/v1/scenarios/S1/chat');
    expect(app.bridge?.sent.mock.calls[0]?.[0]).toEqual({
      mode: 'ask',
      target: 'scenario',
      scenarioId: 'S1',
      label: 'Loja',
    });
  });

  it('the picker changes the destination of one message, never the key', async () => {
    const app = await mountQuick({ mode: 'new_chat', bridge: true });
    await typeReady(app, 'first');
    clickOn(chip(app));
    clickOn(optionNamed(app, 'Blog'));
    expect(chip(app).textContent).toContain('Blog');
    press(area(app), { key: 'Enter' });
    const socket = await openSocket(app);
    await settle(() => app.bridge?.sent.mock.calls.length === 1, 'the send');
    expect(socket.url).toContain('/v1/scenarios/S2/chat');
    expect(app.opened).toHaveLength(0);
    // The choice was for that message only: the next one is back to the mode's default.
    expect(chip(app).textContent).toContain('New chat');
    expect(app.daemon.configEdits).toHaveLength(0);
  });

  it('the picker moves with the arrow keys and chooses with Enter', async () => {
    const app = await mountQuick({ mode: 'ask', bridge: true });
    await typeReady(app, 'hello');
    clickOn(chip(app));
    const list = query(app.container, '[role="listbox"]');
    press(list, { key: 'ArrowDown' });
    press(list, { key: 'ArrowDown' });
    const active = list.getAttribute('aria-activedescendant');
    expect(active).toBe('qk-o2');
    press(list, { key: 'Enter' });
    expect(app.container.querySelector('[role="listbox"]')).toBeNull();
    expect(chip(app).textContent).toMatch(/Loja|Blog/);
  });
});

describe('the height', () => {
  it('asks the app for 200 px, and for 352 px with the picker open', async () => {
    const app = await mountQuick({ bridge: true });
    expect(app.bridge?.setHeight).toHaveBeenLastCalledWith(QUICK_HEIGHT_PX);
    clickOn(chip(app));
    expect(app.bridge?.setHeight).toHaveBeenLastCalledWith(QUICK_PICK_HEIGHT_PX);
    keydown({ key: 'Escape' });
    expect(app.bridge?.setHeight).toHaveBeenLastCalledWith(QUICK_HEIGHT_PX);
    expect(QUICK_HEIGHT_PX).toBe(200);
    expect(QUICK_PICK_HEIGHT_PX).toBe(352);
  });
});

describe('the bridge with the app', () => {
  it('reads it from window.otheaterDesktop.quickChat', async () => {
    const bridge = makeBridge();
    (window as { otheaterDesktop?: unknown }).otheaterDesktop = { quickChat: bridge };
    expect(readQuickChatBridge()).toBe(bridge);
    const app = await mountQuick();
    write(app, 'hi');
    expect(bridge.draft).toHaveBeenLastCalledWith(true);
  });

  it('ignores an object that is not the bridge', () => {
    (window as { otheaterDesktop?: unknown }).otheaterDesktop = {
      quickChat: { sent: () => undefined },
    };
    expect(readQuickChatBridge()).toBeUndefined();
    delete (window as { otheaterDesktop?: unknown }).otheaterDesktop;
    expect(readQuickChatBridge()).toBeUndefined();
  });

  it('sent carries the destination and never the text; the box is cleared after it', async () => {
    const app = await mountQuick({ bridge: true });
    await typeReady(app, SECRET_TEXT);
    press(area(app), { key: 'Enter' });
    await openSocket(app);
    await settle(() => app.bridge?.sent.mock.calls.length === 1, 'the send');
    const info = app.bridge?.sent.mock.calls[0]?.[0];
    expect(Object.keys(info ?? {}).sort()).toEqual(['label', 'mode', 'scenarioId', 'target']);
    expect(info).toMatchObject({ mode: 'new_chat', target: 'new_chat', scenarioId: 'N1' });
    expect(info?.label).toMatch(/^Quick chat /);
    expect(JSON.stringify(app.bridge?.sent.mock.calls)).not.toContain(SECRET_TEXT);
    expect(JSON.stringify(app.bridge?.draft.mock.calls)).not.toContain(SECRET_TEXT);
    expect(area(app).value).toBe('');
  });

  it('draft is called when the box goes from empty to non-empty and back', async () => {
    const app = await mountQuick({ bridge: true });
    expect(app.bridge?.draft.mock.calls).toEqual([[false]]);
    write(app, 'a');
    write(app, 'ab');
    write(app, '   ');
    expect(app.bridge?.draft.mock.calls).toEqual([[false], [true], [false]]);
    write(app, 'x');
    expect(app.bridge?.draft.mock.calls).toEqual([[false], [true], [false], [true]]);
  });

  it('shows the close button only with the bridge', async () => {
    const withBridge = await mountQuick({ bridge: true });
    const close = query(withBridge.container, '.wb');
    clickOn(close);
    expect(withBridge.bridge?.close).toHaveBeenCalledTimes(1);
    withBridge.unmount();
    mounted = undefined;
    const plain = await mountQuick();
    expect(plain.container.querySelector('.wb')).toBeNull();
  });
});

describe('without the app (a plain browser)', () => {
  it('shows "Sent to" with a link to the scenario after sending', async () => {
    const app = await mountQuick();
    await typeReady(app, 'hello');
    press(area(app), { key: 'Enter' });
    await openSocket(app);
    await settle(() => app.container.querySelector('.note.ok') !== null, 'the sent notice');
    const note = query(app.container, '.note.ok');
    expect(note.textContent).toContain('Sent to');
    expect(query(note, 'a').getAttribute('href')).toBe(scenarioHash('N1'));
    expect(area(app).value).toBe('');
  });
});

describe('when the send fails', () => {
  it('keeps the text and shows the error when the daemon refuses the message', async () => {
    const app = await mountQuick({ bridge: true, autoAck: false });
    await typeReady(app, SECRET_TEXT);
    press(area(app), { key: 'Enter' });
    const socket = await openSocket(app);
    await settle(() => socket.frames('message').length === 1, 'the message frame');
    act(() => {
      socket.receive({
        type: 'error',
        eventId: null,
        error: { code: 'internal', message: 'oops' },
      });
    });
    await settle(() => app.container.querySelector('.note.err') !== null, 'the error');
    const note = query(app.container, '.note.err');
    expect(note.textContent).toContain('Did not send');
    expect(note.textContent).toContain('oops');
    expect(area(app).value).toBe(SECRET_TEXT);
    expect(app.bridge?.sent).not.toHaveBeenCalled();
    expect(sendButton(app).textContent).toBe('Send again');
    expect(sendButton(app).disabled).toBe(false);
  });

  it('sends the idempotency key as the clientId, and counts as sent only on its message_accepted (N460)', async () => {
    const app = await mountQuick({ bridge: true, autoAck: false });
    await typeReady(app, SECRET_TEXT);
    press(area(app), { key: 'Enter' });
    const socket = await openSocket(app);
    await settle(() => socket.frames('message').length === 1, 'the message frame');
    const [frame] = socket.frames('message');
    const clientId = frame?.clientId;
    expect(typeof clientId).toBe('string');
    const key = app.daemon.requests
      .filter((request) => request.method === 'POST' && request.path === '/v1/scenarios')
      .map((request) => request.headers.get('idempotency-key'))[0];
    expect(clientId).toBe(key);
    // The confirmation of another message, and the error of another message, are not ours.
    act(() => {
      socket.receive({ type: 'message_accepted', eventId: null, clientId: 'someone-else' });
      socket.receive({
        type: 'error',
        eventId: null,
        error: { code: 'internal', message: 'not mine', details: { clientId: 'someone-else' } },
      });
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(app.bridge?.sent).not.toHaveBeenCalled();
    expect(app.container.querySelector('.note.err')).toBeNull();
    act(() => {
      socket.receive({ type: 'message_accepted', eventId: null, clientId });
    });
    await settle(() => app.bridge?.sent.mock.calls.length === 1, 'the send');
    expect(area(app).value).toBe('');
  });

  it('refuses on the error frame that carries this clientId', async () => {
    const app = await mountQuick({ bridge: true, autoAck: false });
    await typeReady(app, SECRET_TEXT);
    press(area(app), { key: 'Enter' });
    const socket = await openSocket(app);
    await settle(() => socket.frames('message').length === 1, 'the message frame');
    const clientId = socket.frames('message')[0]?.clientId;
    act(() => {
      socket.receive({
        type: 'error',
        eventId: null,
        error: { code: 'invalid_input', message: 'empty', details: { clientId } },
      });
    });
    await settle(() => app.container.querySelector('.note.err') !== null, 'the error');
    expect(query(app.container, '.note.err').textContent).toContain('empty');
    expect(area(app).value).toBe(SECRET_TEXT);
    expect(app.bridge?.sent).not.toHaveBeenCalled();
  });

  it('keeps the text when the daemon does not confirm in time (timeout)', async () => {
    const app = await mountQuick({ bridge: true, autoAck: false, ackTimeoutMs: 40 });
    await typeReady(app, SECRET_TEXT);
    press(area(app), { key: 'Enter' });
    const socket = await openSocket(app);
    await settle(() => socket.frames('message').length === 1, 'the message frame');
    await settle(() => app.container.querySelector('.note.err') !== null, 'the error');
    expect(query(app.container, '.note.err').textContent).toContain('Did not send');
    expect(area(app).value).toBe(SECRET_TEXT);
    expect(app.bridge?.sent).not.toHaveBeenCalled();
    expect(sendButton(app).textContent).toBe('Send again');
  });

  it('keeps the text when the socket closes before the confirmation', async () => {
    const app = await mountQuick({ bridge: true, autoAck: false });
    await typeReady(app, SECRET_TEXT);
    press(area(app), { key: 'Enter' });
    const socket = await openSocket(app);
    await settle(() => socket.frames('message').length === 1, 'the message frame');
    act(() => {
      socket.close(1006);
    });
    await settle(() => app.container.querySelector('.note.err') !== null, 'the error');
    expect(area(app).value).toBe(SECRET_TEXT);
    expect(app.bridge?.sent).not.toHaveBeenCalled();
  });

  it('keeps the text when the new chat cannot be opened, and tries again with the same key', async () => {
    const app = await mountQuick({ bridge: true, openFails: true });
    await typeReady(app, SECRET_TEXT);
    press(area(app), { key: 'Enter' });
    await settle(() => app.container.querySelector('.note.err') !== null, 'the error');
    expect(area(app).value).toBe(SECRET_TEXT);
    expect(app.bridge?.sent).not.toHaveBeenCalled();
    expect(app.sockets).toHaveLength(0);
    clickOn(sendButton(app));
    await settle(
      () =>
        app.daemon.requests.filter(
          (request) => request.method === 'POST' && request.path === '/v1/scenarios',
        ).length === 2,
      'the second attempt',
    );
    const keys = app.daemon.requests
      .filter((request) => request.method === 'POST' && request.path === '/v1/scenarios')
      .map((request) => request.headers.get('idempotency-key'));
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });
});

describe('without a daemon', () => {
  it('keeps the text, sends nothing and says the daemon is away', async () => {
    const app = await mountQuick({ daemon: false, bridge: true });
    write(app, SECRET_TEXT);
    expect(app.container.querySelector('.note.err')?.textContent).toContain('No daemon at');
    expect(app.container.querySelector('.badge.err')).not.toBeNull();
    // The button is "Try again" (disabled with no client), and Enter sends nothing.
    expect(sendButton(app).textContent).toBe('Try again');
    press(area(app), { key: 'Enter' });
    expect(app.sockets).toHaveLength(0);
    expect(area(app).value).toBe(SECRET_TEXT);
    expect(app.bridge?.sent).not.toHaveBeenCalled();
  });
});
