// SPDX-License-Identifier: MPL-2.0
import { createHmac, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { EXTENSION_TICKET_TTL_MS, type ExtensionServerMessage } from '@otheater/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiHandlers } from '../../api/handlers.js';
import { DeviceStore } from '../../api/remote/devices.js';
import { PairThrottle } from '../../api/pair-throttle.js';
import { PairCodes } from '../../api/remote/pair-code.js';
import type { ApiServer } from '../../api/server.js';
import { createSilentLogger } from '../../logger.js';
import { makeTempDataDir } from '../../test-helpers.js';
import { hello, makeHub } from './fakes.test-support.js';
import { challengeProof } from './challenge.js';
import { ExtensionGateway, ExtensionTickets } from './gateway.js';
import type { ExtensionSettings } from './hub.js';

/**
 * The API side of the extension, in process: the real handlers, the real device store and pairing
 * codes, a real hub, and a fake of the API server and of the WebSocket (no network, no port). What
 * runs over a real socket against a real browser is in the [N] of docs/32.
 */

const CODE = '123456';
const clock = { at: 1_000_000 };

interface FakeSocket {
  readonly sent: ExtensionServerMessage[];
  readonly closed: { code: number; reason: string }[];
  readonly raw: {
    on: ReturnType<typeof vi.fn>;
    ping: ReturnType<typeof vi.fn>;
    terminate: ReturnType<typeof vi.fn>;
  };
  readonly ws: unknown;
}

function fakeSocket(): FakeSocket {
  const sent: ExtensionServerMessage[] = [];
  const closed: { code: number; reason: string }[] = [];
  const raw = { on: vi.fn(), ping: vi.fn(), terminate: vi.fn() };
  const ws = {
    readyState: 1,
    raw,
    send: (text: string) => {
      sent.push(JSON.parse(text) as ExtensionServerMessage);
    },
    close: (code: number, reason: string) => {
      closed.push({ code, reason });
    },
  };
  return { sent, closed, raw, ws };
}

interface Events {
  onOpen: (event: unknown, ws: unknown) => void;
  onMessage: (event: unknown, ws: unknown) => void;
  onClose: (event: unknown, ws: unknown) => void;
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function harness(
  overrides: Partial<ExtensionSettings> = {},
  pair: { maxAttempts?: number; throttleMax?: number } = {},
) {
  const tmp = await makeTempDataDir();
  const made = makeHub(overrides);
  const logger = createSilentLogger();
  const devices = await DeviceStore.open({
    file: join(tmp.dir, 'api-extension-devices.json'),
    now: () => clock.at,
    logger,
    saveEveryMs: 3_600_000,
  });
  const pairCodes = new PairCodes({
    ttlMs: 120_000,
    maxAttempts: pair.maxAttempts ?? 5,
    now: () => clock.at,
    random: () => Number(CODE),
  });
  const pairThrottle = new PairThrottle({
    mode: pair.throttleMax === undefined ? 'off' : 'window',
    max: pair.throttleMax ?? 10,
    windowMs: 60_000,
    eventWindowMs: 30_000,
    now: () => clock.at,
    logger,
    situations: made.situations,
  });
  const gateway = new ExtensionGateway({
    hub: made.hub,
    devices,
    pairCodes,
    pairThrottle,
    daemonId: 'daemon-1',
    settings: () => made.settings,
    maxQueuedMessages: 8,
    situations: made.situations,
    logger,
    now: () => clock.at,
  });
  const stopApi = new AbortController();
  const rotated: (() => void)[] = [];
  const rejected = { messages: 0, tickets: 0 };
  const api = {
    url: 'http://127.0.0.1:4242',
    stopSignal: stopApi.signal,
    maxJsonDepth: 8,
    recordMessageRejected: () => {
      rejected.messages += 1;
    },
    rejectTicket: () => {
      rejected.tickets += 1;
      return new Response(null, { status: 401 });
    },
    onTokenRotated: (listener: () => void) => {
      rotated.push(listener);
      return () => undefined;
    },
  } as unknown as ApiServer;
  const handlers = new ApiHandlers();
  gateway.register(handlers);
  gateway.attach(api);
  cleanups.push(async () => {
    await gateway.stop();
    await tmp.dispose();
  });

  /** A handler may throw before it returns a promise: both come out as a rejection. */
  const call = async (id: string, parts: Record<string, unknown> = {}): Promise<unknown> => {
    const entry = handlers.get(id);
    if (entry === undefined) throw new Error(`No handler for ${id}`);
    return await entry.handler({
      params: undefined,
      query: undefined,
      headers: undefined,
      body: undefined,
      request: new Request('http://127.0.0.1:4242/v1/extension/x', { method: 'POST' }),
      signal: new AbortController().signal,
      ...parts,
    });
  };

  interface Paired {
    deviceId: string;
    token: string;
    daemonId: string;
    key: string;
  }
  const keys = new Map<string, Paired>();

  /** Pairs an extension with the owner's code; the token and the key of the challenge come back once. */
  const pair1 = async (name = 'Opera', origin?: string): Promise<Paired> => {
    const issued = (await call('createExtensionPairCode')) as { code: string };
    const request = new Request('http://127.0.0.1:4242/v1/extension/pair', {
      method: 'POST',
      ...(origin === undefined ? {} : { headers: { origin } }),
    });
    const response = (await call('pairExtension', {
      body: { code: issued.code, name },
      request,
    })) as Response;
    const paired = (await response.json()) as Paired;
    keys.set(paired.token, paired);
    return paired;
  };

  /** The challenge of the extension: a fresh nonce out, the answer of the daemon back. */
  const challenge = async (
    deviceId: string,
    nonce = randomBytes(32).toString('base64url'),
    origin?: string,
  ): Promise<{ nonce: string; answer: { daemonId: string; hmac: string } }> => {
    const request = new Request('http://127.0.0.1:4242/v1/extension/challenge', {
      method: 'POST',
      ...(origin === undefined ? {} : { headers: { origin } }),
    });
    const answer = (await call('challengeExtension', { body: { deviceId, nonce }, request })) as {
      daemonId: string;
      hmac: string;
    };
    return { nonce, answer };
  };

  /** The ticket, as the extension asks for it: the challenge first (unless `challenged` is false). */
  const ticketFor = async (
    token: string,
    options: { challenged?: boolean; origin?: string } = {},
  ): Promise<string> => {
    const paired = keys.get(token);
    if (options.challenged !== false && paired !== undefined) {
      await challenge(paired.deviceId, undefined, options.origin);
    }
    const request = new Request('http://127.0.0.1:4242/v1/extension/tickets', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        ...(options.origin === undefined ? {} : { origin: options.origin }),
      },
    });
    return ((await call('createExtensionTicket', { request })) as { ticket: string }).ticket;
  };

  /** Opens the socket of a ticket; `events` is what the server hands the WebSocket library. */
  const openSocket = async (ticket: string) => {
    let events: Events | undefined;
    const upgrade = (given: unknown): Promise<Response> => {
      events = given as Events;
      return Promise.resolve(new Response(null, { status: 200 }));
    };
    const request = new Request('http://127.0.0.1:4242/v1/extension/socket', {
      headers: { upgrade: 'websocket' },
    });
    const response = (await call('openExtensionSocket', {
      query: { ticket },
      request,
      upgrade,
    })) as Response;
    const socket = fakeSocket();
    return { response, events, socket };
  };

  /** A socket that is open and has said `hello`. */
  const connected = async (name = 'Opera') => {
    const device = await pair1(name);
    const { events, socket } = await openSocket(await ticketFor(device.token));
    if (events === undefined) throw new Error('The socket was not upgraded');
    events.onOpen({}, socket.ws);
    events.onMessage({ data: JSON.stringify(hello()) }, socket.ws);
    await settle();
    return { device, events, socket };
  };

  return {
    ...made,
    tmp,
    devices,
    pairCodes,
    gateway,
    api,
    handlers,
    rotated,
    rejected,
    call,
    pair1,
    challenge,
    ticketFor,
    openSocket,
    connected,
    stopApi,
  };
}

/** Lets the frames the socket queued go through its inbox. */
async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 5));
}

describe('ExtensionTickets', () => {
  const session = (aborted = false) => {
    const controller = new AbortController();
    if (aborted) controller.abort();
    return { id: 'dev-1', signal: controller.signal };
  };

  it('is good once, for the session that asked', () => {
    const tickets = new ExtensionTickets(() => clock.at, 4);
    const mine = session();
    const { ticket, expiresInMs } = tickets.issue(mine);
    expect(expiresInMs).toBe(EXTENSION_TICKET_TTL_MS);
    expect(ticket).toMatch(/^[\w-]{40,}$/);
    expect(tickets.take(ticket)).toBe(mine);
    expect(tickets.take(ticket)).toBeUndefined();
  });

  it('is not good after its time', () => {
    const tickets = new ExtensionTickets(() => clock.at, 4);
    const { ticket } = tickets.issue(session());
    clock.at += EXTENSION_TICKET_TTL_MS;
    expect(tickets.take(ticket)).toBeUndefined();
    clock.at -= EXTENSION_TICKET_TTL_MS;
  });

  it('is not good when its device was revoked in the meantime', () => {
    const tickets = new ExtensionTickets(() => clock.at, 4);
    const controller = new AbortController();
    const { ticket } = tickets.issue({ id: 'dev-1', signal: controller.signal });
    controller.abort();
    expect(tickets.take(ticket)).toBeUndefined();
  });

  it('refuses a ticket past the limit, until the old ones expire', () => {
    const tickets = new ExtensionTickets(() => clock.at, 2);
    tickets.issue(session());
    tickets.issue(session());
    expect(() => tickets.issue(session())).toThrow(
      expect.objectContaining({ code: 'unavailable' }) as Error,
    );
    clock.at += EXTENSION_TICKET_TTL_MS + 1;
    expect(() => tickets.issue(session())).not.toThrow();
    expect(tickets.size).toBe(1);
    clock.at -= EXTENSION_TICKET_TTL_MS + 1;
  });

  it('clear forgets them all', () => {
    const tickets = new ExtensionTickets(() => clock.at, 4);
    const { ticket } = tickets.issue(session());
    tickets.clear();
    expect(tickets.take(ticket)).toBeUndefined();
  });
});

describe('ExtensionGateway: what the server asks', () => {
  it('knows its four routes by method and path, and nothing else', async () => {
    const { gateway } = await harness();
    const asks = (method: string, path: string) =>
      gateway.isRequest(new Request(`http://127.0.0.1:1${path}`, { method }));
    expect(asks('POST', '/v1/extension/pair')).toBe(true);
    expect(asks('POST', '/v1/extension/challenge')).toBe(true);
    expect(asks('POST', '/v1/extension/tickets')).toBe(true);
    expect(asks('GET', '/v1/extension/socket')).toBe(true);
    expect(asks('GET', '/v1/extension/challenge')).toBe(false);
    expect(asks('GET', '/v1/extension/pair')).toBe(false);
    expect(asks('POST', '/v1/extension/socket')).toBe(false);
    expect(asks('GET', '/v1/extension/devices')).toBe(false);
    expect(asks('POST', '/v1/extension/pair-codes')).toBe(false);
    expect(asks('GET', '/v1/chat/socket')).toBe(false);
  });

  it('lets in only the origin of an extension', async () => {
    const { gateway } = await harness();
    const origin = (value?: string) =>
      new Request('http://127.0.0.1:1/v1/extension/pair', {
        method: 'POST',
        ...(value === undefined ? {} : { headers: { origin: value } }),
      });
    expect(gateway.allows(origin('chrome-extension://abcdefghijklmnop'))).toBe(true);
    expect(gateway.allows(origin('https://evil.example'))).toBe(false);
    expect(gateway.allows(origin('http://127.0.0.1:4242'))).toBe(false);
    expect(gateway.allows(origin())).toBe(false);
  });

  it('lets in only the ids of browser.extension.allowed_ids, when the list is not empty', async () => {
    const { gateway } = await harness({ allowed_ids: ['aaaa', 'bbbb'] });
    const origin = (value: string) =>
      new Request('http://127.0.0.1:1/v1/extension/pair', {
        method: 'POST',
        headers: { origin: value },
      });
    expect(gateway.allows(origin('chrome-extension://aaaa'))).toBe(true);
    expect(gateway.allows(origin('chrome-extension://bbbb'))).toBe(true);
    expect(gateway.allows(origin('chrome-extension://cccc'))).toBe(false);
    expect(gateway.allows(origin('chrome-extension://aaaa/extra'))).toBe(false);
    expect(gateway.allows(origin('chrome-extension://AAAA'))).toBe(false);
  });

  it('says why it refused an origin, by step', async () => {
    const { gateway, situations } = await harness();
    const post = (path: string, origin?: string) =>
      new Request(`http://127.0.0.1:1${path}`, {
        method: 'POST',
        ...(origin === undefined ? {} : { headers: { origin } }),
      });
    gateway.refused(post('/v1/extension/pair'));
    gateway.refused(new Request('http://127.0.0.1:1/v1/extension/socket'));
    gateway.refused(post('/v1/extension/challenge', 'chrome-extension://abcd'));
    gateway.refused(post('/v1/extension/tickets', 'chrome-extension://abcd'));
    expect(situations.of('browser.extension.refused')).toEqual([
      { reason: 'bad_origin', step: 'pair' },
      { reason: 'bad_origin', step: 'connect' },
      { reason: 'bad_id', step: 'challenge' },
      { reason: 'bad_id', step: 'connect' },
    ]);
  });

  it('forgets the tickets when the token of the API is rotated', async () => {
    const { pair1, ticketFor, gateway, rotated } = await harness();
    const device = await pair1();
    await ticketFor(device.token);
    expect(gateway.tickets.size).toBe(1);
    for (const listener of rotated) listener();
    expect(gateway.tickets.size).toBe(0);
  });
});

describe('ExtensionGateway: pairing', () => {
  it('hands the owner a code, its life and the address of the API', async () => {
    const { call } = await harness();
    await expect(call('createExtensionPairCode')).resolves.toEqual({
      code: CODE,
      expiresInMs: 120_000,
      url: 'http://127.0.0.1:4242',
    });
  });

  it('trades the code for a token once, and tells the paired event without the token', async () => {
    const { call, situations, devices } = await harness();
    await call('createExtensionPairCode');
    const response = (await call('pairExtension', {
      body: { code: CODE, name: 'Opera' },
    })) as Response;
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const paired = (await response.json()) as {
      deviceId: string;
      token: string;
      daemonId: string;
      key: string;
    };
    expect(paired.daemonId).toBe('daemon-1');
    expect(paired.token.length).toBeGreaterThanOrEqual(16);
    expect(paired.key).toMatch(/^[0-9a-f]{64}$/);
    expect(devices.size).toBe(1);
    expect(situations.of('browser.extension.paired')).toEqual([
      { deviceId: paired.deviceId, label: 'Opera', devices: 1 },
    ]);
    expect(JSON.stringify(situations.recorded)).not.toContain(paired.token);
    expect(JSON.stringify(situations.recorded)).not.toContain(paired.key);
    // The code is spent.
    await expect(
      call('pairExtension', { body: { code: CODE, name: 'Opera' } }),
    ).rejects.toMatchObject({
      code: 'unauthorized',
    });
    expect(situations.of('browser.extension.refused')).toEqual([
      { reason: 'bad_code', step: 'pair' },
    ]);
  });

  it('refuses a wrong code, and a code nobody asked for', async () => {
    const { call, situations, devices } = await harness();
    await expect(
      call('pairExtension', { body: { code: '000000', name: 'Opera' } }),
    ).rejects.toMatchObject({
      code: 'unauthorized',
    });
    await call('createExtensionPairCode');
    await expect(
      call('pairExtension', { body: { code: '000001', name: 'Opera' } }),
    ).rejects.toMatchObject({
      code: 'unauthorized',
    });
    expect(devices.size).toBe(0);
    expect(situations.of('browser.extension.paired')).toEqual([]);
    expect(situations.of('browser.extension.refused')).toHaveLength(2);
  });

  it('burns the code after too many wrong tries and says it is locked', async () => {
    const { call, situations } = await harness({}, { maxAttempts: 2 });
    await call('createExtensionPairCode');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await expect(
        call('pairExtension', { body: { code: '000000', name: 'x' } }),
      ).rejects.toMatchObject({
        code: 'unauthorized',
      });
    }
    expect(situations.of('browser.extension.refused')).toEqual([
      { reason: 'bad_code', step: 'pair' },
      { reason: 'locked', step: 'pair' },
    ]);
    // Even the right digits do not work now.
    await expect(call('pairExtension', { body: { code: CODE, name: 'x' } })).rejects.toMatchObject({
      code: 'unauthorized',
    });
  });

  it('cleans a hostile name before the list and the event (P21c, A9), and refuses one with nothing left without spending the code', async () => {
    const { call, situations, devices } = await harness();
    await call('createExtensionPairCode');
    await expect(
      call('pairExtension', { body: { code: CODE, name: '\u001b[2J\u202e\u0007' } }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    const response = (await call('pairExtension', {
      body: { code: CODE, name: '\u001b[31mOpe\u202era\u001b]0;x\u0007\n' },
    })) as Response;
    expect(response.status).toBe(200);
    expect(devices.list().map((device) => device.name)).toEqual(['Opera']);
    expect(situations.of('browser.extension.paired')).toEqual([
      expect.objectContaining({ label: 'Opera' }),
    ]);
    expect(JSON.stringify(situations.recorded)).not.toContain('\\u001b');
  });

  it('the window limit refuses with 429 before the code is looked at, and tells it once (P21c, A5)', async () => {
    const { call, situations, devices } = await harness({}, { throttleMax: 2 });
    await call('createExtensionPairCode');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await expect(
        call('pairExtension', { body: { code: '000000', name: 'x' } }),
      ).rejects.toMatchObject({ code: 'unauthorized' });
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(
        call('pairExtension', { body: { code: CODE, name: 'Opera' } }),
      ).rejects.toMatchObject({
        code: 'rate_limited',
        details: { reason: 'throttled', retryAfterMs: 60_000 },
        headers: { 'retry-after': '60' },
      });
    }
    expect(devices.size).toBe(0);
    expect(situations.of('api.pair.throttled')).toEqual([
      { surface: 'extension', retryAfterMs: 60_000, suppressed: 0 },
    ]);
    // The refusal spent no try of the code: after the window the right digits pair.
    clock.at += 60_000;
    const response = (await call('pairExtension', {
      body: { code: CODE, name: 'Opera' },
    })) as Response;
    expect(response.status).toBe(200);
    clock.at -= 60_000;
  });

  it('refuses a code after its time', async () => {
    const { call } = await harness();
    await call('createExtensionPairCode');
    clock.at += 120_000;
    await expect(call('pairExtension', { body: { code: CODE, name: 'x' } })).rejects.toMatchObject({
      code: 'unauthorized',
    });
    clock.at -= 120_000;
  });

  it('refuses a pairing when the list of extensions is full, and keeps the code', async () => {
    const { call, pair1, situations, devices } = await harness({ max_devices: 1 });
    await pair1();
    await call('createExtensionPairCode');
    await expect(
      call('pairExtension', { body: { code: CODE, name: 'Edge' } }),
    ).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(devices.size).toBe(1);
    expect(situations.of('browser.extension.refused')).toEqual([
      { reason: 'too_many', step: 'pair' },
    ]);
  });

  it('makes a key of its own for each extension, and keeps the id of the Origin it paired from', async () => {
    const { pair1, devices } = await harness();
    const first = await pair1('Opera', 'chrome-extension://aaaa');
    const second = await pair1('Edge');
    expect(first.key).not.toBe(second.key);
    expect(devices.extrasOf(first.deviceId)).toEqual({ key: first.key, originId: 'aaaa' });
    expect(devices.extrasOf(second.deviceId)).toEqual({ key: second.key });
    expect(devices.extrasOf('nope')).toBeUndefined();
  });

  it('keeps the list of extensions apart from the remote devices: it is its own file', async () => {
    const { tmp, pair1 } = await harness();
    await pair1();
    const { readFile } = await import('node:fs/promises');
    const text = await readFile(join(tmp.dir, 'api-extension-devices.json'), 'utf8');
    expect(JSON.parse(text)).toMatchObject({ devices: [{ name: 'Opera' }] });
  });
});

describe('ExtensionGateway: tickets', () => {
  it('trades a token for a ticket', async () => {
    const { pair1, ticketFor, gateway } = await harness();
    const device = await pair1();
    const ticket = await ticketFor(device.token);
    expect(ticket).toMatch(/^[\w-]{40,}$/);
    expect(gateway.tickets.size).toBe(1);
  });

  it('refuses a missing, wrong or revoked token, and tells it', async () => {
    const { call, pair1, situations } = await harness();
    const device = await pair1();
    const withHeader = (value?: string) =>
      new Request('http://127.0.0.1:4242/v1/extension/tickets', {
        method: 'POST',
        ...(value === undefined ? {} : { headers: { authorization: value } }),
      });
    for (const value of [
      undefined,
      'Bearer short',
      'Basic abcdefghijklmnopqrstuv',
      `Bearer ${'a'.repeat(40)}`,
    ]) {
      await expect(
        call('createExtensionTicket', { request: withHeader(value) }),
      ).rejects.toMatchObject({
        code: 'unauthorized',
        headers: { 'www-authenticate': 'Bearer realm="otheater-extension"' },
      });
    }
    await call('revokeExtensionDevice', { params: { id: device.deviceId } });
    await expect(
      call('createExtensionTicket', { request: withHeader(`Bearer ${device.token}`) }),
    ).rejects.toMatchObject({ code: 'unauthorized' });
    expect(situations.of('browser.extension.refused')).toEqual(
      Array.from({ length: 5 }, () => ({ reason: 'bad_token', step: 'connect' })),
    );
  });
});

describe('ExtensionGateway: the challenge', () => {
  it('answers its id and the HMAC of the key over nonce and id, and lets the ticket through once', async () => {
    const { pair1, challenge, ticketFor, situations } = await harness();
    const device = await pair1();
    const { nonce, answer } = await challenge(device.deviceId);
    expect(answer).toEqual({
      daemonId: 'daemon-1',
      hmac: challengeProof(device.key, nonce, 'daemon-1'),
    });
    // The proof is the plain HMAC-SHA256 of the key over nonce || daemonId.
    expect(
      createHmac('sha256', Buffer.from(device.key, 'hex')).update(`${nonce}daemon-1`).digest('hex'),
    ).toBe(answer.hmac);
    // A proof made with another key is not this one.
    expect(challengeProof('00'.repeat(32), nonce, 'daemon-1')).not.toBe(answer.hmac);
    // The proof is for the next ticket, once.
    await expect(ticketFor(device.token, { challenged: false })).resolves.toMatch(/^[\w-]{40,}$/);
    await expect(ticketFor(device.token, { challenged: false })).rejects.toMatchObject({
      code: 'forbidden',
    });
    expect(situations.of('browser.extension.refused')).toEqual([
      { reason: 'no_challenge', step: 'connect' },
    ]);
  });

  it('refuses a ticket to an extension that skipped the challenge, and tells it', async () => {
    const { pair1, ticketFor, situations, gateway } = await harness();
    const device = await pair1();
    await expect(ticketFor(device.token, { challenged: false })).rejects.toMatchObject({
      code: 'forbidden',
      details: { reason: 'no_challenge' },
    });
    expect(gateway.tickets.size).toBe(0);
    expect(situations.of('browser.extension.refused')).toEqual([
      { reason: 'no_challenge', step: 'connect' },
    ]);
  });

  it('a proof is good for the life of a ticket, not longer', async () => {
    const { pair1, challenge, ticketFor } = await harness();
    const device = await pair1();
    await challenge(device.deviceId);
    clock.at += EXTENSION_TICKET_TTL_MS;
    await expect(ticketFor(device.token, { challenged: false })).rejects.toMatchObject({
      code: 'forbidden',
    });
    clock.at -= EXTENSION_TICKET_TTL_MS;
  });

  it('a proof of one extension does not open the ticket of another', async () => {
    const { pair1, challenge, ticketFor } = await harness();
    const one = await pair1('Opera');
    const other = await pair1('Edge');
    await challenge(one.deviceId);
    await expect(ticketFor(other.token, { challenged: false })).rejects.toMatchObject({
      code: 'forbidden',
    });
  });

  it('with verify_daemon off, an extension without the challenge gets its ticket', async () => {
    const { pair1, ticketFor, situations } = await harness({ verify_daemon: 'off' });
    const device = await pair1();
    await expect(ticketFor(device.token, { challenged: false })).resolves.toMatch(/^[\w-]{40,}$/);
    expect(situations.of('browser.extension.refused')).toEqual([]);
  });

  it('with verify_daemon off, the challenge is still answered', async () => {
    const { pair1, challenge } = await harness({ verify_daemon: 'off' });
    const device = await pair1();
    const { answer } = await challenge(device.deviceId);
    expect(answer.daemonId).toBe('daemon-1');
  });

  it('does not answer for a device it does not know, and tells it', async () => {
    const { challenge, situations } = await harness();
    await expect(challenge('nobody')).rejects.toMatchObject({
      code: 'unauthorized',
      details: { reason: 'bad_challenge' },
    });
    expect(situations.of('browser.extension.refused')).toEqual([
      { reason: 'bad_challenge', step: 'challenge' },
    ]);
  });

  it('does not answer for a device revoked in the meantime', async () => {
    const { pair1, challenge, call } = await harness();
    const device = await pair1();
    await call('revokeExtensionDevice', { params: { id: device.deviceId } });
    await expect(challenge(device.deviceId)).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('forgets the proofs when the token of the API is rotated', async () => {
    const { pair1, challenge, gateway, rotated } = await harness();
    const device = await pair1();
    await challenge(device.deviceId);
    expect(gateway.passes.size).toBe(1);
    for (const listener of rotated) listener();
    expect(gateway.passes.size).toBe(0);
  });
});

describe('ExtensionGateway: the id of the extension (Origin)', () => {
  const ID = 'abcdefghijklmnop';
  const OTHER = 'ponmlkjihgfedcba';

  it('pins the id of the pairing: another id gets 403 on the challenge, the ticket and the socket', async () => {
    const { pair1, challenge, ticketFor, situations, call } = await harness();
    const device = await pair1('Opera', `chrome-extension://${ID}`);
    await expect(
      challenge(device.deviceId, undefined, `chrome-extension://${OTHER}`),
    ).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'bad_id' } });
    // The right id answers the challenge; another one then asks for the ticket with the token.
    await challenge(device.deviceId, undefined, `chrome-extension://${ID}`);
    await expect(
      ticketFor(device.token, { challenged: false, origin: `chrome-extension://${OTHER}` }),
    ).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'bad_id' } });
    // The right id gets the ticket (its proof was not used up by the refusal).
    const ticket = await ticketFor(device.token, {
      challenged: false,
      origin: `chrome-extension://${ID}`,
    });
    // A ticket asked from one id is not good at the socket of another.
    const request = new Request('http://127.0.0.1:4242/v1/extension/socket', {
      headers: { upgrade: 'websocket', origin: `chrome-extension://${OTHER}` },
    });
    await expect(
      call('openExtensionSocket', { query: { ticket }, request, upgrade: vi.fn() }),
    ).resolves.toMatchObject({ status: 401 });
    expect(situations.of('browser.extension.refused')).toEqual([
      { reason: 'bad_id', step: 'challenge' },
      { reason: 'bad_id', step: 'connect' },
      { reason: 'bad_token', step: 'connect' },
    ]);
  });

  it('a device paired from no id (the owner called it by hand) is not pinned', async () => {
    const { pair1, ticketFor } = await harness();
    const device = await pair1();
    await expect(
      ticketFor(device.token, { origin: `chrome-extension://${OTHER}` }),
    ).resolves.toMatch(/^[\w-]{40,}$/);
  });

  it('the same id gets its ticket and its socket', async () => {
    const { pair1, ticketFor, call } = await harness();
    const device = await pair1('Opera', `chrome-extension://${ID}`);
    const ticket = await ticketFor(device.token, { origin: `chrome-extension://${ID}` });
    let opened = false;
    const request = new Request('http://127.0.0.1:4242/v1/extension/socket', {
      headers: { upgrade: 'websocket', origin: `chrome-extension://${ID}` },
    });
    await call('openExtensionSocket', {
      query: { ticket },
      request,
      upgrade: () => {
        opened = true;
        return Promise.resolve(new Response(null, { status: 200 }));
      },
    });
    expect(opened).toBe(true);
  });
});

describe('ExtensionGateway: the socket', () => {
  it('opens with a ticket: the ready frame, then the hello of the extension makes it take commands', async () => {
    const { connected, hub, situations, call } = await harness();
    const { device, socket } = await connected();
    expect(socket.sent).toEqual([
      { type: 'ready', version: 1, daemonId: 'daemon-1', stopped: false, maxFrameChars: 700_000 },
    ]);
    expect(hub.connectedCount).toBe(1);
    expect(hub.usableCount).toBe(1);
    expect(hub.has(device.deviceId)).toBe(true);
    expect(situations.of('browser.extension.connected')).toHaveLength(1);
    await expect(call('listExtensionDevices')).resolves.toMatchObject({
      connected: 1,
      devices: [{ id: device.deviceId, name: 'Opera', connected: true, stopped: false }],
    });
  });

  it('a ticket is good once', async () => {
    const { pair1, ticketFor, openSocket, rejected, situations } = await harness();
    const device = await pair1();
    const ticket = await ticketFor(device.token);
    expect((await openSocket(ticket)).events).toBeDefined();
    const again = await openSocket(ticket);
    expect(again.events).toBeUndefined();
    expect(again.response.status).toBe(401);
    expect(rejected.tickets).toBe(1);
    expect(situations.of('browser.extension.refused')).toEqual([
      { reason: 'bad_token', step: 'connect' },
    ]);
  });

  it('only upgrades a request that asks to upgrade', async () => {
    const { call } = await harness();
    await expect(
      call('openExtensionSocket', {
        query: { ticket: 'x' },
        request: new Request('http://127.0.0.1:4242/v1/extension/socket'),
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('refuses another extension past max_sockets, but lets the same one connect again', async () => {
    const { connected, pair1, ticketFor, openSocket, situations } = await harness({
      max_sockets: 1,
    });
    const first = await connected('Opera');
    const other = await pair1('Edge');
    await expect(openSocket(await ticketFor(other.token))).rejects.toMatchObject({
      code: 'unavailable',
    });
    expect(situations.of('browser.extension.refused')).toEqual([
      { reason: 'too_many', step: 'connect' },
    ]);
    const again = await openSocket(await ticketFor(first.device.token));
    expect(again.events).toBeDefined();
  });

  it('a frame that is not text, not JSON, too deep or not in the contract ends the socket', async () => {
    const { connected, rejected } = await harness({ max_sockets: 10 });
    const frames: unknown[] = [
      new ArrayBuffer(4),
      'not json',
      `${'['.repeat(40)}${']'.repeat(40)}`,
      JSON.stringify({ type: 'nope' }),
      JSON.stringify({ type: 'result', id: 'not a number' }),
    ];
    for (const frame of frames) {
      const { events, socket } = await connected(`Opera ${String(rejected.messages)}`);
      events.onMessage({ data: frame }, socket.ws);
      await settle();
      expect(socket.closed, JSON.stringify(frame)).toEqual([
        { code: 1008, reason: 'The frame does not fit the extension contract' },
      ]);
    }
    expect(rejected.messages).toBe(frames.length);
  });

  it('closes the socket of a client that floods it (a queue past the limit)', async () => {
    const { connected, rejected } = await harness();
    const { events, socket } = await connected();
    for (let index = 0; index < 20; index += 1) {
      events.onMessage({ data: JSON.stringify({ type: 'touch', scenarioId: 's1' }) }, socket.ws);
    }
    await settle();
    expect(socket.closed).toEqual([
      { code: 1008, reason: 'The frame does not fit the extension contract' },
    ]);
    expect(rejected.messages).toBe(1);
  });

  it('the hub knows the extension is gone when its socket closes, and says why', async () => {
    const { connected, hub, situations } = await harness();
    const { events, socket } = await connected();
    events.onClose({ code: 1000 }, socket.ws);
    expect(hub.connectedCount).toBe(0);
    expect(situations.of('browser.extension.disconnected')).toEqual([
      expect.objectContaining({ reason: 'client_closed' }) as unknown,
    ]);
  });

  it('a close with a protocol code is told as a protocol error', async () => {
    const { connected, situations } = await harness();
    const { events, socket } = await connected();
    events.onClose({ code: 1002 }, socket.ws);
    expect(situations.of('browser.extension.disconnected')).toEqual([
      expect.objectContaining({ reason: 'protocol_error' }) as unknown,
    ]);
  });

  it('the stop of the daemon closes the socket', async () => {
    const { connected, stopApi } = await harness();
    const { socket } = await connected();
    stopApi.abort();
    expect(socket.closed).toEqual([{ code: 1001, reason: 'The daemon is stopping' }]);
  });

  it('pings at the heartbeat and ends a socket that does not answer', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const h = await harness({ heartbeat: 1000 });
    const { socket } = await h.connected();
    await vi.advanceTimersByTimeAsync(1000);
    expect(socket.raw.ping).toHaveBeenCalledTimes(1);
    expect(socket.raw.terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(socket.raw.terminate).toHaveBeenCalledTimes(1);
  });
});

describe('ExtensionGateway: the owner', () => {
  it('lists the paired extensions with who is connected', async () => {
    const { call, pair1, connected } = await harness();
    await pair1('Quiet');
    const live = await connected('Live');
    const list = (await call('listExtensionDevices')) as {
      devices: { id: string; name: string; connected: boolean; stopped: boolean }[];
      connected: number;
    };
    expect(list.connected).toBe(1);
    expect(list.devices.map((device) => [device.name, device.connected])).toEqual([
      ['Quiet', false],
      ['Live', true],
    ]);
    expect(JSON.stringify(list)).not.toContain(live.device.token);
  });

  it('shows an extension the Producer stopped', async () => {
    const { call, connected, hub } = await harness();
    const { events, socket, device } = await connected();
    events.onMessage({ data: JSON.stringify({ type: 'stop', source: 'button' }) }, socket.ws);
    await settle();
    expect(hub.stateOf(device.deviceId)).toEqual({ connected: true, stopped: true });
    await expect(call('listExtensionDevices')).resolves.toMatchObject({
      devices: [{ stopped: true }],
    });
  });

  it('revokes an extension: the socket closes, the token stops working, and the stop is forgotten', async () => {
    const { call, connected, pair1, ticketFor, hub, devices } = await harness();
    const { device, socket, events } = await connected();
    events.onMessage({ data: JSON.stringify({ type: 'stop', source: 'shortcut' }) }, socket.ws);
    await settle();
    await expect(
      call('revokeExtensionDevice', { params: { id: device.deviceId } }),
    ).resolves.toEqual({
      revoked: true,
    });
    // Both the abort of the session and the hub close it; the socket takes both.
    expect(socket.closed.length).toBeGreaterThanOrEqual(1);
    expect(new Set(socket.closed.map((item) => item.reason))).toEqual(
      new Set(['The extension was revoked']),
    );
    events.onClose({ code: 1008 }, socket.ws);
    expect(devices.size).toBe(0);
    expect(hub.stateOf(device.deviceId).stopped).toBe(false);
    await expect(ticketFor(device.token)).rejects.toMatchObject({ code: 'unauthorized' });
    // Another extension is not touched.
    const other = await pair1('Edge');
    await expect(ticketFor(other.token)).resolves.toMatch(/^[\w-]{40,}$/);
  });

  it('answers not_found for an extension that does not exist', async () => {
    const { call } = await harness();
    await expect(call('revokeExtensionDevice', { params: { id: 'nope' } })).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('stop closes every socket and forgets the tickets', async () => {
    const { connected, gateway, pair1, ticketFor } = await harness();
    const { socket } = await connected();
    await ticketFor((await pair1('Edge')).token);
    await gateway.stop();
    expect(gateway.tickets.size).toBe(0);
    expect(socket.closed).toEqual([{ code: 1001, reason: 'The daemon is stopping' }]);
  });
});
