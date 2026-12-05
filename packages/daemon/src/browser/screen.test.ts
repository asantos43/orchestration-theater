// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AdapterUnavailable,
  Conflict,
  InvalidInput,
  NotFound,
  PermissionDenied,
  type JsonObject,
} from '@otheater/core';
import { FakeBrowserSession, InMemoryStore } from '@otheater/core/testing';
import type { BrowserServerMessage } from '@otheater/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import type { ToolCall, ToolCaller } from '../mcp/handlers.js';
import { buildDaemonRegistries } from '../registries.js';
import { RecordingSituations } from '../test-helpers.js';
import { ToolRefusal } from '../tools/context.js';
import {
  ATTEMPT_ID,
  DEMAND_ID,
  PLAY_ID,
  eventsOf,
  makeToolsRig,
  realClock,
  type ToolsRig,
} from '../tools/tools-fixture.js';
import { BrowserScreenService, type ScreenFrameShare, type ScreenViewer } from './screen.js';
import { BrowserTools } from './handlers.js';

/**
 * The screen of the Producer (plan of Phase 12, P16) over the real browser tools and the fake
 * session: no socket, no Chromium. The sockets have their own test (`screen.e2e.test.ts`) and the
 * real Chromium its own (the Playwright adapter).
 */

const registries = buildDaemonRegistries();
const PAGE_URL = 'http://localhost:4173/app';
const SILENT_LOGGER = { warn: () => undefined, error: () => undefined } as never;

/** A socket as the service sees it: it keeps what it was told and what it was offered. */
class FakeViewer implements ScreenViewer {
  watching = false;
  busy = false;
  readonly messages: BrowserServerMessage[] = [];
  readonly frames: ScreenFrameShare[] = [];

  send(message: BrowserServerMessage): void {
    this.messages.push(message);
  }

  offer(frame: ScreenFrameShare): 'sent' | 'busy' {
    if (this.busy) return 'busy';
    this.frames.push(frame);
    return 'sent';
  }

  types(): string[] {
    return this.messages.map((message) => message.type);
  }

  last<Type extends BrowserServerMessage['type']>(
    type: Type,
  ): Extract<BrowserServerMessage, { type: Type }> | undefined {
    return this.messages.findLast(
      (message): message is Extract<BrowserServerMessage, { type: Type }> => message.type === type,
    );
  }
}

interface Setup {
  readonly rig: ToolsRig;
  readonly session: FakeBrowserSession;
  readonly tools: BrowserTools;
  readonly service: BrowserScreenService;
  readonly situations: RecordingSituations;
  call(name: string, input: unknown): Promise<unknown>;
  fail(name: string, input: unknown): Promise<Error>;
  /** A page for the scenario, as the agent would open it. */
  openPage(): Promise<void>;
  /** A viewer that has joined the scenario (the settings of the scenario in hand). */
  join(): Promise<FakeViewer>;
}

interface SetupOptions {
  /** The global `browser:` block (the default `page_poll_ms` here is 100, the shortest). */
  readonly browser?: JsonObject;
  /** The `browser:` block of the scenario's own `configOverride`. */
  readonly override?: JsonObject;
}

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function setup(options: SetupOptions = {}): Promise<Setup> {
  const rig = await makeToolsRig(
    { configOverride: { browser: options.override ?? {} } },
    { store: new InMemoryStore({ clock: realClock }), clock: realClock },
  );
  const dataDir = await realpath(await mkdtemp(join(tmpdir(), 'otheater-browser-screen-')));
  const session = new FakeBrowserSession();
  const globalScreen = (options.browser?.screen ?? {}) as JsonObject;
  const config = parseConfig(
    JSON.stringify({
      browser: { ...options.browser, screen: { page_poll_ms: 100, ...globalScreen } },
    }),
  );
  const tools = new BrowserTools({ ...rig.deps, browser: config.browser, session, dataDir });
  const situations = new RecordingSituations();
  const service = new BrowserScreenService({
    tools,
    screen: session,
    browser: config.browser,
    situations,
    clock: realClock,
    logger: SILENT_LOGGER,
    idleSweepMs: 20,
  });
  service.start();
  const handlers = tools.handlers();
  cleanups.push(async () => {
    await service.stop();
    await tools.close();
    await rig.dispose();
    await rm(dataDir, { recursive: true, force: true });
  });

  function callOf(name: string, input: unknown): ToolCall {
    const tool = registries.tools.get(name);
    if (tool === undefined) throw new Error(`no tool ${name}`);
    const caller: ToolCaller = {
      role: 'actor',
      attemptId: ATTEMPT_ID,
      sessionId: undefined,
      correlation: { playId: PLAY_ID, demandId: DEMAND_ID, attemptId: ATTEMPT_ID },
      worktree: rig.worktree,
      networkAllow: [],
      record: (event) => {
        rig.events.push(event);
        return Promise.resolve();
      },
    };
    return { tool, input: tool.input.parse(input), caller };
  }
  async function call(name: string, input: unknown): Promise<unknown> {
    const handler = handlers[name];
    if (handler === undefined) throw new Error(`no handler ${name}`);
    return await handler(callOf(name, input));
  }
  session.addPage(PAGE_URL, {
    title: 'App',
    text: 'hello world',
    tree: '- button "Save" [ref=e1]',
  });
  return {
    rig,
    session,
    tools,
    service,
    situations,
    call,
    async fail(name, input) {
      try {
        await call(name, input);
      } catch (error) {
        if (error instanceof Error) return error;
        throw error;
      }
      throw new Error(`${name} did not fail`);
    },
    async openPage() {
      await call('browser_open', { url: PAGE_URL });
    },
    async join() {
      const settings = await service.admit('s1');
      const viewer = new FakeViewer();
      service.join('s1', viewer, settings);
      return viewer;
    },
  };
}

/** Waits (real time) for `check` to hold. */
async function until(what: string, check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
}

const tick = (ms = 20) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('who may come in', () => {
  it('refuses a socket when browser.screen.mode is off, and says so as an event', async () => {
    const s = await setup({ browser: { screen: { mode: 'off' } } });
    await expect(s.service.admit('s1')).rejects.toBeInstanceOf(PermissionDenied);
    expect(s.situations.of('browser.screen.denied')).toEqual([
      { scenarioId: 's1', reason: 'screen_off', request: 'watch' },
    ]);
  });

  it('refuses a scenario that is full (max_viewers), and 0 is no limit', async () => {
    const s = await setup({ browser: { screen: { max_viewers: 2 } } });
    await s.join();
    await s.join();
    await expect(s.service.admit('s1')).rejects.toBeInstanceOf(AdapterUnavailable);
    expect(s.situations.of('browser.screen.denied')).toEqual([
      { scenarioId: 's1', reason: 'too_many', request: 'watch' },
    ]);
    const open = await setup({ browser: { screen: { max_viewers: 0 } } });
    for (let n = 0; n < 6; n += 1) await open.join();
    await expect(open.service.admit('s1')).resolves.toBeDefined();
  });

  it('a scenario that does not exist is refused by the tools (no_scenario)', async () => {
    const s = await setup();
    await expect(s.service.admit('nope')).rejects.toThrow(/does not exist/);
  });
});

describe('the frames', () => {
  it('starts the screencast on watch, with the options of the configuration, and sends the frames', async () => {
    const s = await setup({
      browser: { screen: { quality: 40, every_nth_frame: 3, max_width: 800, max_height: 600 } },
    });
    await s.openPage();
    const viewer = await s.join();
    await s.service.watch('s1', viewer);
    expect(viewer.last('started')).toEqual({
      type: 'started',
      quality: 40,
      everyNthFrame: 3,
      maxWidth: 800,
      maxHeight: 600,
    });
    expect(s.session.screencasts).toEqual([
      {
        scenarioId: 's1',
        options: { quality: 40, everyNthFrame: 3, maxWidth: 800, maxHeight: 600 },
      },
    ]);
    await s.session.paint('s1', { width: 1000, height: 500, bytes: 6 });
    expect(viewer.frames).toHaveLength(1);
    expect(viewer.frames[0]).toMatchObject({ width: 1000, height: 500, bytes: 6 });
    expect(Buffer.from(viewer.frames[0]?.base64 ?? '', 'base64')).toHaveLength(6);
    expect(s.situations.of('browser.screen.started')).toHaveLength(1);
  });

  it('there is one screencast per scenario, however many sockets watch it', async () => {
    const s = await setup();
    await s.openPage();
    const a = await s.join();
    const b = await s.join();
    await s.service.watch('s1', a);
    await s.service.watch('s1', b);
    expect(s.session.screenCount('s1')).toBe(1);
    expect(b.types()).toContain('started');
    await s.session.paint('s1');
    expect(a.frames).toHaveLength(1);
    expect(b.frames).toHaveLength(1);
    // The frame is encoded once for both.
    expect(a.frames[0]).toBe(b.frames[0]);
  });

  it('a socket that did not ask gets no frame, and the screencast ends with the last watcher', async () => {
    const s = await setup();
    await s.openPage();
    const a = await s.join();
    const b = await s.join();
    await s.service.watch('s1', a);
    await s.session.paint('s1');
    expect(a.frames).toHaveLength(1);
    expect(b.frames).toHaveLength(0);
    await s.service.unwatch('s1', a);
    expect(s.session.screenCount('s1')).toBe(0);
    const stopped = s.situations.of('browser.screen.stopped');
    expect(stopped).toHaveLength(1);
    expect(stopped[0]).toMatchObject({ scenarioId: 's1', reason: 'viewers_left', frames: 1 });
  });

  it('leaving ends the screencast of the last socket and counts the bytes it sent', async () => {
    const s = await setup();
    await s.openPage();
    const a = await s.join();
    await s.service.watch('s1', a);
    await s.session.paint('s1', { bytes: 100 });
    await s.session.paint('s1', { bytes: 50 });
    await s.service.leave('s1', a);
    expect(s.session.screenCount('s1')).toBe(0);
    expect(s.situations.of('browser.screen.stopped')[0]).toMatchObject({
      reason: 'viewers_left',
      frames: 2,
      bytes: 150,
      droppedFrames: 0,
    });
  });

  it('drops the frame, never queues it, when every socket is busy, and says so once', async () => {
    const s = await setup();
    await s.openPage();
    const viewer = await s.join();
    await s.service.watch('s1', viewer);
    viewer.busy = true;
    await s.session.paint('s1');
    await s.session.paint('s1');
    await s.session.paint('s1');
    expect(viewer.frames).toHaveLength(0);
    expect(s.situations.of('browser.screen.degraded')).toEqual([
      { scenarioId: 's1', reason: 'frames_dropped' },
    ]);
    viewer.busy = false;
    await s.session.paint('s1');
    expect(viewer.frames).toHaveLength(1);
    await s.service.unwatch('s1', viewer);
    expect(s.situations.of('browser.screen.stopped')[0]).toMatchObject({
      frames: 1,
      droppedFrames: 3,
    });
  });

  it('a slow socket does not hold the others back', async () => {
    const s = await setup();
    await s.openPage();
    const slow = await s.join();
    const quick = await s.join();
    await s.service.watch('s1', slow);
    await s.service.watch('s1', quick);
    slow.busy = true;
    await s.session.paint('s1');
    expect(quick.frames).toHaveLength(1);
    expect(slow.frames).toHaveLength(0);
    // One socket took it: nothing was dropped as a whole.
    expect(s.situations.of('browser.screen.degraded')).toEqual([]);
  });

  it('a watch before the page exists starts the screencast when the page appears', async () => {
    const s = await setup();
    const viewer = await s.join();
    await s.service.watch('s1', viewer);
    expect(s.session.screenCount('s1')).toBe(0);
    expect(viewer.types()).not.toContain('started');
    await s.openPage();
    await until('the screencast', () => s.session.screenCount('s1') === 1);
    expect(viewer.last('started')).toBeDefined();
    expect(viewer.last('page')?.page).toEqual({ url: PAGE_URL, title: 'App' });
  });

  it('tells the sockets the page when it changes, and only then', async () => {
    const s = await setup();
    await s.openPage();
    const viewer = await s.join();
    await s.service.snapshot('s1');
    await tick(250);
    const first = viewer.messages.filter((message) => message.type === 'page').length;
    s.session.addPage('http://localhost:4173/other', { title: 'Other', text: 'x', tree: '' });
    await s.tools.producerOpen('s1', 'http://localhost:4173/other');
    await until('the new page', () => viewer.last('page')?.page?.title === 'Other');
    await tick(250);
    const pages = viewer.messages.filter((message) => message.type === 'page').length;
    expect(pages - first).toBe(1);
  });

  it('tells the sockets, and says it, when the page goes away under the screencast', async () => {
    const s = await setup();
    await s.openPage();
    const viewer = await s.join();
    await s.service.watch('s1', viewer);
    await s.session.closeScenario('s1');
    await until('the stop', () => viewer.last('stopped') !== undefined);
    expect(viewer.last('stopped')?.reason).toBe('no_page');
    expect(viewer.last('page')?.page).toBeNull();
    expect(s.situations.of('browser.screen.degraded')).toContainEqual({
      scenarioId: 's1',
      reason: 'page_lost',
    });
    expect(s.situations.of('browser.screen.stopped')[0]).toMatchObject({ reason: 'no_page' });
  });

  it('the end of the scenario stops the screencast and tells the sockets', async () => {
    const s = await setup();
    await s.openPage();
    const viewer = await s.join();
    await s.service.watch('s1', viewer);
    await s.tools.endScenario('s1');
    await until('the stop', () => viewer.last('stopped') !== undefined);
    expect(viewer.last('stopped')?.reason).toBe('scenario_ended');
    expect(s.situations.of('browser.screen.stopped')[0]).toMatchObject({
      reason: 'scenario_ended',
    });
  });

  it('stop() ends every screencast with daemon_stop', async () => {
    const s = await setup();
    await s.openPage();
    const viewer = await s.join();
    await s.service.watch('s1', viewer);
    await s.service.stop();
    expect(s.session.screenCount('s1')).toBe(0);
    expect(s.situations.of('browser.screen.stopped')[0]).toMatchObject({ reason: 'daemon_stop' });
  });

  it('the watching of a page keeps it from being closed as idle', async () => {
    const s = await setup({ browser: { idle_close_ms: 500 } });
    await s.openPage();
    const viewer = await s.join();
    await s.service.watch('s1', viewer);
    await tick(800);
    expect(await s.tools.sweep()).toEqual([]);
    expect(await s.session.state('s1')).toBeDefined();
  });
});

describe('the control', () => {
  it('view mode lets the Producer watch and nothing more', async () => {
    const s = await setup({ browser: { screen: { mode: 'view' } } });
    await s.openPage();
    const viewer = await s.join();
    await expect(s.service.take('s1', viewer)).rejects.toBeInstanceOf(PermissionDenied);
    expect(s.situations.of('browser.screen.denied')).toEqual([
      { scenarioId: 's1', reason: 'view_only', request: 'take' },
    ]);
    expect(s.tools.control.holder('s1')).toBe('agent');
  });

  it('take needs a page', async () => {
    const s = await setup();
    const viewer = await s.join();
    await expect(s.service.take('s1', viewer)).rejects.toBeInstanceOf(NotFound);
    expect(s.situations.of('browser.screen.denied')).toEqual([
      { scenarioId: 's1', reason: 'no_page', request: 'take' },
    ]);
  });

  it('take, then input reaches the page; release gives it back; every change is an event', async () => {
    const s = await setup();
    await s.openPage();
    const viewer = await s.join();
    const other = await s.join();
    await s.service.take('s1', viewer);
    expect(s.tools.control.holder('s1')).toBe('producer');
    // Every socket is told of the change.
    expect(viewer.last('control')).toEqual({
      type: 'control',
      holder: 'producer',
      reason: 'taken',
    });
    expect(other.last('control')).toEqual({ type: 'control', holder: 'producer', reason: 'taken' });
    await s.service.input('s1', viewer, 'mouse', { kind: 'mouse', action: 'down', x: 10, y: 20 });
    await s.service.input('s1', viewer, 'key', { kind: 'key', action: 'down', key: 'a' });
    await s.service.input('s1', viewer, 'text', { kind: 'text', text: 'hello' });
    expect(s.session.inputs).toEqual([
      { scenarioId: 's1', input: { kind: 'mouse', action: 'down', x: 10, y: 20 } },
      { scenarioId: 's1', input: { kind: 'key', action: 'down', key: 'a' } },
      { scenarioId: 's1', input: { kind: 'text', text: 'hello' } },
    ]);
    s.service.release('s1', viewer);
    expect(s.tools.control.holder('s1')).toBe('agent');
    expect(other.last('control')).toEqual({ type: 'control', holder: 'agent', reason: 'released' });
    expect(s.situations.of('browser.control.changed')).toEqual([
      { scenarioId: 's1', holder: 'producer', previous: 'agent', reason: 'taken' },
      { scenarioId: 's1', holder: 'agent', previous: 'producer', reason: 'released' },
    ]);
  });

  it('input from a socket that does not hold the control is refused, once as an event', async () => {
    const s = await setup();
    await s.openPage();
    const holder = await s.join();
    const bystander = await s.join();
    await expect(
      s.service.input('s1', holder, 'mouse', { kind: 'mouse', action: 'move', x: 1, y: 1 }),
    ).rejects.toBeInstanceOf(PermissionDenied);
    await s.service.take('s1', holder);
    for (let n = 0; n < 5; n += 1) {
      await expect(
        s.service.input('s1', bystander, 'key', { kind: 'key', action: 'down', key: 'a' }),
      ).rejects.toBeInstanceOf(PermissionDenied);
    }
    expect(s.session.inputs).toHaveLength(0);
    const denied = s.situations.of('browser.screen.denied');
    // One for the holder before it took the page and one for the bystander: not one per input.
    expect(denied).toEqual([
      { scenarioId: 's1', reason: 'not_in_control', request: 'mouse' },
      { scenarioId: 's1', reason: 'not_in_control', request: 'key' },
    ]);
  });

  it('the control moves to the socket that took it last', async () => {
    const s = await setup();
    await s.openPage();
    const a = await s.join();
    const b = await s.join();
    await s.service.take('s1', a);
    await s.service.take('s1', b);
    expect(b.last('control')?.holder).toBe('producer');
    await expect(
      s.service.input('s1', a, 'key', { kind: 'key', action: 'down', key: 'a' }),
    ).rejects.toBeInstanceOf(PermissionDenied);
    await s.service.input('s1', b, 'key', { kind: 'key', action: 'down', key: 'a' });
    expect(s.session.inputs).toHaveLength(1);
  });

  it('a socket that goes away gives back the control it held, and only that one', async () => {
    const s = await setup();
    await s.openPage();
    const a = await s.join();
    const b = await s.join();
    await s.service.take('s1', a);
    await s.service.leave('s1', b);
    expect(s.tools.control.holder('s1')).toBe('producer');
    await s.service.leave('s1', a);
    expect(s.tools.control.holder('s1')).toBe('agent');
    expect(s.situations.of('browser.control.changed').at(-1)).toMatchObject({
      holder: 'agent',
      reason: 'socket_closed',
    });
  });

  it('the Producer who is idle for control.idle_release_ms gives the page back', async () => {
    const s = await setup({ browser: { control: { idle_release_ms: 60 } } });
    await s.openPage();
    const viewer = await s.join();
    await s.service.take('s1', viewer);
    await until('the idle release', () => s.tools.control.holder('s1') === 'agent');
    expect(viewer.last('control')).toEqual({ type: 'control', holder: 'agent', reason: 'idle' });
    await expect(
      s.service.input('s1', viewer, 'key', { kind: 'key', action: 'down', key: 'a' }),
    ).rejects.toBeInstanceOf(PermissionDenied);
  });

  it('an input keeps the control from going idle', async () => {
    const s = await setup({ browser: { control: { idle_release_ms: 200 } } });
    await s.openPage();
    const viewer = await s.join();
    await s.service.take('s1', viewer);
    for (let n = 0; n < 6; n += 1) {
      await tick(60);
      await s.service.input('s1', viewer, 'mouse', { kind: 'mouse', action: 'move', x: n, y: n });
    }
    expect(s.tools.control.holder('s1')).toBe('producer');
  });

  it('take is refused while a write of the agent is running (agent_busy)', async () => {
    const s = await setup();
    await s.openPage();
    const viewer = await s.join();
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const click = s.session.click.bind(s.session);
    s.session.click = async (...args) => {
      await gate;
      return click(...args);
    };
    const running = s.call('browser_click', { ref: 'e1' });
    await tick();
    await expect(s.service.take('s1', viewer)).rejects.toBeInstanceOf(Conflict);
    expect(s.situations.of('browser.screen.denied')).toContainEqual({
      scenarioId: 's1',
      reason: 'agent_busy',
      request: 'take',
    });
    open();
    await running;
    await s.service.take('s1', viewer);
    expect(s.tools.control.holder('s1')).toBe('producer');
  });

  it('input for a key the browser does not know is bad_input', async () => {
    const s = await setup();
    await s.openPage();
    const viewer = await s.join();
    await s.service.take('s1', viewer);
    s.session.dispatchInput = () => Promise.reject(new InvalidInput('no such key'));
    await expect(
      s.service.input('s1', viewer, 'key', { kind: 'key', action: 'down', key: 'Nope' }),
    ).rejects.toBeInstanceOf(InvalidInput);
    expect(s.situations.of('browser.screen.denied')).toContainEqual({
      scenarioId: 's1',
      reason: 'bad_input',
      request: 'key',
    });
  });

  it('the page closed under a Producer who holds it is no_page, not a crash', async () => {
    const s = await setup();
    await s.openPage();
    const viewer = await s.join();
    await s.service.take('s1', viewer);
    await s.session.closeScenario('s1');
    await expect(
      s.service.input('s1', viewer, 'mouse', { kind: 'mouse', action: 'move', x: 1, y: 1 }),
    ).rejects.toBeInstanceOf(NotFound);
  });
});

describe('what the Producer types in the address bar', () => {
  it('opens an http address and tells every socket the page', async () => {
    const s = await setup();
    await s.openPage();
    const viewer = await s.join();
    const other = await s.join();
    await s.service.take('s1', viewer);
    s.session.addPage('http://localhost:4173/two', { title: 'Two', text: '', tree: '' });
    await s.service.navigate('s1', viewer, 'http://localhost:4173/two');
    const page = { url: 'http://localhost:4173/two', title: 'Two' };
    expect(viewer.last('page')?.page).toEqual(page);
    expect(other.last('page')?.page).toEqual(page);
    expect(s.session.calls.filter((call) => call.method === 'open')).toHaveLength(2);
  });

  it('starts the screencast when the address it opened gives the watchers something to show', async () => {
    const s = await setup();
    const viewer = await s.join();
    await s.service.watch('s1', viewer);
    expect(s.session.screenCount('s1')).toBe(0);
    // The agent opens the page; the Producer takes the control and navigates.
    await s.openPage();
    await until('the screencast', () => s.session.screenCount('s1') === 1);
    await s.service.take('s1', viewer);
    await s.service.navigate('s1', viewer, PAGE_URL);
    expect(s.session.screenCount('s1')).toBe(1);
  });

  it('refuses what is not http or https, and a typo', async () => {
    const s = await setup();
    await s.openPage();
    const viewer = await s.join();
    await s.service.take('s1', viewer);
    await expect(s.service.navigate('s1', viewer, 'file:///etc/hosts')).rejects.toBeInstanceOf(
      InvalidInput,
    );
    await expect(s.service.navigate('s1', viewer, 'not a url')).rejects.toBeInstanceOf(
      InvalidInput,
    );
    const denied = s.situations.of('browser.screen.denied');
    expect(denied).toContainEqual({ scenarioId: 's1', reason: 'bad_input', request: 'navigate' });
  });

  it('follows blocked_domains and local_urls, but not the allowlist of the role', async () => {
    const s = await setup({
      override: { domains: 'allowlist', blocked_domains: ['blocked.example'], local_urls: 'deny' },
    });
    await s.openPage().catch(() => undefined);
    const viewer = await s.join();
    // The agent's own page is local, which `local_urls: deny` refuses: open one that is not.
    s.session.addPage('http://free.example/', { title: 'Free', text: '', tree: '' });
    // `domains: allowlist` is about the agent's role: the Producer is not held to it.
    await expect(s.tools.producerOpen('s1', 'http://free.example/')).resolves.toEqual({
      url: 'http://free.example/',
      title: 'Free',
    });
    await s.service.take('s1', viewer);
    await expect(
      s.service.navigate('s1', viewer, 'http://blocked.example/'),
    ).rejects.toBeInstanceOf(PermissionDenied);
    await expect(s.service.navigate('s1', viewer, 'http://localhost:4173/')).rejects.toBeInstanceOf(
      PermissionDenied,
    );
    const denied = s.situations.of('browser.screen.denied');
    expect(denied).toContainEqual({ scenarioId: 's1', reason: 'blocked', request: 'navigate' });
  });

  it('is refused for a socket that does not hold the control', async () => {
    const s = await setup();
    await s.openPage();
    const viewer = await s.join();
    await expect(s.service.navigate('s1', viewer, PAGE_URL)).rejects.toBeInstanceOf(
      PermissionDenied,
    );
    expect(s.situations.of('browser.screen.denied')).toContainEqual({
      scenarioId: 's1',
      reason: 'not_in_control',
      request: 'navigate',
    });
  });
});

describe('the agent while the Producer holds the page', () => {
  async function held(options: SetupOptions = {}) {
    const s = await setup(options);
    await s.openPage();
    const viewer = await s.join();
    await s.service.take('s1', viewer);
    return { s, viewer };
  }

  it('refuses the writes with producer_in_control, and writes browser.refused', async () => {
    const { s } = await held();
    for (const [name, input] of [
      ['browser_open', { url: PAGE_URL }],
      ['browser_click', { ref: 'e1' }],
      ['browser_fill', { ref: 'e1', value: 'x' }],
      ['browser_press_key', { key: 'Enter' }],
    ] as const) {
      const failure = await s.fail(name, input);
      expect(failure).toBeInstanceOf(ToolRefusal);
      expect((failure as ToolRefusal).code).toBe('producer_in_control');
    }
    expect(s.session.callCount('click')).toBe(0);
    const refused = eventsOf(s.rig, 'browser.refused');
    expect(refused.map((event) => event.payload.code)).toEqual([
      'producer_in_control',
      'producer_in_control',
      'producer_in_control',
      'producer_in_control',
    ]);
  });

  it('does not hold back reads and screenshots', async () => {
    const { s } = await held();
    await expect(s.call('browser_read', {})).resolves.toMatchObject({ text: 'hello world' });
    await expect(s.call('browser_screenshot', {})).resolves.toBeDefined();
  });

  it('goes on as before once the page is given back', async () => {
    const { s, viewer } = await held();
    s.service.release('s1', viewer);
    await expect(s.call('browser_click', { ref: 'e1' })).resolves.toMatchObject({ url: PAGE_URL });
    expect(s.session.callCount('click')).toBe(1);
  });

  it('in wait mode, waits for the page and then does the write', async () => {
    const { s, viewer } = await held({
      browser: { control: { agent_while_producer: 'wait', wait_ms: 5000 } },
    });
    const running = s.call('browser_click', { ref: 'e1' });
    await tick(50);
    expect(s.session.callCount('click')).toBe(0);
    s.service.release('s1', viewer);
    await expect(running).resolves.toMatchObject({ url: PAGE_URL });
    expect(s.session.callCount('click')).toBe(1);
  });

  it('in wait mode, refuses after wait_ms if the page is not given back', async () => {
    const { s } = await held({
      browser: { control: { agent_while_producer: 'wait', wait_ms: 60 } },
    });
    const failure = await s.fail('browser_click', { ref: 'e1' });
    expect((failure as ToolRefusal).code).toBe('producer_in_control');
    expect(failure.message).toContain('60');
  });

  it('a scenario can ask for wait while the global setting refuses', async () => {
    const { s, viewer } = await held({
      override: { control: { agent_while_producer: 'wait', wait_ms: 5000 } },
    });
    const running = s.call('browser_click', { ref: 'e1' });
    await tick(30);
    s.service.release('s1', viewer);
    await expect(running).resolves.toBeDefined();
  });
});
