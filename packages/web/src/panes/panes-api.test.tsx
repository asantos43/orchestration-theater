// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import type { ApiBudget, ApiDemandDiff, ApiUsage, TrajectoryEvent } from '@otheater/protocol';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAMPLE_QUOTA_CARDS } from '../sample.js';
import {
  click,
  createTestSession,
  FakeDaemon,
  fakeDemand,
  fakeEvent,
  fakePlay,
  fakeProfile,
  fakeQuota,
  fakeScenario,
  mountApp,
  query,
  settle,
  type MountedApp,
} from '../test-support.js';

/**
 * The three panes of P8 (Overview, Trajectories and Usage) over the fake daemon (`api` data mode)
 * and in the `sample` mode. Everything the panes show comes from the stores or from the two REST
 * reads of the Usage; nothing real runs.
 */

let app: MountedApp | undefined;

beforeAll(() => {
  // The graph library measures its boxes with these; happy-dom has no layout to give.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {
        /* no layout to observe */
      }
      unobserve(): void {
        /* no layout to observe */
      }
      disconnect(): void {
        /* no layout to observe */
      }
    },
  );
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22 = 1;
    },
  );
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  app?.unmount();
  app = undefined;
});

const NOW = Date.now();

function pane(container: HTMLElement, id: string): HTMLElement {
  return query(container, `.pane[data-pane="${id}"]`);
}

function texts(root: ParentNode, selector: string): string[] {
  return [...root.querySelectorAll(selector)].map((node) => node.textContent);
}

function scenarioRow(container: HTMLElement, name: string): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>('[data-sec="cen"] .item')].find(
    (item) => item.querySelector('.nm > div')?.textContent === name,
  );
  if (found === undefined) throw new Error(`No scenario row named ${name}`);
  return found;
}

/** A scenario `S1` ("Loja") with one open play `P1` in execution, three demands and two accounts. */
function populated(): FakeDaemon {
  const daemon = new FakeDaemon();
  daemon.head = 5;
  daemon.scenarios = [fakeScenario('S1', { name: 'Loja' }), fakeScenario('S2', { name: 'Vazio' })];
  const play = fakePlay('P1', 'S1', { state: 'EXECUTING', need: 'Add checkout' });
  daemon.plays = [play];
  daemon.details.set('P1', {
    play,
    stages: [],
    demands: [
      fakeDemand('P1', 'D1', 'approved'),
      fakeDemand('P1', 'D2', 'running', { dependsOn: ['D1'] }),
      fakeDemand('P1', 'D3', 'pending', { dependsOn: ['D2'] }),
    ],
  });
  daemon.profiles = [
    fakeProfile(
      fakeQuota('codex/main', {
        windows: [
          {
            window: '5h',
            usedPercent: 40,
            resetsAt: NOW + 3_600_000,
            observedAt: NOW,
            source: 'statusline',
            fresh: true,
          },
        ],
      }),
    ),
    fakeProfile(fakeQuota('claude-code/work', { state: 'unknown', reason: 'no reading' })),
  ];
  return daemon;
}

async function mountSelected(daemon: FakeDaemon, name = 'Loja'): Promise<HTMLElement> {
  app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
  const { container } = app;
  await settle(
    () => container.querySelectorAll('[data-sec="cen"] .item').length > 0,
    'the scenarios',
  );
  click(scenarioRow(container, name));
  return container;
}

describe('the Overview in the api data mode', () => {
  it('asks to pick a scenario before showing a play', async () => {
    const daemon = populated();
    app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
    const { container } = app;
    await settle(
      () => pane(container, 'overview').textContent.includes('Pick a scenario'),
      'the note',
    );
    expect(pane(container, 'overview').querySelector('.pipe')).toBeNull();
  });

  it('says a scenario has no play yet', async () => {
    const container = await mountSelected(populated(), 'Vazio');
    await settle(
      () => pane(container, 'overview').textContent.includes('no play yet'),
      'the note of a scenario with no play',
    );
  });

  it('draws the pipeline, the demands and the quotas of the selected scenario', async () => {
    const container = await mountSelected(populated());
    const overview = pane(container, 'overview');
    await settle(() => overview.querySelectorAll('.dnode').length === 3, 'the three demands');

    expect(query(overview, '.pipe .st.cur span').textContent).toBe('Execution');
    expect(overview.querySelectorAll('.pipe .st.done').length).toBeGreaterThan(0);
    expect(overview.textContent).toContain('Need: Add checkout');

    const nodes = [...overview.querySelectorAll('.dnode')].map((node) => ({
      className: node.className,
      text: node.textContent,
    }));
    expect(nodes.map((node) => node.className)).toEqual([
      'dnode n-ok',
      'dnode n-run',
      'dnode n-wait',
    ]);
    expect(nodes[0]?.text).toContain('D1 · Demand D1');
    expect(nodes[2]?.text).toContain('waits for D2');

    await settle(() => overview.querySelectorAll('.quotas .q').length === 2, 'the quotas');
    const quotas = texts(overview, '.quotas .q .h');
    expect(quotas[0]).toContain('claude-code/work');
    expect(quotas[0]).toContain('no reading');
    expect(quotas[1]).toContain('codex/main');
    expect(overview.textContent).toContain('60% left');
    expect(overview.textContent).toContain('read at the first session');
  });

  it('says there are no active actors and no events before anything happens', async () => {
    const container = await mountSelected(populated());
    const overview = pane(container, 'overview');
    await settle(() => overview.querySelectorAll('.dnode').length === 3, 'the demands');
    expect(overview.textContent).toContain('No active actors.');
    expect(overview.textContent).toContain('No events yet.');
  });

  it('follows the stream: an event shows in the list and moves its demand', async () => {
    const daemon = populated();
    const container = await mountSelected(daemon);
    const overview = pane(container, 'overview');
    await settle(() => overview.querySelectorAll('.dnode').length === 3, 'the demands');
    await settle(
      () => daemon.requests.some((request) => request.path === '/v1/events'),
      'the stream',
    );

    daemon.push(
      fakeEvent(
        6,
        'demand.transitioned',
        { playId: 'P1', demandId: 'D3', from: 'pending', to: 'running' },
        { scenarioId: 'S1', playId: 'P1' },
      ),
    );
    await settle(
      () => texts(overview, '.ev code').includes('demand.transitioned'),
      'the event in the list',
    );
    await settle(
      () => overview.querySelectorAll('.dnode')[2]?.className === 'dnode n-run',
      'the demand running',
    );
  });

  it('shows the quota of an account that was exhausted in red', async () => {
    const daemon = populated();
    daemon.profiles = [
      fakeProfile(
        fakeQuota('codex/main', {
          state: 'exhausted',
          authorizes: false,
          cause: 'quota',
          windows: [
            {
              window: '7d',
              usedPercent: 100,
              resetsAt: NOW + 86_400_000 * 2,
              observedAt: NOW,
              source: 'statusline',
              fresh: true,
            },
          ],
        }),
      ),
    ];
    const container = await mountSelected(daemon);
    const overview = pane(container, 'overview');
    await settle(() => overview.querySelectorAll('.quotas .q').length === 1, 'the quota');
    expect(query(overview, '.quotas .q .h .badge').textContent).toBe('exhausted');
    expect(query(overview, '.quotas .q .bar i').className).toBe('e');
    expect(overview.textContent).toContain('7 days');
  });
});

describe('the Overview in the sample data mode', () => {
  it('keeps the mockup boxes and adds the quota card of the mockup', async () => {
    app = await mountApp({ locale: 'en' });
    const overview = pane(app.container, 'overview');
    expect(overview.querySelectorAll('.pipe .st').length).toBeGreaterThan(0);
    expect(overview.querySelectorAll('.quotas .q')).toHaveLength(SAMPLE_QUOTA_CARDS.length);
    expect(overview.querySelector('.dag-flow')).toBeNull();
  });
});

/** The events of a play of the `fake-agent` as the log keeps them: one attempt, two turns, a tool. */
function playEvents(): TrajectoryEvent[] {
  const event = (
    id: number,
    type: string,
    payload: TrajectoryEvent['payload'],
  ): TrajectoryEvent => ({
    id,
    type,
    timestamp: 1_000 + id * 100,
    payload,
    playId: 'P1',
    attemptId: 'P1/a/1',
  });
  const message = (id: number, text: string): TrajectoryEvent =>
    event(id, 'session.update', {
      update: { kind: 'agent_message_chunk', content: { type: 'text', text } },
    });
  return [
    event(1, 'session.opened', { demandId: 'D1' }),
    message(2, 'Writing the file'),
    event(3, 'session.update', {
      update: {
        kind: 'tool_call',
        toolCallId: 't1',
        title: 'Write notes.txt',
        toolKind: 'edit',
        status: 'pending',
        locations: [{ path: 'notes.txt' }],
      },
    }),
    event(4, 'session.update', {
      update: { kind: 'tool_call_update', toolCallId: 't1', status: 'completed' },
    }),
    event(5, 'session.prompt_finished', { stopReason: 'end_turn' }),
    message(6, 'All done'),
    event(7, 'session.prompt_finished', { stopReason: 'end_turn' }),
    event(8, 'session.closed', { reason: 'done' }),
    event(9, 'attempt.submitted', { demandId: 'D1', branch: 'otheater/P1/a1' }),
    event(10, 'demand.transitioned', { demandId: 'D1', from: 'running', to: 'integrated' }),
  ];
}

const DIFF: ApiDemandDiff = {
  playId: 'P1',
  demandId: 'D1',
  attemptId: 'P1/a/1',
  available: true,
  unavailable: null,
  diff: ['--- /dev/null', '+++ b/notes.txt', '@@ -0,0 +1 @@', '+written by the fake Actor'].join(
    '\n',
  ),
  truncated: false,
};

function withTrajectory(): FakeDaemon {
  const daemon = populated();
  // The route answers the whole envelope of each event, with its schema version.
  daemon.answers.set('/v1/plays/P1/trajectory', {
    items: playEvents().map((item) => ({ ...item, schemaVersion: 1 })),
    nextCursor: null,
  });
  daemon.answers.set('/v1/plays/P1/demands/D1/diff', DIFF);
  return daemon;
}

describe('the Trajectories in the api data mode', () => {
  it('asks to pick a scenario, then says when it has no play', async () => {
    const daemon = withTrajectory();
    app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
    const { container } = app;
    await settle(
      () => pane(container, 'trajectories').textContent.includes('Pick a scenario'),
      'the first note',
    );
    await settle(
      () => container.querySelectorAll('[data-sec="cen"] .item').length === 2,
      'the scenarios',
    );
    click(scenarioRow(container, 'Vazio'));
    await settle(
      () => pane(container, 'trajectories').textContent.includes('no play yet'),
      'the second note',
    );
  });

  it('lists the attempt and shows its steps, its diff and the transitions', async () => {
    const container = await mountSelected(withTrajectory());
    const trajectories = pane(container, 'trajectories');
    await settle(
      () => trajectories.querySelectorAll('.att button:not(.btn)').length === 1,
      'the attempt',
    );

    const attempt = query(trajectories, '.att button:not(.btn)');
    expect(query(attempt, 'b').textContent).toBe('D1 · attempt 1');
    expect(query(attempt, 'small').textContent).toBe('ended · 2 turns');
    expect(trajectories.textContent).toContain('Play P1');

    const titles = texts(trajectories, '.steps details.step > summary');
    expect(titles.some((title) => title.includes('Writing the file'))).toBe(true);
    expect(titles.some((title) => title.includes('Write notes.txt'))).toBe(true);
    expect(titles.some((title) => title.includes('All done'))).toBe(true);
    expect(query(trajectories, '.steps span.k.edit').textContent).toBe('tool');

    await settle(
      () =>
        trajectories.querySelector('.steps details.diff pre')?.textContent.includes('+written') ===
        true,
      'the diff',
    );
    expect(query(trajectories, '.steps details.diff summary').textContent).toContain(
      'Changes of D1',
    );
    expect(query(trajectories, '.steps details.diff .add').textContent).toContain(
      '+written by the fake Actor',
    );
    expect(trajectories.textContent).toContain('Demand transitions');
  });

  it('says the diff is unavailable when the daemon says so', async () => {
    const daemon = withTrajectory();
    daemon.answers.set('/v1/plays/P1/demands/D1/diff', {
      ...DIFF,
      available: false,
      unavailable: 'no_vcs',
      diff: '',
    });
    const container = await mountSelected(daemon);
    const trajectories = pane(container, 'trajectories');
    await settle(
      () => trajectories.textContent.includes('does not use git'),
      'the unavailable note',
    );
  });

  it('shows the error when the history cannot be read', async () => {
    const daemon = populated();
    const container = await mountSelected(daemon);
    const trajectories = pane(container, 'trajectories');
    await settle(
      () => trajectories.textContent.includes('Could not read the trajectory'),
      'the failure',
    );
  });

  it('tells when the ATIF export fails', async () => {
    const container = await mountSelected(withTrajectory());
    const trajectories = pane(container, 'trajectories');
    await settle(() => trajectories.querySelectorAll('.att button').length === 2, 'the attempt');
    const exportButton = query(trajectories, '.att button.btn');
    expect(exportButton.textContent).toBe('Export ATIF v1.8');
    click(exportButton);
    await settle(
      () => trajectories.textContent.includes('Could not export the ATIF'),
      'the export failure',
    );
  });
});

describe('the Chat entry of the Trajectories in the api data mode (#568, N419)', () => {
  /** The turns of the Director as the log keeps them: the scenario is the play. */
  function chatEvents(scenarioId: string): TrajectoryEvent[] {
    const event = (
      id: number,
      type: string,
      payload: TrajectoryEvent['payload'],
      attemptId: string,
    ): TrajectoryEvent => ({
      id,
      type,
      timestamp: 2_000 + id * 100,
      payload,
      playId: scenarioId,
      attemptId,
    });
    const director = `director/${scenarioId}`;
    return [
      event(
        21,
        'session.update',
        {
          update: {
            kind: 'agent_message_chunk',
            content: { type: 'text', text: 'Hello, Producer' },
          },
        },
        director,
      ),
      event(22, 'session.prompt_finished', { stopReason: 'end_turn' }, director),
    ];
  }

  function withChat(daemon: FakeDaemon, scenarioId: string): FakeDaemon {
    daemon.answers.set(`/v1/scenarios/${scenarioId}/trajectory`, {
      items: chatEvents(scenarioId).map((item) => ({ ...item, schemaVersion: 1 })),
      nextCursor: null,
    });
    return daemon;
  }

  it('without a play, the pane shows the chat: the turns of the Director', async () => {
    const container = await mountSelected(withChat(withTrajectory(), 'S2'), 'Vazio');
    const trajectories = pane(container, 'trajectories');
    await settle(() => trajectories.textContent.includes('Hello, Producer'), 'the chat');
    expect(trajectories.textContent).toContain('no play yet');
    expect(query(trajectories, '.att button:not(.btn) b').textContent).toBe('Director');
    expect(query(trajectories, '[role="tab"][aria-selected="true"]').textContent).toBe('Chat');
    expect(query(trajectories, '.att button.btn')).toHaveProperty('disabled', true);
  });

  it('with a play, the pane follows the play, and the Chat entry switches to the chat', async () => {
    const container = await mountSelected(withChat(withTrajectory(), 'S1'));
    const trajectories = pane(container, 'trajectories');
    await settle(
      () => trajectories.querySelector('.att button:not(.btn) b')?.textContent === 'D1 · attempt 1',
      'the play',
    );
    const tabs = [...trajectories.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Chat', 'Play P1']);
    const chatTab = tabs[0];
    if (!(chatTab instanceof HTMLElement)) throw new Error('no Chat entry');
    click(chatTab);
    await settle(() => trajectories.textContent.includes('Hello, Producer'), 'the chat');
    expect(trajectories.textContent).not.toContain('Demand transitions');
  });
});

describe('the Trajectories in the sample data mode', () => {
  it('keeps the mockup look: attempts at the left, steps at the right', async () => {
    app = await mountApp({ locale: 'en' });
    const trajectories = pane(app.container, 'trajectories');
    expect(trajectories.querySelectorAll('.traj .att button').length).toBeGreaterThan(1);
    expect(trajectories.querySelectorAll('.traj .steps details.step').length).toBeGreaterThan(0);
  });
});

const TOTALS = {
  turns: 3,
  inputTokens: 12_000,
  outputTokens: 800,
  cachedTokens: 4_000,
  realUsd: 0,
  apiEquivalentUsd: 0.5,
  unknownCostTurns: 0,
  complete: true,
};

const USAGE: ApiUsage = {
  totals: TOTALS,
  by: 'profile',
  groups: [
    { key: 'codex/main', totals: TOTALS },
    { key: null, totals: { ...TOTALS, turns: 1, realUsd: 1.5 } },
  ],
};

const BUDGET: ApiBudget = {
  timezone: 'America/Sao_Paulo',
  unknownCost: 'block',
  onCapChange: 'keep',
  caps: [
    {
      scope: 'profile',
      id: 'codex/main',
      period: 'day',
      limitUsd: 10,
      spentUsd: 10,
      remainingUsd: 0,
      endsAt: NOW + 3_600_000,
      unknownCostTurns: 0,
      blockedByUnknownCost: false,
    },
  ],
  exceeded: [{ profile: 'codex/main', resetsAt: NOW + 3_600_000, onExceeded: 'wait' }],
};

function withUsage(): FakeDaemon {
  const daemon = populated();
  daemon.answers.set('/v1/usage', USAGE);
  daemon.answers.set('/v1/budget', BUDGET);
  return daemon;
}

describe('the Usage in the api data mode', () => {
  it('shows the totals, the groups, the caps and the quota signals', async () => {
    const daemon = withUsage();
    app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
    const usage = pane(app.container, 'usage');
    await settle(() => usage.textContent.includes('3 turns'), 'the totals');

    expect(usage.textContent).toContain('12.0k in');
    expect(usage.textContent).toContain('API equivalent US$ 0.5000');
    expect(usage.textContent).toContain('updated');

    const groupRows = usage.querySelector('.card')?.querySelectorAll('tbody tr');
    expect(groupRows).toHaveLength(2);
    expect(usage.textContent).toContain('codex/main');
    expect(usage.textContent).toContain('(no key)');

    // The caps: the one spent is marked, with the way out of it.
    expect(usage.textContent).toContain('The cap of codex/main is exceeded');
    expect(query(usage, '.bar.cap i').className).toBe('e');
    expect(texts(usage, '.badge')).toContain('exceeded');

    // The signals come from the quota store.
    await settle(() => usage.textContent.includes('statusline'), 'the signal sources');
    expect(texts(usage, 'td .badge')).toContain('high');
  });

  it('reads again with the group the person picks', async () => {
    const daemon = withUsage();
    app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
    const usage = pane(app.container, 'usage');
    await settle(() => usage.textContent.includes('3 turns'), 'the totals');
    const before = daemon.requests.filter((request) => request.path === '/v1/usage').length;

    const executor = [...usage.querySelectorAll<HTMLElement>('.usage-toolbar button')].find(
      (button) => button.textContent === 'Executor',
    );
    if (executor === undefined) throw new Error('No Executor button');
    expect(executor.getAttribute('aria-pressed')).toBe('false');
    click(executor);
    expect(executor.getAttribute('aria-pressed')).toBe('true');
    await settle(
      () => daemon.requests.filter((request) => request.path === '/v1/usage').length > before,
      'the new read',
    );
  });

  it('says a failed read and keeps no stale numbers when it had none', async () => {
    const daemon = populated();
    app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
    const usage = pane(app.container, 'usage');
    await settle(() => usage.textContent.includes('The usage read failed'), 'the failure note');
    expect(usage.textContent).not.toContain('3 turns');
  });
});

describe('the Usage in the sample data mode', () => {
  it('keeps the mockup tables', async () => {
    app = await mountApp({ locale: 'en' });
    const usage = pane(app.container, 'usage');
    expect(usage.querySelectorAll('table').length).toBeGreaterThanOrEqual(3);
    expect(usage.querySelector('.usage-toolbar')).toBeNull();
  });
});
