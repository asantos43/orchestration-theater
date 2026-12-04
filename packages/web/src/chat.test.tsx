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
import { ApiContext } from './api-context.js';
import { Chat } from './components/Chat.js';
import { ChatRuntimeContext, IndicationsContext } from './components/chat/chat-context.js';
import { isMarkdown } from './components/chat/Thread.js';
import { emitFileIndication } from './files/indications.js';
import { createWebI18n } from './i18n.js';
import {
  click,
  createTestSession,
  FakeDaemon,
  fakePlay,
  fakeScenario,
  query,
  settle,
} from './test-support.js';

/**
 * The chat of the web (P7 of docs/32) over a fake daemon and a fake `WebSocket`: the thread, the
 * decision cards, the box with `/`, `!` and the tray of indications, the notices, the Director menus
 * and the pause and stop of the piece. No network and no real daemon: the real one enters in P13.
 */

class TestSocket implements WebSocketLike {
  readyState = 0;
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

interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: Record<string, unknown> | undefined;
}

interface DaemonOptions {
  readonly security?: { layer3: boolean; unenforced: 'refuse' | 'warn' | 'allow' };
  readonly update?: { found: string | null; ready: string | null; effectiveMode: string };
  readonly director?: boolean;
  /** The `ui` of the config the daemon gives (`{}` when absent). */
  readonly ui?: Record<string, unknown>;
}

const UPDATE_BASE = {
  mode: 'auto',
  effectiveMode: 'notify',
  channel: 'stable',
  source: 'github',
  installKind: 'own',
  currentVersion: '0.5.0',
  platform: 'linux-x64',
  keyState: 'valid',
  notes: [],
  checkedAt: null,
  nextCheckAt: null,
  lastResult: null,
  found: null,
  ready: null,
  lastReason: null,
  apply: {
    when: 'idle',
    rollback: 'auto',
    state: 'none',
    version: null,
    since: null,
    askAt: null,
    last: null,
  },
};

const ATTACHMENT = {
  scenarioId: 'S1',
  id: 'A1',
  seq: 1,
  messageId: null,
  name: 'I1-code_snippet.txt',
  mime: 'text/plain',
  size: 10,
  hash: 'h',
  source: 'copy',
  path: '/work/S1/A1',
  createdAt: 1,
};

/** The daemon of the other tests plus the routes the chat reads; every call is kept in `calls`. */
function chatDaemon(options: DaemonOptions = {}): {
  readonly daemon: FakeDaemon;
  readonly fetch: FetchLike;
  readonly calls: Call[];
} {
  const daemon = new FakeDaemon();
  daemon.head = 1;
  daemon.scenarios = [fakeScenario('S1', { name: 'Loja' })];
  daemon.plays = [fakePlay('P1', 'S1')];
  const calls: Call[] = [];
  const fetch: FetchLike = (url, init) => {
    const { pathname } = new URL(url);
    const method = init.method ?? 'GET';
    const body =
      typeof init.body === 'string'
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : undefined;
    calls.push({ method, path: pathname, body });
    if (method === 'POST' && pathname === '/v1/chat-tickets') {
      return Promise.resolve(Response.json({ ticket: 't'.repeat(32), expiresInMs: 60_000 }));
    }
    if (pathname === '/v1/config') {
      return Promise.resolve(
        Response.json({ config: { ui: options.ui ?? {} }, redactedPaths: [] }),
      );
    }
    if (pathname === '/v1/commands') {
      return Promise.resolve(
        Response.json({
          commands: [
            {
              id: 'status',
              name: '/status',
              origin: 'daemon',
              group: 'query',
              descriptionKey: 'x',
              description: 'Shows the state',
              args: '',
              confirm: false,
            },
          ],
        }),
      );
    }
    if (pathname === '/v1/updates') {
      return Promise.resolve(Response.json({ ...UPDATE_BASE, ...options.update }));
    }
    if (pathname === '/v1/status') {
      // The status of the fake daemon, with `security` (N334) added when the test says.
      return daemon.fetch(url, init).then(async (response) => {
        const status = (await response.json()) as Record<string, unknown>;
        return Response.json(
          options.security === undefined ? status : { ...status, security: options.security },
        );
      });
    }
    if (method === 'POST' && pathname === '/v1/scenarios/S1/attachments') {
      return Promise.resolve(Response.json(ATTACHMENT));
    }
    if (method === 'POST' && pathname === '/v1/scenarios/S1/commands') {
      const text = typeof body?.text === 'string' ? body.text : '';
      return Promise.resolve(
        Response.json({
          status: 'done',
          command: text.split(' ')[0]?.slice(1) ?? 'x',
          text: 'ok',
          data:
            text === '/director' && options.director === true
              ? {
                  director: {
                    session: 'open',
                    inTurn: false,
                    pending: false,
                    current: { executor: 'claude-code', model: 'm1', effort: 'low' },
                    override: null,
                    executors: [],
                    models: [{ id: 'm1' }, { id: 'm2' }],
                    efforts: ['low', 'high'],
                  },
                }
              : {},
        }),
      );
    }
    const control = /^\/v1\/plays\/P1\/(pause|resume|cancel)$/.exec(pathname);
    if (method === 'POST' && control !== null) {
      return Promise.resolve(
        Response.json({ play: fakePlay('P1', 'S1', { paused: control[1] === 'pause' }) }),
      );
    }
    return daemon.fetch(url, init);
  };
  return { daemon, fetch, calls };
}

interface Mounted {
  readonly container: HTMLElement;
  readonly sockets: TestSocket[];
  readonly registry: IndicationRegistry;
  unmount(): void;
}

let mounted: Mounted | undefined;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function mountChat(
  fetch: FetchLike | undefined,
  scenarioId: string | null = 'S1',
): Promise<Mounted> {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const sockets: TestSocket[] = [];
  class Made extends TestSocket {
    constructor(readonly url: string) {
      super();
      sockets.push(this);
    }
  }
  const webSocket: WebSocketConstructor = Made;
  const registry = createIndicationRegistry();
  const session = fetch === undefined ? undefined : createTestSession(fetch);
  const i18n = await createWebI18n('en');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(
      <StrictMode>
        <I18nextProvider i18n={i18n}>
          <ApiContext.Provider value={session}>
            <ChatRuntimeContext.Provider value={{ socket: { webSocket, initialDelayMs: 1 } }}>
              <IndicationsContext.Provider value={registry}>
                <Chat
                  workOn={false}
                  onToggleWork={() => undefined}
                  scenarioId={scenarioId ?? undefined}
                />
              </IndicationsContext.Provider>
            </ChatRuntimeContext.Provider>
          </ApiContext.Provider>
        </I18nextProvider>
      </StrictMode>,
    );
  });
  const result: Mounted = {
    container,
    sockets,
    registry,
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

/** Waits for the socket the chat asks for, opens it and waits for the badge "connected". */
async function connect(app: Mounted): Promise<TestSocket> {
  await settle(() => app.sockets.length > 0, 'a chat socket');
  const socket = app.sockets[0];
  if (socket === undefined) throw new Error('no socket');
  act(() => {
    socket.open();
  });
  await settle(() => app.container.querySelector('.who .badge.ok') !== null, 'the open chat');
  return socket;
}

function area(app: Mounted): HTMLTextAreaElement {
  return query(app.container, 'textarea') as HTMLTextAreaElement;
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

function sendButton(app: Mounted): HTMLElement {
  return query(app.container, '#ctools .btn.pri');
}

function texts(app: Mounted, selector: string): string[] {
  return [...app.container.querySelectorAll(selector)].map((node) => node.textContent);
}

describe('the chat in the sample data mode', () => {
  it('keeps the example of the mockup and opens no socket', async () => {
    const app = await mountChat(undefined);
    expect(app.container.querySelectorAll('#msgs-in .sys')).toHaveLength(5);
    expect(app.sockets).toHaveLength(0);
  });
});

describe('the chat in the api data mode', () => {
  it('waits for a scenario when none is chosen', async () => {
    const { fetch } = chatDaemon();
    const app = await mountChat(fetch, null);
    expect(query(app.container, '.chat-empty').textContent).not.toBe('');
    expect(area(app).disabled).toBe(true);
    expect(app.sockets).toHaveLength(0);
  });

  it('shows the scenario in the head and opens its chat with the ticket of the cookie session', async () => {
    const { fetch, calls } = chatDaemon();
    const app = await mountChat(fetch);
    await settle(() => query(app.container, '.ctx h1').textContent === 'Loja', 'the scenario');
    await connect(app);
    expect(calls.some((call) => call.method === 'POST' && call.path === '/v1/chat-tickets')).toBe(
      true,
    );
    expect(app.sockets[0]).toBeDefined();
  });

  it('sends a message and draws the reply of the Director once', async () => {
    const { fetch } = chatDaemon();
    const app = await mountChat(fetch);
    const socket = await connect(app);
    write(app, 'make it fast');
    click(sendButton(app));
    await settle(() => socket.frames('message').length === 1, 'the message frame');
    expect(socket.frames('message')[0]).toMatchObject({ type: 'message', text: 'make it fast' });
    expect(texts(app, '.m.you')).toEqual(['make it fast']);
    expect(area(app).value).toBe('');

    act(() => {
      socket.receive({
        type: 'director_reply',
        eventId: 1,
        replyId: 1,
        text: 'Sure, ',
        final: false,
      });
      socket.receive({
        type: 'director_reply',
        eventId: 2,
        replyId: 1,
        text: 'on it.',
        final: false,
      });
    });
    expect(texts(app, '.m.orq').filter((text) => text.includes('Sure, on it.'))).toHaveLength(1);
  });

  it('shows a live line above the composer while the Director is in a turn (#564)', async () => {
    const { fetch } = chatDaemon();
    const app = await mountChat(fetch);
    const socket = await connect(app);
    expect(app.container.querySelector('.chat-working')).toBeNull();
    act(() => {
      socket.receive({ type: 'busy', eventId: 1, busy: true });
    });
    await settle(() => app.container.querySelector('.chat-working') !== null, 'the live line');
    expect(query(app.container, '.chat-working').getAttribute('data-phase')).toBe('turn');
    expect(app.container.querySelector('.chat-working .spin')).not.toBeNull();
    act(() => {
      socket.receive({ type: 'busy', eventId: 2, busy: false });
    });
    await settle(() => app.container.querySelector('.chat-working') === null, 'the line gone');
  });

  it('draws the live turn of the Director and the footer of its reply (#570)', async () => {
    const { fetch } = chatDaemon();
    const app = await mountChat(fetch);
    const socket = await connect(app);
    act(() => {
      socket.receive({
        type: 'turn_update',
        eventId: 1,
        sessionId: 'S1',
        update: {
          kind: 'tool_call',
          toolCallId: 'T1',
          title: 'Read a.ts',
          toolKind: 'read',
          status: 'in_progress',
        },
      });
    });
    await settle(() => app.container.querySelector('.m.orq .turn') !== null, 'the live turn');
    expect(query(app.container, '.m.orq .turn .t-run').textContent).toContain('Read a.ts');
    act(() => {
      socket.receive({
        type: 'turn_update',
        eventId: 2,
        sessionId: 'S1',
        update: { kind: 'tool_call_update', toolCallId: 'T1', status: 'completed' },
      });
      socket.receive({
        type: 'director_reply',
        eventId: 3,
        replyId: 1,
        text: 'done',
        final: true,
        turn: { at: Date.now(), durationMs: 6000, inputTokens: 1000, outputTokens: 200 },
      });
    });
    await settle(() => app.container.querySelector('.m.orq .turn-foot') !== null, 'the footer');
    expect(query(app.container, '.m.orq .turn .t-ok').textContent).toContain('Read a.ts');
    expect(query(app.container, '.m.orq .turn-foot').textContent).toMatch(/^✓ .*6 s/);
  });

  it('paints the diff of an edit tool when the tools are expanded (#570, N423)', async () => {
    const app = await mountChat(chatDaemon({ ui: { chat: { tools: 'expanded' } } }).fetch);
    const socket = await connect(app);
    act(() => {
      socket.receive({
        type: 'turn_update',
        eventId: 1,
        sessionId: 'S1',
        update: {
          kind: 'tool_call',
          toolCallId: 'T1',
          title: 'Edit a.ts',
          toolKind: 'edit',
          status: 'completed',
          diffs: [{ path: 'a.ts', lines: ['@@ -1 +1 @@', '-old', '+new'] }],
        },
      });
    });
    await settle(() => app.container.querySelector('.m.orq .turn .t-add') !== null, 'the diff');
    expect(query(app.container, '.m.orq .turn .t-hunk').textContent).toBe('@@ -1 +1 @@');
    expect(query(app.container, '.m.orq .turn .t-del').textContent).toBe('-old');
    expect(query(app.container, '.m.orq .turn .t-add').textContent).toBe('+new');
  });

  it('colours the code of a diff and of a code block by the language (#570, N424)', async () => {
    const app = await mountChat(chatDaemon({ ui: { chat: { tools: 'expanded' } } }).fetch);
    const socket = await connect(app);
    act(() => {
      socket.receive({
        type: 'turn_update',
        eventId: 1,
        sessionId: 'S1',
        update: {
          kind: 'tool_call',
          toolCallId: 'T1',
          title: 'Edit a.ts',
          toolKind: 'edit',
          status: 'completed',
          diffs: [{ path: 'a.ts', lines: ['@@ -1 +1 @@', '+const a = 1;'] }],
        },
      });
    });
    await settle(() => app.container.querySelector('.m.orq .turn .t-add') !== null, 'the diff');
    const added = query(app.container, '.m.orq .turn .t-add');
    expect(added.textContent).toBe('+const a = 1;');
    expect(added.querySelector('.tok-keyword')?.textContent).toBe('const');
    expect(added.querySelector('.tok-number')?.textContent).toBe('1');
  });

  it('draws the reply of the Director as markdown and opens its links in a new tab (#566)', async () => {
    const { fetch } = chatDaemon();
    const app = await mountChat(fetch);
    const socket = await connect(app);
    write(app, 'a **plain** note');
    click(sendButton(app));
    await settle(() => socket.frames('message').length === 1, 'the message frame');
    act(() => {
      socket.receive({
        type: 'director_reply',
        eventId: 1,
        replyId: 1,
        text: '**Plan**\n- one\n- two\n\nsee [docs](https://example.com/d) <b>raw</b>',
        final: true,
      });
    });
    await settle(() => app.container.querySelector('.m.orq .md') !== null, 'the markdown');
    const reply = query(app.container, '.m.orq .md');
    expect(reply.querySelector('strong')?.textContent).toBe('Plan');
    expect([...reply.querySelectorAll('li')].map((node) => node.textContent)).toEqual([
      'one',
      'two',
    ]);
    // Raw HTML is text, and the Producer's message stays as typed under the default `director`.
    expect(reply.querySelector('b')).toBeNull();
    expect(reply.textContent).toContain('<b>raw</b>');
    expect(texts(app, '.m.you')).toEqual(['a **plain** note']);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const link = query(reply, 'a');
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => {
      link.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith('https://example.com/d', '_blank', 'noopener,noreferrer');
    open.mockRestore();
  });

  it.each([
    ['on', 1],
    ['off', 0],
  ] as const)(
    'colours a code block of the reply by its language under ui.chat.highlight %s (N424)',
    async (highlight, keywords) => {
      const app = await mountChat(chatDaemon({ ui: { chat: { highlight } } }).fetch);
      const socket = await connect(app);
      write(app, 'show me');
      click(sendButton(app));
      await settle(() => socket.frames('message').length === 1, 'the message frame');
      act(() => {
        socket.receive({
          type: 'director_reply',
          eventId: 1,
          replyId: 1,
          text: "```ts\nconst a = '<b>x</b>';\n```",
          final: true,
        });
      });
      await settle(() => app.container.querySelector('.m.orq .md pre') !== null, 'the code');
      const code = query(app.container, '.m.orq .md pre code');
      expect(code.textContent).toBe("const a = '<b>x</b>';\n");
      expect(code.querySelector('b')).toBeNull();
      expect(code.querySelectorAll('.tok-keyword')).toHaveLength(keywords);
    },
  );

  it('picks the messages drawn as markdown by ui.chat.markdown (#566)', () => {
    expect(isMarkdown('director', 'director')).toBe(true);
    expect(isMarkdown('director', 'you')).toBe(false);
    expect(isMarkdown('all', 'you')).toBe(true);
    expect(isMarkdown('all', 'system')).toBe(false);
    expect(isMarkdown('off', 'director')).toBe(false);
  });

  it('stops the reply in course and queues what is typed meanwhile', async () => {
    const { fetch } = chatDaemon();
    const app = await mountChat(fetch);
    const socket = await connect(app);
    act(() => {
      socket.receive({ type: 'busy', eventId: 1, busy: true });
    });
    await settle(() => app.container.querySelector('.btn.stop') !== null, 'the stop button');
    write(app, 'then do this');
    click(sendButton(app));
    await settle(() => texts(app, '.m.you.q').length === 1, 'the queued message');

    click(query(app.container, '.btn.stop'));
    expect(socket.frames('command')).toEqual([{ type: 'command', text: '/stop' }]);
  });

  it('answers a decision card by the socket', async () => {
    const { fetch } = chatDaemon();
    const app = await mountChat(fetch);
    const socket = await connect(app);
    act(() => {
      socket.receive({
        type: 'ask',
        eventId: 1,
        decisionId: 'D1',
        kind: 'producer_question',
        playId: null,
        input: {
          questions: [
            {
              question: 'Which database?',
              options: [
                { label: 'sqlite', description: 'one file' },
                { label: 'postgres', description: 'a server' },
              ],
              multi_select: false,
            },
          ],
        },
      });
    });
    await settle(() => app.container.querySelector('.decision') !== null, 'the card');
    const option = [...app.container.querySelectorAll<HTMLElement>('.decision .chat-opt')].find(
      (node) => node.textContent.includes('sqlite'),
    );
    if (option === undefined) throw new Error('no option sqlite');
    click(option);
    // With `ui.chat.decisionClick: select` the click only marks; the button then answers.
    if (socket.frames('answer').length === 0) click(query(app.container, '.decision .btn.pri'));
    await settle(() => socket.frames('answer').length === 1, 'the answer frame');
    expect(socket.frames('answer')[0]).toMatchObject({ type: 'answer', decisionId: 'D1' });
  });

  it('picks an option of the last reply and sends it as a message (#570, N421)', async () => {
    const { fetch } = chatDaemon();
    const app = await mountChat(fetch);
    const socket = await connect(app);
    act(() => {
      socket.receive({
        type: 'director_reply',
        eventId: 1,
        replyId: 1,
        text: 'I can go on in two ways:\n\n1. Open the play\n2. Stop here',
        final: false,
      });
      socket.receive({ type: 'director_reply', eventId: 2, replyId: 1, text: '', final: true });
    });
    await settle(() => app.container.querySelector('.reply-options') !== null, 'the options');
    const option = [
      ...app.container.querySelectorAll<HTMLElement>('.reply-options .chat-opt'),
    ].find((node) => node.textContent.includes('Stop here'));
    if (option === undefined) throw new Error('no option Stop here');
    expect(option.textContent).toContain('2. Stop here');
    click(option);
    await settle(() => socket.frames('message').length === 1, 'the message frame');
    expect(socket.frames('message')[0]).toMatchObject({ type: 'message', text: '2. Stop here' });
    await settle(() => app.container.querySelector('.reply-options') === null, 'the options gone');
  });

  it('marks the chat with the colours of ui.chat.colors (#570, N422)', async () => {
    const plain = await mountChat(chatDaemon().fetch);
    await settle(
      () => plain.container.querySelector('section.chat')?.getAttribute('data-colors') === 'auto',
      'the colours auto',
    );
    plain.unmount();
    mounted = undefined;
    const app = await mountChat(chatDaemon({ ui: { chat: { colors: 'mono' } } }).fetch);
    await settle(
      () => app.container.querySelector('section.chat')?.getAttribute('data-colors') === 'mono',
      'the colours mono',
    );
  });

  it('suggests the commands when a slash is typed', async () => {
    const { fetch } = chatDaemon();
    const app = await mountChat(fetch);
    await connect(app);
    write(app, '/st');
    await settle(
      () => app.container.querySelectorAll('.chat-sugg [role="option"]').length === 1,
      'the suggestion',
    );
    expect(query(app.container, '.chat-sugg .nm').textContent).toBe('/status');
  });

  it('runs a line with ! with no attachments, even with the tray full', async () => {
    const { fetch, calls } = chatDaemon();
    const app = await mountChat(fetch);
    const socket = await connect(app);
    act(() => {
      app.registry.add({ kind: 'code_snippet', label: 'a.ts:3', content: 'let a = 1;' });
    });
    write(app, '!ls -la');
    click(sendButton(app));
    await settle(() => socket.frames('message').length === 1, 'the shell frame');
    expect(socket.frames('message')[0]).toMatchObject({ type: 'message', text: '!ls -la' });
    expect(socket.frames('message')[0]).not.toHaveProperty('attachments');
    expect(calls.some((call) => call.path.endsWith('/attachments'))).toBe(false);
    // The tray waits for the next message.
    expect(app.registry.list()).toHaveLength(1);
  });

  it('puts the indications in the tray and sends them as attachments with the next message', async () => {
    const { fetch, calls } = chatDaemon();
    const app = await mountChat(fetch);
    const socket = await connect(app);
    act(() => {
      app.registry.add({
        kind: 'code_snippet',
        label: 'a.ts:3',
        detail: 'src/a.ts',
        content: 'let a = 1;',
      });
    });
    await settle(() => app.container.querySelectorAll('#tray .tchip').length === 1, 'the tray');
    expect(query(app.container, '#tray .tid').textContent).toBe('I1');
    expect(app.container.querySelector('#tray')?.hasAttribute('hidden')).toBe(false);
    // The line of the system of the mockup (`chatSys`, N414): the kind, the label and the detail.
    const note = query(app.container, '#msgs-in .sys[data-indication="I1"]');
    expect(note.querySelector('.tag')?.textContent).toBe('code_snippet');
    expect(note.querySelector('.mono')?.textContent).toBe('a.ts:3');
    expect(note.textContent).toContain(' · “src/a.ts” · snippet attached');

    click(query(app.container, '#tray .tid'));
    await settle(() => area(app).value.includes('[I1]'), 'the marker in the box');
    write(app, `${area(app).value}look at this`);
    click(sendButton(app));
    await settle(() => socket.frames('message').length === 1, 'the message with the attachment');
    expect(socket.frames('message')[0]).toMatchObject({
      type: 'message',
      attachments: ['A1'],
    });
    const upload = calls.find((call) => call.path === '/v1/scenarios/S1/attachments');
    expect(JSON.stringify(upload?.body)).toContain('I1-code_snippet.txt');
    await settle(() => app.registry.list().length === 0, 'the tray emptied');
  });

  it('clears the tray with the button and drops one indication with its x', async () => {
    const { fetch } = chatDaemon();
    const app = await mountChat(fetch);
    await connect(app);
    act(() => {
      app.registry.add({ kind: 'web_element', label: 'button.save', content: '<button>' });
      app.registry.add({ kind: 'terminal_snippet', label: 'pnpm test', content: 'FAIL' });
    });
    await settle(() => app.container.querySelectorAll('#tray .tchip').length === 2, 'two chips');
    // A capture of the web says so; a line with no detail has no quotes.
    expect(texts(app, '#msgs-in .sys[data-indication] > span:not(.tag)')).toEqual([
      'button.save · capture attached',
      'pnpm test · snippet attached',
    ]);
    click(query(app.container, '#tray .tchip .x'));
    expect(app.container.querySelectorAll('#tray .tchip')).toHaveLength(1);
    click(query(app.container, '#tray .btn.ghost'));
    expect(app.registry.list()).toHaveLength(0);
  });

  it('takes the selection of the Files tab (Ctrl+Shift+L) into the tray', async () => {
    const { fetch } = chatDaemon();
    const app = await mountChat(fetch);
    await connect(app);
    let taken = false;
    act(() => {
      taken = emitFileIndication({ scenarioId: 'S1', path: 'src/a.ts', text: 'let a = 1;' });
    });
    expect(taken).toBe(true);
    await settle(() => app.container.querySelectorAll('#tray .tchip').length === 1, 'the chip');
    expect(app.registry.list()).toMatchObject([
      { id: 'I1', kind: 'code_snippet', label: 'src/a.ts', tab: 'files', content: 'let a = 1;' },
    ]);
    app.unmount();
    mounted = undefined;
    expect(emitFileIndication({ scenarioId: 'S1', path: 'b.ts', text: 'b' })).toBe(false);
  });

  it('shows the notice of the missing protection and of the new version', async () => {
    const { fetch } = chatDaemon({
      security: { layer3: false, unenforced: 'warn' },
      update: { found: '0.6.0', ready: null, effectiveMode: 'notify' },
    });
    const app = await mountChat(fetch);
    await settle(
      () => app.container.querySelectorAll('.chat-note').length === 2,
      'the two notices',
    );
    expect(texts(app, '.chat-note').join(' ')).toContain('0.6.0');
    expect(app.container.querySelector('.chat-note.warn')).not.toBeNull();
  });

  it('has no notice with the protection in place and no new version', async () => {
    const { fetch } = chatDaemon({ security: { layer3: true, unenforced: 'refuse' } });
    const app = await mountChat(fetch);
    await connect(app);
    expect(app.container.querySelectorAll('.chat-note')).toHaveLength(0);
  });

  it('pauses, resumes and stops the piece with the routes that exist', async () => {
    const { fetch, calls } = chatDaemon();
    const app = await mountChat(fetch);
    await connect(app);
    await settle(() => app.container.querySelector('.ctx .pill.run') !== null, 'the open play');
    const [pause, stop] = app.container.querySelectorAll<HTMLElement>('.ctx-acts .ib');
    if (pause === undefined || stop === undefined) throw new Error('no controls');
    click(pause);
    await settle(() => calls.some((call) => call.path === '/v1/plays/P1/pause'), 'the pause call');
    // Stopping asks for a second click.
    click(stop);
    expect(calls.some((call) => call.path === '/v1/plays/P1/cancel')).toBe(false);
    click(stop);
    await settle(
      () => calls.some((call) => call.path === '/v1/plays/P1/cancel'),
      'the cancel call',
    );
  });

  it('shows the model and the effort of the Director and changes them by the commands', async () => {
    const { fetch, calls } = chatDaemon({ director: true });
    const app = await mountChat(fetch);
    await connect(app);
    await settle(() => app.container.querySelectorAll('.dwrap .menu').length === 2, 'the menus');
    expect(texts(app, '.dwrap .menu > .chip')[0]).toContain('m1');
    const items = [...app.container.querySelectorAll<HTMLElement>('.dwrap [role="menuitemradio"]')];
    const second = items.find((item) => item.textContent === 'm2');
    if (second === undefined) throw new Error('no model m2');
    click(second);
    await settle(
      () =>
        calls.some(
          (call) => call.path === '/v1/scenarios/S1/commands' && call.body?.text === '/model m2',
        ),
      'the /model call',
    );
  });
});
