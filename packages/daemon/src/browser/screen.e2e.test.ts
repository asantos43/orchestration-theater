// SPDX-License-Identifier: MPL-2.0
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import {
  BrowserServerMessageSchema,
  type BrowserClientMessage,
  type BrowserServerMessage,
} from '@otheater/protocol';
import {
  FakeBrowserSession,
  FakeClientAdapter,
  FakeClock,
  FakeCodeHost,
  InMemorySecretVault,
} from '@otheater/core/testing';
import { disposeTestGitIsolation } from '@otheater/sdk';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { describeWithLauncher } from '../launcher-fixture.js';
import {
  assertFakeAgentBuilt,
  waitFor,
  withPlayDaemon,
  type PlayHarness,
  type PlayHarnessOptions,
} from '../orchestration/e2e-fixture.js';
import { dataPaths } from '../paths.js';

/**
 * The browser screen WebSocket against a real daemon on an ephemeral port (plan of Phase 12, P16):
 * the ticket, the first `state`, the frames of a watched page, the control of the Producer and the
 * refusal of `browser.screen.mode: off` before the upgrade. The browser is the fake session, so no
 * Chromium, client or network is involved. The page the agent would have opened is made by the
 * test, through the session.
 */

beforeAll(assertFakeAgentBuilt);
afterAll(disposeTestGitIsolation);

const PAGE_URL = 'https://example.test/app';

function withBrowserDaemon(
  session: FakeBrowserSession,
  options: PlayHarnessOptions,
  body: (harness: PlayHarness) => Promise<void>,
): Promise<void> {
  return withPlayDaemon(
    {
      codeHost: new FakeCodeHost(),
      clock: new FakeClock(),
      vault: new InMemorySecretVault(),
      client: (launcher, command, env) =>
        new FakeClientAdapter({ launcher, baseEnv: {}, env, adapterVersion: '1.0.0', command }),
    },
    { ...options, browser: session },
    body,
  );
}

/** The agent opened a page in the scenario (what `browser_open` does). */
async function openPage(session: FakeBrowserSession, scenarioId: string): Promise<void> {
  session.addPage(PAGE_URL, { title: 'App', text: 'hello', tree: '' });
  await session.open(
    { scenarioId, profile: 'shared', guard: () => Promise.resolve({ allow: true }) },
    PAGE_URL,
  );
}

const tokenOf = async (harness: PlayHarness): Promise<string> =>
  (await readFile(dataPaths(harness.dataDir).apiToken, 'utf8')).trim();

async function postTicket(harness: PlayHarness, scenarioId: string, token?: string) {
  return fetch(`${harness.daemon.api.url}/v1/browser-tickets`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ scenarioId }),
  });
}

async function ticketFor(harness: PlayHarness, scenarioId: string): Promise<string> {
  const answer = await postTicket(harness, scenarioId, await tokenOf(harness));
  expect(answer.status).toBe(200);
  const body = (await answer.json()) as { ticket: string; expiresInMs: number };
  expect(body.expiresInMs).toBe(30_000);
  return body.ticket;
}

const socketUrl = (harness: PlayHarness, scenarioId: string, ticket: string): string =>
  `${harness.daemon.api.url.replace('http', 'ws')}/v1/scenarios/${scenarioId}/browser?ticket=${ticket}`;

/** The status of a WebSocket handshake, without opening a client. */
function handshakeStatus(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const attempt = httpRequest({
      host: target.hostname,
      port: target.port,
      path: `${target.pathname}${target.search}`,
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': randomBytes(16).toString('base64'),
      },
    });
    attempt.on('upgrade', (response, socket) => {
      socket.destroy();
      resolve(response.statusCode ?? 0);
    });
    attempt.on('response', (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    attempt.on('error', reject);
    attempt.end();
  });
}

/** A browser screen client that keeps the frames the daemon sent. */
class ScreenClient {
  readonly frames: BrowserServerMessage[] = [];
  readonly closed: Promise<number>;
  readonly #socket: WebSocket;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    this.closed = new Promise((resolve) => {
      socket.addEventListener('close', (event) => {
        resolve(event.code);
      });
    });
    socket.addEventListener('message', (event) => {
      this.frames.push(BrowserServerMessageSchema.parse(JSON.parse(String(event.data))));
    });
  }

  static async open(harness: PlayHarness, scenarioId: string): Promise<ScreenClient> {
    const ticket = await ticketFor(harness, scenarioId);
    const socket = new WebSocket(socketUrl(harness, scenarioId, ticket));
    const client = new ScreenClient(socket);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => {
        resolve();
      });
      socket.addEventListener('error', () => {
        reject(new Error('the browser socket did not open'));
      });
    });
    return client;
  }

  send(message: BrowserClientMessage | Record<string, unknown>): void {
    this.#socket.send(JSON.stringify(message));
  }

  close(): Promise<number> {
    this.#socket.close(1000);
    return this.closed;
  }

  /** The first frame of the type, from `from` on. */
  next<Type extends BrowserServerMessage['type']>(
    type: Type,
    match: (frame: Extract<BrowserServerMessage, { type: Type }>) => boolean = () => true,
    from = 0,
  ): Promise<Extract<BrowserServerMessage, { type: Type }>> {
    return waitFor(`a ${type} frame`, () =>
      Promise.resolve(
        this.frames
          .slice(from)
          .find(
            (frame): frame is Extract<BrowserServerMessage, { type: Type }> =>
              frame.type === type && match(frame as Extract<BrowserServerMessage, { type: Type }>),
          ),
      ),
    );
  }
}

async function eventsOfType(harness: PlayHarness, type: string) {
  return (await harness.daemon.store.events.readFrom(0, 100_000)).filter(
    (event) => event.type === type,
  );
}

describeWithLauncher(
  'the browser screen WebSocket with a real daemon (P16)',
  { timeout: 120_000 },
  () => {
    it('issues a ticket only with the token and for a scenario that exists', async () => {
      await withBrowserDaemon(new FakeBrowserSession(), {}, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        const token = await tokenOf(harness);
        expect((await postTicket(harness, scenarioId)).status).toBe(401);
        expect((await postTicket(harness, 'no-such-scenario', token)).status).toBe(404);
        expect((await postTicket(harness, scenarioId, token)).status).toBe(200);
        // The route of the socket itself, with the token and no upgrade, is not the way in.
        const plain = await fetch(
          `${harness.daemon.api.url}/v1/scenarios/${scenarioId}/browser?ticket=${'a'.repeat(20)}`,
          { headers: { authorization: `Bearer ${token}` } },
        );
        expect(plain.status).toBe(400);
      });
    });

    it('a ticket works once and only for its scenario', async () => {
      await withBrowserDaemon(new FakeBrowserSession(), {}, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        const other = await harness.openGenericChat('other');
        const once = await ticketFor(harness, scenarioId);
        expect(await handshakeStatus(socketUrl(harness, scenarioId, once))).toBe(101);
        expect(await handshakeStatus(socketUrl(harness, scenarioId, once))).toBe(401);
        const wrong = await ticketFor(harness, other);
        expect(await handshakeStatus(socketUrl(harness, scenarioId, wrong))).toBe(401);
        expect(await handshakeStatus(socketUrl(harness, scenarioId, ''))).toBe(401);
        const log = JSON.stringify(await harness.daemon.store.events.readFrom(0, 100_000));
        expect(log).not.toContain(once);
        expect(log).not.toContain(await tokenOf(harness));
      });
    });

    it('tells the state first, streams the frames of a watched page and gives them up on unwatch', async () => {
      const session = new FakeBrowserSession();
      await withBrowserDaemon(session, {}, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        const client = await ScreenClient.open(harness, scenarioId);
        expect(await client.next('state')).toMatchObject({
          scenarioId,
          mode: 'control',
          control: 'agent',
          page: null,
          available: true,
        });

        await openPage(session, scenarioId);
        client.send({ type: 'watch' });
        expect(await client.next('started')).toMatchObject({ quality: 60, everyNthFrame: 2 });
        await waitFor('the screencast', () =>
          Promise.resolve(session.screenCount(scenarioId) === 1 || undefined),
        );
        await session.paint(scenarioId, { width: 800, height: 600, bytes: 6 });
        const frame = await client.next('frame');
        expect(frame).toMatchObject({ seq: 0, width: 800, height: 600, mimeType: 'image/jpeg' });
        expect(Buffer.from(frame.data, 'base64').length).toBe(6);

        client.send({ type: 'unwatch' });
        await client.next('stopped');
        await waitFor('the screencast to stop', () =>
          Promise.resolve(session.screenCount(scenarioId) === 0 || undefined),
        );
        expect(await eventsOfType(harness, 'browser.screen.started')).toHaveLength(1);
        expect(await eventsOfType(harness, 'browser.screen.stopped')).toHaveLength(1);

        expect(await client.close()).toBe(1000);
        await waitFor('the socket_closed event', async () =>
          (await eventsOfType(harness, 'browser.screen.socket_closed')).length > 0
            ? true
            : undefined,
        );
      });
    });

    it('lets the Producer take the page, drive it and give it back', async () => {
      const session = new FakeBrowserSession();
      await withBrowserDaemon(session, {}, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        await openPage(session, scenarioId);
        const client = await ScreenClient.open(harness, scenarioId);
        await client.next('state');

        // Input before the take is refused, and nothing reaches the page.
        client.send({ type: 'mouse', action: 'down', x: 1, y: 2 });
        const refused = await client.next('error');
        expect(refused.request).toBe('mouse');
        expect(session.inputs).toEqual([]);

        client.send({ type: 'take' });
        expect(await client.next('control', (frame) => frame.holder === 'producer')).toMatchObject({
          reason: 'taken',
        });
        client.send({ type: 'mouse', action: 'down', x: 10, y: 20, button: 'left', clickCount: 1 });
        client.send({ type: 'text', text: 'hello' });
        await waitFor('the input', () => Promise.resolve(session.inputs.length === 2 || undefined));
        expect(session.inputs[0]).toMatchObject({
          scenarioId,
          input: { kind: 'mouse', action: 'down', x: 10, y: 20 },
        });
        expect(session.inputs[1]?.input).toMatchObject({ kind: 'text', text: 'hello' });

        client.send({ type: 'release' });
        expect(await client.next('control', (frame) => frame.holder === 'agent')).toMatchObject({
          reason: 'released',
        });
        const changes = await eventsOfType(harness, 'browser.control.changed');
        expect(changes.map((event) => (event.payload as { holder: string }).holder)).toEqual([
          'producer',
          'agent',
        ]);
        await client.close();
      });
    });

    it('gives the page back to the agent when the socket that held it closes', async () => {
      const session = new FakeBrowserSession();
      await withBrowserDaemon(session, {}, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        await openPage(session, scenarioId);
        const client = await ScreenClient.open(harness, scenarioId);
        client.send({ type: 'take' });
        await client.next('control', (frame) => frame.holder === 'producer');
        await client.close();
        await waitFor('the control to go back', async () => {
          const changes = await eventsOfType(harness, 'browser.control.changed');
          return changes.some(
            (event) => (event.payload as { reason: string }).reason === 'socket_closed',
          )
            ? true
            : undefined;
        });
      });
    });

    it('indicates an element without clicking the page, and a pick is an event with no selector', async () => {
      const session = new FakeBrowserSession();
      await withBrowserDaemon(session, {}, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        await openPage(session, scenarioId);
        session.setElements(scenarioId, [
          {
            selector: 'role=button[name="Save"]',
            selectorKind: 'role',
            tag: 'button',
            role: 'button',
            name: 'Save',
            text: 'Save',
            html: '<button>Save</button>',
            box: { x: 10, y: 10, width: 80, height: 30 },
            sensitive: false,
          },
        ]);
        const client = await ScreenClient.open(harness, scenarioId);
        await client.next('state');

        client.send({ type: 'inspect', ref: 1, x: 20, y: 20, pick: false });
        const hover = await client.next('element', (frame) => frame.ref === 1);
        expect(hover.pick).toBe(false);
        expect(hover.element?.selector).toBe('role=button[name="Save"]');
        expect(hover.page).toEqual({ url: PAGE_URL, title: 'App' });

        client.send({ type: 'inspect', ref: 2, x: 20, y: 20, pick: true });
        const pick = await client.next('element', (frame) => frame.ref === 2);
        expect(pick.pick).toBe(true);
        expect(session.inputs).toEqual([]);

        await waitFor('the annotation event', async () =>
          (await eventsOfType(harness, 'browser.annotation.added')).length > 0 ? true : undefined,
        );
        const added = await eventsOfType(harness, 'browser.annotation.added');
        expect(added).toHaveLength(1);
        expect(added[0]?.payload).toMatchObject({
          scenarioId,
          kind: 'web_element',
          host: 'example.test',
          selectorKind: 'role',
          tag: 'button',
          ref: 2,
        });
        expect(JSON.stringify(added[0]?.payload)).not.toContain('Save');

        // a frame that is not valid is an error of the socket, not a crash
        client.send({ type: 'inspect', ref: 3, x: -1, y: 0, pick: true });
        expect((await client.next('error')).error.code).toBe('invalid_input');
        await client.close();
      });
    });

    it('refuses to indicate when browser.indicate.mode is off', async () => {
      const session = new FakeBrowserSession();
      await withBrowserDaemon(
        session,
        { extra: 'browser:\n  indicate:\n    mode: off\n' },
        async (harness) => {
          const scenarioId = await harness.openGenericChat('talk');
          await openPage(session, scenarioId);
          const client = await ScreenClient.open(harness, scenarioId);
          await client.next('state');
          client.send({ type: 'inspect', ref: 1, x: 1, y: 1, pick: true });
          expect((await client.next('error')).request).toBe('inspect');
          expect(session.inspected).toEqual([]);
          await waitFor('the denial', async () => {
            const denied = await eventsOfType(harness, 'browser.screen.denied');
            return denied.some(
              (event) => (event.payload as { reason: string }).reason === 'indicate_off',
            )
              ? true
              : undefined;
          });
          await client.close();
        },
      );
    });

    it('refuses the socket before the upgrade when browser.screen.mode is off', async () => {
      await withBrowserDaemon(
        new FakeBrowserSession(),
        { extra: 'browser:\n  screen:\n    mode: off\n' },
        async (harness) => {
          const scenarioId = await harness.openGenericChat('talk');
          const ticket = await ticketFor(harness, scenarioId);
          expect(await handshakeStatus(socketUrl(harness, scenarioId, ticket))).not.toBe(101);
          await waitFor('the denial', async () =>
            (await eventsOfType(harness, 'browser.screen.denied')).length > 0 ? true : undefined,
          );
        },
      );
    });

    it('closes the socket when the API token is rotated', async () => {
      await withBrowserDaemon(new FakeBrowserSession(), {}, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        const client = await ScreenClient.open(harness, scenarioId);
        await client.next('state');
        const spare = await ticketFor(harness, scenarioId);
        const answer = await fetch(`${harness.daemon.api.url}/v1/api-token/rotate`, {
          method: 'POST',
          headers: { authorization: `Bearer ${await tokenOf(harness)}` },
        });
        expect(answer.status).toBe(200);
        expect(await client.closed).toBe(1008);
        expect(await handshakeStatus(socketUrl(harness, scenarioId, spare))).toBe(401);
        const event = await waitFor('the close event', async () =>
          (await eventsOfType(harness, 'browser.screen.socket_closed')).at(0),
        );
        expect(event).toMatchObject({ payload: { reason: 'token_rotated', code: 1008 } });
      });
    });
  },
);
