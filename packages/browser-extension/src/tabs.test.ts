// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { FakeChrome, flush } from './fakes.test-support.js';
import type { ClientFrame } from './frames.js';
import { Settings } from './settings.js';
import { ALLOWED_METHODS, CommandFailure, MAX_FRAME_CHARS, TabManager, failureOf } from './tabs.js';

function setup() {
  const chrome = new FakeChrome();
  const settings = new Settings(chrome.api.storage.local);
  const emitted: ClientFrame[] = [];
  const tabs = new TabManager(chrome.api, settings, (frame) => {
    emitted.push(frame);
  });
  return { chrome, settings, emitted, tabs };
}

async function failureOfCall(call: Promise<unknown>): Promise<CommandFailure> {
  try {
    await call;
  } catch (error) {
    if (error instanceof CommandFailure) return error;
    throw error;
  }
  throw new Error('The call did not fail');
}

describe('TabManager.ensure', () => {
  it('makes a background tab in a group named after the scenario and attaches the debugger', async () => {
    const { chrome, tabs, settings } = setup();
    const info = await tabs.ensure('scn-1', 'group', false);

    expect(info).toEqual({ url: 'about:blank', title: '' });
    expect(chrome.tabs.size).toBe(1);
    const tabId = [...chrome.tabs.keys()][0] ?? -1;
    expect(chrome.attached.has(tabId)).toBe(true);
    expect(chrome.calls[0]?.method).toBe('attach:1.3');
    const group = [...chrome.groups.values()][0];
    expect(group?.title).toBe('OTheater scn-1');
    expect(group?.color).toBe('blue');
    expect(chrome.methods()).toContain('Emulation.setFocusEmulationEnabled');
    expect(chrome.methods()).not.toContain('Fetch.enable');
    expect(await settings.tabs()).toEqual({ 'scn-1': { tabId, owned: true, guard: false } });
  });

  it('turns the guard on with Fetch.enable for every request, and off again when asked', async () => {
    const { chrome, tabs } = setup();
    await tabs.ensure('s', 'group', true);
    const enable = chrome.calls.find((call) => call.method === 'Fetch.enable');
    expect(enable?.params).toEqual({ patterns: [{ urlPattern: '*' }] });

    await tabs.ensure('s', 'group', false);
    expect(chrome.methods()).toContain('Fetch.disable');
  });

  it('reuses the tab of the scenario, and makes a new one if the Producer closed it', async () => {
    const { chrome, tabs } = setup();
    await tabs.ensure('s', 'group', false);
    await tabs.ensure('s', 'group', false);
    expect(chrome.tabs.size).toBe(1);

    const [first] = [...chrome.tabs.keys()];
    chrome.tabs.delete(first ?? -1);
    await tabs.ensure('s', 'group', false);
    expect(chrome.tabs.size).toBe(1);
    expect([...chrome.tabs.keys()][0]).not.toBe(first);
  });

  it('still works in a browser without tab groups', async () => {
    const { chrome, tabs } = setup();
    chrome.noGroups = true;
    await expect(tabs.ensure('s', 'group', false)).resolves.toEqual({
      url: 'about:blank',
      title: '',
    });
    expect(chrome.groups.size).toBe(0);
  });

  it('keeps the title of the group to safe characters', async () => {
    const { chrome, tabs } = setup();
    await tabs.ensure('a b/c<script>', 'group', false);
    expect([...chrome.groups.values()][0]?.title).toBe('OTheater abcscript');
  });

  it('in any mode takes a tab the Producer shared, and makes one when none is', async () => {
    const { chrome, tabs } = setup();
    await tabs.ensure('none', 'any', false);
    expect(chrome.tabs.size).toBe(1);

    const shared = chrome.addTab('https://example.test/work', 'Work');
    chrome.activeTabId = shared;
    expect(await tabs.toggleShare()).toBe(true);
    const info = await tabs.ensure('shared', 'any', false);
    expect(info).toEqual({ url: 'https://example.test/work', title: 'Work' });
    expect(chrome.attached.has(shared)).toBe(true);
    // A tab goes to one scenario only.
    await tabs.ensure('another', 'any', false);
    expect(chrome.tabs.size).toBe(3);
  });

  it('in group mode never takes a tab the Producer shared', async () => {
    const { chrome, tabs } = setup();
    const shared = chrome.addTab();
    chrome.activeTabId = shared;
    await tabs.toggleShare();
    await tabs.ensure('s', 'group', false);
    expect(chrome.attached.has(shared)).toBe(false);
    expect(chrome.tabs.size).toBe(2);
  });

  it('refuses when another debugger holds the tab (DevTools open)', async () => {
    const { chrome, tabs } = setup();
    chrome.attachError = 'Another debugger is already attached to the tab with id: 100.';
    const failure = await failureOfCall(tabs.ensure('s', 'group', false));
    expect(failure.code).toBe('denied');
  });

  it('takes the debugger it already had when a sleeping worker woke up', async () => {
    const { chrome, tabs } = setup();
    const shared = chrome.addTab();
    chrome.activeTabId = shared;
    await tabs.toggleShare();
    chrome.attached.add(shared);
    chrome.attachError = 'Another debugger is already attached to the tab with id: 1.';
    await expect(tabs.ensure('s', 'any', false)).resolves.toBeDefined();
  });
});

describe('TabManager.cdp', () => {
  it('passes an allowed method and its params to the tab of the scenario', async () => {
    const { chrome, tabs } = setup();
    await tabs.ensure('s', 'group', false);
    chrome.responses.set('Runtime.evaluate', { result: { value: 7 } });
    const answer = await tabs.cdp('s', 'Runtime.evaluate', { expression: '3+4' });
    expect(answer).toEqual({ result: { value: 7 } });
    const call = chrome.calls.at(-1);
    expect(call).toMatchObject({ method: 'Runtime.evaluate', params: { expression: '3+4' } });
  });

  it('refuses a method that is not on the list, before it reaches the browser', async () => {
    const { chrome, tabs } = setup();
    await tabs.ensure('s', 'group', false);
    const before = chrome.calls.length;
    for (const method of [
      'Browser.close',
      'Target.createTarget',
      'Page.printToPDF',
      'Network.getAllCookies',
      'Storage.getCookies',
      'Page.setDownloadBehavior',
      'Debugger.enable',
    ]) {
      expect((await failureOfCall(tabs.cdp('s', method, {}))).code, method).toBe('denied');
    }
    expect(chrome.calls).toHaveLength(before);
  });

  it('lists only the methods the six commands, the mirror and the overlay need', () => {
    expect([...ALLOWED_METHODS].sort()).toEqual([
      'Accessibility.enable',
      'Accessibility.getFullAXTree',
      'DOM.describeNode',
      'DOM.enable',
      'DOM.getBoxModel',
      'DOM.getNodeForLocation',
      'DOM.resolveNode',
      'DOM.scrollIntoViewIfNeeded',
      'Fetch.continueRequest',
      'Fetch.failRequest',
      'Input.dispatchKeyEvent',
      'Input.dispatchMouseEvent',
      'Input.insertText',
      'Page.captureScreenshot',
      'Page.navigate',
      'Page.screencastFrameAck',
      'Page.startScreencast',
      'Page.stopScreencast',
      'Runtime.callFunctionOn',
      'Runtime.evaluate',
      'Runtime.releaseObjectGroup',
    ]);
  });

  it('navigates to http and https only', async () => {
    const { chrome, tabs } = setup();
    await tabs.ensure('s', 'group', false);
    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'chrome://settings',
      'data:text/html,<b>x</b>',
      'about:blank',
      'not a url',
      undefined,
      42,
    ]) {
      const failure = await failureOfCall(tabs.cdp('s', 'Page.navigate', { url }));
      expect(failure.code, String(url)).toBe('denied');
    }
    await tabs.cdp('s', 'Page.navigate', { url: 'http://127.0.0.1:3000/' });
    await tabs.cdp('s', 'Page.navigate', { url: 'https://example.test/' });
    expect(chrome.calls.filter((call) => call.method === 'Page.navigate')).toHaveLength(2);
  });

  it('fails with no_tab when the scenario has no tab', async () => {
    const { tabs } = setup();
    expect(
      (await failureOfCall(tabs.cdp('nope', 'Page.navigate', { url: 'http://a.test/' }))).code,
    ).toBe('no_tab');
  });

  it('attaches again after the debugger left (Parar, a lost link)', async () => {
    const { chrome, tabs } = setup();
    await tabs.ensure('s', 'group', true);
    expect(await tabs.detachAll()).toBe(1);
    expect(chrome.attached.size).toBe(0);
    expect(await tabs.detachAll()).toBe(0);

    await tabs.cdp('s', 'Runtime.evaluate', { expression: '1' });
    expect(chrome.attached.size).toBe(1);
    // The guard comes back with it.
    expect(chrome.methods().filter((method) => method === 'Fetch.enable')).toHaveLength(2);
  });

  it('maps what the browser says to the code the daemon understands', async () => {
    const { chrome, tabs } = setup();
    await tabs.ensure('s', 'group', false);
    chrome.responses.set('Runtime.evaluate', () => {
      throw new Error('Cannot access a chrome:// URL');
    });
    expect((await failureOfCall(tabs.cdp('s', 'Runtime.evaluate', {}))).code).toBe('cdp_error');

    const tabId = [...chrome.tabs.keys()][0] ?? -1;
    // Not attached any more behind our back: the next send says so.
    chrome.attached.delete(tabId);
    chrome.responses.delete('Runtime.evaluate');
    expect((await failureOfCall(tabs.cdp('s', 'Runtime.evaluate', {}))).code).toBe('detached');
  });

  it('clips what a page-facing error says to the contract', async () => {
    const { chrome, tabs } = setup();
    await tabs.ensure('s', 'group', false);
    chrome.responses.set('Runtime.evaluate', () => {
      throw new Error('x'.repeat(2000));
    });
    const failure = await failureOfCall(tabs.cdp('s', 'Runtime.evaluate', {}));
    expect(failure.message.length).toBe(500);
  });
});

describe('failureOf', () => {
  it('reads the messages of the browser', () => {
    expect(failureOf(new Error('No tab with given id 5.')).code).toBe('tab_lost');
    expect(failureOf(new Error('The tab was closed.')).code).toBe('tab_lost');
    expect(failureOf(new Error('Debugger is not attached to the tab')).code).toBe('detached');
    expect(failureOf(new Error('Detached while handling command.')).code).toBe('detached');
    expect(failureOf(new Error('Something else')).code).toBe('cdp_error');
    expect(failureOf('plain text').code).toBe('cdp_error');
    const own = new CommandFailure('denied', 'no');
    expect(failureOf(own)).toBe(own);
  });
});

describe('TabManager.info and close', () => {
  it('tells where the tab is, or null when the scenario has none', async () => {
    const { chrome, tabs } = setup();
    expect(await tabs.info('s')).toBeNull();
    await tabs.ensure('s', 'group', false);
    const tabId = [...chrome.tabs.keys()][0] ?? -1;
    const tab = chrome.tabs.get(tabId);
    if (tab !== undefined) {
      tab.url = 'https://example.test/page';
      tab.title = 'Page';
    }
    expect(await tabs.info('s')).toEqual({ url: 'https://example.test/page', title: 'Page' });
  });

  it('clips the url and the title to what the contract takes', async () => {
    const { chrome, tabs } = setup();
    await tabs.ensure('s', 'group', false);
    const tab = [...chrome.tabs.values()][0];
    if (tab !== undefined) {
      tab.url = `https://example.test/${'a'.repeat(5000)}`;
      tab.title = 'T'.repeat(900);
    }
    const info = await tabs.info('s');
    expect(info?.url.length).toBe(4096);
    expect(info?.title.length).toBe(500);
  });

  it('fails with tab_lost and forgets the scenario when the tab is gone', async () => {
    const { chrome, tabs } = setup();
    await tabs.ensure('s', 'group', false);
    chrome.tabs.clear();
    expect((await failureOfCall(tabs.info('s'))).code).toBe('tab_lost');
    expect(tabs.count).toBe(0);
  });

  it('close detaches and closes a tab the extension made, without a tab_closed of its own', async () => {
    const { chrome, tabs, emitted } = setup();
    await tabs.ensure('s', 'group', false);
    expect(await tabs.close('s')).toEqual({ closed: true });
    expect(chrome.tabs.size).toBe(0);
    expect(chrome.attached.size).toBe(0);
    expect(tabs.count).toBe(0);
    await flush();
    expect(emitted).toEqual([]);
    expect(await tabs.close('s')).toEqual({ closed: false });
  });

  it('close only detaches from a tab the Producer shared', async () => {
    const { chrome, tabs } = setup();
    const shared = chrome.addTab();
    chrome.activeTabId = shared;
    await tabs.toggleShare();
    await tabs.ensure('s', 'any', false);
    expect(await tabs.close('s')).toEqual({ closed: false });
    expect(chrome.tabs.has(shared)).toBe(true);
    expect(chrome.attached.has(shared)).toBe(false);
  });
});

describe('what the page and the Producer do', () => {
  it('forwards the paused requests of the guard without their bodies', async () => {
    const { chrome, tabs, emitted } = setup();
    await tabs.ensure('s', 'group', true);
    const tabId = [...chrome.tabs.keys()][0] ?? -1;
    chrome.onDebuggerEvent.fire({ tabId }, 'Fetch.requestPaused', {
      requestId: 'r1',
      request: {
        url: 'http://a.test/',
        method: 'POST',
        postData: 'secret=1',
        postDataEntries: [{ bytes: 'AAAA' }],
      },
    });
    expect(emitted).toEqual([
      {
        type: 'event',
        scenarioId: 's',
        method: 'Fetch.requestPaused',
        params: { requestId: 'r1', request: { url: 'http://a.test/', method: 'POST' } },
      },
    ]);
  });

  it('forwards nothing else of the page, and nothing of a tab that is not a scenario', async () => {
    const { chrome, tabs, emitted } = setup();
    await tabs.ensure('s', 'group', true);
    const tabId = [...chrome.tabs.keys()][0] ?? -1;
    chrome.onDebuggerEvent.fire({ tabId }, 'Page.frameNavigated', { frame: { url: 'x' } });
    chrome.onDebuggerEvent.fire({ tabId }, 'Runtime.consoleAPICalled', { args: [] });
    chrome.onDebuggerEvent.fire({ tabId: 999 }, 'Fetch.requestPaused', { request: { url: 'u' } });
    chrome.onDebuggerEvent.fire({ tabId }, 'Fetch.requestPaused');
    expect(emitted).toEqual([]);
  });

  it('tells the daemon when the debugger was taken from the tab, but not for its own detach', async () => {
    const { chrome, tabs, emitted } = setup();
    await tabs.ensure('s', 'group', false);
    const tabId = [...chrome.tabs.keys()][0] ?? -1;
    chrome.detachFromOutside(tabId, 'canceled_by_user');
    expect(emitted).toEqual([{ type: 'detached', scenarioId: 's', reason: 'canceled_by_user' }]);

    emitted.length = 0;
    await tabs.cdp('s', 'Runtime.evaluate', { expression: '1' });
    await tabs.detachAll();
    chrome.onDebuggerDetach.fire({ tabId }, 'target_closed');
    expect(emitted).toEqual([]);
  });

  it('tells the daemon when the Producer closes the tab, and forgets it', async () => {
    const { chrome, tabs, emitted, settings } = setup();
    await tabs.ensure('s', 'group', false);
    const tabId = [...chrome.tabs.keys()][0] ?? -1;
    chrome.tabs.delete(tabId);
    chrome.onTabRemoved.fire(tabId);
    await flush();
    expect(emitted).toEqual([{ type: 'tab_closed', scenarioId: 's' }]);
    expect(tabs.count).toBe(0);
    expect(await settings.tabs()).toEqual({});
  });

  it('forgets a shared tab that was closed', async () => {
    const { chrome, tabs, settings } = setup();
    const shared = chrome.addTab();
    chrome.activeTabId = shared;
    await tabs.toggleShare();
    expect(await settings.shared()).toEqual([shared]);
    chrome.onTabRemoved.fire(shared);
    await flush();
    expect(await settings.shared()).toEqual([]);
  });

  it('tells the daemon when the Producer brings the tab of a scenario to the front', async () => {
    const { chrome, tabs, emitted } = setup();
    await tabs.ensure('s', 'group', false);
    const tabId = [...chrome.tabs.keys()][0] ?? -1;
    chrome.onTabActivated.fire({ tabId: tabId });
    chrome.onTabActivated.fire({ tabId: 12345 });
    expect(emitted).toEqual([{ type: 'touch', scenarioId: 's' }]);
  });
});

describe('the mirror of the tab (P17b)', () => {
  async function mirrored() {
    const base = setup();
    await base.tabs.ensure('s', 'group', false);
    const tabId = [...base.chrome.tabs.keys()][0] ?? -1;
    return { ...base, tabId };
  }

  it('lets the daemon start, acknowledge and stop the screencast', async () => {
    const { chrome, tabs, tabId } = await mirrored();
    await tabs.cdp('s', 'Page.startScreencast', { format: 'jpeg', quality: 60 });
    await tabs.cdp('s', 'Page.screencastFrameAck', { sessionId: 1 });
    await tabs.cdp('s', 'Page.stopScreencast', {});
    expect(chrome.methods(tabId)).toEqual(
      expect.arrayContaining([
        'Page.startScreencast',
        'Page.screencastFrameAck',
        'Page.stopScreencast',
      ]),
    );
  });

  it('forwards a frame with only the picture, its size and the session id', async () => {
    const { chrome, tabs, emitted, tabId } = await mirrored();
    expect(tabs.count).toBe(1);
    chrome.onDebuggerEvent.fire({ tabId }, 'Page.screencastFrame', {
      data: 'AAAA',
      sessionId: 7,
      metadata: { deviceWidth: 800, deviceHeight: 600, offsetTop: 5, pageScaleFactor: 1 },
      other: 'secret',
    });
    expect(emitted).toEqual([
      {
        type: 'event',
        scenarioId: 's',
        method: 'Page.screencastFrame',
        params: { data: 'AAAA', sessionId: 7, metadata: { deviceWidth: 800, deviceHeight: 600 } },
      },
    ]);
  });

  it('acknowledges by itself a frame that does not fit a message, and tells the daemon it dropped it', async () => {
    const { chrome, tabs, emitted, tabId } = await mirrored();
    expect(tabs.count).toBe(1);
    chrome.onDebuggerEvent.fire({ tabId }, 'Page.screencastFrame', {
      data: 'A'.repeat(MAX_FRAME_CHARS + 1),
      sessionId: 9,
      metadata: {},
    });
    await flush();
    expect(emitted).toEqual([
      { type: 'event', scenarioId: 's', method: 'OTheater.frameDropped', params: {} },
    ]);
    const ack = chrome.calls.find((call) => call.method === 'Page.screencastFrameAck');
    expect(ack?.params).toEqual({ sessionId: 9 });
  });

  it('drops a frame above the limit the daemon told, and takes the default again without it', async () => {
    const { chrome, tabs, emitted, tabId } = await mirrored();
    tabs.setMaxFrame(2000);
    chrome.onDebuggerEvent.fire({ tabId }, 'Page.screencastFrame', {
      data: 'A'.repeat(2001),
      sessionId: 3,
      metadata: {},
    });
    await flush();
    expect(emitted).toEqual([
      { type: 'event', scenarioId: 's', method: 'OTheater.frameDropped', params: {} },
    ]);
    emitted.length = 0;
    chrome.onDebuggerEvent.fire({ tabId }, 'Page.screencastFrame', {
      data: 'A'.repeat(2000),
      sessionId: 4,
      metadata: {},
    });
    await flush();
    expect(emitted.map((frame) => ('method' in frame ? frame.method : frame.type))).toEqual([
      'Page.screencastFrame',
    ]);
    tabs.setMaxFrame(undefined);
    emitted.length = 0;
    chrome.onDebuggerEvent.fire({ tabId }, 'Page.screencastFrame', {
      data: 'A'.repeat(3000),
      sessionId: 5,
      metadata: {},
    });
    await flush();
    expect(emitted.map((frame) => ('method' in frame ? frame.method : frame.type))).toEqual([
      'Page.screencastFrame',
    ]);
  });

  it('ignores a frame with no session id, or with data that is not a string', async () => {
    const { chrome, emitted, tabId } = await mirrored();
    chrome.onDebuggerEvent.fire({ tabId }, 'Page.screencastFrame', { data: 'AAAA' });
    chrome.onDebuggerEvent.fire({ tabId }, 'Page.screencastFrame', { data: 4, sessionId: 1 });
    await flush();
    expect(emitted.map((frame) => ('method' in frame ? frame.method : frame.type))).toEqual([
      'OTheater.frameDropped',
    ]);
  });
});

describe('indicate mode (P17b)', () => {
  async function ready() {
    const base = setup();
    await base.tabs.ensure('s', 'group', false);
    const tabId = [...base.chrome.tabs.keys()][0] ?? -1;
    base.chrome.activeTabId = tabId;
    return { ...base, tabId };
  }

  it('turns the inspect overlay on in the tab of the scenario, with no new permission', async () => {
    const { chrome, tabs, tabId } = await ready();
    expect(await tabs.activeScenario()).toEqual({ scenarioId: 's', indicating: false });
    expect(await tabs.toggleIndicate()).toBe(true);
    expect(chrome.methods(tabId)).toEqual(
      expect.arrayContaining(['DOM.enable', 'Overlay.enable', 'Overlay.setInspectMode']),
    );
    const call = chrome.calls.find((item) => item.method === 'Overlay.setInspectMode');
    expect((call?.params as { mode: string }).mode).toBe('searchForNode');
    expect(await tabs.activeScenario()).toEqual({ scenarioId: 's', indicating: true });
  });

  it('turns it off with a second toggle', async () => {
    const { chrome, tabs } = await ready();
    await tabs.toggleIndicate('s');
    expect(await tabs.toggleIndicate('s')).toBe(false);
    const modes = chrome.calls
      .filter((item) => item.method === 'Overlay.setInspectMode')
      .map((item) => (item.params as { mode: string }).mode);
    expect(modes).toEqual(['searchForNode', 'none']);
    expect(chrome.methods()).toContain('Overlay.disable');
  });

  it('says the node the Producer clicked, once, and turns the overlay off', async () => {
    const { chrome, tabs, emitted, tabId } = await ready();
    await tabs.toggleIndicate('s');
    chrome.onDebuggerEvent.fire({ tabId }, 'Overlay.inspectNodeRequested', { backendNodeId: 42 });
    chrome.onDebuggerEvent.fire({ tabId }, 'Overlay.inspectNodeRequested', { backendNodeId: 43 });
    await flush();
    expect(emitted).toEqual([
      { type: 'event', scenarioId: 's', method: 'OTheater.picked', params: { backendNodeId: 42 } },
    ]);
    expect((await tabs.activeScenario())?.indicating).toBe(false);
    expect(chrome.methods()).toContain('Overlay.disable');
  });

  it('ignores a click event that arrives when indicate mode is off, or that has no node id', async () => {
    const { chrome, tabs, emitted, tabId } = await ready();
    chrome.onDebuggerEvent.fire({ tabId }, 'Overlay.inspectNodeRequested', { backendNodeId: 1 });
    await tabs.toggleIndicate('s');
    chrome.onDebuggerEvent.fire({ tabId }, 'Overlay.inspectNodeRequested', { backendNodeId: 'x' });
    chrome.onDebuggerEvent.fire({ tabId }, 'Overlay.inspectNodeRequested');
    expect(emitted).toEqual([]);
  });

  it('forgets the overlay when the debugger leaves the tab', async () => {
    const { chrome, tabs, tabId } = await ready();
    await tabs.toggleIndicate('s');
    chrome.detachFromOutside(tabId);
    expect((await tabs.activeScenario())?.indicating).toBe(false);
  });

  it("has nothing to indicate in a tab that is not the agent's", async () => {
    const { chrome, tabs } = setup();
    chrome.activeTabId = chrome.addTab();
    expect(await tabs.activeScenario()).toBeUndefined();
    expect(await tabs.toggleIndicate()).toBeUndefined();
    expect(await tabs.toggleIndicate('nope')).toBeUndefined();
  });
});

describe('sharing the active tab', () => {
  it('shares it, and takes it back with a tab_closed for the scenario that held it', async () => {
    const { chrome, tabs, emitted } = setup();
    const shared = chrome.addTab();
    chrome.activeTabId = shared;
    expect(await tabs.activeShare()).toEqual({ tabId: shared, shared: false });
    expect(await tabs.toggleShare()).toBe(true);
    expect(await tabs.activeShare()).toEqual({ tabId: shared, shared: true });

    await tabs.ensure('s', 'any', false);
    expect(chrome.attached.has(shared)).toBe(true);

    expect(await tabs.toggleShare()).toBe(false);
    expect(chrome.attached.has(shared)).toBe(false);
    expect(tabs.count).toBe(0);
    expect(emitted).toEqual([{ type: 'tab_closed', scenarioId: 's' }]);
  });

  it('has nothing to share without an active tab', async () => {
    const { tabs } = setup();
    expect(await tabs.activeShare()).toBeUndefined();
    expect(await tabs.toggleShare()).toBeUndefined();
  });
});

describe('TabManager.restore', () => {
  it('takes again the tabs a sleeping worker had, the ones that still exist, without attaching', async () => {
    const { chrome, tabs, settings } = setup();
    const alive = chrome.addTab();
    await settings.saveTabs({
      alive: { tabId: alive, owned: true, guard: true },
      gone: { tabId: 999, owned: true, guard: false },
    });
    await tabs.restore();
    expect(tabs.count).toBe(1);
    expect(chrome.calls).toHaveLength(0);
    expect(await settings.tabs()).toEqual({ alive: { tabId: alive, owned: true, guard: true } });

    await tabs.cdp('alive', 'Runtime.evaluate', { expression: '1' });
    expect(chrome.attached.has(alive)).toBe(true);
    expect(chrome.methods()).toContain('Fetch.enable');
  });

  it('runs once', async () => {
    const { chrome, tabs, settings } = setup();
    await tabs.restore();
    const alive = chrome.addTab();
    await settings.saveTabs({ alive: { tabId: alive, owned: false, guard: false } });
    await tabs.restore();
    expect(tabs.count).toBe(0);
  });
});
