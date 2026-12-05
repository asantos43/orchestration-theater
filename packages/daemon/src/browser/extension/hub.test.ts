// SPDX-License-Identifier: MPL-2.0
import { AdapterUnavailable, NotFound, PermissionDenied, Transient } from '@otheater/core';
import { ExtensionTabInfoResultSchema, type ExtensionServerMessage } from '@otheater/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserControl } from '../control.js';
import { ExtensionCommandError, ExtensionStopped } from './errors.js';
import { FakeLink, connect, hasControl, hello, makeHub } from './fakes.test-support.js';
import type { ExtensionHub } from './hub.js';

const tabInfo =
  (scenarioId = 's1') =>
  (id: number): ExtensionServerMessage => ({ type: 'tab_info', id, scenarioId });

function ask(hub: ExtensionHub, scenarioId = 's1') {
  return hub.request(scenarioId, 'tab_info', tabInfo(scenarioId), ExtensionTabInfoResultSchema);
}

/** A promise that already has a handler, so a rejection that comes before the `expect` is not "unhandled". */
function settle<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => undefined);
  return promise;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ExtensionHub: links', () => {
  it('counts a socket from the moment it opens, and takes commands only after hello', () => {
    const { hub, situations } = makeHub();
    const link = new FakeLink('dev-1', 'Opera');
    hub.attach(link);
    expect(hub.connectedCount).toBe(1);
    expect(hub.usableCount).toBe(0);
    expect(hub.hasReady).toBe(false);
    expect(situations.of('browser.extension.connected')).toEqual([
      { deviceId: 'dev-1', label: 'Opera', connected: 1 },
    ]);
    hub.receive(link, hello());
    expect(hub.usableCount).toBe(1);
    expect(hub.hasReady).toBe(true);
    expect(hub.has('dev-1')).toBe(true);
  });

  it('a hello that says stopped keeps the extension ready but not usable, and remembers it across a reconnection', () => {
    const { hub } = makeHub();
    const first = connect(hub, new FakeLink('dev-1'), true);
    expect(hub.hasReady).toBe(true);
    expect(hub.usableCount).toBe(0);
    expect(hub.stateOf('dev-1')).toEqual({ connected: true, stopped: true });
    hub.detach(first, 'client_closed');
    expect(hub.stateOf('dev-1')).toEqual({ connected: false, stopped: true });
    // The extension that says it is not stopped (the Producer resumed) clears it.
    connect(hub, new FakeLink('dev-1'), false);
    expect(hub.stateOf('dev-1')).toEqual({ connected: true, stopped: false });
  });

  it('a device that connects again takes the place of its old socket', () => {
    const { hub, situations } = makeHub();
    const old = connect(hub, new FakeLink('dev-1'));
    const fresh = new FakeLink('dev-1');
    hub.attach(fresh);
    expect(old.closed).toEqual(['replaced']);
    expect(hub.connectedCount).toBe(1);
    expect(situations.of('browser.extension.disconnected')).toEqual([
      { deviceId: 'dev-1', reason: 'replaced', connected: 0 },
    ]);
    // The end of the old socket, which comes later, changes nothing.
    hub.detach(old, 'client_closed');
    expect(hub.has('dev-1')).toBe(true);
    expect(situations.of('browser.extension.disconnected')).toHaveLength(1);
  });

  it('records which device and how many are left when a socket ends', () => {
    const { hub, situations } = makeHub();
    const a = connect(hub, new FakeLink('dev-a'));
    connect(hub, new FakeLink('dev-b'));
    hub.detach(a, 'no_pong');
    expect(situations.of('browser.extension.disconnected')).toEqual([
      { deviceId: 'dev-a', reason: 'no_pong', connected: 1 },
    ]);
    expect(hub.connectedCount).toBe(1);
  });

  it('disconnect closes the socket of a device and says whether it was there', () => {
    const { hub } = makeHub();
    const link = connect(hub);
    expect(hub.disconnect('dev-1', 'revoked')).toBe(true);
    expect(link.closed).toEqual(['revoked']);
    expect(hub.disconnect('nobody', 'revoked')).toBe(false);
  });

  it('closeAll closes every socket as daemon_stop', () => {
    const { hub } = makeHub();
    const a = connect(hub, new FakeLink('dev-a'));
    const b = connect(hub, new FakeLink('dev-b'));
    hub.closeAll();
    expect(a.closed).toEqual(['daemon_stop']);
    expect(b.closed).toEqual(['daemon_stop']);
  });

  it('forgetDevice drops the memory of a stop', () => {
    const { hub } = makeHub();
    const link = connect(hub, new FakeLink('dev-1'), true);
    hub.detach(link, 'revoked');
    hub.forgetDevice('dev-1');
    expect(hub.stateOf('dev-1')).toEqual({ connected: false, stopped: false });
  });

  it('ignores a frame from a socket that was replaced', () => {
    const { hub } = makeHub();
    const old = connect(hub, new FakeLink('dev-1'));
    const fresh = new FakeLink('dev-1');
    hub.attach(fresh);
    hub.receive(old, hello());
    expect(hub.usableCount).toBe(0);
  });
});

describe('ExtensionHub: waitForReady', () => {
  it('is true at once when an extension is ready', async () => {
    const { hub } = makeHub();
    connect(hub);
    await expect(hub.waitForReady(1000)).resolves.toBe(true);
  });

  it('is false at once when it may not wait', async () => {
    const { hub } = makeHub();
    await expect(hub.waitForReady(0)).resolves.toBe(false);
    const aborted = AbortSignal.abort();
    await expect(hub.waitForReady(1000, aborted)).resolves.toBe(false);
  });

  it('resolves true when an extension says hello while it waits', async () => {
    const { hub } = makeHub();
    const waiting = hub.waitForReady(60_000);
    const link = new FakeLink();
    hub.attach(link);
    // A socket that has not said hello is not ready yet.
    await vi.advanceTimersByTimeAsync(10);
    hub.receive(link, hello());
    await expect(waiting).resolves.toBe(true);
  });

  it('resolves false when the time runs out', async () => {
    const { hub } = makeHub();
    const waiting = hub.waitForReady(5000);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(waiting).resolves.toBe(false);
  });

  it('resolves false when the signal aborts, and leaves no waiter behind', async () => {
    const { hub } = makeHub();
    const controller = new AbortController();
    const waiting = hub.waitForReady(60_000, controller.signal);
    controller.abort();
    await expect(waiting).resolves.toBe(false);
    // A later hello wakes nothing and throws nothing.
    connect(hub);
  });
});

describe('ExtensionHub: commands', () => {
  it('sends the command to the extension and resolves with its answer', async () => {
    const { hub } = makeHub();
    const link = connect(hub);
    const answer = ask(hub);
    expect(link.sent).toEqual([{ type: 'tab_info', id: link.lastId, scenarioId: 's1' }]);
    hub.receive(link, {
      type: 'result',
      id: link.lastId,
      result: { url: 'https://example.test/', title: 'Example' },
    });
    await expect(answer).resolves.toEqual({ url: 'https://example.test/', title: 'Example' });
  });

  it('gives every command its own id and matches each answer to its command', async () => {
    const { hub } = makeHub();
    const link = connect(hub);
    const first = ask(hub, 's1');
    const firstId = link.lastId;
    const second = ask(hub, 's2');
    const secondId = link.lastId;
    expect(secondId).not.toBe(firstId);
    hub.receive(link, { type: 'result', id: secondId, result: null });
    hub.receive(link, { type: 'result', id: firstId, result: { url: 'u', title: 't' } });
    await expect(first).resolves.toEqual({ url: 'u', title: 't' });
    await expect(second).resolves.toBeNull();
  });

  it('refuses at once with no extension connected, telling how to pair one', () => {
    const { hub } = makeHub();
    expect(() => ask(hub)).toThrow(AdapterUnavailable);
    expect(() => ask(hub)).toThrow(/pair/);
  });

  it('does not use a socket that has not said hello', () => {
    const { hub } = makeHub();
    hub.attach(new FakeLink());
    expect(() => ask(hub)).toThrow(AdapterUnavailable);
  });

  it('is ExtensionStopped when every ready extension is stopped', () => {
    const { hub } = makeHub();
    connect(hub, new FakeLink('dev-1'), true);
    expect(() => ask(hub)).toThrow(ExtensionStopped);
  });

  it('goes to a usable extension when another one is stopped', async () => {
    const { hub } = makeHub();
    connect(hub, new FakeLink('dev-a'), true);
    const live = connect(hub, new FakeLink('dev-b'));
    const answer = ask(hub);
    expect(live.sent).toHaveLength(1);
    hub.receive(live, { type: 'result', id: live.lastId, result: null });
    await expect(answer).resolves.toBeNull();
  });

  it('keeps a scenario on the extension it started with', async () => {
    const { hub } = makeHub();
    const a = connect(hub, new FakeLink('dev-a'));
    const first = ask(hub, 's1');
    hub.receive(a, { type: 'result', id: a.lastId, result: null });
    await first;
    const b = connect(hub, new FakeLink('dev-b'));
    const second = ask(hub, 's1');
    expect(a.sent).toHaveLength(2);
    expect(b.sent).toHaveLength(0);
    hub.receive(a, { type: 'result', id: a.lastId, result: null });
    await second;
  });

  it('is AdapterUnavailable when the socket cannot send', async () => {
    const { hub } = makeHub();
    const link = connect(hub);
    link.sendError = new Error('socket closed');
    await expect(ask(hub)).rejects.toBeInstanceOf(AdapterUnavailable);
  });

  it('fails what waits on a socket when it ends, and tells the scenarios they lost the tab', async () => {
    const { hub } = makeHub();
    const link = connect(hub);
    const lost: string[] = [];
    hub.onTabLost((scenarioId) => lost.push(scenarioId));
    const answer = settle(ask(hub, 's1'));
    hub.detach(link, 'client_closed');
    await expect(answer).rejects.toBeInstanceOf(AdapterUnavailable);
    expect(lost).toEqual(['s1']);
  });

  it('a tab-lost listener that is removed hears nothing more, and one that throws does not break the others', () => {
    const { hub } = makeHub();
    const link = connect(hub);
    const heard: string[] = [];
    const off = hub.onTabLost((scenarioId) => heard.push(`a:${scenarioId}`));
    hub.onTabLost(() => {
      throw new Error('listener bug');
    });
    hub.onTabLost((scenarioId) => heard.push(`c:${scenarioId}`));
    hub.receive(link, { type: 'tab_closed', scenarioId: 's1' });
    off();
    hub.receive(link, { type: 'tab_closed', scenarioId: 's2' });
    expect(heard).toEqual(['a:s1', 'c:s1', 'c:s2']);
  });

  it('ignores an answer that nobody waits for, or that came from another link', async () => {
    const { hub, situations } = makeHub();
    const a = connect(hub, new FakeLink('dev-a'));
    const b = connect(hub, new FakeLink('dev-b'));
    const answer = ask(hub);
    // The first extension that is ready takes the command.
    const id = a.lastId;
    expect(b.sent).toHaveLength(0);
    hub.receive(b, { type: 'result', id, result: null });
    hub.receive(a, { type: 'result', id: id + 1000, result: null });
    expect(situations.of('browser.extension.degraded')).toEqual([]);
    hub.receive(a, { type: 'result', id, result: null });
    await expect(answer).resolves.toBeNull();
  });
});

describe('ExtensionHub: what the extension answers is checked', () => {
  it('an answer that does not fit the schema is AdapterUnavailable and an invalid_response event', async () => {
    const { hub, situations } = makeHub();
    const link = connect(hub);
    const answer = settle(ask(hub, 's1'));
    hub.receive(link, { type: 'result', id: link.lastId, result: { url: 42, title: [] } });
    await expect(answer).rejects.toBeInstanceOf(AdapterUnavailable);
    expect(situations.of('browser.extension.degraded')).toEqual([
      { deviceId: 'dev-1', reason: 'invalid_response', scenarioId: 's1', command: 'tab_info' },
    ]);
  });

  it('an answer with an extra field does not fit either (strict schemas)', async () => {
    const { hub } = makeHub();
    const link = connect(hub);
    const answer = settle(ask(hub));
    hub.receive(link, {
      type: 'result',
      id: link.lastId,
      result: { url: 'u', title: 't', cookies: 'secret' },
    });
    await expect(answer).rejects.toBeInstanceOf(AdapterUnavailable);
  });

  it('the event of a degraded link carries the scenario as a correlation only when this device holds it', async () => {
    const { hub, situations } = makeHub();
    const link = connect(hub);
    const answer = settle(ask(hub, 's1'));
    hub.receive(link, { type: 'result', id: link.lastId, result: 'not an object' });
    await answer.catch(() => undefined);
    hub.receive(link, { type: 'tab_closed', scenarioId: 'made-up' });
    const [known, unknown] = situations.recorded.filter(
      (item) => item.type === 'browser.extension.degraded',
    );
    expect(known?.correlation).toEqual({ scenarioId: 's1' });
    expect(unknown?.correlation).toEqual({});
  });

  it('puts the pieces of a big answer together and checks the whole', async () => {
    const { hub } = makeHub();
    const link = connect(hub);
    const answer = ask(hub);
    const id = link.lastId;
    const text = JSON.stringify({ url: 'https://example.test/', title: 'A title' });
    const middle = Math.floor(text.length / 2);
    hub.receive(link, { type: 'part', id, index: 0, count: 2, data: text.slice(0, middle) });
    hub.receive(link, { type: 'part', id, index: 1, count: 2, data: text.slice(middle) });
    await expect(answer).resolves.toEqual({ url: 'https://example.test/', title: 'A title' });
  });

  it('fails the command when a piece is missing (a gap in the order)', async () => {
    const { hub, situations } = makeHub();
    const link = connect(hub);
    const answer = settle(ask(hub));
    hub.receive(link, { type: 'part', id: link.lastId, index: 1, count: 2, data: '{}' });
    await expect(answer).rejects.toBeInstanceOf(AdapterUnavailable);
    expect(situations.of('browser.extension.degraded')).toHaveLength(1);
  });

  it('fails the command when the pieces change their count', async () => {
    const { hub } = makeHub();
    const link = connect(hub);
    const answer = settle(ask(hub));
    const id = link.lastId;
    hub.receive(link, { type: 'part', id, index: 0, count: 2, data: '{' });
    hub.receive(link, { type: 'part', id, index: 1, count: 3, data: '}' });
    await expect(answer).rejects.toBeInstanceOf(AdapterUnavailable);
  });

  it('fails the command when the pieces pass max_result', async () => {
    const { hub, situations } = makeHub({ max_result: 10 });
    const link = connect(hub);
    const answer = settle(ask(hub));
    const id = link.lastId;
    hub.receive(link, { type: 'part', id, index: 0, count: 2, data: 'x'.repeat(6) });
    hub.receive(link, { type: 'part', id, index: 1, count: 2, data: 'x'.repeat(6) });
    await expect(answer).rejects.toBeInstanceOf(AdapterUnavailable);
    expect(situations.of('browser.extension.degraded')).toEqual([
      { deviceId: 'dev-1', reason: 'invalid_response', scenarioId: 's1', command: 'tab_info' },
    ]);
  });

  it('pieces that are not JSON together are an invalid response', async () => {
    const { hub } = makeHub();
    const link = connect(hub);
    const answer = settle(ask(hub));
    const id = link.lastId;
    hub.receive(link, { type: 'part', id, index: 0, count: 2, data: '{"url":' });
    hub.receive(link, { type: 'part', id, index: 1, count: 2, data: 'oops' });
    await expect(answer).rejects.toBeInstanceOf(AdapterUnavailable);
  });
});

describe('ExtensionHub: failures of the extension', () => {
  async function fail(code: Parameters<ExtensionHub['receive']>[1] & { type: 'failure' }) {
    const { hub, situations } = makeHub();
    const link = connect(hub);
    const lost: string[] = [];
    hub.onTabLost((scenarioId) => lost.push(scenarioId));
    const answer = settle(ask(hub, 's1'));
    hub.receive(link, { ...code, id: link.lastId });
    const error = await answer.then(
      () => undefined,
      (caught: unknown) => caught,
    );
    return { error, situations, lost };
  }

  it('no_tab is NotFound', async () => {
    const { error } = await fail({ type: 'failure', id: 1, code: 'no_tab', message: '' });
    expect(error).toBeInstanceOf(NotFound);
  });

  it('stopped is ExtensionStopped', async () => {
    const { error } = await fail({ type: 'failure', id: 1, code: 'stopped', message: '' });
    expect(error).toBeInstanceOf(ExtensionStopped);
    expect(error).toBeInstanceOf(PermissionDenied);
  });

  it('denied is PermissionDenied with the text cleaned of control characters', async () => {
    const { error } = await fail({
      type: 'failure',
      id: 1,
      code: 'denied',
      message: 'not\u0000 yours\n\u001b[31mred',
    });
    expect(error).toBeInstanceOf(PermissionDenied);
    expect(error).not.toBeInstanceOf(ExtensionStopped);
    expect(hasControl((error as Error).message)).toBe(false);
  });

  it('cdp_error is ExtensionCommandError with the cleaned detail, cut', async () => {
    const { error } = await fail({
      type: 'failure',
      id: 1,
      code: 'cdp_error',
      message: `Cannot find\u0007 node ${'x'.repeat(400)}`,
    });
    expect(error).toBeInstanceOf(ExtensionCommandError);
    const detail = (error as ExtensionCommandError).detail;
    expect(detail).toContain('Cannot find  node');
    expect(detail.length).toBeLessThanOrEqual(200);
    expect(hasControl(detail)).toBe(false);
  });

  it('detached is AdapterUnavailable, a debugger_detached event, and the scenario loses its tab', async () => {
    const { error, situations, lost } = await fail({
      type: 'failure',
      id: 1,
      code: 'detached',
      message: 'canceled_by_user',
    });
    expect(error).toBeInstanceOf(AdapterUnavailable);
    expect(situations.of('browser.extension.degraded')).toEqual([
      { deviceId: 'dev-1', reason: 'debugger_detached', scenarioId: 's1', command: 'tab_info' },
    ]);
    expect(lost).toEqual(['s1']);
  });

  it('tab_lost is AdapterUnavailable, a tab_lost event, and the scenario loses its tab', async () => {
    const { error, situations, lost } = await fail({
      type: 'failure',
      id: 1,
      code: 'tab_lost',
      message: '',
    });
    expect(error).toBeInstanceOf(AdapterUnavailable);
    expect(situations.of('browser.extension.degraded')).toEqual([
      { deviceId: 'dev-1', reason: 'tab_lost', scenarioId: 's1', command: 'tab_info' },
    ]);
    expect(lost).toEqual(['s1']);
  });
});

describe('ExtensionHub: timeout', () => {
  it('is Transient after command_timeout, with a command_timeout event, and a late answer is ignored', async () => {
    const { hub, situations } = makeHub({ command_timeout: 2000 });
    const link = connect(hub);
    const answer = settle(ask(hub, 's1'));
    const id = link.lastId;
    await vi.advanceTimersByTimeAsync(1999);
    expect(situations.of('browser.extension.degraded')).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await expect(answer).rejects.toBeInstanceOf(Transient);
    expect(situations.of('browser.extension.degraded')).toEqual([
      { deviceId: 'dev-1', reason: 'command_timeout', scenarioId: 's1', command: 'tab_info' },
    ]);
    hub.receive(link, { type: 'result', id, result: null });
    expect(situations.of('browser.extension.degraded')).toHaveLength(1);
  });

  it('an answer in time cancels the timer', async () => {
    const { hub, situations } = makeHub({ command_timeout: 2000 });
    const link = connect(hub);
    const answer = ask(hub);
    hub.receive(link, { type: 'result', id: link.lastId, result: null });
    await answer;
    await vi.advanceTimersByTimeAsync(5000);
    expect(situations.of('browser.extension.degraded')).toEqual([]);
  });
});

describe('ExtensionHub: Parar', () => {
  it('fails the writes in progress with ExtensionStopped and records how many', async () => {
    const { hub, situations } = makeHub();
    const link = connect(hub);
    const first = settle(ask(hub, 's1'));
    const second = settle(ask(hub, 's2'));
    hub.receive(link, { type: 'stop', source: 'button' });
    await expect(first).rejects.toBeInstanceOf(ExtensionStopped);
    await expect(second).rejects.toBeInstanceOf(ExtensionStopped);
    expect(situations.of('browser.extension.stopped')).toEqual([
      { deviceId: 'dev-1', source: 'button', aborted: 2 },
    ]);
  });

  it('the shortcut is told apart from the button', () => {
    const { hub, situations } = makeHub();
    const link = connect(hub);
    hub.receive(link, { type: 'stop', source: 'shortcut' });
    expect(situations.of('browser.extension.stopped')).toEqual([
      { deviceId: 'dev-1', source: 'shortcut', aborted: 0 },
    ]);
  });

  it('after it, the extension takes no command, and is not usable', () => {
    const { hub } = makeHub();
    const link = connect(hub);
    hub.receive(link, { type: 'stop', source: 'button' });
    expect(hub.usableCount).toBe(0);
    expect(hub.hasReady).toBe(true);
    expect(() => ask(hub)).toThrow(ExtensionStopped);
    expect(link.sent).toHaveLength(0);
  });

  it('a scenario that held the tab is stopped too, not sent to another extension', () => {
    const { hub } = makeHub();
    const a = connect(hub, new FakeLink('dev-a'));
    void settle(ask(hub, 's1'));
    connect(hub, new FakeLink('dev-b'));
    hub.receive(a, { type: 'stop', source: 'button' });
    expect(() => ask(hub, 's1')).toThrow(ExtensionStopped);
  });

  it('is remembered when the extension reconnects (its hello says stopped)', () => {
    const { hub } = makeHub();
    const link = connect(hub);
    hub.receive(link, { type: 'stop', source: 'button' });
    hub.detach(link, 'client_closed');
    // The socket opens before its hello: the memory already holds it back.
    const again = new FakeLink('dev-1');
    hub.attach(again);
    expect(hub.stateOf('dev-1').stopped).toBe(true);
    hub.receive(again, hello(true));
    expect(() => ask(hub)).toThrow(ExtensionStopped);
  });

  it('resume gives the tabs back and wakes whoever waited', async () => {
    const { hub } = makeHub();
    const link = connect(hub);
    hub.receive(link, { type: 'stop', source: 'button' });
    hub.receive(link, { type: 'resume' });
    expect(hub.usableCount).toBe(1);
    const answer = ask(hub);
    hub.receive(link, { type: 'result', id: link.lastId, result: null });
    await expect(answer).resolves.toBeNull();
  });

  it('the events of the page are dropped while stopped', () => {
    const { hub } = makeHub();
    const link = connect(hub);
    const heard: string[] = [];
    hub.onEvent((scenarioId, method) => heard.push(`${scenarioId}:${method}`));
    hub.receive(link, {
      type: 'event',
      scenarioId: 's1',
      method: 'Fetch.requestPaused',
      params: {},
    });
    hub.receive(link, { type: 'stop', source: 'button' });
    hub.receive(link, {
      type: 'event',
      scenarioId: 's1',
      method: 'Fetch.requestPaused',
      params: {},
    });
    expect(heard).toEqual(['s1:Fetch.requestPaused']);
  });
});

describe('ExtensionHub: what the mirror needs (P17b)', () => {
  it('onStop hears the scenarios the stopped extension held, and a listener that throws breaks nothing', () => {
    const { hub, situations } = makeHub();
    const link = connect(hub);
    void settle(ask(hub, 's1'));
    void settle(ask(hub, 's2'));
    const heard: (readonly string[])[] = [];
    hub.onStop(() => {
      throw new Error('listener bug');
    });
    hub.onStop((scenarioIds) => heard.push(scenarioIds));
    hub.receive(link, { type: 'stop', source: 'button' });
    expect(heard).toEqual([['s1', 's2']]);
    expect(situations.of('browser.extension.stopped')).toHaveLength(1);
  });

  it('onStop gives back a way to stop listening', () => {
    const { hub } = makeHub();
    const link = connect(hub);
    void settle(ask(hub, 's1'));
    const heard: string[] = [];
    const forget = hub.onStop((scenarioIds) => heard.push(...scenarioIds));
    forget();
    hub.receive(link, { type: 'stop', source: 'button' });
    expect(heard).toEqual([]);
  });

  it('reportDegraded says it with the scenario and the command, for a scenario a device holds', () => {
    const { hub, situations } = makeHub();
    connect(hub);
    void settle(ask(hub, 's1'));
    hub.reportDegraded('s1', 'frame_too_big', 'screencast');
    hub.reportDegraded('s1', 'invalid_response');
    expect(situations.of('browser.extension.degraded')).toEqual([
      { deviceId: 'dev-1', reason: 'frame_too_big', scenarioId: 's1', command: 'screencast' },
      { deviceId: 'dev-1', reason: 'invalid_response', scenarioId: 's1' },
    ]);
  });

  it('reportDegraded says nothing for a scenario no extension holds', () => {
    const { hub, situations } = makeHub();
    connect(hub);
    hub.reportDegraded('nobody', 'frame_too_big', 'screencast');
    expect(situations.of('browser.extension.degraded')).toEqual([]);
  });
});

describe('ExtensionHub: events of the page', () => {
  it('hands a CDP event to the session with the device that sent it', () => {
    const { hub } = makeHub();
    const link = connect(hub);
    const heard: unknown[][] = [];
    hub.onEvent((...args) => heard.push(args));
    hub.receive(link, {
      type: 'event',
      scenarioId: 's1',
      method: 'Fetch.requestPaused',
      params: { requestId: 'r1' },
    });
    expect(heard).toEqual([['s1', 'Fetch.requestPaused', { requestId: 'r1' }, 'dev-1']]);
  });

  it('a handler that throws does not break the link', () => {
    const { hub } = makeHub();
    const link = connect(hub);
    hub.onEvent(() => {
      throw new Error('handler bug');
    });
    expect(() => {
      hub.receive(link, {
        type: 'event',
        scenarioId: 's1',
        method: 'Fetch.requestPaused',
        params: {},
      });
    }).not.toThrow();
  });

  it('a socket that has not said hello gets no event through', () => {
    const { hub } = makeHub();
    const link = new FakeLink();
    hub.attach(link);
    const heard: string[] = [];
    hub.onEvent((scenarioId) => heard.push(scenarioId));
    hub.receive(link, {
      type: 'event',
      scenarioId: 's1',
      method: 'Fetch.requestPaused',
      params: {},
    });
    expect(heard).toEqual([]);
  });
});

describe('ExtensionHub: the tab goes away', () => {
  it('detached is a debugger_detached event and the scenario loses its tab', () => {
    const { hub, situations } = makeHub();
    const link = connect(hub);
    const lost: string[] = [];
    hub.onTabLost((scenarioId) => lost.push(scenarioId));
    void settle(ask(hub, 's1'));
    hub.receive(link, { type: 'detached', scenarioId: 's1', reason: 'canceled_by_user' });
    expect(lost).toEqual(['s1']);
    expect(situations.of('browser.extension.degraded')).toEqual([
      { deviceId: 'dev-1', reason: 'debugger_detached', scenarioId: 's1' },
    ]);
  });

  it('tab_closed is a tab_lost event and the scenario loses its tab', () => {
    const { hub, situations } = makeHub();
    const link = connect(hub);
    const lost: string[] = [];
    hub.onTabLost((scenarioId) => lost.push(scenarioId));
    hub.receive(link, { type: 'tab_closed', scenarioId: 's9' });
    expect(lost).toEqual(['s9']);
    expect(situations.of('browser.extension.degraded')).toEqual([
      { deviceId: 'dev-1', reason: 'tab_lost', scenarioId: 's9' },
    ]);
  });

  it('a socket that ends makes every scenario it held lose its tab, and only those', () => {
    const { hub } = makeHub();
    const a = connect(hub, new FakeLink('dev-a'));
    void settle(ask(hub, 's1'));
    const lost: string[] = [];
    hub.onTabLost((scenarioId) => lost.push(scenarioId));
    const b = connect(hub, new FakeLink('dev-b'));
    hub.detach(b, 'client_closed');
    expect(lost).toEqual([]);
    hub.detach(a, 'client_closed');
    expect(lost).toEqual(['s1']);
  });

  it('forgetScenario lets the scenario pick an extension again', async () => {
    const { hub } = makeHub();
    const a = connect(hub, new FakeLink('dev-a'));
    void settle(ask(hub, 's1'));
    hub.receive(a, { type: 'result', id: a.lastId, result: null });
    hub.forgetScenario('s1');
    hub.receive(a, { type: 'stop', source: 'button' });
    const b = connect(hub, new FakeLink('dev-b'));
    const answer = ask(hub, 's1');
    expect(b.sent).toHaveLength(1);
    hub.receive(b, { type: 'result', id: b.lastId, result: null });
    await expect(answer).resolves.toBeNull();
  });
});

describe('ExtensionHub: the Producer touches the tab', () => {
  function withControl(overrides: { touch_hold?: number } = {}) {
    const made = makeHub(overrides);
    const control = new BrowserControl({ now: () => Date.now() });
    made.hub.bindControl(control);
    const link = connect(made.hub);
    return { ...made, control, link };
  }

  it('takes the control of the page for touch_hold and gives it back', async () => {
    const { hub, control, link } = withControl({ touch_hold: 5000 });
    hub.receive(link, { type: 'touch', scenarioId: 's1' });
    expect(control.holder('s1')).toBe('producer');
    await vi.advanceTimersByTimeAsync(4999);
    expect(control.holder('s1')).toBe('producer');
    await vi.advanceTimersByTimeAsync(1);
    expect(control.holder('s1')).toBe('agent');
  });

  it('a new touch pushes the end of the hold back', async () => {
    const { hub, control, link } = withControl({ touch_hold: 5000 });
    hub.receive(link, { type: 'touch', scenarioId: 's1' });
    await vi.advanceTimersByTimeAsync(4000);
    hub.receive(link, { type: 'touch', scenarioId: 's1' });
    await vi.advanceTimersByTimeAsync(4000);
    expect(control.holder('s1')).toBe('producer');
    await vi.advanceTimersByTimeAsync(1000);
    expect(control.holder('s1')).toBe('agent');
  });

  it('does nothing with touch_hold 0 (never holds)', () => {
    const { hub, control, link } = withControl({ touch_hold: 0 });
    hub.receive(link, { type: 'touch', scenarioId: 's1' });
    expect(control.holder('s1')).toBe('agent');
  });

  it('does nothing without a control bound', () => {
    const { hub } = makeHub();
    const link = connect(hub);
    expect(() => {
      hub.receive(link, { type: 'touch', scenarioId: 's1' });
    }).not.toThrow();
  });

  it('does not cut a write of the agent that is running: the touch is let go', async () => {
    const { hub, control, link } = withControl({ touch_hold: 5000 });
    control.beginAgent('s1');
    hub.receive(link, { type: 'touch', scenarioId: 's1' });
    expect(control.holder('s1')).toBe('agent');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(control.holder('s1')).toBe('agent');
  });

  it('a Producer who took the control on the screen keeps it (the hub gives back only its own hold)', async () => {
    const { hub, control, link } = withControl({ touch_hold: 5000 });
    control.take('s1');
    hub.receive(link, { type: 'touch', scenarioId: 's1' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(control.holder('s1')).toBe('producer');
  });

  it('closeAll and forgetScenario cancel the hold', async () => {
    const { hub, control, link } = withControl({ touch_hold: 5000 });
    hub.receive(link, { type: 'touch', scenarioId: 's1' });
    hub.forgetScenario('s1');
    await vi.advanceTimersByTimeAsync(10_000);
    // The hold was dropped without giving the page back: the scenario ended, not the touch.
    expect(control.holder('s1')).toBe('producer');
    hub.receive(link, { type: 'touch', scenarioId: 's2' });
    hub.closeAll();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(control.holder('s2')).toBe('producer');
  });
});
