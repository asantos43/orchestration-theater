// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import type { ClientFrame, ServerFrame } from './frames.js';
import { FakeChrome, FakeNetwork, flush } from './fakes.test-support.js';
import { Link, backoffDelay } from './link.js';
import { Settings } from './settings.js';

const TICKET = 'ticket-0123456789abcdef-xyz';
const HELLO: ClientFrame = {
  type: 'hello',
  version: 1,
  browser: 'Opera',
  extensionVersion: '0.1.0',
  stopped: false,
};

async function setup(paired = true) {
  const chrome = new FakeChrome();
  const settings = new Settings(chrome.api.storage.local);
  if (paired) {
    await settings.saveCredentials({
      address: 'http://127.0.0.1:7777',
      deviceId: 'dev1',
      token: 'secret-token-0123456789',
    });
  }
  const net = new FakeNetwork();
  const seen = { frames: [] as ServerFrame[], ready: 0, closed: 0, changed: 0 };
  const link = new Link(net.deps, settings, {
    hello: () => Promise.resolve(HELLO),
    frame: (frame) => seen.frames.push(frame),
    ready: () => {
      seen.ready += 1;
    },
    closed: () => {
      seen.closed += 1;
    },
    changed: () => {
      seen.changed += 1;
    },
  });
  return { chrome, settings, net, seen, link };
}

/** Connects the link all the way to `ready`. */
async function connect(env: Awaited<ReturnType<typeof setup>>) {
  env.net.replies.push({ status: 200, body: { ticket: TICKET } });
  await env.link.ensure();
  const socket = env.net.lastSocket;
  socket.open();
  await flush();
  socket.receive({ type: 'ready', version: 1, daemonId: 'dm', stopped: false });
  return socket;
}

describe('backoffDelay', () => {
  it('doubles from one second up to thirty, and shaves at most half off at random', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 20].map((n) => backoffDelay(n, () => 0))).toEqual([
      1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000,
    ]);
    expect(backoffDelay(0, () => 1)).toBe(500);
    expect(backoffDelay(5, () => 1)).toBe(15_000);
    expect(backoffDelay(-3, () => 0)).toBe(1000);
  });
});

describe('Link', () => {
  it('does nothing without credentials', async () => {
    const env = await setup(false);
    await env.link.ensure();
    expect(env.net.fetchCalls).toHaveLength(0);
    expect(env.link.status.state).toBe('unpaired');
  });

  it('trades the token for a ticket and opens the socket with the ticket, never the token', async () => {
    const env = await setup();
    env.net.replies.push({ status: 200, body: { ticket: TICKET } });
    await env.link.ensure();

    expect(env.net.fetchCalls).toHaveLength(1);
    const call = env.net.fetchCalls[0];
    expect(call?.url).toBe('http://127.0.0.1:7777/v1/extension/tickets');
    expect(call?.init.method).toBe('POST');
    expect(call?.init.headers.authorization).toBe('Bearer secret-token-0123456789');
    expect(env.net.lastSocket.url).toBe(`ws://127.0.0.1:7777/v1/extension/socket?ticket=${TICKET}`);
    expect(env.net.lastSocket.url).not.toContain('secret-token');
    expect(env.link.status.state).toBe('connecting');
  });

  it('sends hello when the socket opens and is connected when the daemon says ready', async () => {
    const env = await setup();
    const socket = await connect(env);
    expect(socket.frames()).toEqual([HELLO]);
    expect(env.link.status).toEqual({ state: 'connected', attempts: 0, lastError: undefined });
    expect(env.link.connected).toBe(true);
    expect(env.seen.ready).toBe(1);
  });

  it('hands the other frames of the daemon to the agent, and ignores what it does not know', async () => {
    const env = await setup();
    const socket = await connect(env);
    socket.receive({ type: 'tab_info', id: 5, scenarioId: 's1' });
    socket.receive({ type: 'bogus' });
    socket.receive('not json');
    socket.onmessage?.({ data: new ArrayBuffer(4) });
    expect(env.seen.frames).toEqual([{ type: 'tab_info', id: 5, scenarioId: 's1' }]);
  });

  it('sends frames only while the socket is open', async () => {
    const env = await setup();
    expect(env.link.send({ type: 'resume' })).toBe(false);
    const socket = await connect(env);
    expect(env.link.send({ type: 'resume' })).toBe(true);
    expect(socket.frames().at(-1)).toEqual({ type: 'resume' });
    socket.serverClose();
    expect(env.link.send({ type: 'resume' })).toBe(false);
  });

  it('drops the credentials and stays down on a 401 (the daemon revoked the device)', async () => {
    const env = await setup();
    env.net.replies.push({ status: 401 });
    await env.link.ensure();
    expect(env.link.status.state).toBe('revoked');
    expect(await env.settings.credentials()).toBeUndefined();
    expect(env.net.clock.timers).toHaveLength(0);
    await env.link.ensure();
    expect(env.net.fetchCalls).toHaveLength(1);
  });

  it('tries again with a growing delay when the daemon is down, and resets it on ready', async () => {
    const env = await setup();
    env.net.replies.push(new Error('connection refused'), { status: 503 }, { status: 503 });
    await env.link.ensure();
    expect(env.link.status).toMatchObject({ state: 'waiting', attempts: 1 });
    expect(env.link.status.lastError).toContain('connection refused');
    expect(env.net.clock.pending()).toEqual([1000]);

    env.net.clock.fireNext();
    await flush();
    expect(env.net.clock.pending()).toEqual([2000]);
    env.net.clock.fireNext();
    await flush();
    expect(env.net.clock.pending()).toEqual([4000]);
    expect(env.link.status.attempts).toBe(3);

    env.net.replies.push({ status: 200, body: { ticket: TICKET } });
    env.net.clock.fireNext();
    await flush();
    const socket = env.net.lastSocket;
    socket.open();
    await flush();
    socket.receive({ type: 'ready', version: 1, daemonId: 'dm', stopped: false });
    expect(env.link.status).toEqual({ state: 'connected', attempts: 0, lastError: undefined });
  });

  it('retries when the ticket is missing or malformed', async () => {
    const env = await setup();
    env.net.replies.push({ status: 200, body: { ticket: 'short' } });
    await env.link.ensure();
    expect(env.link.status.state).toBe('waiting');
    expect(env.net.sockets).toHaveLength(0);
  });

  it('tells the agent when the socket ends, and reconnects', async () => {
    const env = await setup();
    const socket = await connect(env);
    socket.serverClose(1006);
    expect(env.seen.closed).toBe(1);
    expect(env.link.status.state).toBe('waiting');
    expect(env.link.connected).toBe(false);
    expect(env.net.clock.pending()).toEqual([1000]);

    env.net.replies.push({ status: 200, body: { ticket: TICKET } });
    env.net.clock.fireNext();
    await flush();
    expect(env.net.sockets).toHaveLength(2);
  });

  it('remembers a policy close for the popup', async () => {
    const env = await setup();
    const socket = await connect(env);
    socket.serverClose(1008);
    expect(env.link.status.lastError).toContain('policy');
  });

  it('ensure does not stack attempts while one is under way or a socket is up', async () => {
    const env = await setup();
    env.net.replies.push({ status: 200, body: { ticket: TICKET } });
    await Promise.all([env.link.ensure(), env.link.ensure()]);
    expect(env.net.fetchCalls).toHaveLength(1);
    await env.link.ensure();
    expect(env.net.fetchCalls).toHaveLength(1);
  });

  it('ensure after a sleep skips the wait of the backoff', async () => {
    const env = await setup();
    env.net.replies.push({ status: 503 }, { status: 200, body: { ticket: TICKET } });
    await env.link.ensure();
    expect(env.net.clock.timers).toHaveLength(1);
    await env.link.ensure();
    expect(env.net.sockets).toHaveLength(1);
    expect(env.net.clock.timers).toHaveLength(0);
  });

  it('unpair closes the socket, forgets the credentials and does not retry', async () => {
    const env = await setup();
    const socket = await connect(env);
    await env.link.unpair();
    expect(socket.closed?.code).toBe(1000);
    expect(env.seen.closed).toBe(1);
    expect(await env.settings.credentials()).toBeUndefined();
    expect(env.link.status.state).toBe('unpaired');
    expect(env.net.clock.timers).toHaveLength(0);
    socket.serverClose();
    expect(env.net.clock.timers).toHaveLength(0);
  });

  it('gives up an attempt that was under way when the Producer unpaired', async () => {
    const env = await setup();
    env.net.replies.push({ status: 200, body: { ticket: TICKET } });
    const attempt = env.link.ensure();
    await env.link.unpair();
    await attempt;
    expect(env.net.sockets).toHaveLength(0);
    expect(env.link.status.state).toBe('unpaired');
  });

  it('refuses an address that is not the loopback (the token never leaves the machine)', async () => {
    const env = await setup(false);
    await env.settings.saveCredentials({
      address: 'http://192.168.0.2:7777',
      deviceId: 'd',
      token: 'secret-token-0123456789',
    });
    await env.link.ensure();
    expect(env.net.fetchCalls).toHaveLength(0);
    expect(env.link.status.state).toBe('unpaired');
  });
});
