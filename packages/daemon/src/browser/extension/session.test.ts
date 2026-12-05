// SPDX-License-Identifier: MPL-2.0
import {
  AdapterUnavailable,
  InvalidInput,
  NotFound,
  PermissionDenied,
  Transient,
  type BrowserGuard,
  type BrowserScope,
} from '@otheater/core';
import type { ExtensionFailureCode, ExtensionServerMessage } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import { ExtensionStopped } from './errors.js';
import { FakeLink, connect, hasControl, makeHub } from './fakes.test-support.js';
import type { ExtensionHub } from './hub.js';
import { ExtensionBrowserSession, parseKey, renderTree } from './session.js';

type Answer =
  | { readonly result: unknown }
  | { readonly failure: ExtensionFailureCode; readonly message?: string }
  | undefined;
type Handler = (params: Record<string, unknown>) => Answer;

const ok = (result: unknown): Answer => ({ result });
const failed = (failure: ExtensionFailureCode, message = ''): Answer => ({ failure, message });

/**
 * An extension that answers by script: a handler per CDP method (or per command type), delivered
 * a macrotask later as a real extension would. A CDP method with no handler answers `{}`; a command
 * of another type with none stays unanswered.
 */
class ScriptedLink extends FakeLink {
  readonly handlers = new Map<string, Handler>();

  constructor(private readonly hub: ExtensionHub) {
    super('dev-1', 'Opera');
  }

  override send(message: ExtensionServerMessage): void {
    super.send(message);
    if (!('id' in message)) return;
    const key = message.type === 'cdp' ? message.method : message.type;
    const handler = this.handlers.get(key);
    const params = message.type === 'cdp' ? message.params : {};
    const answer =
      handler === undefined ? (message.type === 'cdp' ? ok({}) : undefined) : handler(params);
    if (answer === undefined) return;
    const id = message.id;
    setTimeout(() => {
      if ('result' in answer) this.hub.receive(this, { type: 'result', id, result: answer.result });
      else
        this.hub.receive(this, {
          type: 'failure',
          id,
          code: answer.failure,
          message: answer.message ?? '',
        });
    }, 0);
  }

  /** The names of what was sent, in order: the CDP method, or the type of any other command. */
  names(): string[] {
    return this.sent.map((message) => (message.type === 'cdp' ? message.method : message.type));
  }

  /** The params of every CDP command of one method, in order. */
  paramsOf(method: string): Record<string, unknown>[] {
    return this.sent.flatMap((message) =>
      message.type === 'cdp' && message.method === method ? [message.params] : [],
    );
  }
}

const PAGE = { url: 'https://example.test/page', title: 'Example page' };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString(
  'base64',
);
const tick = (ms = 10): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const axNode = (
  nodeId: string,
  role: string,
  name: string,
  extra: Record<string, unknown> = {},
): { nodeId: string; [key: string]: unknown } => ({
  nodeId,
  role: { type: 'role', value: role },
  name: { type: 'computedString', value: name },
  ...extra,
});

/** The page the read tests see: a heading, a button and a text field under the document. */
const AX_NODES = [
  axNode('1', 'RootWebArea', 'Example page', {
    childIds: ['2', '3', '4', '5'],
    backendDOMNodeId: 1,
  }),
  axNode('2', 'heading', 'Title', {
    parentId: '1',
    backendDOMNodeId: 10,
    properties: [{ name: 'level', value: { type: 'integer', value: 1 } }],
  }),
  axNode('3', 'button', 'Go', {
    parentId: '1',
    backendDOMNodeId: 11,
    properties: [{ name: 'disabled', value: { type: 'boolean', value: true } }],
  }),
  axNode('4', 'textbox', 'Name', {
    parentId: '1',
    backendDOMNodeId: 12,
    // The value of a field is never printed.
    properties: [{ name: 'value', value: { type: 'string', value: 'hunter2' } }],
  }),
  axNode('5', 'generic', '', { parentId: '1', childIds: ['6'] }),
  axNode('6', 'link', 'More', { parentId: '5', backendDOMNodeId: 13 }),
];

const allowAll: BrowserGuard = () => ({ allow: true });

function setup(options: { tabs?: 'group' | 'any'; guard?: BrowserGuard } = {}) {
  const made = makeHub();
  const link = new ScriptedLink(made.hub);
  connect(made.hub, link);
  let tabs: 'group' | 'any' = options.tabs ?? 'group';
  const warnings: unknown[] = [];
  const session = new ExtensionBrowserSession({
    hub: made.hub,
    browser: () => ({ tabs }),
    logger: {
      warn: (...args: unknown[]) => warnings.push(args),
      info: () => undefined,
    } as never,
  });
  link.handlers.set('ensure_tab', () => ok(PAGE));
  link.handlers.set('tab_info', () => ok(PAGE));
  link.handlers.set('close_tab', () => ok({ closed: true }));
  link.handlers.set('Runtime.evaluate', (params) =>
    ok({
      result: {
        type: 'string',
        value: String(params.expression).includes('readyState') ? 'complete' : 'Hello\nworld',
      },
    }),
  );
  link.handlers.set('Accessibility.getFullAXTree', () => ok({ nodes: AX_NODES }));
  link.handlers.set('DOM.getBoxModel', () =>
    ok({ model: { content: [10, 20, 110, 20, 110, 60, 10, 60] } }),
  );
  const scope = (guard: BrowserGuard = options.guard ?? allowAll): BrowserScope => ({
    scenarioId: 's1',
    profile: 'extension',
    guard,
  });
  return {
    ...made,
    link,
    session,
    scope,
    warnings,
    setTabs: (value: 'group' | 'any') => {
      tabs = value;
    },
  };
}

/** The tab asks to hold a request: the way the extension forwards `Fetch.requestPaused`. */
function paused(
  made: ReturnType<typeof setup>,
  url: string,
  resourceType = 'Document',
  scenarioId = 's1',
  requestId = 'r1',
): void {
  made.hub.receive(made.link, {
    type: 'event',
    scenarioId,
    method: 'Fetch.requestPaused',
    params: { requestId, request: { url }, resourceType },
  });
}

describe('ExtensionBrowserSession: open', () => {
  it('makes the tab, navigates, waits for the load and answers where the tab is', async () => {
    const { session, link, scope } = setup();
    await expect(session.open(scope(), 'https://example.test/page')).resolves.toEqual(PAGE);
    expect(link.names()).toEqual(['ensure_tab', 'Page.navigate', 'Runtime.evaluate', 'tab_info']);
    expect(link.sent[0]).toMatchObject({
      type: 'ensure_tab',
      scenarioId: 's1',
      tabs: 'group',
      guard: true,
    });
    expect(link.paramsOf('Page.navigate')).toEqual([{ url: 'https://example.test/page' }]);
  });

  it('reads browser.tabs at each ensure_tab: group by default, any when the Producer set it', async () => {
    const { session, link, scope, setTabs } = setup();
    await session.open(scope(), 'https://example.test/');
    setTabs('any');
    await session.open(scope(), 'https://example.test/');
    const ensures = link.sent.filter((message) => message.type === 'ensure_tab');
    expect(ensures.map((message) => message.tabs)).toEqual(['group', 'any']);
  });

  it('never opens file:, javascript: or anything but http and https, and never touches the extension for it', async () => {
    const { session, link, scope } = setup();
    await expect(session.open(scope(), 'file:///etc/passwd')).rejects.toBeInstanceOf(
      PermissionDenied,
    );
    await expect(session.open(scope(), 'javascript:alert(1)')).rejects.toBeInstanceOf(
      PermissionDenied,
    );
    await expect(session.open(scope(), 'chrome://settings')).rejects.toBeInstanceOf(
      PermissionDenied,
    );
    await expect(session.open(scope(), 'not a url')).rejects.toBeInstanceOf(InvalidInput);
    expect(link.sent).toEqual([]);
  });

  it('a page that does not load is Transient with the text cleaned', async () => {
    const { session, link, scope } = setup();
    link.handlers.set('Page.navigate', () => ok({ errorText: 'net::ERR_NAME_NOT_RESOLVED\u0007' }));
    const error = await session.open(scope(), 'https://nowhere.test/').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Transient);
    expect((error as Error).message).toContain('net::ERR_NAME_NOT_RESOLVED');
    expect(hasControl((error as Error).message)).toBe(false);
  });

  it("a page the guard refused is PermissionDenied with the guard's reason", async () => {
    const guard: BrowserGuard = (request) =>
      request.url.includes('evil')
        ? { allow: false, reason: 'domain is blocked' }
        : { allow: true };
    const made = setup({ guard });
    const { session, link, scope } = made;
    link.handlers.set('Page.navigate', () => {
      paused(made, 'https://evil.test/');
      return ok({ errorText: 'net::ERR_BLOCKED_BY_CLIENT' });
    });
    await expect(session.open(scope(), 'https://evil.test/')).rejects.toThrow('domain is blocked');
    await expect(session.open(scope(), 'https://evil.test/')).rejects.toBeInstanceOf(
      PermissionDenied,
    );
    expect(link.paramsOf('Fetch.failRequest')[0]).toEqual({
      requestId: 'r1',
      errorReason: 'BlockedByClient',
    });
  });

  it('the stopped extension refuses it with ExtensionStopped', async () => {
    const { session, link, scope, hub } = setup();
    hub.receive(link, { type: 'stop', source: 'button' });
    await expect(session.open(scope(), 'https://example.test/')).rejects.toBeInstanceOf(
      ExtensionStopped,
    );
    expect(link.sent).toEqual([]);
  });

  it('with no extension it is AdapterUnavailable', async () => {
    const { session, link, scope, hub } = setup();
    hub.detach(link, 'client_closed');
    await expect(session.open(scope(), 'https://example.test/')).rejects.toBeInstanceOf(
      AdapterUnavailable,
    );
  });

  it('an answer that does not fit the contract is AdapterUnavailable and a degraded event', async () => {
    const { session, link, scope, situations } = setup();
    link.handlers.set('ensure_tab', () => ok({ url: 1 }));
    await expect(session.open(scope(), 'https://example.test/')).rejects.toBeInstanceOf(
      AdapterUnavailable,
    );
    expect(situations.of('browser.extension.degraded')).toHaveLength(1);
  });

  it('waits for the page: loading, then complete', async () => {
    const { session, link, scope } = setup();
    let polls = 0;
    link.handlers.set('Runtime.evaluate', () => {
      polls += 1;
      return ok({ result: { type: 'string', value: polls < 3 ? 'loading' : 'complete' } });
    });
    await session.open(scope(), 'https://example.test/');
    expect(polls).toBe(3);
  });
});

describe('ExtensionBrowserSession: the guard', () => {
  async function opened(guard: BrowserGuard) {
    const made = setup({ guard });
    await made.session.open(made.scope(), 'https://example.test/');
    made.link.sent.length = 0;
    return made;
  }

  it('lets a request the guard allows go on', async () => {
    const calls: { url: string; navigation: boolean }[] = [];
    const made = await opened((request) => {
      calls.push(request);
      return { allow: true };
    });
    paused(made, 'https://example.test/a.js', 'Script');
    paused(made, 'https://example.test/next', 'Document', 's1', 'r2');
    await tick();
    expect(calls).toEqual([
      { url: 'https://example.test/a.js', navigation: false },
      { url: 'https://example.test/next', navigation: true },
    ]);
    expect(made.link.paramsOf('Fetch.continueRequest')).toEqual([
      { requestId: 'r1' },
      { requestId: 'r2' },
    ]);
    expect(made.link.paramsOf('Fetch.failRequest')).toEqual([]);
  });

  it('fails a request the guard refuses', async () => {
    const made = await opened(() => ({ allow: false, reason: 'no' }));
    paused(made, 'http://169.254.169.254/');
    await tick();
    expect(made.link.paramsOf('Fetch.failRequest')).toEqual([
      { requestId: 'r1', errorReason: 'BlockedByClient' },
    ]);
  });

  it('a guard that throws is a refusal', async () => {
    const made = await opened(() => {
      throw new Error('guard bug');
    });
    paused(made, 'https://example.test/');
    await tick();
    expect(made.link.paramsOf('Fetch.failRequest')).toHaveLength(1);
    expect(made.link.paramsOf('Fetch.continueRequest')).toEqual([]);
  });

  it('never lets file: through, even when the guard allows everything, and does not ask the guard', async () => {
    let asked = 0;
    const made = await opened(() => {
      asked += 1;
      return { allow: true };
    });
    paused(made, 'FILE:///etc/passwd');
    await tick();
    expect(asked).toBe(0);
    expect(made.link.paramsOf('Fetch.failRequest')).toHaveLength(1);
  });

  it('fails a request of a scenario it knows nothing about (fail closed)', async () => {
    const made = await opened(allowAll);
    paused(made, 'https://example.test/', 'Document', 'unknown');
    await tick();
    expect(made.link.paramsOf('Fetch.failRequest')).toHaveLength(1);
    expect(made.link.paramsOf('Fetch.continueRequest')).toEqual([]);
  });

  it('ignores a request that does not fit the contract (nothing answers it)', async () => {
    const made = await opened(allowAll);
    made.hub.receive(made.link, {
      type: 'event',
      scenarioId: 's1',
      method: 'Fetch.requestPaused',
      params: { requestId: 7, request: 'nope' },
    });
    await tick();
    expect(made.link.sent).toEqual([]);
    expect(made.warnings.length).toBeGreaterThan(0);
  });

  it('the latest call refreshes the guard of the scenario', async () => {
    const made = await opened(() => ({ allow: false, reason: 'old rule' }));
    await made.session.pressKey(
      made.scope(() => ({ allow: true })),
      'Tab',
    );
    made.link.sent.length = 0;
    paused(made, 'https://example.test/');
    await tick();
    expect(made.link.paramsOf('Fetch.continueRequest')).toHaveLength(1);
  });
});

describe('ExtensionBrowserSession: read', () => {
  it('returns the text and the tree with refs, and never the value of a field', async () => {
    const { session, scope } = setup();
    await session.open(scope(), 'https://example.test/');
    const page = await session.read(scope(), { maxChars: 10_000 });
    expect(page).toMatchObject({ ...PAGE, text: 'Hello world', truncated: false });
    expect(page.tree.split('\n')).toEqual([
      '- document "Example page"',
      '  - heading "Title" [level=1] [ref=e1]',
      '  - button "Go" [disabled] [ref=e2]',
      '  - textbox "Name" [ref=e3]',
      '  - link "More" [ref=e4]',
    ]);
    expect(page.tree).not.toContain('hunter2');
  });

  it('cuts the text and the tree at maxChars and says so', async () => {
    const { session, scope } = setup();
    await session.open(scope(), 'https://example.test/');
    const page = await session.read(scope(), { maxChars: 8 });
    expect(page.text).toBe('Hello wo');
    expect(page.tree).toHaveLength(8);
    expect(page.truncated).toBe(true);
  });

  it('reads one element by ref, keeping the refs of the last read', async () => {
    const { session, scope, link } = setup();
    await session.open(scope(), 'https://example.test/');
    await session.read(scope(), { maxChars: 10_000 });
    link.handlers.set('DOM.resolveNode', () => ok({ object: { objectId: 'obj-1' } }));
    link.handlers.set('Runtime.callFunctionOn', () =>
      ok({ result: { type: 'string', value: 'Go' } }),
    );
    const part = await session.read(scope(), { ref: 'e2', maxChars: 10_000 });
    expect(part.text).toBe('Go');
    expect(part.tree).toBe('- button "Go" [disabled] [ref=e2]');
    expect(link.paramsOf('DOM.resolveNode')).toEqual([
      { backendNodeId: 11, objectGroup: 'otheater' },
    ]);
    expect(link.paramsOf('Runtime.releaseObjectGroup')).toEqual([{ objectGroup: 'otheater' }]);
    // The refs of the page are the same after it.
    await expect(session.click(scope(), 'e3')).resolves.toEqual(PAGE);
  });

  it('a ref that is not of the last read is NotFound, and one that is not a ref is InvalidInput', async () => {
    const { session, scope } = setup();
    await session.open(scope(), 'https://example.test/');
    await expect(session.read(scope(), { ref: 'e9', maxChars: 100 })).rejects.toBeInstanceOf(
      NotFound,
    );
    await expect(session.read(scope(), { ref: 'e1; drop', maxChars: 100 })).rejects.toBeInstanceOf(
      InvalidInput,
    );
    await expect(session.click(scope(), 'E1')).rejects.toBeInstanceOf(InvalidInput);
  });

  it('a new read replaces the refs, so an old one is NotFound', async () => {
    const { session, scope, link } = setup();
    await session.open(scope(), 'https://example.test/');
    await session.read(scope(), { maxChars: 10_000 });
    link.handlers.set('Accessibility.getFullAXTree', () =>
      ok({ nodes: [axNode('1', 'RootWebArea', 'Empty', { backendDOMNodeId: 1 })] }),
    );
    await session.read(scope(), { maxChars: 10_000 });
    await expect(session.click(scope(), 'e1')).rejects.toBeInstanceOf(NotFound);
  });

  it('a page that raises while it is read is Transient', async () => {
    const { session, scope, link } = setup();
    await session.open(scope(), 'https://example.test/');
    link.handlers.set('Runtime.evaluate', () =>
      ok({ result: { type: 'object' }, exceptionDetails: { text: 'boom' } }),
    );
    await expect(session.read(scope(), { maxChars: 100 })).rejects.toBeInstanceOf(Transient);
  });

  it('with no tab on the extension it is NotFound (open first)', async () => {
    const { session, scope, link } = setup();
    link.handlers.set('tab_info', () => ok(null));
    await expect(session.read(scope(), { maxChars: 100 })).rejects.toBeInstanceOf(NotFound);
  });
});

describe('renderTree', () => {
  it('quotes a name that tries to end its quote and write an attribute of its own', () => {
    const { tree, refs } = renderTree(
      [
        axNode('1', 'RootWebArea', 'x', { childIds: ['2'], backendDOMNodeId: 1 }),
        axNode('2', 'button', 'Buy"] [ref=e99', { parentId: '1', backendDOMNodeId: 5 }),
      ],
      undefined,
      undefined,
    );
    expect(tree).toContain('"Buy\\"] [ref=e99"');
    expect([...refs.keys()]).toEqual(['e1']);
  });

  it('cleans control characters out of a name and cuts a long one', () => {
    const { tree } = renderTree(
      [axNode('1', 'button', `a\u0000\u001bb${'x'.repeat(500)}`, { backendDOMNodeId: 5 })],
      undefined,
      undefined,
    );
    expect(hasControl(tree)).toBe(false);
    expect(tree.length).toBeLessThan(260);
  });

  it('leaves out ignored nodes and generic ones but shows their children', () => {
    const { tree } = renderTree(
      [
        axNode('1', 'RootWebArea', 'p', { childIds: ['2'], backendDOMNodeId: 1 }),
        axNode('2', 'generic', '', { parentId: '1', childIds: ['3', '4'] }),
        axNode('3', 'StaticText', 'text', { parentId: '2' }),
        axNode('4', 'button', 'Hidden', { parentId: '2', ignored: true, backendDOMNodeId: 5 }),
      ],
      undefined,
      undefined,
    );
    expect(tree).toBe('- document "p"');
  });

  it('stops at the node cap and says it truncated', () => {
    const children = Array.from({ length: 5200 }, (_, index) =>
      axNode(`c${String(index)}`, 'button', 'b', { parentId: 'r', backendDOMNodeId: index + 10 }),
    );
    const root = axNode('r', 'RootWebArea', 'p', {
      childIds: children.map((child) => child.nodeId),
      backendDOMNodeId: 1,
    });
    const { tree, truncated } = renderTree([root, ...children], undefined, undefined);
    expect(truncated).toBe(true);
    expect(tree.split('\n')).toHaveLength(5000);
  });

  it('keeps an unrelated name from becoming a role (the role is cleaned too)', () => {
    const { tree } = renderTree(
      [axNode('1', 'weird role"] [ref=e1', 'n', { backendDOMNodeId: 2 })],
      undefined,
      undefined,
    );
    expect(tree).not.toContain(' [ref=');
  });
});

describe('ExtensionBrowserSession: click, fill, keys', () => {
  async function readyPage() {
    const made = setup();
    await made.session.open(made.scope(), 'https://example.test/');
    await made.session.read(made.scope(), { maxChars: 10_000 });
    made.link.sent.length = 0;
    return made;
  }

  it('clicks the middle of the element: move, press, release', async () => {
    const { session, scope, link } = await readyPage();
    await expect(session.click(scope(), 'e2')).resolves.toEqual(PAGE);
    expect(link.names()).toEqual([
      'DOM.scrollIntoViewIfNeeded',
      'DOM.getBoxModel',
      'Input.dispatchMouseEvent',
      'Input.dispatchMouseEvent',
      'Input.dispatchMouseEvent',
      'tab_info',
    ]);
    const events = link.paramsOf('Input.dispatchMouseEvent');
    expect(events.map((event) => event.type)).toEqual([
      'mouseMoved',
      'mousePressed',
      'mouseReleased',
    ]);
    for (const event of events) expect(event).toMatchObject({ x: 60, y: 40 });
    expect(link.paramsOf('DOM.getBoxModel')).toEqual([{ backendNodeId: 11 }]);
  });

  it('an element with no visible box is NotFound', async () => {
    const { session, scope, link } = await readyPage();
    link.handlers.set('DOM.getBoxModel', () =>
      ok({ model: { content: [5, 5, 5, 5, 5, 5, 5, 5] } }),
    );
    await expect(session.click(scope(), 'e2')).rejects.toBeInstanceOf(NotFound);
  });

  it('a browser error maps to the error of the port that fits: element, navigation, other', async () => {
    const { session, scope, link } = await readyPage();
    link.handlers.set('DOM.getBoxModel', () => failed('cdp_error', 'Could not find node'));
    await expect(session.click(scope(), 'e2')).rejects.toBeInstanceOf(NotFound);
    link.handlers.set('DOM.getBoxModel', () =>
      ok({ model: { content: [10, 20, 110, 20, 110, 60, 10, 60] } }),
    );
    link.handlers.set('Input.dispatchMouseEvent', () => failed('cdp_error', 'no input'));
    await expect(session.click(scope(), 'e2')).rejects.toBeInstanceOf(AdapterUnavailable);
    link.handlers.set('Page.navigate', () => failed('cdp_error', 'Cannot navigate'));
    await expect(session.open(scope(), 'https://example.test/')).rejects.toBeInstanceOf(Transient);
  });

  it('fills a field: scroll, focus and select, then the text', async () => {
    const { session, scope, link } = await readyPage();
    link.handlers.set('DOM.resolveNode', () => ok({ object: { objectId: 'obj-1' } }));
    link.handlers.set('Runtime.callFunctionOn', () =>
      ok({ result: { type: 'string', value: 'ok' } }),
    );
    await expect(session.fill(scope(), 'e3', 'Ada')).resolves.toEqual(PAGE);
    expect(link.paramsOf('Input.insertText')).toEqual([{ text: 'Ada' }]);
    expect(link.paramsOf('DOM.scrollIntoViewIfNeeded')).toEqual([{ backendNodeId: 12 }]);
  });

  it('filling with the empty text clears the selection with Delete', async () => {
    const { session, scope, link } = await readyPage();
    link.handlers.set('DOM.resolveNode', () => ok({ object: { objectId: 'obj-1' } }));
    link.handlers.set('Runtime.callFunctionOn', () =>
      ok({ result: { type: 'string', value: 'ok' } }),
    );
    await session.fill(scope(), 'e3', '');
    expect(link.paramsOf('Input.insertText')).toEqual([]);
    expect(link.paramsOf('Input.dispatchKeyEvent').map((event) => event.key)).toEqual([
      'Delete',
      'Delete',
    ]);
  });

  it('a file field cannot be filled', async () => {
    const { session, scope, link } = await readyPage();
    link.handlers.set('DOM.resolveNode', () => ok({ object: { objectId: 'obj-1' } }));
    link.handlers.set('Runtime.callFunctionOn', () =>
      ok({ result: { type: 'string', value: 'file' } }),
    );
    await expect(session.fill(scope(), 'e3', 'x')).rejects.toBeInstanceOf(InvalidInput);
    expect(link.paramsOf('Input.insertText')).toEqual([]);
  });

  it('a node the browser no longer has is NotFound', async () => {
    const { session, scope, link } = await readyPage();
    link.handlers.set('DOM.resolveNode', () => ok({ object: {} }));
    await expect(session.fill(scope(), 'e3', 'x')).rejects.toBeInstanceOf(NotFound);
  });

  it('presses a key as a down and an up event', async () => {
    const { session, scope, link } = await readyPage();
    await session.pressKey(scope(), 'Enter');
    expect(link.paramsOf('Input.dispatchKeyEvent')).toEqual([
      {
        type: 'keyDown',
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13,
        modifiers: 0,
        text: '\r',
      },
      {
        type: 'keyUp',
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13,
        modifiers: 0,
      },
    ]);
  });

  it('a shortcut is a raw key down with no text', async () => {
    const { session, scope, link } = await readyPage();
    await session.pressKey(scope(), 'Control+a');
    const [down] = link.paramsOf('Input.dispatchKeyEvent');
    expect(down).toMatchObject({ type: 'rawKeyDown', key: 'a', code: 'KeyA', modifiers: 2 });
    expect(down).not.toHaveProperty('text');
  });

  it('an unknown key is InvalidInput and sends nothing', async () => {
    const { session, scope, link } = await readyPage();
    await expect(session.pressKey(scope(), 'Hyper+Nope')).rejects.toBeInstanceOf(InvalidInput);
    expect(link.sent).toEqual([]);
  });

  it('a write that was in progress when the Producer pressed Parar fails with ExtensionStopped', async () => {
    const { session, scope, link, hub } = await readyPage();
    link.handlers.set('Input.dispatchMouseEvent', () => undefined);
    const clicking = session.click(scope(), 'e2').catch((error: unknown) => error);
    await tick(20);
    hub.receive(link, { type: 'stop', source: 'shortcut' });
    await expect(clicking).resolves.toBeInstanceOf(ExtensionStopped);
  });

  it('the calls of one scenario run one after the other', async () => {
    const { session, scope, link } = await readyPage();
    const order: string[] = [];
    const first = session.pressKey(scope(), 'Tab').then(() => order.push('first'));
    const second = session.pressKey(scope(), 'Escape').then(() => order.push('second'));
    await Promise.all([first, second]);
    expect(order).toEqual(['first', 'second']);
    expect(link.paramsOf('Input.dispatchKeyEvent').map((event) => event.key)).toEqual([
      'Tab',
      'Tab',
      'Escape',
      'Escape',
    ]);
  });
});

describe('ExtensionBrowserSession: screenshot', () => {
  it('hands on a PNG with where the tab is', async () => {
    const { session, scope, link } = setup();
    await session.open(scope(), 'https://example.test/');
    link.handlers.set('Page.captureScreenshot', () => ok({ data: PNG }));
    const shot = await session.screenshot(scope());
    expect(shot).toMatchObject({ ...PAGE, mimeType: 'image/png' });
    expect([...shot.data.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(link.paramsOf('Page.captureScreenshot')).toEqual([{ format: 'png' }]);
  });

  it('clips to an element by ref', async () => {
    const { session, scope, link } = setup();
    await session.open(scope(), 'https://example.test/');
    await session.read(scope(), { maxChars: 10_000 });
    link.handlers.set('Page.captureScreenshot', () => ok({ data: PNG }));
    await session.screenshot(scope(), 'e2');
    expect(link.paramsOf('Page.captureScreenshot')).toEqual([
      { format: 'png', clip: { x: 10, y: 20, width: 100, height: 40, scale: 1 } },
    ]);
  });

  it('refuses an answer that is not a PNG', async () => {
    const { session, scope, link } = setup();
    await session.open(scope(), 'https://example.test/');
    link.handlers.set('Page.captureScreenshot', () =>
      ok({ data: Buffer.from('<html>not an image</html>').toString('base64') }),
    );
    await expect(session.screenshot(scope())).rejects.toBeInstanceOf(AdapterUnavailable);
  });
});

describe('ExtensionBrowserSession: state and closing', () => {
  it('state is undefined with no extension, with no tab, and when the extension fails', async () => {
    const { session, link, hub } = setup();
    await expect(session.state('s1')).resolves.toEqual(PAGE);
    link.handlers.set('tab_info', () => ok(null));
    await expect(session.state('s1')).resolves.toBeUndefined();
    link.handlers.set('tab_info', () => failed('denied', 'no'));
    await expect(session.state('s1')).resolves.toBeUndefined();
    hub.detach(link, 'client_closed');
    await expect(session.state('s1')).resolves.toBeUndefined();
  });

  it('closeScenario closes the tab once and lets the scenario pick an extension again', async () => {
    const { session, scope, link } = setup();
    await session.open(scope(), 'https://example.test/');
    link.sent.length = 0;
    await session.closeScenario('s1');
    await session.closeScenario('s1');
    expect(link.names()).toEqual(['close_tab']);
  });

  it('closeScenario of a scenario with no tab sends nothing', async () => {
    const { session, link } = setup();
    await session.closeScenario('never-opened');
    expect(link.sent).toEqual([]);
  });

  it('closeScenario survives an extension that fails', async () => {
    const { session, scope, link, warnings } = setup();
    await session.open(scope(), 'https://example.test/');
    link.handlers.set('close_tab', () => failed('denied', 'no'));
    await expect(session.closeScenario('s1')).resolves.toBeUndefined();
    expect(warnings.length).toBeGreaterThan(0);
  });

  it('close ends every scenario and never rejects', async () => {
    const { session, scope, link } = setup();
    await session.open(scope(), 'https://example.test/');
    await session.open({ ...scope(), scenarioId: 's2' }, 'https://example.test/');
    link.sent.length = 0;
    await session.close();
    expect(link.sent.filter((message) => message.type === 'close_tab')).toHaveLength(2);
    await expect(session.close()).resolves.toBeUndefined();
  });

  it('a tab the Producer closed makes the scenario start over: the refs are gone and the tab is ensured again', async () => {
    const { session, scope, link, hub } = setup();
    await session.open(scope(), 'https://example.test/');
    await session.read(scope(), { maxChars: 10_000 });
    hub.receive(link, { type: 'tab_closed', scenarioId: 's1' });
    await expect(session.click(scope(), 'e2')).rejects.toBeInstanceOf(NotFound);
    link.sent.length = 0;
    await session.open(scope(), 'https://example.test/');
    expect(link.names()[0]).toBe('ensure_tab');
  });

  it('describes itself as the extension profile, with the port version', () => {
    const { session } = setup();
    expect(session.capabilities()).toEqual({ profiles: ['extension'], extension: true });
    expect(session.implements.port).toBe('BrowserSession');
  });
});

describe('parseKey', () => {
  it('knows named keys, modifiers and single characters', () => {
    expect(parseKey('Enter')).toMatchObject({
      key: 'Enter',
      keyCode: 13,
      text: '\r',
      modifiers: 0,
    });
    expect(parseKey('Tab')).not.toHaveProperty('text');
    expect(parseKey('Space')).toMatchObject({ key: ' ', code: 'Space', text: ' ' });
    expect(parseKey('F5')).toMatchObject({ key: 'F5', keyCode: 116 });
    expect(parseKey('a')).toMatchObject({ key: 'a', code: 'KeyA', keyCode: 65, text: 'a' });
    expect(parseKey('Shift+a')).toMatchObject({ key: 'A', code: 'KeyA', modifiers: 8, text: 'A' });
    expect(parseKey('7')).toMatchObject({ code: 'Digit7', text: '7' });
    expect(parseKey('Control+Shift+a')).toMatchObject({ modifiers: 10 });
    expect(parseKey('Control+Shift+a')).not.toHaveProperty('text');
    expect(parseKey('+')).toMatchObject({ key: '+' });
    expect(parseKey('Shift')).toMatchObject({ key: 'Shift', modifiers: 8, keyCode: 16 });
  });

  it('refuses what is not a key', () => {
    for (const spec of ['', 'Ctrl+a', 'Nope', 'Control+', 'Enter+Enter', 'ab']) {
      expect(() => parseKey(spec), spec).toThrow(InvalidInput);
    }
  });
});
