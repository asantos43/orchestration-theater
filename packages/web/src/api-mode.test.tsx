// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  click,
  createTestSession,
  FakeDaemon,
  fakeDecision,
  fakePlay,
  fakeScenario,
  mountApp,
  query,
  scenarioCreatedEvent,
  settle,
  type MountedApp,
} from './test-support.js';

/** The side bar with the data of the daemon (`api` mode) and with the mockup's examples (`sample`). */

let app: MountedApp | undefined;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  app?.unmount();
  app = undefined;
});

function names(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[data-sec="cen"] .item .nm > div')].map(
    (node) => node.textContent,
  );
}

function row(container: HTMLElement, name: string): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>('[data-sec="cen"] .item')].find(
    (item) => item.querySelector('.nm > div')?.textContent === name,
  );
  if (found === undefined) throw new Error(`No scenario row named ${name}`);
  return found;
}

function populated(): FakeDaemon {
  const daemon = new FakeDaemon();
  daemon.head = 5;
  daemon.scenarios = [
    fakeScenario('S1', { name: 'Loja', updatedAt: 3 }),
    fakeScenario('S2', { name: 'Relatorio', kind: 'task', updatedAt: 2 }),
    fakeScenario('S3', { name: 'Pesquisa', kind: 'chat', updatedAt: 1 }),
    fakeScenario('S4', { name: 'Guardado', state: 'archived' }),
  ];
  daemon.plays = [fakePlay('P1', 'S1')];
  daemon.decisions.set('S2', [fakeDecision('D1', 'S2')]);
  return daemon;
}

describe('the side bar in the api data mode', () => {
  it('lists the scenarios of the daemon, with the marks of the client model', async () => {
    const daemon = populated();
    app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
    const { container } = app;
    await settle(() => names(container).length === 3, 'the scenarios');

    expect(names(container)).toEqual(['Loja', 'Relatorio', 'Pesquisa']);
    // A play is open: running. A pending decision: waiting. Nothing: idle.
    expect(row(container, 'Loja').querySelector('.dot')?.className).toBe('dot run');
    expect(row(container, 'Loja').querySelector('small')?.textContent).toBe('running');
    expect(row(container, 'Relatorio').querySelector('.dot')?.className).toBe('dot wait');
    expect(row(container, 'Relatorio').querySelector('small')?.textContent).toBe('waiting for you');
    expect(row(container, 'Pesquisa').querySelector('.dot')?.className).toBe('dot');
    expect(row(container, 'Pesquisa').querySelector('.ic')?.className).toBe('ic c');
    // None of the mockup's examples is left.
    expect(query(container, '[data-sec="cen"]').textContent).not.toContain('loja-api');
  });

  it('reads the API with the cookie, with no Authorization', async () => {
    const daemon = populated();
    app = await mountApp({ session: createTestSession(daemon.fetch) });
    const { container } = app;
    await settle(() => names(container).length === 3, 'the scenarios');
    expect(daemon.requests.length).toBeGreaterThan(0);
    for (const request of daemon.requests) {
      expect(request.headers.has('authorization'), request.path).toBe(false);
      expect(request.credentials, request.path).toBe('same-origin');
    }
  });

  it('adds a scenario when the event stream says one was created', async () => {
    const daemon = populated();
    app = await mountApp({ session: createTestSession(daemon.fetch) });
    const { container } = app;
    await settle(() => names(container).length === 3, 'the scenarios');
    await settle(
      () => daemon.requests.some((request) => request.path === '/v1/events'),
      'the stream',
    );

    const created = fakeScenario('S5', { name: 'Nova', updatedAt: 9 });
    daemon.scenarios.push(created);
    daemon.push(scenarioCreatedEvent(6, created));
    await settle(() => names(container).includes('Nova'), 'the new scenario');
    expect(names(container)[0]).toBe('Nova');
  });

  it('filters by kind with the chips', async () => {
    const daemon = populated();
    app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
    const { container } = app;
    await settle(() => names(container).length === 3, 'the scenarios');

    const chip = [...container.querySelectorAll<HTMLElement>('.filters .chip')].find(
      (node) => node.textContent === 'Tasks',
    );
    if (chip === undefined) throw new Error('No Tasks chip');
    click(chip);
    expect(names(container)).toEqual(['Relatorio']);
  });

  it('shows the daemon address and follows the state of the connection', async () => {
    const daemon = populated();
    const session = createTestSession(daemon.fetch);
    app = await mountApp({ locale: 'en', session });
    const { container } = app;
    expect(query(container, '.daemon .lbl').textContent).toBe('Daemon · 127.0.0.1:7777');
    await settle(
      () => container.querySelector('.daemon .dot')?.className === 'dot ok',
      'the connection',
    );
    act(() => {
      session.stores.close();
    });
    expect(query(container, '.daemon .dot').className).toBe('dot err');
  });

  it('says there is nothing yet when the daemon has no scenario', async () => {
    const daemon = new FakeDaemon();
    app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
    const { container } = app;
    await settle(() => container.textContent.includes('No scenarios yet'), 'the empty list');
    expect(names(container)).toEqual([]);
  });
});

describe('the side bar in the sample data mode', () => {
  it('shows the examples of the mockup and asks the daemon for nothing', async () => {
    app = await mountApp({ locale: 'en' });
    const { container } = app;
    expect(names(container)).toEqual([
      'loja-api',
      'relatorio-mensal',
      'app-mobile',
      'pesquisa-acp',
      'migracao-db',
    ]);
    expect(row(container, 'loja-api').className).toBe('item on');
    expect(query(container, '.daemon .lbl').textContent).toBe('Daemon · 127.0.0.1:7420');
    // The chips only mark themselves, as in the mockup.
    const chip = [...container.querySelectorAll<HTMLElement>('.filters .chip')].find(
      (node) => node.textContent === 'Tasks',
    );
    if (chip === undefined) throw new Error('No Tasks chip');
    click(chip);
    expect(names(container)).toHaveLength(5);
  });
});
