// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError, dropPermission, settlePermissions } from '@otheater/client';
import type { ApiPendingPermission } from '@otheater/protocol';
import {
  cleanupApps,
  renderApp,
  TEST_UI_SETTINGS,
  waitFor,
  type RenderedApp,
} from '../ink.test-support.js';
import { fakeOnline, seedStores, type FakeOnline } from '../layout.test-support.js';

/**
 * The card of a permission asked by an Actor in the chat panel (Phase 12, P15, parte 2), over
 * `ink-testing-library`. The fake daemon holds the store `permissions` (what the events and the read
 * of the scenario would fill) and the test stubs the answer of the API.
 */

afterEach(cleanupApps);

const SIZE = { columns: 140, rows: 42 };
const ESC = '\x1b';
const CTRL_O = '\x0f';

function pending(id: string, extra: Partial<ApiPendingPermission> = {}): ApiPendingPermission {
  const requestedAt = new Date(Date.now() - 1000).toISOString();
  return {
    id,
    scenarioId: 'S1',
    source: 'attempt',
    sessionId: 'sess-1',
    demandId: 'D3',
    title: 'Edit .env.test',
    tool: 'edit',
    kind: 'edit',
    paths: ['.env.test'],
    pathCount: 1,
    requestedAt,
    deadlineAt: new Date(Date.now() + 300_000).toISOString(),
    ...extra,
  };
}

interface Open {
  readonly app: RenderedApp;
  readonly online: FakeOnline;
  readonly scenarioId: string;
  /** Puts the questions in the store of the scenario the chat is on. */
  readonly give: (...items: ApiPendingPermission[]) => void;
}

async function open(): Promise<Open> {
  const online = fakeOnline();
  seedStores(online.stores);
  const app = await renderApp({
    connector: online.connector,
    size: SIZE,
    settings: TEST_UI_SETTINGS,
  });
  await app.waitForText('127.0.0.1');
  await waitFor(() => (online.chat.sockets.size > 0 ? true : undefined), 'a chat socket');
  const [scenarioId] = [...online.chat.sockets.keys()];
  if (scenarioId === undefined) throw new Error('the chat has no scenario');
  const give = (...items: ApiPendingPermission[]): void => {
    online.stores.permissions.setState((state) => ({
      ...state,
      byScenario: {
        ...state.byScenario,
        [scenarioId]: items.map((item) => ({ ...item, scenarioId })),
      },
    }));
  };
  return { app, online, scenarioId, give };
}

describe('the card of a permission asked', () => {
  it('shows what is asked, the paths, the deadline and the keys', async () => {
    const { app, give } = await open();
    give(pending('R1'));
    const frame = await app.waitForText('Permission asked');
    expect(frame).toContain('D3 (1 of 1)');
    expect(frame).toContain('Edit .env.test');
    expect(frame).toContain('.env.test');
    expect(frame).toMatch(/0[45]:\d\d/);
    expect(frame).toContain('Approve once');
    expect(frame).toContain('Deny');
  });

  it('says it reads the request while the title is not known', async () => {
    const { app, give } = await open();
    give(pending('R1', { title: '' }));
    await app.waitForText('reading the request');
  });

  it('shows a question with no deadline', async () => {
    const { app, give } = await open();
    give(pending('R1', { deadlineAt: null }));
    await app.waitForText('no deadline');
  });

  it('approves once with `a`, sends the answer of the API and takes the card away', async () => {
    const { app, online, give } = await open();
    const answer = vi
      .spyOn(online.client, 'answerPermission')
      .mockResolvedValue({ verdict: 'granted', waitedMs: 10 });
    give(pending('R1'));
    await app.waitForText('Permission asked');
    app.press('a');
    await waitFor(() => (answer.mock.calls.length > 0 ? true : undefined), 'the answer');
    expect(answer).toHaveBeenCalledWith('R1', 'allow');
    const frame = await waitFor(() => {
      const now = app.frame();
      return now.includes('Permission asked') ? undefined : now;
    }, 'the card gone');
    expect(frame).not.toContain('Approve once');
  });

  it('denies with `r`', async () => {
    const { app, online, give } = await open();
    const answer = vi
      .spyOn(online.client, 'answerPermission')
      .mockResolvedValue({ verdict: 'denied', waitedMs: 10 });
    give(pending('R1'));
    await app.waitForText('Permission asked');
    app.press('r');
    await waitFor(() => (answer.mock.calls.length > 0 ? true : undefined), 'the answer');
    expect(answer).toHaveBeenCalledWith('R1', 'reject');
  });

  it('answers the oldest question first and shows the next one after it', async () => {
    const { app, online, give } = await open();
    const answer = vi
      .spyOn(online.client, 'answerPermission')
      .mockResolvedValue({ verdict: 'granted', waitedMs: 10 });
    give(
      pending('R1', { demandId: 'D1', title: 'Edit first.txt' }),
      pending('R2', { demandId: 'D2', title: 'Edit second.txt' }),
    );
    const first = await app.waitForText('Edit first.txt');
    expect(first).toContain('D1 (1 of 2)');
    app.press('1');
    await waitFor(() => (answer.mock.calls.length > 0 ? true : undefined), 'the answer');
    expect(answer).toHaveBeenCalledWith('R1', 'allow');
    const next = await app.waitForText('Edit second.txt');
    expect(next).toContain('D2 (1 of 1)');
  });

  it('is set aside with Esc and opened again with the decision key, sending nothing', async () => {
    const { app, online, give } = await open();
    const answer = vi.spyOn(online.client, 'answerPermission');
    give(pending('R1'));
    await app.waitForText('Permission asked');
    app.press(ESC);
    const aside = await app.waitForText('Permission waiting for you (1)');
    expect(aside).not.toContain('Approve once');
    expect(answer).not.toHaveBeenCalled();
    app.press(CTRL_O);
    await app.waitForText('Approve once');
  });

  it('goes away by itself when another client answers (the event takes it out of the store)', async () => {
    const { app, online, give } = await open();
    give(pending('R1'));
    await app.waitForText('Permission asked');
    online.stores.permissions.setState((state) => dropPermission(state, 'R1'), true);
    const frame = await waitFor(() => {
      const now = app.frame();
      return now.includes('Permission asked') ? undefined : now;
    }, 'the card gone');
    expect(frame).not.toContain('Approve once');
  });

  it('goes away when the deadline comes, without waiting for the event', async () => {
    const { app, give } = await open();
    give(pending('R1', { deadlineAt: new Date(Date.now() + 1200).toISOString() }));
    await app.waitForText('Permission asked');
    await waitFor(() => (app.frame().includes('Permission asked') ? undefined : true), 'expiry');
  });

  it('keeps the card and says so when the answer fails', async () => {
    const { app, online, give } = await open();
    const answer = vi.spyOn(online.client, 'answerPermission').mockRejectedValue(new Error('boom'));
    give(pending('R1'));
    await app.waitForText('Permission asked');
    app.press('a');
    await waitFor(() => (answer.mock.calls.length > 0 ? true : undefined), 'the answer');
    await app.settle();
    expect(app.frame()).toContain('Approve once');
    expect(Object.values(online.stores.permissions.getState().byScenario).flat()).toHaveLength(1);
  });

  it('takes the card away when the question is already gone (not_found)', async () => {
    const { app, online, give } = await open();
    vi.spyOn(online.client, 'answerPermission').mockRejectedValue(
      new ApiRequestError({
        status: 404,
        body: { code: 'not_found', message: 'no longer waiting' },
      }),
    );
    give(pending('R1'));
    await app.waitForText('Permission asked');
    app.press('a');
    await waitFor(() => (app.frame().includes('Permission asked') ? undefined : true), 'card gone');
  });

  it('lets the read of the scenario fill the title that the event leaves out', async () => {
    const { app, online, scenarioId, give } = await open();
    give(pending('R1', { title: '' }));
    await app.waitForText('reading the request');
    online.stores.permissions.setState((state) =>
      settlePermissions(state, scenarioId, state.stale[scenarioId] ?? 0, {
        enabled: true,
        permissions: [pending('R1', { scenarioId, title: 'Edit the secret file' })],
      }),
    );
    await app.waitForText('Edit the secret file');
  });
});
