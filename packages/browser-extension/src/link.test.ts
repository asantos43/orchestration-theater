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

const KEY = '0f'.repeat(32);
const DAEMON_ID = 'daemon-1';

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** What an honest daemon answers: its id and the HMAC of the key over nonce then id. */
async function proofFor(nonce: string, key = KEY, daemonId = DAEMON_ID) {
  const bytes = new Uint8Array(32);
  for (let index = 0; index < 32; index += 1) {
    bytes[index] = Number.parseInt(key.slice(index * 2, index * 2 + 2), 16);
  }
  const imported = await crypto.subtle.importKey(
    'raw',
    bytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    imported,
    new TextEncoder().encode(`${nonce}${daemonId}`),
  );
  return { daemonId, hmac: hex(signature) };
}

function nonceOf(init: { body?: string }): string {
  return (JSON.parse(init.body ?? '{}') as { nonce: string }).nonce;
}

/** An extension paired after P21b: it keeps the id of the daemon and the key of the challenge. */
async function setupWithKey() {
  const env = await setup();
  await env.settings.saveCredentials({
    address: 'http://127.0.0.1:7777',
    deviceId: 'dev1',
    token: 'secret-token-0123456789',
    daemonId: DAEMON_ID,
    key: KEY,
  });
  return env;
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

describe('Link: the daemon proves itself before the token leaves (P21b)', () => {
  const answer = (key?: string, daemonId?: string) => ({
    status: 200,
    bodyOf: (init: { body?: string }) => proofFor(nonceOf(init), key, daemonId),
  });
  const tokenSent = (env: Awaited<ReturnType<typeof setup>>) =>
    env.net.fetchCalls.some((call) => JSON.stringify(call).includes('secret-token-0123456789'));

  it('sends a fresh nonce first, checks the HMAC, and only then trades the token for a ticket', async () => {
    const env = await setupWithKey();
    env.net.replies.push(answer(), { status: 200, body: { ticket: TICKET } });
    await env.link.ensure();

    expect(env.net.fetchCalls.map((call) => call.url)).toEqual([
      'http://127.0.0.1:7777/v1/extension/challenge',
      'http://127.0.0.1:7777/v1/extension/tickets',
    ]);
    const challenge = env.net.fetchCalls[0];
    expect(challenge?.init.headers.authorization).toBeUndefined();
    expect(JSON.parse(challenge?.init.body ?? '{}')).toEqual({
      deviceId: 'dev1',
      nonce: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) as unknown,
    });
    expect(env.net.fetchCalls[1]?.init.headers.authorization).toBe(
      'Bearer secret-token-0123456789',
    );
    expect(env.net.sockets).toHaveLength(1);
    expect(env.link.status.state).toBe('connecting');
  });

  it('uses a new nonce at each connection', async () => {
    const env = await setupWithKey();
    env.net.replies.push(answer(), { status: 503 }, answer(), { status: 503 });
    await env.link.ensure();
    env.net.clock.fireNext();
    await flush(200);
    const nonces = env.net.fetchCalls
      .filter((call) => call.url.endsWith('/challenge'))
      .map((call) => nonceOf(call.init));
    expect(nonces).toHaveLength(2);
    expect(nonces[0]).not.toBe(nonces[1]);
  });

  it('does not send the token to a daemon whose HMAC is wrong (another key): unverified, retry', async () => {
    const env = await setupWithKey();
    env.net.replies.push(answer('aa'.repeat(32)));
    await env.link.ensure();
    expect(env.link.status.state).toBe('unverified');
    expect(env.link.status.lastError).toContain('did not prove');
    expect(tokenSent(env)).toBe(false);
    expect(env.net.fetchCalls).toHaveLength(1);
    expect(env.net.sockets).toHaveLength(0);
    expect(env.net.clock.pending()).toEqual([1000]);
    // The credentials stay: an impostor cannot wipe them.
    expect(await env.settings.credentials()).toBeDefined();
  });

  it('does not send the token to a daemon with another id, even with a good HMAC for it', async () => {
    const env = await setupWithKey();
    env.net.replies.push(answer(KEY, 'daemon-2'));
    await env.link.ensure();
    expect(env.link.status.state).toBe('unverified');
    expect(tokenSent(env)).toBe(false);
  });

  it('does not send the token when the answer is not a proof, or the challenge is refused', async () => {
    for (const reply of [
      { status: 200, body: { daemonId: DAEMON_ID } },
      { status: 200, body: { daemonId: DAEMON_ID, hmac: 'zz' } },
      { status: 200, body: 'no' },
      { status: 200, body: null },
      { status: 401 },
      { status: 403 },
    ]) {
      const env = await setupWithKey();
      env.net.replies.push(reply);
      await env.link.ensure();
      expect(env.link.status.state, JSON.stringify(reply)).toBe('unverified');
      expect(tokenSent(env), JSON.stringify(reply)).toBe(false);
      expect(await env.settings.credentials()).toBeDefined();
    }
  });

  it('tries again later, and connects when the daemon proves itself', async () => {
    const env = await setupWithKey();
    env.net.replies.push(answer('aa'.repeat(32)));
    await env.link.ensure();
    expect(env.link.status.state).toBe('unverified');
    env.net.replies.push(answer(), { status: 200, body: { ticket: TICKET } });
    env.net.clock.fireNext();
    // WebCrypto answers on its own thread, so microtasks alone do not wait for the HMAC.
    for (let turn = 0; turn < 100 && env.net.sockets.length === 0; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(env.net.sockets).toHaveLength(1);
    expect(tokenSent(env)).toBe(true);
  });

  it('a daemon that is down is a retry like any other, not unverified', async () => {
    const env = await setupWithKey();
    env.net.replies.push(new Error('connection refused'));
    await env.link.ensure();
    expect(env.link.status.state).toBe('waiting');
    expect(tokenSent(env)).toBe(false);
  });

  it('says unverified when the daemon refuses the ticket for want of a challenge (403)', async () => {
    const env = await setupWithKey();
    env.net.replies.push(answer(), { status: 403 });
    await env.link.ensure();
    expect(env.link.status.state).toBe('unverified');
    expect(env.link.status.lastError).toContain('pair this extension again');
    expect(await env.settings.credentials()).toBeDefined();
  });

  it('an extension without a key (paired before P21b) skips the challenge', async () => {
    const env = await setup();
    env.net.replies.push({ status: 200, body: { ticket: TICKET } });
    await env.link.ensure();
    expect(env.net.fetchCalls.map((call) => call.url)).toEqual([
      'http://127.0.0.1:7777/v1/extension/tickets',
    ]);
  });
});
