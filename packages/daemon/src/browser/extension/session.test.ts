// SPDX-License-Identifier: MPL-2.0
import {
  AdapterUnavailable,
  InvalidInput,
  NotFound,
  PermissionDenied,
  Transient,
  type BrowserElementInfo,
  type BrowserGuard,
  type BrowserScope,
} from '@otheater/core';
import type { ExtensionFailureCode, ExtensionServerMessage } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import { ExtensionStopped } from './errors.js';
import { FakeLink, connect, hasControl, makeHub } from './fakes.test-support.js';
import type { ExtensionHub } from './hub.js';
import { ExtensionBrowserSession, isSecretField, parseKey, renderTree } from './session.js';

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

const INDICATE = {
  mode: 'on',
  max_text_chars: 300,
  max_html_chars: 1200,
  hover_min_ms: 80,
} as const;

function setup(
  options: {
    tabs?: 'group' | 'any';
    guard?: BrowserGuard;
    describeElement?: (...args: never[]) => unknown;
    onPick?: (scenarioId: string, element: BrowserElementInfo) => void;
    maxFrame?: number;
  } = {},
) {
  const made = makeHub(options.maxFrame === undefined ? {} : { max_frame: options.maxFrame });
  const link = new ScriptedLink(made.hub);
  connect(made.hub, link);
  let tabs: 'group' | 'any' = options.tabs ?? 'group';
  const warnings: unknown[] = [];
  const session = new ExtensionBrowserSession({
    hub: made.hub,
    browser: () => ({ tabs, indicate: INDICATE }),
    describeElement: options.describeElement,
    onPick: options.onPick,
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

/** A small JPEG-looking payload: the magic bytes are what the adapter checks. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64');
const MIRROR = { quality: 60, everyNthFrame: 2, maxWidth: 1280, maxHeight: 800 };

function frameEvent(
  made: ReturnType<typeof setup>,
  params: Record<string, unknown>,
  scenarioId = 's1',
): void {
  made.hub.receive(made.link, {
    type: 'event',
    scenarioId,
    method: 'Page.screencastFrame',
    params,
  });
}

const goodFrame = (sessionId: number, data = JPEG) => ({
  data,
  sessionId,
  metadata: { deviceWidth: 800.4, deviceHeight: 600.6 },
});

describe('ExtensionBrowserSession: the mirror of the tab', () => {
  async function opened(options: Parameters<typeof setup>[0] = {}) {
    const made = setup(options);
    await made.session.open(made.scope(), 'https://example.test/');
    made.link.sent.length = 0;
    return made;
  }

  it('starts the screencast with the options of the mirror and hands the frames on in order', async () => {
    const made = await opened();
    const frames: { width: number; height: number; bytes: number }[] = [];
    const cast = await made.session.startScreencast(made.scope(), MIRROR, (frame) => {
      frames.push({ width: frame.width, height: frame.height, bytes: frame.data.length });
    });
    expect(made.link.paramsOf('Page.startScreencast')).toEqual([
      { format: 'jpeg', quality: 60, maxWidth: 1280, maxHeight: 800, everyNthFrame: 2 },
    ]);
    frameEvent(made, goodFrame(1));
    frameEvent(made, goodFrame(2));
    await tick(30);
    expect(frames).toEqual([
      { width: 800, height: 601, bytes: 8 },
      { width: 800, height: 601, bytes: 8 },
    ]);
    expect(made.link.paramsOf('Page.screencastFrameAck')).toEqual([
      { sessionId: 1 },
      { sessionId: 2 },
    ]);
    await cast.stop();
  });

  it('acknowledges a frame only after onFrame returned (the backpressure)', async () => {
    const made = await opened();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await made.session.startScreencast(made.scope(), MIRROR, () => gate);
    frameEvent(made, goodFrame(7));
    await tick(30);
    expect(made.link.paramsOf('Page.screencastFrameAck')).toEqual([]);
    release();
    await tick(30);
    expect(made.link.paramsOf('Page.screencastFrameAck')).toEqual([{ sessionId: 7 }]);
  });

  it('a consumer that throws loses the frame but the mirror goes on and the frame is acknowledged', async () => {
    const made = await opened();
    let calls = 0;
    await made.session.startScreencast(made.scope(), MIRROR, () => {
      calls += 1;
      if (calls === 1) throw new Error('consumer failed');
    });
    frameEvent(made, goodFrame(1));
    frameEvent(made, goodFrame(2));
    await tick(30);
    expect(calls).toBe(2);
    expect(made.link.paramsOf('Page.screencastFrameAck')).toHaveLength(2);
  });

  it('stop sends Page.stopScreencast once and no frame is handed on after it', async () => {
    const made = await opened();
    const frames: unknown[] = [];
    const cast = await made.session.startScreencast(made.scope(), MIRROR, (frame) => {
      frames.push(frame);
    });
    await cast.stop();
    await cast.stop();
    expect(made.link.paramsOf('Page.stopScreencast')).toHaveLength(1);
    made.link.sent.length = 0;
    frameEvent(made, goodFrame(3));
    await tick(30);
    expect(frames).toEqual([]);
    // The browser kept sending: it is told to stop again, and nothing is handed on.
    expect(made.link.paramsOf('Page.stopScreencast')).toHaveLength(1);
  });

  it('refuses what is not a frame: not a JPEG, a nonsense size, a missing session id', async () => {
    const made = await opened();
    const frames: unknown[] = [];
    await made.session.startScreencast(made.scope(), MIRROR, (frame) => {
      frames.push(frame);
    });
    frameEvent(made, goodFrame(1, PNG));
    frameEvent(made, {
      data: JPEG,
      sessionId: 2,
      metadata: { deviceWidth: 1e9, deviceHeight: 600 },
    });
    frameEvent(made, { data: JPEG, metadata: { deviceWidth: 10, deviceHeight: 10 } });
    frameEvent(made, { data: 5, sessionId: 4 });
    await tick(30);
    expect(frames).toEqual([]);
    // The ones that have a session id are acknowledged, so the browser does not wait for them.
    expect(made.link.paramsOf('Page.screencastFrameAck')).toEqual([
      { sessionId: 1 },
      { sessionId: 2 },
      { sessionId: 4 },
    ]);
    // It is said once for the mirror, not once for each frame.
    expect(made.situations.of('browser.extension.degraded')).toEqual([
      expect.objectContaining({ reason: 'invalid_response', command: 'screencast' }),
    ]);
  });

  it('refuses a frame above browser.extension.max_frame, acknowledges it and says it once (N438)', async () => {
    const made = await opened({ maxFrame: 2000 });
    const frames: unknown[] = [];
    await made.session.startScreencast(made.scope(), MIRROR, (frame) => {
      frames.push(frame);
    });
    // Valid base64 of a JPEG, one character above the key; then one that fits.
    const big = Buffer.from([0xff, 0xd8, 0xff, ...new Array<number>(1500).fill(1)]).toString(
      'base64',
    );
    expect(big.length).toBeGreaterThan(2000);
    frameEvent(made, goodFrame(1, big));
    frameEvent(made, goodFrame(2, big));
    frameEvent(made, goodFrame(3));
    await tick(30);
    expect(frames).toHaveLength(1);
    expect(made.link.paramsOf('Page.screencastFrameAck')).toEqual([
      { sessionId: 1 },
      { sessionId: 2 },
      { sessionId: 3 },
    ]);
    expect(made.situations.of('browser.extension.degraded')).toEqual([
      expect.objectContaining({ reason: 'frame_too_big', command: 'screencast' }),
    ]);
  });

  it('says once that the extension dropped a frame that was too big', async () => {
    const made = await opened();
    await made.session.startScreencast(made.scope(), MIRROR, () => undefined);
    for (let index = 0; index < 3; index += 1) {
      made.hub.receive(made.link, {
        type: 'event',
        scenarioId: 's1',
        method: 'OTheater.frameDropped',
        params: {},
      });
    }
    expect(made.situations.of('browser.extension.degraded')).toEqual([
      expect.objectContaining({ reason: 'frame_too_big', command: 'screencast' }),
    ]);
  });

  it('is NotFound with no page, and a new mirror replaces the old one', async () => {
    const fresh = setup();
    await expect(
      fresh.session.startScreencast(fresh.scope(), MIRROR, () => undefined),
    ).rejects.toBeInstanceOf(NotFound);
    const made = await opened();
    const first = await made.session.startScreencast(made.scope(), MIRROR, () => undefined);
    await made.session.startScreencast(made.scope(), MIRROR, () => undefined);
    await expect(first.ended).resolves.toBeUndefined();
  });

  it('a failure of the browser to start leaves no mirror behind', async () => {
    const made = await opened();
    made.link.handlers.set('Page.startScreencast', () => failed('cdp_error', 'no screencast'));
    await expect(
      made.session.startScreencast(made.scope(), MIRROR, () => undefined),
    ).rejects.toBeInstanceOf(AdapterUnavailable);
    made.link.sent.length = 0;
    frameEvent(made, goodFrame(1));
    await tick(20);
    expect(made.link.names()).toEqual(['Page.stopScreencast']);
  });

  it('ends on its own when the tab is lost, but not when the owner stops it', async () => {
    const made = await opened();
    const first = await made.session.startScreencast(made.scope(), MIRROR, () => undefined);
    let firstEnded = false;
    void first.ended?.then(() => {
      firstEnded = true;
    });
    await first.stop();
    await tick(10);
    expect(firstEnded).toBe(false);
    const second = await made.session.startScreencast(made.scope(), MIRROR, () => undefined);
    made.hub.receive(made.link, { type: 'tab_closed', scenarioId: 's1' });
    await expect(second.ended).resolves.toBeUndefined();
  });

  it('ends when the Producer presses Parar', async () => {
    const made = await opened();
    const cast = await made.session.startScreencast(made.scope(), MIRROR, () => undefined);
    made.hub.receive(made.link, { type: 'stop', source: 'button' });
    await expect(cast.ended).resolves.toBeUndefined();
  });

  it('ends when the scenario is closed', async () => {
    const made = await opened();
    const cast = await made.session.startScreencast(made.scope(), MIRROR, () => undefined);
    await made.session.closeScenario('s1');
    await expect(cast.ended).resolves.toBeUndefined();
  });

  it('holds the scenario only while its tab exists', async () => {
    const made = setup();
    expect(made.session.holds('s1')).toBe(false);
    await made.session.open(made.scope(), 'https://example.test/');
    expect(made.session.holds('s1')).toBe(true);
    made.hub.receive(made.link, { type: 'tab_closed', scenarioId: 's1' });
    expect(made.session.holds('s1')).toBe(false);
  });
});

describe('ExtensionBrowserSession: the Producer input on the mirror', () => {
  async function opened() {
    const made = setup();
    await made.session.open(made.scope(), 'https://example.test/');
    made.link.sent.length = 0;
    return made;
  }

  it('maps a click to a move, a press and a release with the click count', async () => {
    const made = await opened();
    const at = { kind: 'mouse' as const, x: 12.5, y: 30, button: 'left' as const };
    await made.session.dispatchInput(made.scope(), { ...at, action: 'down', clickCount: 2 });
    await made.session.dispatchInput(made.scope(), { ...at, action: 'up', clickCount: 2 });
    const events = made.link.paramsOf('Input.dispatchMouseEvent');
    expect(events.map((event) => event.type)).toEqual([
      'mouseMoved',
      'mousePressed',
      'mouseMoved',
      'mouseReleased',
    ]);
    expect(events[1]).toMatchObject({ x: 12.5, y: 30, button: 'left', buttons: 1, clickCount: 2 });
    expect(events[3]).toMatchObject({ button: 'left', buttons: 0, clickCount: 2 });
  });

  it('maps a move and a wheel, and turns a NaN into 0', async () => {
    const made = await opened();
    await made.session.dispatchInput(made.scope(), {
      kind: 'mouse',
      action: 'move',
      x: Number.NaN,
      y: 4,
    });
    await made.session.dispatchInput(made.scope(), {
      kind: 'mouse',
      action: 'wheel',
      x: 1,
      y: 2,
      deltaX: 0,
      deltaY: 120,
    });
    const events = made.link.paramsOf('Input.dispatchMouseEvent');
    expect(events[0]).toMatchObject({ type: 'mouseMoved', x: 0, y: 4 });
    expect(events[1]).toMatchObject({ type: 'mouseWheel', deltaX: 0, deltaY: 120 });
  });

  it('keeps the modifiers held between two keys and drops them when they are released', async () => {
    const made = await opened();
    await made.session.dispatchInput(made.scope(), { kind: 'key', action: 'down', key: 'Control' });
    await made.session.dispatchInput(made.scope(), { kind: 'key', action: 'down', key: 'a' });
    await made.session.dispatchInput(made.scope(), { kind: 'key', action: 'up', key: 'a' });
    await made.session.dispatchInput(made.scope(), { kind: 'key', action: 'up', key: 'Control' });
    await made.session.dispatchInput(made.scope(), { kind: 'key', action: 'down', key: 'a' });
    const keys = made.link.paramsOf('Input.dispatchKeyEvent');
    expect(keys[1]).toMatchObject({ type: 'rawKeyDown', key: 'a', modifiers: 2 });
    expect(keys[1]).not.toHaveProperty('text');
    expect(keys[4]).toMatchObject({ type: 'keyDown', key: 'a', text: 'a', modifiers: 0 });
    // A mouse event carries the modifiers held at that moment.
    await made.session.dispatchInput(made.scope(), { kind: 'key', action: 'down', key: 'Shift' });
    await made.session.dispatchInput(made.scope(), { kind: 'mouse', action: 'move', x: 1, y: 1 });
    expect(made.link.paramsOf('Input.dispatchMouseEvent').at(-1)).toMatchObject({ modifiers: 8 });
  });

  it('inserts text, and is NotFound or InvalidInput where it must', async () => {
    const made = await opened();
    await made.session.dispatchInput(made.scope(), { kind: 'text', text: 'olá' });
    expect(made.link.paramsOf('Input.insertText')).toEqual([{ text: 'olá' }]);
    await expect(
      made.session.dispatchInput(made.scope(), { kind: 'key', action: 'down', key: 'NoSuchKey' }),
    ).rejects.toBeInstanceOf(InvalidInput);
    const fresh = setup();
    await expect(
      fresh.session.dispatchInput(fresh.scope(), { kind: 'text', text: 'x' }),
    ).rejects.toBeInstanceOf(NotFound);
  });
});

const NODE_REPLY = {
  selector: 'role=button[name="Go"]',
  selectorKind: 'role',
  tag: 'button',
  role: 'button',
  name: 'Go',
  text: 'Go on',
  html: '<button>Go on</button>',
  box: { x: 1, y: 2, width: 30, height: 10 },
  sensitive: false,
};

function describeScript(
  made: ReturnType<typeof setup>,
  options: {
    reply?: unknown;
    node?: { nodeName: string; attributes?: string[] };
    describeFails?: boolean;
  } = {},
): void {
  made.link.handlers.set('DOM.getNodeForLocation', () => ok({ backendNodeId: 12 }));
  made.link.handlers.set('DOM.resolveNode', () => ok({ object: { objectId: 'obj-1' } }));
  made.link.handlers.set('DOM.describeNode', () =>
    options.describeFails === true
      ? failed('cdp_error', 'no such node')
      : ok({ node: options.node ?? { nodeName: 'BUTTON', attributes: ['id', 'go'] } }),
  );
  made.link.handlers.set('Runtime.callFunctionOn', () =>
    ok({ result: { type: 'object', value: 'reply' in options ? options.reply : NODE_REPLY } }),
  );
}

// A named function: the daemon sends its source to the page.
function marker(): null {
  return null;
}
const LIMITS = { maxTextChars: 300, maxHtmlChars: 1200 };

describe('ExtensionBrowserSession: indicating an element', () => {
  async function opened(options: Parameters<typeof setup>[0] = {}) {
    const made = setup({ describeElement: marker, ...options });
    await made.session.open(made.scope(), 'https://example.test/');
    made.link.sent.length = 0;
    return made;
  }

  it('asks the browser which node is at the point, then has the page describe that node', async () => {
    const made = await opened();
    describeScript(made);
    const found = await made.session.elementAt(made.scope(), { x: 10.4, y: 20.6 }, LIMITS);
    expect(found).toEqual(NODE_REPLY);
    expect(made.link.paramsOf('DOM.getNodeForLocation')).toEqual([
      { x: 10, y: 21, includeUserAgentShadowDOM: false },
    ]);
    expect(made.link.paramsOf('DOM.describeNode')).toEqual([{ backendNodeId: 12 }]);
    expect(made.link.paramsOf('DOM.resolveNode')).toEqual([
      { backendNodeId: 12, objectGroup: 'otheater-pick' },
    ]);
    const call = made.link.paramsOf('Runtime.callFunctionOn')[0] ?? {};
    expect(call).toMatchObject({
      objectId: 'obj-1',
      arguments: [{ value: { maxText: 300, maxHtml: 1200 } }],
      returnByValue: true,
    });
    expect(String(call.functionDeclaration)).toContain('function marker()');
    expect(made.link.paramsOf('Runtime.releaseObjectGroup')).toEqual([
      { objectGroup: 'otheater-pick' },
    ]);
  });

  it('cuts a hostile, oversized answer at the limits of the daemon', async () => {
    const made = await opened();
    describeScript(made, {
      reply: { ...NODE_REPLY, text: 'x'.repeat(100_000), html: '<b>'.repeat(100_000) },
    });
    const found = await made.session.elementAt(made.scope(), { x: 1, y: 1 }, LIMITS);
    expect(found?.text).toHaveLength(300);
    expect(found?.html).toHaveLength(1200);
  });

  it('drops an answer that does not fit the schema, with a warning, instead of passing it on', async () => {
    const made = await opened();
    for (const reply of [
      'a string',
      { ...NODE_REPLY, selector: '' },
      { ...NODE_REPLY, selector: 's'.repeat(5000) },
      { ...NODE_REPLY, box: { x: 'left', y: 0, width: 1, height: 1 } },
      { ...NODE_REPLY, sensitive: 'no' },
      { tag: 'div' },
    ]) {
      describeScript(made, { reply });
      await expect(
        made.session.elementAt(made.scope(), { x: 1, y: 1 }, LIMITS),
      ).resolves.toBeUndefined();
    }
    expect(made.warnings.length).toBeGreaterThanOrEqual(6);
  });

  it('an unknown selector kind becomes css, and a reply of null is no element', async () => {
    const made = await opened();
    describeScript(made, { reply: { ...NODE_REPLY, selectorKind: 'xpath' } });
    expect((await made.session.elementAt(made.scope(), { x: 1, y: 1 }, LIMITS))?.selectorKind).toBe(
      'css',
    );
    describeScript(made, { reply: null });
    await expect(
      made.session.elementAt(made.scope(), { x: 1, y: 1 }, LIMITS),
    ).resolves.toBeUndefined();
  });

  it('a point with no node is no element, not an error', async () => {
    const made = await opened();
    describeScript(made);
    made.link.handlers.set('DOM.getNodeForLocation', () =>
      failed('cdp_error', 'No node found at given location'),
    );
    await expect(
      made.session.elementAt(made.scope(), { x: -5, y: 9e9 }, LIMITS),
    ).resolves.toBeUndefined();
  });

  it('a field the BROWSER says is a password never gives its text or HTML, whatever the page says', async () => {
    const made = await opened();
    for (const attributes of [
      ['type', 'password'],
      ['type', 'text', 'autocomplete', 'one-time-code'],
      ['type', 'text', 'autocomplete', 'cc-number'],
      ['TYPE', 'PASSWORD'],
    ]) {
      describeScript(made, {
        node: { nodeName: 'INPUT', attributes },
        reply: {
          ...NODE_REPLY,
          tag: 'input',
          text: 'hunter2',
          html: '<input value="hunter2">',
          sensitive: false,
        },
      });
      const found = await made.session.elementAt(made.scope(), { x: 1, y: 1 }, LIMITS);
      expect(found).toMatchObject({ sensitive: true, text: '', html: '' });
    }
  });

  it('a field the PAGE says is sensitive stays sensitive, and a node the browser cannot describe is taken as secret', async () => {
    const made = await opened();
    describeScript(made, { reply: { ...NODE_REPLY, sensitive: true } });
    expect(await made.session.elementAt(made.scope(), { x: 1, y: 1 }, LIMITS)).toMatchObject({
      sensitive: true,
      text: '',
      html: '',
    });
    describeScript(made, { describeFails: true });
    expect(await made.session.elementAt(made.scope(), { x: 1, y: 1 }, LIMITS)).toMatchObject({
      sensitive: true,
      text: '',
      html: '',
    });
  });

  it('is NotFound with no page and AdapterUnavailable with no way to describe', async () => {
    const fresh = setup({ describeElement: marker });
    await expect(
      fresh.session.elementAt(fresh.scope(), { x: 1, y: 1 }, LIMITS),
    ).rejects.toBeInstanceOf(NotFound);
    const made = setup();
    await made.session.open(made.scope(), 'https://example.test/');
    describeScript(made);
    await expect(
      made.session.elementAt(made.scope(), { x: 1, y: 1 }, LIMITS),
    ).rejects.toBeInstanceOf(AdapterUnavailable);
  });

  it('hands a pick made in the browser to onPick, described the same way', async () => {
    const picks: { scenarioId: string; element: BrowserElementInfo }[] = [];
    const made = await opened({
      onPick: (scenarioId, element) => picks.push({ scenarioId, element }),
    });
    describeScript(made, {
      node: { nodeName: 'INPUT', attributes: ['type', 'password'] },
      reply: { ...NODE_REPLY, tag: 'input', text: 'secret', html: '<input>' },
    });
    made.hub.receive(made.link, {
      type: 'event',
      scenarioId: 's1',
      method: 'OTheater.picked',
      params: { backendNodeId: 33 },
    });
    await tick(40);
    expect(made.link.paramsOf('DOM.describeNode')).toEqual([{ backendNodeId: 33 }]);
    expect(picks).toHaveLength(1);
    expect(picks[0]).toMatchObject({
      scenarioId: 's1',
      element: { tag: 'input', sensitive: true, text: '', html: '' },
    });
  });

  it('ignores a pick that is not a node id, for a scenario with no page, or with no onPick', async () => {
    const picks: unknown[] = [];
    const made = await opened({ onPick: (_id, element) => picks.push(element) });
    describeScript(made);
    for (const params of [{}, { backendNodeId: 'x' }, { backendNodeId: -1 }]) {
      made.hub.receive(made.link, {
        type: 'event',
        scenarioId: 's1',
        method: 'OTheater.picked',
        params,
      });
    }
    made.hub.receive(made.link, {
      type: 'event',
      scenarioId: 'other',
      method: 'OTheater.picked',
      params: { backendNodeId: 1 },
    });
    await tick(30);
    expect(picks).toEqual([]);
    const quiet = await opened();
    describeScript(quiet);
    quiet.hub.receive(quiet.link, {
      type: 'event',
      scenarioId: 's1',
      method: 'OTheater.picked',
      params: { backendNodeId: 1 },
    });
    await tick(30);
    expect(quiet.link.paramsOf('DOM.describeNode')).toEqual([]);
  });

  it('a pick whose description fails is logged, not thrown', async () => {
    const picks: unknown[] = [];
    const made = await opened({ onPick: (_id, element) => picks.push(element) });
    describeScript(made);
    made.link.handlers.set('DOM.resolveNode', () => failed('cdp_error', 'gone'));
    made.hub.receive(made.link, {
      type: 'event',
      scenarioId: 's1',
      method: 'OTheater.picked',
      params: { backendNodeId: 5 },
    });
    await tick(40);
    expect(picks).toEqual([]);
    expect(made.warnings).toHaveLength(1);
  });
});

describe('isSecretField', () => {
  it('says which fields never give their value', () => {
    expect(isSecretField('INPUT', ['type', 'password'])).toBe(true);
    expect(isSecretField('input', ['autocomplete', 'new-password'])).toBe(true);
    expect(isSecretField('input', ['autocomplete', 'one-time-code'])).toBe(true);
    expect(isSecretField('input', ['autocomplete', 'cc-csc'])).toBe(true);
    expect(isSecretField('textarea', ['autocomplete', 'cc-number'])).toBe(true);
    expect(isSecretField('input', ['type', 'text'])).toBe(false);
    expect(isSecretField('div', ['type', 'password'])).toBe(false);
    expect(isSecretField('input', [])).toBe(false);
    expect(isSecretField('input', ['type'])).toBe(false);
  });
});
