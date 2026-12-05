// SPDX-License-Identifier: MPL-2.0
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { BrowserElementInfo, BrowserGuard, BrowserScope } from '@otheater/core';
import type { DaemonId } from '@otheater/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateApiToken } from '../../api/files.js';
import { ApiServer } from '../../api/server.js';
import { chromiumPath, describeElementInPage } from '../../compose.js';
import { parseConfig } from '../../config.js';
import { createSilentLogger } from '../../logger.js';
import { makeTempDataDir } from '../../test-helpers.js';
import { ExtensionStopped } from './errors.js';
import { RecordingSituations } from './fakes.test-support.js';
import {
  ExtensionHub,
  makeExtensionBrowser,
  startExtensionGateway,
  type ExtensionGateway,
  type ProfileRouter,
} from './index.js';

/**
 * The extension of the Producer's browser, LOADED in a real Chromium (Phase 12, P17 part b). It is
 * the test the unit tests of both sides cannot be: the bundle that `pnpm bundle` of
 * `packages/browser-extension` makes (`dist/extension`), the real `chrome.debugger`, the real service
 * worker and the real WebSocket, against a loopback daemon assembled here (the API server, the
 * gateway and the hub of the extension, the session and the router of the daemon).
 *
 * - Only a test Chromium, with a temporary profile and a temporary HOME; never the browser or the
 *   profile of the person who runs the test. The pages are served by THIS test on 127.0.0.1: no
 *   external network and no download. The extension is paired through its own popup page, as a
 *   person would pair it.
 * - Chromium comes from `chromiumPath` (the one `playwright-core` expects, the same the other tests of
 *   the browser use). Where it is not installed the whole suite is skipped, with a message; on the
 *   Linux CI, where the job installs it, a missing one fails (see MUST_RUN).
 * - No new dependency: the browser is driven through the DevTools protocol on the global WebSocket of
 *   Node, and the bundle is built by running `node build.ts` of the extension, as `pnpm bundle` does.
 */

const run = promisify(execFile);
const ON_CI = process.env.CI !== undefined;
const MUST_RUN = ON_CI && process.platform === 'linux';
const CHROMIUM = chromiumPath(undefined);
const HAS_CHROMIUM = existsSync(CHROMIUM);
const EXTENSION_PACKAGE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../browser-extension',
);
const BUNDLE = join(EXTENSION_PACKAGE, 'dist/extension');
const DAEMON_ID = '5d2f9b04-7c1e-4a58-8f3d-2b6c0a9e41d7' as DaemonId;

if (!HAS_CHROMIUM) {
  console.warn(
    `[extension in Chromium] skipped, no Chromium at "${CHROMIUM}" (install it with the command the browser tests name)`,
  );
}

const PAGE = `<!doctype html><html><head><title>Local page</title></head><body style="margin:0">
<h1>Hello from the page</h1>
<input id="n" aria-label="Name" style="position:absolute;left:20px;top:60px;width:200px;height:30px"
  oninput="document.title='typed:'+this.value">
<button id="b" style="position:absolute;left:20px;top:110px;width:100px;height:40px"
  onclick="document.title='clicked'">Go</button>
<input id="pw" type="password" aria-label="Secret" value="hunter2-secret"
  style="position:absolute;left:300px;top:110px;width:120px;height:30px">
<script>document.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') document.title = 'key:' + e.key; });</script>
</body></html>`;

/** What the DevTools protocol answers, when it is an object (anything else is a failure of the test). */
type Json = Record<string, unknown>;

function asJson(value: unknown): Json {
  if (typeof value !== 'object' || value === null) throw new Error('Not an object');
  return value as Json;
}

/** A minimal DevTools protocol client on the global WebSocket of Node (no dependency). */
class Cdp {
  readonly #socket: WebSocket;
  readonly #pending = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>();
  #next = 1;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener('message', (event: MessageEvent<unknown>) => {
      const message = asJson(JSON.parse(String(event.data)));
      const id = message.id;
      if (typeof id !== 'number') return;
      const entry = this.#pending.get(id);
      if (entry === undefined) return;
      this.#pending.delete(id);
      if (message.error !== undefined) {
        entry.reject(new Error(JSON.stringify(message.error)));
      } else {
        entry.resolve(asJson(message.result ?? {}));
      }
    });
  }

  static async connect(url: string): Promise<Cdp> {
    const socket = new WebSocket(url);
    await new Promise<void>((resolveOpen, rejectOpen) => {
      socket.addEventListener('open', () => {
        resolveOpen();
      });
      socket.addEventListener('error', () => {
        rejectOpen(new Error('The DevTools socket did not open'));
      });
    });
    return new Cdp(socket);
  }

  send(method: string, params: Json = {}, sessionId?: string): Promise<Json> {
    const id = this.#next++;
    return new Promise<Json>((resolveSend, rejectSend) => {
      this.#pending.set(id, { resolve: resolveSend, reject: rejectSend });
      this.#socket.send(
        JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) }),
      );
    });
  }

  close(): void {
    this.#socket.close();
  }
}

async function until<T>(
  what: string,
  read: () => T | undefined | false | Promise<T | undefined | false>,
  timeoutMs = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await read();
    if (found !== undefined && found !== false) return found;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise<void>((resolveWait) => setTimeout(resolveWait, 100));
  }
}

const allowAll: BrowserGuard = () => ({ allow: true });

interface World {
  readonly pageUrl: string;
  readonly situations: RecordingSituations;
  readonly router: ProfileRouter;
  readonly picks: { scenarioId: string; element: BrowserElementInfo }[];
  readonly gateway: ExtensionGateway;
  readonly hub: ExtensionHub;
  /** The id of the extension loaded in the test Chromium (the host of its `chrome-extension://` origin). */
  readonly extensionId: string;
  /** What the extension keeps of its pairing in `chrome.storage.local` (the popup page reads it). */
  stored: () => Promise<Json>;
  /** Runs a message of the popup (what a click on its buttons sends) and gives the answer. */
  popup: (message: Json) => Promise<Json>;
  /** The tab of the page the agent opened, by the DevTools protocol of the test. */
  pageSession: () => Promise<{ cdp: Cdp; sessionId: string }>;
  scope: (scenarioId: string) => BrowserScope;
}

let world: World | undefined;
const cleanups: (() => Promise<void>)[] = [];

async function startWorld(): Promise<World> {
  // The bundle, built the way `pnpm bundle` of the extension builds it.
  await run(process.execPath, ['build.ts'], { cwd: EXTENSION_PACKAGE, timeout: 60_000 });
  expect(existsSync(join(BUNDLE, 'manifest.json'))).toBe(true);

  const page = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(PAGE);
  });
  await new Promise<void>((resolveListen) => page.listen(0, '127.0.0.1', resolveListen));
  cleanups.push(() => closeServer(page));
  const pageAddress = page.address();
  if (pageAddress === null || typeof pageAddress === 'string') throw new Error('no port');
  const pageUrl = `http://127.0.0.1:${String(pageAddress.port)}/`;

  // The loopback daemon: the hub, the router of the daemon's side, the gateway and the API server.
  const data = await makeTempDataDir();
  cleanups.push(data.dispose);
  const config = parseConfig('');
  const situations = new RecordingSituations();
  const logger = createSilentLogger();
  const hub = new ExtensionHub({ settings: () => config.browser.extension, situations, logger });
  const picks: World['picks'] = [];
  const { session: router } = makeExtensionBrowser({
    hub,
    config: () => config.browser,
    logger,
    other: undefined,
    describeElement: describeElementInPage,
    onPick: (scenarioId, element) => {
      picks.push({ scenarioId, element });
    },
  });
  cleanups.push(() => router.close());
  const gateway = await startExtensionGateway(config, {
    hub,
    paths: { apiExtensionDevices: join(data.dir, 'api-extension-devices.json') },
    daemonId: DAEMON_ID,
    logger,
    situations,
    now: () => Date.now(),
  });
  if (gateway === undefined) throw new Error('the extension gateway is off');
  const api = await ApiServer.start({
    port: 'auto',
    token: generateApiToken(),
    tokenMode: 'persistent',
    tokenFile: join(data.dir, 'api-token'),
    discoveryFile: join(data.dir, 'api.json'),
    daemonId: DAEMON_ID,
    maxBodyBytes: config.api.max_body_bytes,
    maxJsonDepth: config.api.max_json_depth,
    rejectionWindowMs: 10_000,
    now: () => Date.now(),
    logger,
    situations,
    extension: gateway,
    websocket: {
      maxPayloadBytes: config.api.chat.max_message_bytes,
      maxPendingPongs: config.api.chat.max_pending_pongs,
      closeGraceMs: config.api.chat.close_grace,
    },
  });
  cleanups.push(async () => {
    await gateway.stop();
    await api.stop();
  });

  // The browser: a test Chromium, a temporary profile and HOME, the bundle loaded.
  const home = await mkdtemp(join(tmpdir(), 'otheater-ext-chromium-'));
  cleanups.push(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--password-store=basic',
    '--disable-sync',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-dev-shm-usage',
    '--mute-audio',
    `--user-data-dir=${join(home, 'profile')}`,
    `--disable-extensions-except=${BUNDLE}`,
    `--load-extension=${BUNDLE}`,
    '--disable-features=DisableLoadExtensionCommandLineSwitch',
    // The CI runners refuse the user namespaces of the Chromium sandbox.
    ...(ON_CI ? ['--no-sandbox'] : []),
    'about:blank',
  ];
  const child = spawn(CHROMIUM, args, {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      HOME: home,
      XDG_CONFIG_HOME: join(home, '.config'),
      XDG_CACHE_HOME: join(home, '.cache'),
      XDG_DATA_HOME: join(home, '.local/share'),
      ...(process.env.PATH === undefined ? {} : { PATH: process.env.PATH }),
      ...(process.env.LANG === undefined ? {} : { LANG: process.env.LANG }),
    },
  });
  cleanups.push(() => stopProcess(child));
  const endpoint = await new Promise<string>((resolveEndpoint, rejectEndpoint) => {
    let tail = '';
    const timer = setTimeout(() => {
      rejectEndpoint(new Error(`Chromium announced no DevTools endpoint. stderr: ${tail}`));
    }, 30_000);
    child.stderr.on('data', (chunk: Buffer) => {
      tail = (tail + chunk.toString()).slice(-4096);
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(tail);
      if (match?.[1] !== undefined) {
        clearTimeout(timer);
        resolveEndpoint(match[1]);
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      rejectEndpoint(new Error(`Chromium exited (code ${String(code)}). stderr: ${tail}`));
    });
  });
  const cdp = await Cdp.connect(endpoint);
  cleanups.push(() => {
    cdp.close();
    return Promise.resolve();
  });

  // The service worker of the extension shows its id. Chromium has workers of its own, so the worker is
  // the one that answers with the manifest of the bundle.
  const seen = new Set<string>();
  const extensionId = await until('the service worker of the extension', async () => {
    const { targetInfos } = await cdp.send('Target.getTargets');
    for (const info of (Array.isArray(targetInfos) ? targetInfos : []).map(asJson)) {
      if (info.type !== 'service_worker' || typeof info.url !== 'string') continue;
      if (!info.url.startsWith('chrome-extension://')) continue;
      seen.add(info.url);
      const attached = await cdp
        .send('Target.attachToTarget', {
          targetId: info.targetId,
          flatten: true,
        })
        .catch(() => undefined);
      if (attached === undefined) continue;
      const answer = await cdp
        .send(
          'Runtime.evaluate',
          { expression: 'chrome.runtime.getManifest().name', returnByValue: true },
          String(attached.sessionId),
        )
        .catch(() => undefined);
      await cdp
        .send('Target.detachFromTarget', { sessionId: attached.sessionId })
        .catch(() => undefined);
      if (asJson(answer?.result ?? {}).value === 'OTheater') return new URL(info.url).host;
    }
    return undefined;
  }).catch((error: unknown) => {
    throw new Error(`${String(error)}; workers seen: ${JSON.stringify([...seen])}`);
  });

  // The popup page: the Producer's side of the extension. Its messages are what its buttons send.
  const popupTarget = await cdp.send('Target.createTarget', {
    url: `chrome-extension://${extensionId}/popup.html`,
  });
  const popupAttached = await cdp.send('Target.attachToTarget', {
    targetId: popupTarget.targetId,
    flatten: true,
  });
  const popupSession = String(popupAttached.sessionId);
  const evaluate = async (expression: string): Promise<Json> => {
    const evaluated = await cdp.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      popupSession,
    );
    if (evaluated.exceptionDetails !== undefined) {
      throw new Error(`The popup page threw: ${JSON.stringify(evaluated.exceptionDetails)}`);
    }
    return asJson(evaluated.result);
  };
  // Target.createTarget answers before the page commits: wait for the page that has `chrome.runtime`.
  let probe = 'no answer yet';
  await until('the popup page', async () => {
    const result = await evaluate(
      "typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function' ? 'ready' : `${location.href} chrome=${typeof chrome}`",
    ).catch((error: unknown) => ({ value: `threw ${String(error)}` }));
    probe = String(result.value);
    return probe === 'ready';
  }).catch(async (error: unknown) => {
    const { targetInfos } = await cdp.send('Target.getTargets');
    throw new Error(
      `${String(error)}; last probe: ${probe}; targets: ${JSON.stringify(targetInfos)}`,
    );
  });
  const popup = async (message: Json): Promise<Json> => {
    const result = await evaluate(`chrome.runtime.sendMessage(${JSON.stringify(message)})`);
    if (typeof result.value !== 'object' || result.value === null) {
      throw new Error(`The extension answered nothing to the popup: ${JSON.stringify(result)}`);
    }
    return asJson(result.value);
  };

  // Pairs the way a person does: the code of the daemon and its address, typed in the popup.
  const paired = await popup({
    type: 'pair',
    address: `http://127.0.0.1:${String(api.port)}`,
    code: gateway.pairCodes.issue(),
  });
  expect(paired.ok).toBe(true);
  await until('the extension connected', () => hub.connectedCount === 1);
  await until('the extension ready', () => situations.of('browser.extension.connected').length > 0);
  // The socket counts from its opening; a command needs the `hello` too (slower on a busy runner).
  await until('the extension said hello', () => hub.usableCount === 1);

  const pageSession = async (): Promise<{ cdp: Cdp; sessionId: string }> => {
    const target = await until('the page tab', async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      return (Array.isArray(targetInfos) ? targetInfos : [])
        .map(asJson)
        .find((info) => info.type === 'page' && String(info.url).startsWith(pageUrl));
    });
    const attached = await cdp.send('Target.attachToTarget', {
      targetId: target.targetId,
      flatten: true,
    });
    return { cdp, sessionId: String(attached.sessionId) };
  };

  return {
    pageUrl,
    situations,
    router,
    picks,
    gateway,
    hub,
    extensionId,
    stored: async () =>
      asJson(
        asJson(await evaluate("chrome.storage.local.get('otheater.credentials')")).value ?? {},
      ),
    popup,
    pageSession,
    scope: (scenarioId) => ({ scenarioId, profile: 'extension', guard: allowAll }),
  };
}

function closeServer(server: Server): Promise<void> {
  return new Promise<void>((resolveClose) => {
    server.closeAllConnections();
    server.close(() => {
      resolveClose();
    });
  });
}

async function stopProcess(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolveExit) => {
    child.once('exit', () => {
      resolveExit();
    });
  });
  child.kill('SIGTERM');
  const killer = setTimeout(() => {
    child.kill('SIGKILL');
  }, 5000);
  await exited;
  clearTimeout(killer);
}

function need(): World {
  if (world === undefined) throw new Error('The browser did not start');
  return world;
}

const isPng = (data: Uint8Array): boolean => data[0] === 0x89 && data[1] === 0x50;
const isJpeg = (data: Uint8Array): boolean => data[0] === 0xff && data[1] === 0xd8;

describe.skipIf(!HAS_CHROMIUM && !MUST_RUN)(
  'the extension loaded in a real Chromium',
  { timeout: 120_000 },
  () => {
    beforeAll(async () => {
      if (!HAS_CHROMIUM) throw new Error(`No Chromium at "${CHROMIUM}"`);
      world = await startWorld();
    }, 120_000);

    afterAll(async () => {
      for (const cleanup of cleanups.splice(0).reverse()) {
        await cleanup().catch(() => undefined);
      }
    }, 60_000);

    it('paired and connected, as an extension of this browser', () => {
      const { situations, gateway, hub } = need();
      expect(gateway.devices.size).toBe(1);
      expect(hub.connectedCount).toBe(1);
      expect(hub.usableCount).toBe(1);
      expect(situations.of('browser.extension.paired')).toEqual([
        expect.objectContaining({ devices: 1 }),
      ]);
      expect(situations.of('browser.extension.refused')).toEqual([]);
    });

    it('proved the daemon with the challenge before it sent the token (P21b)', async () => {
      const { gateway, hub, extensionId, stored } = need();
      // The config of the test is the default: `verify_daemon: challenge`. The daemon gives a ticket
      // only to an extension that answered a challenge a moment before, so a connected extension is
      // one that did the challenge with the key of its pairing, in the real service worker.
      const [device] = gateway.devices.list();
      if (device === undefined) throw new Error('no device was paired');
      const extras = gateway.devices.extrasOf(device.id);
      expect(extras?.key).toMatch(/^[0-9a-f]{64}$/);
      // The daemon pinned the id of the extension that paired (A4).
      expect(extras?.originId).toBe(extensionId);
      // The extension keeps the same key and the id of this daemon.
      const credentials = asJson(asJson(await stored())['otheater.credentials'] ?? {});
      expect(credentials.key).toBe(extras?.key);
      expect(credentials.daemonId).toBe(DAEMON_ID);
      expect(hub.has(device.id)).toBe(true);
      // Nothing was left waiting on the daemon: the proof was used for the ticket.
      expect(gateway.passes.size).toBe(0);
    });

    it('opens a local page, reads it, types, clicks and presses a key', async () => {
      const { router, scope, pageUrl } = need();
      const s = scope('chromium-1');
      const opened = await router.open(s, pageUrl);
      expect(opened.title).toBe('Local page');

      const read = await router.read(s, { maxChars: 4000 });
      expect(read.text).toContain('Hello from the page');
      const input = /textbox "Name" \[ref=(e\d+)\]/.exec(read.tree)?.[1];
      const button = /button "Go" \[ref=(e\d+)\]/.exec(read.tree)?.[1];
      if (input === undefined || button === undefined) throw new Error(`no refs in ${read.tree}`);

      expect((await router.fill(s, input, 'Ada')).title).toBe('typed:Ada');
      expect((await router.click(s, button)).title).toBe('clicked');
      expect((await router.pressKey(s, 'ArrowDown')).title).toBe('key:ArrowDown');
    });

    it('takes a screenshot of the page through the relay', async () => {
      const { router, scope, pageUrl } = need();
      const s = scope('chromium-1');
      await router.open(s, pageUrl);
      const shot = await router.screenshot(s);
      expect(shot.mimeType).toBe('image/png');
      expect(isPng(shot.data)).toBe(true);
      expect(shot.data.byteLength).toBeGreaterThan(200);
    });

    it('mirrors the tab (JPEG frames) and takes the input of the Producer', async () => {
      const { router, scope, pageUrl } = need();
      const s = scope('chromium-1');
      await router.open(s, pageUrl);
      const frames: { width: number; height: number; jpeg: boolean }[] = [];
      const cast = await router.startScreencast(
        { scenarioId: 'chromium-1' },
        { quality: 60, everyNthFrame: 1, maxWidth: 800, maxHeight: 600 },
        (frame) => {
          frames.push({ width: frame.width, height: frame.height, jpeg: isJpeg(frame.data) });
        },
      );
      try {
        // The page changes, so the browser paints, whatever its first frame did.
        await router.fill(s, 'e0', 'x').catch(() => undefined);
        await until('a frame of the mirror', () => frames.length > 0);
        expect(frames[0]).toMatchObject({ jpeg: true });
        expect(frames[0]?.width).toBeGreaterThan(0);
        // The click of the Producer on the screen is a click in the page.
        for (const action of ['move', 'down', 'up'] as const) {
          await router.dispatchInput(
            { scenarioId: 'chromium-1' },
            { kind: 'mouse', action, x: 60, y: 130, button: 'left', clickCount: 1 },
          );
        }
        await until('the click of the Producer', async () => {
          return (await router.state('chromium-1'))?.title === 'clicked';
        });
      } finally {
        await cast.stop();
      }
    });

    it('describes the element under a point, and never what a secret field holds', async () => {
      const { router, scope, pageUrl } = need();
      const s = scope('chromium-1');
      await router.open(s, pageUrl);
      const button = await router.elementAt(
        { scenarioId: 'chromium-1' },
        { x: 60, y: 130 },
        { maxTextChars: 300, maxHtmlChars: 1200 },
      );
      expect(button).toMatchObject({ tag: 'button', role: 'button', name: 'Go', sensitive: false });
      const secret = await router.elementAt(
        { scenarioId: 'chromium-1' },
        { x: 360, y: 125 },
        { maxTextChars: 300, maxHtmlChars: 1200 },
      );
      expect(secret).toMatchObject({ tag: 'input', sensitive: true, text: '' });
      expect(JSON.stringify(secret)).not.toContain('hunter2-secret');
    });

    it('indicate mode in the browser: the click is a pick and never reaches the page', async () => {
      const { router, scope, pageUrl, popup, picks, pageSession } = need();
      const s = scope('chromium-1');
      await router.open(s, pageUrl);
      const tab = await pageSession();
      const targets = await tab.cdp.send('Target.getTargets');
      const page = (Array.isArray(targets.targetInfos) ? targets.targetInfos : [])
        .map(asJson)
        .find((info) => info.type === 'page' && String(info.url).startsWith(pageUrl));
      // The popup turns the overlay on in the ACTIVE tab: the Producer is looking at the agent's tab.
      await tab.cdp.send('Target.activateTarget', { targetId: page?.targetId });
      await until('the popup offers the overlay', async () => {
        const reply = await popup({ type: 'status' });
        return asJson(reply.status).indicating === false;
      });
      const on = await popup({ type: 'indicate' });
      expect(asJson(on.status).indicating).toBe(true);
      picks.length = 0;
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await tab.cdp.send(
          'Input.dispatchMouseEvent',
          { type, x: 60, y: 130, button: 'left', clickCount: 1 },
          tab.sessionId,
        );
      }
      await until('the pick', () => picks.length > 0);
      expect(picks[0]).toMatchObject({
        scenarioId: 'chromium-1',
        element: { tag: 'button', name: 'Go', sensitive: false },
      });
      // The page never got the click: its title is the one the load gave.
      expect((await router.state('chromium-1'))?.title).toBe('Local page');
    });

    it('"Parar" takes the tabs back at once and the agent is refused afterwards', async () => {
      const { router, scope, popup, situations, pageUrl } = need();
      const s = scope('chromium-1');
      await router.open(s, pageUrl);
      // A reference the page really has: the refusal must come from the stop, not from a missing ref.
      const read = await router.read(s, { maxChars: 4000 });
      const button = /button "Go" \[ref=(e\d+)\]/.exec(read.tree)?.[1];
      if (button === undefined) throw new Error(`no button in ${read.tree}`);
      const stopped = await popup({ type: 'stop' });
      expect(asJson(stopped.status).stopped).toBe(true);
      await until(
        'the stop at the daemon',
        () => situations.of('browser.extension.stopped').length,
      );
      expect(situations.of('browser.extension.stopped')).toEqual([
        expect.objectContaining({ source: 'button' }),
      ]);
      await expect(router.click(s, button)).rejects.toBeInstanceOf(ExtensionStopped);
    });
  },
);
