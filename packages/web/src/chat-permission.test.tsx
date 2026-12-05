// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import type { ApiPendingPermission } from '@otheater/protocol';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiContext } from './api-context.js';
import { Chat } from './components/Chat.js';
import { PermissionCard } from './components/chat/PermissionCard.js';
import { usePermissionCards } from './components/chat/use-permission-cards.js';
import { createWebI18n } from './i18n.js';
import {
  click,
  createTestSession,
  FakeDaemon,
  fakeEvent,
  fakeScenario,
  query,
  settle,
} from './test-support.js';

/**
 * The card of the permission an Actor asks for (P15, parte 2 of docs/32), in the two data modes of
 * the web: the `api` mode over a fake daemon (the list, the answer, the events and the deadline) and
 * the `sample` mode (the two cards of the mockup). No network and no real daemon.
 */

const T0 = 1_700_000_000_000;

function pending(id: string, extra: Partial<ApiPendingPermission> = {}): ApiPendingPermission {
  return {
    id,
    scenarioId: 'S1',
    source: 'attempt',
    sessionId: 'SES1',
    demandId: 'D2',
    title: `Write ${id}`,
    tool: 'edit',
    kind: 'edit',
    paths: ['.env.test'],
    pathCount: 1,
    requestedAt: new Date(T0).toISOString(),
    deadlineAt: new Date(T0 + 252_000).toISOString(),
    ...extra,
  };
}

function requested(id: number, record: ApiPendingPermission) {
  return fakeEvent(
    id,
    'permission.requested',
    {
      requestId: record.id,
      source: record.source,
      sessionId: record.sessionId,
      tool: record.tool,
      ...(record.kind === undefined ? {} : { kind: record.kind }),
      paths: record.paths,
      pathCount: record.pathCount,
      deadlineAt: record.deadlineAt,
      ...(record.demandId === undefined ? {} : { demandId: record.demandId }),
    },
    { scenarioId: record.scenarioId },
  );
}

function granted(id: number, requestId: string) {
  return fakeEvent(
    id,
    'permission.granted',
    { requestId, sessionId: 'SES1', waitedMs: 1000, by: 'producer' },
    { scenarioId: 'S1' },
  );
}

interface Answer {
  readonly requestId: string;
  readonly answer: unknown;
}

/** A fake daemon that keeps the permissions of `S1` and takes the answers. */
function permissionsDaemon(initial: readonly ApiPendingPermission[]) {
  const daemon = new FakeDaemon();
  daemon.scenarios = [fakeScenario('S1', { name: 'Loja' })];
  const listed: ApiPendingPermission[] = [...initial];
  const answers: Answer[] = [];
  let failing = false;
  daemon.routes.push(({ method, url, body }) => {
    if (method === 'GET' && url.pathname === '/v1/scenarios/S1/permissions') {
      return Response.json({ enabled: true, permissions: listed });
    }
    const match = /^\/v1\/permissions\/([^/]+)\/answer$/.exec(url.pathname);
    if (method === 'POST' && match !== null) {
      if (failing) return new Response('boom', { status: 500 });
      const requestId = match[1] ?? '';
      const answer = (body as { answer?: unknown } | undefined)?.answer;
      answers.push({ requestId, answer });
      const index = listed.findIndex((item) => item.id === requestId);
      if (index >= 0) listed.splice(index, 1);
      return Response.json({ verdict: answer === 'allow' ? 'granted' : 'denied', waitedMs: 1000 });
    }
    return undefined;
  });
  return {
    daemon,
    listed,
    answers,
    fail(value: boolean): void {
      failing = value;
    },
  };
}

interface Mounted {
  readonly container: HTMLElement;
  unmount(): void;
}

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** Shows the cards of `S1` the way the chat does, on a clock the test moves. */
function Cards(props: {
  readonly session: NonNullable<ReturnType<typeof createTestSession>>;
  readonly now: () => number;
}) {
  const permissions = usePermissionCards(props.session.stores, 'S1', props.now);
  return (
    <div id="cards" data-count={permissions.cards.length}>
      {permissions.cards.map((card) => (
        <PermissionCard
          key={card.id}
          card={card}
          busy={permissions.busy.has(card.id)}
          failed={permissions.failed.has(card.id)}
          onAnswer={(choice) => {
            permissions.answer(card.id, choice);
          }}
        />
      ))}
    </div>
  );
}

async function mountCards(daemon: FakeDaemon, now: () => number): Promise<Mounted> {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const session = createTestSession(daemon.fetch.bind(daemon));
  const i18n = await createWebI18n('en');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(
      <StrictMode>
        <I18nextProvider i18n={i18n}>
          <Cards session={session} now={now} />
        </I18nextProvider>
      </StrictMode>,
    );
  });
  const result: Mounted = {
    container,
    unmount() {
      act(() => {
        root.unmount();
      });
      session.stores.close();
      container.remove();
    },
  };
  mounted = result;
  return result;
}

const cardIds = (container: HTMLElement): string[] =>
  [...container.querySelectorAll<HTMLElement>('[data-permission]')].map(
    (node) => node.dataset.permission ?? '',
  );

function button(container: HTMLElement, id: string, label: string): HTMLElement {
  const card = query(container, `[data-permission="${id}"]`);
  const found = [...card.querySelectorAll<HTMLElement>('button')].find(
    (node) => node.textContent === label,
  );
  if (found === undefined) throw new Error(`No button "${label}" in ${id}`);
  return found;
}

async function streamOpen(daemon: FakeDaemon): Promise<void> {
  await settle(
    () => daemon.requests.some((request) => request.path === '/v1/events'),
    'the stream',
  );
}

describe('the permission cards on the data of the daemon (api mode)', () => {
  it('lists the pending questions with what is asked, the deadline and the place in the queue', async () => {
    const { daemon } = permissionsDaemon([
      pending('R1', { host: 'accounts.example.test', kind: 'network' }),
      pending('R2'),
    ]);
    const app = await mountCards(daemon, () => T0);
    await settle(() => cardIds(app.container).length === 2, 'the two cards');
    expect(cardIds(app.container)).toEqual(['R1', 'R2']);
    const first = query(app.container, '[data-permission="R1"]');
    expect(first.textContent).toContain('Permission');
    expect(first.textContent).toContain('D2');
    expect(first.textContent).toContain('Write R1');
    expect(first.textContent).toContain('accounts.example.test');
    expect(first.textContent).toContain('time left 04:12');
    expect(first.textContent).toContain('1 of 2');
    expect(query(app.container, '[data-permission="R2"]').textContent).toContain('.env.test');
  });

  it('approves once: the answer goes to the route and the card goes away', async () => {
    const world = permissionsDaemon([pending('R1')]);
    const app = await mountCards(world.daemon, () => T0);
    await settle(() => cardIds(app.container).length === 1, 'the card');
    click(button(app.container, 'R1', 'Approve once'));
    await settle(() => world.answers.length === 1, 'the answer');
    expect(world.answers).toEqual([{ requestId: 'R1', answer: 'allow' }]);
    await settle(() => cardIds(app.container).length === 0, 'the card gone');
  });

  it('denies: the answer is a reject', async () => {
    const world = permissionsDaemon([pending('R1')]);
    const app = await mountCards(world.daemon, () => T0);
    await settle(() => cardIds(app.container).length === 1, 'the card');
    click(button(app.container, 'R1', 'Deny'));
    await settle(() => world.answers.length === 1, 'the answer');
    expect(world.answers).toEqual([{ requestId: 'R1', answer: 'reject' }]);
    await settle(() => cardIds(app.container).length === 0, 'the card gone');
  });

  it('keeps the card and says so when the answer fails', async () => {
    const world = permissionsDaemon([pending('R1')]);
    world.fail(true);
    const app = await mountCards(world.daemon, () => T0);
    await settle(() => cardIds(app.container).length === 1, 'the card');
    click(button(app.container, 'R1', 'Approve once'));
    await settle(
      () => app.container.querySelector('[role="alert"]') !== null,
      'the failure notice',
    );
    expect(cardIds(app.container)).toEqual(['R1']);
    expect(query(app.container, '[role="alert"]').textContent).toContain('not sent');
  });

  it('shows a question that arrives by event and drops it when another client answers', async () => {
    const world = permissionsDaemon([]);
    const app = await mountCards(world.daemon, () => T0);
    await streamOpen(world.daemon);
    const record = pending('R7');
    world.listed.push(record);
    world.daemon.push(requested(1, record));
    await settle(() => cardIds(app.container).includes('R7'), 'the card of the event');
    // The event leaves the title out: the read of the scenario brings it.
    await settle(() => app.container.textContent.includes('Write R7'), 'the title');
    world.listed.splice(0);
    world.daemon.push(granted(2, 'R7'));
    await settle(() => cardIds(app.container).length === 0, 'the card gone');
  });

  it('drops the card at its deadline, without waiting for the event', async () => {
    const world = permissionsDaemon([pending('R1')]);
    let clock = T0;
    const app = await mountCards(world.daemon, () => clock);
    await settle(() => cardIds(app.container).length === 1, 'the card');
    clock = T0 + 253_000;
    await settle(() => cardIds(app.container).length === 0, 'the card gone at the deadline');
  });
});

describe('the permission cards in the example chat (sample mode)', () => {
  async function mountSample(): Promise<Mounted> {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const i18n = await createWebI18n('en');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    act(() => {
      root.render(
        <StrictMode>
          <I18nextProvider i18n={i18n}>
            <ApiContext.Provider value={undefined}>
              <Chat workOn={false} onToggleWork={() => undefined} />
            </ApiContext.Provider>
          </I18nextProvider>
        </StrictMode>,
      );
    });
    const result: Mounted = {
      container,
      unmount() {
        act(() => {
          root.unmount();
        });
        container.remove();
      },
    };
    mounted = result;
    return result;
  }

  it('draws the two cards of the mockup and counts them with the decision', async () => {
    const app = await mountSample();
    expect(cardIds(app.container)).toEqual(['pm1', 'pm2']);
    const first = query(app.container, '#decision ~ .decision.perm');
    expect(first.textContent).toContain('accounts.google.com');
    expect(query(app.container, '#pend').textContent).toBe('3 decisions pending');
  });

  it('marks a card as answered and lowers the count', async () => {
    const app = await mountSample();
    click(button(app.container, 'pm1', 'Approve once'));
    const card = query(app.container, '[data-permission="pm1"]');
    expect(card.classList.contains('done')).toBe(true);
    expect(card.textContent).toContain('You chose:');
    expect(query(app.container, '#pend').textContent).toBe('2 decisions pending');
    click(button(app.container, 'pm2', 'Deny'));
    expect(query(app.container, '#pend').textContent).toBe('1 decision pending');
  });
});
