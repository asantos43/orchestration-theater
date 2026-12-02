// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import type { FetchLike } from '@otheater/client';
import type {
  ApiDirectSession,
  ApiExecutor,
  ApiInstalledBundle,
  ApiOrder,
  ApiSchedule,
} from '@otheater/protocol';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  click,
  createTestSession,
  FakeDaemon,
  fakeScenario,
  mountApp,
  query,
  settle,
  type MountedApp,
} from './test-support.js';

/**
 * The tabs Agenda, Ordens, Bundles and Sessão direta (P9 of docs/32): in `sample` mode they keep the
 * examples of the mockup; in `api` mode they read and write through the routes of the daemon, here
 * a fake one behind `fetch` (no socket, no network).
 */

let app: MountedApp | undefined;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  app?.unmount();
  app = undefined;
});

const HASH = `sha256:${'a'.repeat(64)}`;
const NOW = Date.UTC(2026, 10, 30, 12, 0);

interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

type Handler = (url: URL, body: unknown) => unknown;

/** The fake daemon plus the routes of the panes, recording every call a pane makes to them. */
function routed(daemon: FakeDaemon, routes: readonly (readonly [string, RegExp, Handler])[]) {
  const calls: Call[] = [];
  const fetch: FetchLike = (url, init) => {
    const parsed = new URL(url);
    const method = init.method ?? 'GET';
    for (const [verb, pattern, handler] of routes) {
      if (verb === method && pattern.test(parsed.pathname)) {
        const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
        calls.push({ method, path: parsed.pathname, body });
        return Promise.resolve(Response.json(handler(parsed, body)));
      }
    }
    return daemon.fetch(url, init);
  };
  return { fetch, calls };
}

function page(items: readonly unknown[]): unknown {
  return { items, nextCursor: null };
}

function pane(id: string): HTMLElement {
  if (app === undefined) throw new Error('No app');
  return query(app.container, `[data-pane="${id}"]`);
}

function openTab(id: string): void {
  if (app === undefined) throw new Error('No app');
  click(query(app.container, '#menu-add .ib'));
  click(query(app.container, `#menu-pop [data-open="${id}"]`));
}

function button(root: ParentNode, label: string): HTMLElement {
  const found = [...root.querySelectorAll<HTMLElement>('button')].find(
    (item) => item.textContent.trim() === label,
  );
  if (found === undefined) throw new Error(`No button "${label}"`);
  return found;
}

function type(element: HTMLElement, value: string): void {
  const input = element as HTMLInputElement;
  act(() => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    descriptor?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function rows(id: string): number {
  return pane(id).querySelectorAll('tbody tr').length;
}

function schedule(): ApiSchedule {
  return {
    id: 'SCH1',
    target: 'nightly-review',
    trigger: { kind: 'cron', expression: '0 9 * * *' },
    timezone: 'America/Sao_Paulo',
    state: 'active',
    rules: { scenario: 'S1' },
    nextFireAt: NOW,
    createdAt: 1,
    updatedAt: 1,
  };
}

function order(seq: number, extra: Partial<ApiOrder> = {}): ApiOrder {
  return {
    id: `O${String(seq)}`,
    seq,
    scope: 'global',
    scenarioId: null,
    kind: 'instruction',
    text: `order number ${String(seq)}`,
    ruleKey: null,
    ruleValue: null,
    suspendsId: null,
    roles: [],
    startsAt: NOW - 3_600_000,
    endsAt: null,
    timezone: 'America/Sao_Paulo',
    state: 'active',
    origin: 'cli',
    replacesId: null,
    createdAt: NOW - 3_600_000,
    updatedAt: NOW - 3_600_000,
    revokedAt: null,
    revokeReason: null,
    ...extra,
  } as ApiOrder;
}

function bundle(): ApiInstalledBundle {
  return {
    id: 'acme',
    version: '1.0.0',
    hash: HASH,
    origin: { kind: 'file', path: '/bundles/acme' },
    sections: { workflows: ['review@1.0.0'] },
    enabled: true,
    signature: 'absent',
    signer: null,
    confirmedUnsigned: true,
    permissions: [],
    installedAt: 1,
    updatedAt: 1,
  };
}

function executor(): ApiExecutor {
  return {
    id: 'claude-sonnet',
    profileId: 'claude/main',
    client: 'claude',
    profile: 'main',
    model: 'sonnet',
    effort: null,
    provider: 'anthropic',
    validity: 'valid',
    invalidReason: null,
    configured: true,
    roles: [],
  };
}

function directSession(): ApiDirectSession {
  return {
    id: 'D1',
    scenarioId: 'S1',
    executor: 'claude-sonnet',
    profile: 'claude/main',
    client: 'claude',
    model: 'sonnet',
    workspace: 'worktree',
    branch: 'direct/d1',
    state: 'idle',
    turns: 0,
    openedAt: NOW,
    lastActivityAt: NOW,
    closedAt: null,
    commands: [],
  };
}

function populated(): FakeDaemon {
  const daemon = new FakeDaemon();
  daemon.head = 1;
  daemon.scenarios = [fakeScenario('S1', { name: 'Loja' })];
  return daemon;
}

describe('the work tabs in the sample data mode', () => {
  it('keep the example rows of the mockup', async () => {
    app = await mountApp({ locale: 'en' });
    const counts: Record<string, number> = {};
    for (const id of ['agenda', 'orders', 'bundles', 'direct']) {
      openTab(id);
      counts[id] = rows(id);
    }
    expect(counts).toEqual({ agenda: 4, orders: 3, bundles: 3, direct: 2 });
  });
});

describe('the Agenda tab in the api data mode', () => {
  it('lists the tasks of the daemon and runs one only after the question is answered', async () => {
    const daemon = populated();
    const { fetch, calls } = routed(daemon, [
      ['GET', /^\/v1\/schedules$/, () => page([schedule()])],
      ['GET', /^\/v1\/schedules\/SCH1\/runs$/, () => page([])],
      ['POST', /^\/v1\/schedules\/SCH1\/run$/, () => ({ started: 1 })],
    ]);
    app = await mountApp({ locale: 'en', session: createTestSession(fetch) });
    openTab('agenda');
    await settle(() => rows('agenda') === 1, 'the tasks');
    expect(pane('agenda').textContent).toContain('nightly-review');
    // None of the mockup's examples is left.
    expect(pane('agenda').textContent).not.toContain('backup');

    click(button(pane('agenda'), 'Run now'));
    expect(calls.some((call) => call.path.endsWith('/run'))).toBe(false);
    click(button(pane('agenda'), 'Yes'));
    await settle(() => calls.some((call) => call.path === '/v1/schedules/SCH1/run'), 'the run');
    expect(calls.find((call) => call.path.endsWith('/run'))?.method).toBe('POST');
  });
});

describe('the Orders tab in the api data mode', () => {
  it('lists the orders in force and revokes one with its reason', async () => {
    const daemon = populated();
    const orders = [
      order(1),
      order(2, { text: 'order already over', state: 'expired', endsAt: NOW - 1000 }),
    ];
    const { fetch, calls } = routed(daemon, [
      [
        'GET',
        /^\/v1\/orders$/,
        (url) => {
          const state = url.searchParams.get('state');
          return page(
            orders.filter((item) =>
              state === null
                ? true
                : state === 'ended'
                  ? item.state === 'expired' || item.state === 'revoked'
                  : item.state === state,
            ),
          );
        },
      ],
      [
        'POST',
        /^\/v1\/orders\/O1\/revoke$/,
        () => ({
          order: order(1, {
            state: 'revoked',
            revokedAt: NOW,
            revokeReason: 'no longer needed',
          }),
        }),
      ],
    ]);
    app = await mountApp({ locale: 'en', session: createTestSession(fetch) });
    openTab('orders');
    await settle(() => pane('orders').textContent.includes('order number 1'), 'the orders');
    // Only what is in force shows with the default filter; none of the mockup's examples either.
    expect(pane('orders').textContent).not.toContain('order already over');
    expect(pane('orders').textContent).not.toContain('Never open a PR');

    click(button(pane('orders'), 'Revoke'));
    type(query(pane('orders'), 'input[aria-label="Reason"]'), 'no longer needed');
    click(button(pane('orders'), 'Send'));
    await settle(() => calls.some((call) => call.path === '/v1/orders/O1/revoke'), 'the revoke');
    expect(calls.find((call) => call.path.endsWith('/revoke'))?.body).toEqual({
      reason: 'no longer needed',
    });
  });

  it('does not send a revoke with no reason', async () => {
    const daemon = populated();
    const { fetch, calls } = routed(daemon, [
      ['GET', /^\/v1\/orders$/, () => page([order(1)])],
      ['POST', /^\/v1\/orders\/O1\/revoke$/, () => ({ order: order(1) })],
    ]);
    app = await mountApp({ locale: 'en', session: createTestSession(fetch) });
    openTab('orders');
    await settle(() => pane('orders').textContent.includes('order number 1'), 'the orders');
    click(button(pane('orders'), 'Revoke'));
    click(button(pane('orders'), 'Send'));
    expect(calls.some((call) => call.path.endsWith('/revoke'))).toBe(false);
    expect(pane('orders').querySelector('.note.err')).not.toBeNull();
  });
});

describe('the Bundles tab in the api data mode', () => {
  it('lists the installed bundles and turns one off only after the question', async () => {
    const daemon = populated();
    const { fetch, calls } = routed(daemon, [
      ['GET', /^\/v1\/bundles$/, () => ({ items: [bundle()] })],
      ['GET', /^\/v1\/plugins$/, () => page([])],
      [
        'POST',
        /^\/v1\/bundles\/acme\/disable$/,
        () => ({ bundle: { ...bundle(), enabled: false } }),
      ],
    ]);
    app = await mountApp({ locale: 'en', session: createTestSession(fetch) });
    openTab('bundles');
    await settle(() => rows('bundles') === 1, 'the bundles');
    expect(pane('bundles').textContent).toContain('acme');
    expect(pane('bundles').textContent).not.toContain('financeiro');

    click(button(pane('bundles'), 'Turn off'));
    expect(calls.some((call) => call.path.endsWith('/disable'))).toBe(false);
    click(button(pane('bundles'), 'Yes'));
    await settle(() => calls.some((call) => call.path === '/v1/bundles/acme/disable'), 'the call');
  });
});

describe('the Direct session tab in the api data mode', () => {
  it('lists the sessions of the scenario and stops a turn', async () => {
    const daemon = populated();
    const { fetch, calls } = routed(daemon, [
      ['GET', /^\/v1\/executors$/, () => page([executor()])],
      ['GET', /^\/v1\/scenarios\/S1\/direct$/, () => ({ sessions: [directSession()] })],
      ['POST', /^\/v1\/direct\/D1\/cancel$/, () => ({ cancelled: false })],
    ]);
    app = await mountApp({ locale: 'en', session: createTestSession(fetch) });
    openTab('direct');
    await settle(() => rows('direct') === 1, 'the sessions');
    expect(pane('direct').textContent).toContain('claude-sonnet');

    click(button(pane('direct'), 'Stop turn'));
    await settle(() => calls.some((call) => call.path === '/v1/direct/D1/cancel'), 'the cancel');
    await settle(
      () => pane('direct').textContent.includes('No turn is running'),
      'the answer of the daemon',
    );
  });

  it('asks before closing a session', async () => {
    const daemon = populated();
    const { fetch, calls } = routed(daemon, [
      ['GET', /^\/v1\/executors$/, () => page([executor()])],
      ['GET', /^\/v1\/scenarios\/S1\/direct$/, () => ({ sessions: [directSession()] })],
      ['POST', /^\/v1\/direct\/D1\/close$/, () => ({ work: 'discarded', branch: null })],
    ]);
    app = await mountApp({ locale: 'en', session: createTestSession(fetch) });
    openTab('direct');
    await settle(() => rows('direct') === 1, 'the sessions');
    click(button(pane('direct'), 'Close'));
    expect(calls.some((call) => call.path.endsWith('/close'))).toBe(false);
    expect(pane('direct').textContent).toContain('Close session D1?');
  });
});
