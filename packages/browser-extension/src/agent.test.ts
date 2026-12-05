// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { Agent, KEEPALIVE_ALARM, STOP_COMMAND, browserName, type PopupReply } from './agent.js';
import { FakeChrome, FakeNetwork, flush, type FakeSocket } from './fakes.test-support.js';
import { Settings } from './settings.js';

const TOKEN = 'device-token-0123456789-abcdef';
const TICKET = 'ticket-0123456789abcdef-xyz';

interface Env {
  chrome: FakeChrome;
  net: FakeNetwork;
  agent: Agent;
}

function build(chrome = new FakeChrome()): Env {
  const net = new FakeNetwork();
  const agent = new Agent({ chrome: chrome.api, link: net.deps, browser: 'Opera' });
  return { chrome, net, agent };
}

async function pairedCredentials(chrome: FakeChrome): Promise<void> {
  await new Settings(chrome.api.storage.local).saveCredentials({
    address: 'http://127.0.0.1:7777',
    deviceId: 'dev1',
    token: TOKEN,
  });
}

/** An agent that is paired, started and connected to a daemon that said `ready`. */
async function connected(chrome = new FakeChrome()): Promise<Env & { socket: FakeSocket }> {
  await pairedCredentials(chrome);
  const env = build(chrome);
  env.net.replies.push({ status: 200, body: { ticket: TICKET } });
  env.agent.start();
  await flush(200);
  const socket = env.net.lastSocket;
  socket.open();
  await flush(200);
  socket.receive({ type: 'ready', version: 1, daemonId: 'dm', stopped: false });
  await flush(200);
  return { ...env, socket };
}

function answerTo(socket: FakeSocket, id: number): Record<string, unknown> | undefined {
  return socket.frames().find((frame) => frame.id === id);
}

async function ensureTab(env: Awaited<ReturnType<typeof connected>>, id = 1): Promise<void> {
  env.socket.receive({ type: 'ensure_tab', id, scenarioId: 's1', tabs: 'group', guard: false });
  await flush(200);
}

describe('browserName', () => {
  it('tells Opera, Edge, Chrome and any other Chromium from the user agent', () => {
    const base = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko)';
    expect(browserName(`${base} Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0`)).toBe('Opera');
    expect(browserName(`${base} Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0`)).toBe('Edge');
    expect(browserName(`${base} Chrome/130.0.0.0 Safari/537.36`)).toBe('Chrome');
    expect(browserName(`${base} Safari/537.36`)).toBe('Chromium');
  });
});

describe('Agent.start', () => {
  it('sets the keepalive alarm and connects when it is paired', async () => {
    const { chrome, net, socket } = await connected();
    expect(chrome.alarms).toEqual([KEEPALIVE_ALARM]);
    expect(socket.frames()[0]).toEqual({
      type: 'hello',
      version: 1,
      browser: 'Opera',
      extensionVersion: '0.1.0',
      stopped: false,
    });
    expect(net.fetchCalls[0]?.init.headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('does not connect when it is not paired', async () => {
    const { chrome, net, agent } = build();
    agent.start();
    await flush(200);
    expect(net.fetchCalls).toHaveLength(0);
    expect((await agent.status()).state).toBe('unpaired');
    expect(chrome.alarms).toEqual([KEEPALIVE_ALARM]);
  });

  it('wakes the link on the alarm of a worker that slept', async () => {
    const { chrome, net, socket } = await connected();
    net.replies.push({ status: 200, body: { ticket: TICKET } });
    socket.serverClose();
    await flush(200);
    expect(net.clock.timers).toHaveLength(1);
    chrome.onAlarm.fire({ name: 'something-else' });
    await flush(200);
    expect(net.sockets).toHaveLength(1);
    chrome.onAlarm.fire({ name: KEEPALIVE_ALARM });
    await flush(200);
    expect(net.sockets).toHaveLength(2);
  });
});

describe('Agent.pair', () => {
  it('trades the code for a token, keeps it and connects', async () => {
    const { chrome, net, agent } = build();
    net.replies.push(
      { status: 200, body: { deviceId: 'dev9', token: TOKEN, daemonId: 'dm' } },
      { status: 200, body: { ticket: TICKET } },
    );
    await agent.pair(' 127.0.0.1:7777 ', ' 123456 ');

    expect(net.fetchCalls[0]?.url).toBe('http://127.0.0.1:7777/v1/extension/pair');
    expect(JSON.parse(net.fetchCalls[0]?.init.body ?? '{}')).toEqual({
      code: '123456',
      name: 'Opera extension',
    });
    expect(await new Settings(chrome.api.storage.local).credentials()).toEqual({
      address: 'http://127.0.0.1:7777',
      deviceId: 'dev9',
      token: TOKEN,
    });
    expect(net.fetchCalls[1]?.url).toBe('http://127.0.0.1:7777/v1/extension/tickets');
    expect(net.sockets).toHaveLength(1);
  });

  it('keeps the id of the daemon and the key of its challenge, and does the challenge before the token', async () => {
    const { chrome, net, agent } = build();
    const key = 'ab'.repeat(32);
    // The challenge is never answered here (500): the link must not send the token.
    net.replies.push({
      status: 200,
      body: { deviceId: 'dev9', token: TOKEN, daemonId: 'dm', key },
    });
    await agent.pair('127.0.0.1:7777', '123456');

    expect(await new Settings(chrome.api.storage.local).credentials()).toEqual({
      address: 'http://127.0.0.1:7777',
      deviceId: 'dev9',
      token: TOKEN,
      daemonId: 'dm',
      key,
    });
    expect(net.fetchCalls[1]?.url).toBe('http://127.0.0.1:7777/v1/extension/challenge');
    expect(net.fetchCalls.slice(1).some((call) => JSON.stringify(call).includes(TOKEN))).toBe(
      false,
    );
    expect(net.sockets).toHaveLength(0);
  });

  it('ignores a key that is not 64 hex characters (it keeps no key, so no challenge)', async () => {
    const { chrome, net, agent } = build();
    net.replies.push(
      { status: 200, body: { deviceId: 'dev9', token: TOKEN, daemonId: 'dm', key: 'short' } },
      { status: 200, body: { ticket: TICKET } },
    );
    await agent.pair('127.0.0.1:7777', '123456');
    expect(await new Settings(chrome.api.storage.local).credentials()).toEqual({
      address: 'http://127.0.0.1:7777',
      deviceId: 'dev9',
      token: TOKEN,
    });
  });

  it('says what is wrong, and sends nothing, for a bad address or code', async () => {
    const { net, agent } = build();
    await expect(agent.pair('example.com:7777', '123456')).rejects.toThrow(/127\.0\.0\.1/);
    await expect(agent.pair('127.0.0.1:7777', '12345')).rejects.toThrow(/six digits/);
    await expect(agent.pair('127.0.0.1:7777', 'abcdef')).rejects.toThrow(/six digits/);
    expect(net.fetchCalls).toHaveLength(0);
  });

  it('explains a wrong code, another refusal and an answer that is not a pairing', async () => {
    const { chrome, net, agent } = build();
    net.replies.push({ status: 401 }, { status: 409 }, { status: 200, body: { token: 'x' } });
    await expect(agent.pair('127.0.0.1:7777', '123456')).rejects.toThrow(/wrong or expired/);
    await expect(agent.pair('127.0.0.1:7777', '123456')).rejects.toThrow(/409/);
    await expect(agent.pair('127.0.0.1:7777', '123456')).rejects.toThrow(/not a pairing/);
    expect(await new Settings(chrome.api.storage.local).credentials()).toBeUndefined();
  });
});

describe('the commands of the daemon', () => {
  it('ensures a tab, runs CDP commands, reads the tab and closes it', async () => {
    const env = await connected();
    const { chrome, socket } = env;
    await ensureTab(env, 1);
    expect(answerTo(socket, 1)).toEqual({
      type: 'result',
      id: 1,
      result: { url: 'about:blank', title: '' },
    });

    chrome.responses.set('Runtime.evaluate', { result: { value: 3 } });
    socket.receive({
      type: 'cdp',
      id: 2,
      scenarioId: 's1',
      method: 'Runtime.evaluate',
      params: { expression: '1+2' },
    });
    await flush(200);
    expect(answerTo(socket, 2)).toEqual({
      type: 'result',
      id: 2,
      result: { result: { value: 3 } },
    });

    socket.receive({ type: 'tab_info', id: 3, scenarioId: 's1' });
    socket.receive({ type: 'tab_info', id: 4, scenarioId: 'other' });
    await flush(200);
    expect(answerTo(socket, 3)).toMatchObject({ type: 'result', result: { url: 'about:blank' } });
    expect(answerTo(socket, 4)).toEqual({ type: 'result', id: 4, result: null });

    socket.receive({ type: 'close_tab', id: 5, scenarioId: 's1' });
    await flush(200);
    expect(answerTo(socket, 5)).toEqual({ type: 'result', id: 5, result: { closed: true } });
    expect(chrome.tabs.size).toBe(0);
  });

  it('answers a failure with the code and a message', async () => {
    const env = await connected();
    const { socket } = env;
    socket.receive({
      type: 'cdp',
      id: 7,
      scenarioId: 'none',
      method: 'Page.navigate',
      params: { url: 'http://a.test/' },
    });
    socket.receive({ type: 'cdp', id: 8, scenarioId: 'none', method: 'Browser.close', params: {} });
    await flush(200);
    expect(answerTo(socket, 7)).toMatchObject({ type: 'failure', code: 'no_tab' });
    expect(answerTo(socket, 8)).toMatchObject({ type: 'failure', code: 'denied' });
  });

  it('sends a big result in parts the daemon puts together, and a small one in one frame', async () => {
    const env = await connected();
    const { chrome, socket } = env;
    await ensureTab(env, 1);

    const big = { data: 'A'.repeat(700_000) };
    chrome.responses.set('Page.captureScreenshot', big);
    socket.receive({
      type: 'cdp',
      id: 2,
      scenarioId: 's1',
      method: 'Page.captureScreenshot',
      params: {},
    });
    await flush(200);
    const parts = socket.frames().filter((frame) => frame.type === 'part' && frame.id === 2);
    expect(parts).toHaveLength(3);
    expect(parts.map((part) => part.index)).toEqual([0, 1, 2]);
    expect(parts.every((part) => part.count === 3)).toBe(true);
    for (const part of parts) expect((part.data as string).length).toBeLessThanOrEqual(300_000);
    expect(JSON.parse(parts.map((part) => part.data as string).join(''))).toEqual(big);
    expect(socket.frames().some((frame) => frame.type === 'result' && frame.id === 2)).toBe(false);

    chrome.responses.set('Page.captureScreenshot', { data: 'A'.repeat(300_000) });
    socket.receive({
      type: 'cdp',
      id: 3,
      scenarioId: 's1',
      method: 'Page.captureScreenshot',
      params: {},
    });
    await flush(200);
    expect(answerTo(socket, 3)?.type).toBe('result');
  });

  it('takes the debugger off every tab when the link is lost (fail closed)', async () => {
    const env = await connected();
    await ensureTab(env, 1);
    expect(env.chrome.attached.size).toBe(1);
    env.socket.serverClose();
    await flush(200);
    expect(env.chrome.attached.size).toBe(0);
    expect(env.chrome.tabs.size).toBe(1);
  });

  it('forwards the events of the tabs to the daemon over the same socket', async () => {
    const env = await connected();
    await ensureTab(env, 1);
    const [tabId] = [...env.chrome.tabs.keys()];
    env.chrome.onTabActivated.fire({ tabId: tabId ?? -1 });
    expect(env.socket.frames().at(-1)).toEqual({ type: 'touch', scenarioId: 's1' });
  });
});

describe('Parar (the stop button and the shortcut)', () => {
  it('tells the daemon, takes the debugger off the tabs at once and remembers it', async () => {
    const env = await connected();
    await ensureTab(env, 1);
    await env.agent.stop('button');

    expect(env.socket.frames().at(-1)).toEqual({ type: 'stop', source: 'button' });
    expect(env.chrome.attached.size).toBe(0);
    expect(env.chrome.badges.at(-1)).toBe('OFF');
    expect(env.chrome.storage.get('otheater.stopped')).toBe(true);
    expect((await env.agent.status()).stopped).toBe(true);
  });

  it('refuses every command with its own reason while it is stopped, except closing a tab', async () => {
    const env = await connected();
    await ensureTab(env, 1);
    await env.agent.stop('button');
    const { socket } = env;

    socket.receive({ type: 'ensure_tab', id: 2, scenarioId: 's1', tabs: 'group', guard: false });
    socket.receive({
      type: 'cdp',
      id: 3,
      scenarioId: 's1',
      method: 'Runtime.evaluate',
      params: {},
    });
    socket.receive({ type: 'tab_info', id: 4, scenarioId: 's1' });
    await flush(200);
    for (const id of [2, 3, 4]) {
      expect(answerTo(socket, id), String(id)).toMatchObject({ type: 'failure', code: 'stopped' });
    }
    expect(env.chrome.attached.size).toBe(0);

    socket.receive({ type: 'close_tab', id: 5, scenarioId: 's1' });
    await flush(200);
    expect(answerTo(socket, 5)).toEqual({ type: 'result', id: 5, result: { closed: true } });
  });

  it('fails the command that was running when it was pressed', async () => {
    const env = await connected();
    await ensureTab(env, 1);
    let release: (value: unknown) => void = () => undefined;
    env.chrome.responses.set(
      'Runtime.evaluate',
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    env.socket.receive({
      type: 'cdp',
      id: 2,
      scenarioId: 's1',
      method: 'Runtime.evaluate',
      params: {},
    });
    await flush(200);
    expect(answerTo(env.socket, 2)).toBeUndefined();

    await env.agent.stop('shortcut');
    release({ result: { value: 1 } });
    await flush(200);
    expect(answerTo(env.socket, 2)).toMatchObject({ type: 'failure', code: 'stopped' });
    expect(env.socket.frames().filter((frame) => frame.type === 'stop')).toEqual([
      { type: 'stop', source: 'shortcut' },
    ]);
  });

  it('is pressed by the shortcut of the manifest, and by no other command', async () => {
    const env = await connected();
    env.chrome.onCommand.fire('some-other-command');
    await flush(200);
    expect(env.socket.frames().some((frame) => frame.type === 'stop')).toBe(false);
    env.chrome.onCommand.fire(STOP_COMMAND);
    await flush(200);
    expect(env.socket.frames().at(-1)).toEqual({ type: 'stop', source: 'shortcut' });
  });

  it('gives the tabs back on resume, and the tab attaches again with the next command', async () => {
    const env = await connected();
    await ensureTab(env, 1);
    await env.agent.stop('button');
    await env.agent.resume();
    expect(env.socket.frames().at(-1)).toEqual({ type: 'resume' });
    expect(env.chrome.badges.at(-1)).toBe('');
    expect(env.chrome.storage.get('otheater.stopped')).toBe(false);

    env.socket.receive({
      type: 'cdp',
      id: 9,
      scenarioId: 's1',
      method: 'Runtime.evaluate',
      params: {},
    });
    await flush(200);
    expect(answerTo(env.socket, 9)).toMatchObject({ type: 'result' });
    expect(env.chrome.attached.size).toBe(1);
  });

  it('survives a restart: the next hello says it is stopped', async () => {
    const first = await connected();
    await first.agent.stop('button');

    const second = await connected(first.chrome);
    expect(second.socket.frames()[0]).toMatchObject({ type: 'hello', stopped: true });
    second.socket.receive({ type: 'tab_info', id: 1, scenarioId: 's1' });
    await flush(200);
    expect(answerTo(second.socket, 1)).toMatchObject({ type: 'failure', code: 'stopped' });
  });
});

describe('the popup', () => {
  async function ask(env: Env, message: unknown): Promise<PopupReply> {
    let reply: PopupReply | undefined;
    for (const listener of env.chrome.onMessage.listeners) {
      const kept = listener(message, {}, (response) => {
        reply = response as PopupReply;
      });
      expect(kept).toBe(true);
    }
    for (let i = 0; i < 2000 && reply === undefined; i += 1) await Promise.resolve();
    if (reply === undefined) throw new Error('The popup got no answer');
    return reply;
  }

  it('shows the status, with the active tab and whether it is shared', async () => {
    const env = await connected();
    const tab = env.chrome.addTab();
    env.chrome.activeTabId = tab;
    const reply = await ask(env, { type: 'status' });
    expect(reply).toEqual({
      ok: true,
      status: {
        paired: true,
        address: 'http://127.0.0.1:7777',
        state: 'connected',
        stopped: false,
        tabs: 0,
        lastError: undefined,
        activeShared: false,
      },
    });
    const shared = await ask(env, { type: 'share' });
    expect(shared).toMatchObject({ ok: true, status: { activeShared: true } });
  });

  it('turns indicate mode on and off for the active tab of the agent, by the button', async () => {
    const env = await connected();
    await ensureTab(env, 1);
    env.chrome.activeTabId = [...env.chrome.tabs.keys()][0];
    expect(await ask(env, { type: 'status' })).toMatchObject({
      ok: true,
      status: { indicating: false },
    });
    expect(await ask(env, { type: 'indicate' })).toMatchObject({
      ok: true,
      status: { indicating: true },
    });
    expect(env.chrome.methods()).toContain('Overlay.setInspectMode');
    expect(await ask(env, { type: 'indicate' })).toMatchObject({
      ok: true,
      status: { indicating: false },
    });
  });

  it('has no indicate state for a tab the agent does not hold', async () => {
    const env = await connected();
    env.chrome.activeTabId = env.chrome.addTab();
    const reply = await ask(env, { type: 'indicate' });
    expect(reply).toMatchObject({ ok: true });
    expect(reply.ok && reply.status.indicating).toBeUndefined();
  });

  it('stops and resumes by the buttons', async () => {
    const env = await connected();
    expect(await ask(env, { type: 'stop' })).toMatchObject({ ok: true, status: { stopped: true } });
    expect(env.socket.frames().at(-1)).toEqual({ type: 'stop', source: 'button' });
    expect(await ask(env, { type: 'resume' })).toMatchObject({
      ok: true,
      status: { stopped: false },
    });
  });

  it('pairs from the form and tells what went wrong', async () => {
    const env = build();
    env.agent.start();
    await flush(200);
    const bad = await ask(env, { type: 'pair', address: 'example.com:1', code: '123456' });
    expect(bad).toMatchObject({ ok: false });

    env.net.replies.push(
      { status: 200, body: { deviceId: 'dev9', token: TOKEN, daemonId: 'dm' } },
      { status: 200, body: { ticket: TICKET } },
    );
    const good = await ask(env, { type: 'pair', address: '127.0.0.1:7777', code: '123456' });
    expect(good).toMatchObject({ ok: true, status: { paired: true } });
  });

  it('unpairs: the debugger leaves, the credentials go, the link ends', async () => {
    const env = await connected();
    await ensureTab(env, 1);
    const reply = await ask(env, { type: 'unpair' });
    expect(reply).toMatchObject({ ok: true, status: { paired: false, state: 'unpaired' } });
    expect(env.chrome.attached.size).toBe(0);
    expect(env.net.clock.timers).toHaveLength(0);
  });

  it('refuses a message it does not know', async () => {
    const env = build();
    env.agent.start();
    expect(await ask(env, { type: 'format-disk' })).toEqual({
      ok: false,
      error: 'Unknown request',
    });
    expect(await ask(env, null)).toEqual({ ok: false, error: 'Unknown request' });
  });
});
