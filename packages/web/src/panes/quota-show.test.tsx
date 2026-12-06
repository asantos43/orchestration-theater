// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import type { ApiProfile } from '@otheater/protocol';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TabRegistry } from '../registry.js';
import { SAMPLE_SUBSCRIPTIONS } from '../sample.js';
import {
  click,
  createTestSession,
  FakeDaemon,
  fakeProfile,
  fakeQuota,
  mountApp,
  query,
  settle,
  type MountedApp,
} from '../test-support.js';
import { SettingsPane } from './SettingsPane.js';
import { subscriptionRows } from '../sidebar-subs.js';

/*
 * `ui.quota.show` in the web (issue #622, N443): the Subscriptions of the Settings, the side bar and the
 * Overview read the same key of `GET /v1/config`, so one account says the same thing on the three
 * screens. `remaining` (default) is what is left of a window, `used` is the part used.
 */

let app: MountedApp | undefined;

beforeAll(() => {
  // The graph of the Overview measures its boxes with these; happy-dom has no layout to give.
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

function window(name: string, usedPercent: number) {
  return {
    window: name,
    usedPercent,
    resetsAt: NOW + 3_600_000,
    observedAt: NOW,
    source: 'statusline' as const,
    fresh: true,
  };
}

/** One account of a plan: 40% of the 5 hour window and 10% of the week used. */
function planProfile(): ApiProfile {
  return fakeProfile(fakeQuota('codex/main', { windows: [window('5h', 40), window('7d', 10)] }));
}

function daemonWith(show: unknown): FakeDaemon {
  const daemon = new FakeDaemon();
  daemon.head = 5;
  daemon.profiles = [planProfile()];
  // The page of the Settings reads the Executors and the roles too.
  daemon.answers.set('/v1/executors', { items: [], nextCursor: null });
  daemon.answers.set('/v1/roles', {
    preset: 'balanced',
    capabilityCheck: 'warn',
    allowedProfiles: null,
    roles: [],
    notes: [],
  });
  if (show !== undefined) daemon.config = { ui: { quota: { show } } };
  return daemon;
}

function openTab(mounted: MountedApp, id: string): void {
  click(query(mounted.container, '#menu-add .ib'));
  click(query(mounted.container, `#menu-pop [data-open="${id}"]`));
}

/** The text of the plan row of the side bar (`5h% · 7d%`) and the width of its two bars. */
function sidebarPlan(container: HTMLElement): { text: string; bars: string[]; title: string } {
  const row = query(container, '[data-sec="ass"] .sub');
  return {
    text: query(row, '.row > span:nth-child(2)').textContent.replace(/\s+/g, ' ').trim(),
    bars: [...row.querySelectorAll<HTMLElement>('.bar i')].map((bar) => bar.style.width),
    title: row.getAttribute('title') ?? '',
  };
}

describe('subscriptionRows', () => {
  const profile = planProfile();
  // No reading in the store: the quota the list of accounts brought is used.
  const quotas = {};

  it('says what is left by default, with the bars and the numbers of the same mode', () => {
    const [row] = subscriptionRows([profile], quotas, 'en', 'no reading');
    expect(row).toMatchObject({ five: 60, fiveUsed: 40, week: 90, show: 'remaining' });
  });

  it('says what was used when the key says used', () => {
    const [row] = subscriptionRows([profile], quotas, 'en', 'no reading', 'used');
    expect(row).toMatchObject({ five: 40, fiveUsed: 40, week: 10, show: 'used' });
  });

  it('writes the text of an account of an API in the same mode', () => {
    const api = fakeProfile(fakeQuota('openai/key', { windows: [window('daily', 25)] }));
    const apiRecord: ApiProfile = { ...api, profile: { ...api.profile, kind: 'api' } };
    const apiQuotas = {};
    expect(subscriptionRows([apiRecord], apiQuotas, 'en', '—', 'remaining')[0]?.side).toBe('75%');
    expect(subscriptionRows([apiRecord], apiQuotas, 'en', '—', 'used')[0]?.side).toBe('25%');
  });
});

describe('the quota in the three screens, in the api data mode', () => {
  it('shows what is left on all three screens when the key is not set', async () => {
    const daemon = daemonWith(undefined);
    app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
    const { container } = app;
    await settle(
      () => container.querySelector('[data-sec="ass"] .sub .bar') !== null,
      'the side bar',
    );
    const plan = sidebarPlan(container);
    expect(plan.text).toBe('60% · 90%');
    expect(plan.bars).toEqual(['60%', '90%']);
    expect(plan.title).toContain('left');
  });

  it('shows what was used on all three screens when the key says used', async () => {
    const daemon = daemonWith('used');
    app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
    const { container } = app;
    await settle(
      () =>
        container.querySelector('[data-sec="ass"] .sub .bar') !== null &&
        sidebarPlan(container).text === '40% · 10%',
      'the side bar in the mode used',
    );
    expect(sidebarPlan(container).bars).toEqual(['40%', '10%']);
    expect(sidebarPlan(container).title).toContain('used');
  });

  const MODES = [
    ['remaining', '60% · 90%', 'left', '60% left'],
    ['used', '40% · 10%', 'used', '40% used'],
    [undefined, '60% · 90%', 'left', '60% left'],
    ['nonsense', '60% · 90%', 'left', '60% left'],
  ] as const;

  it.each(MODES)('the Subscriptions follow ui.quota.show = %s', async (show, cells, word) => {
    const daemon = daemonWith(show);
    const registry = new TabRegistry([
      { id: 'settings', labelKey: 'tabs.settings', Pane: SettingsPane },
    ]);
    app = await mountApp({
      locale: 'en',
      session: createTestSession(daemon.fetch),
      registry,
    });
    openTab(app, 'settings');
    const { container } = app;
    await settle(() => container.querySelector('.prof .card') !== null, 'the account card');
    const card = query(container, '.prof .card');
    await settle(() => card.textContent.includes(cells), `the cells ${cells}`);
    expect(query(card, 'small.faint').textContent).toBe(word);
  });

  it.each(MODES)(
    'the Overview follows ui.quota.show = %s',
    async (show, _cells, _word, overviewText) => {
      const daemon = daemonWith(show);
      app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
      const { container } = app;
      const overview = query(container, '.pane[data-pane="overview"]');
      await settle(
        () => overview.textContent.includes(overviewText),
        `the quota of the Overview: ${overviewText}`,
      );
    },
  );
});

describe('the quota in the sample data mode', () => {
  it('keeps the example numbers of the mockup, whatever the key says', async () => {
    app = await mountApp({ locale: 'en' });
    const row = query(app.container, '[data-sec="ass"] .sub');
    const first = SAMPLE_SUBSCRIPTIONS[0];
    if (first === undefined) throw new Error('The sample has no subscription');
    expect(query(row, '.row > span:nth-child(2)').textContent).toContain(`${String(first.five)}%`);
    expect(row.getAttribute('title')).not.toContain('left');
    expect(row.getAttribute('title')).not.toContain('used');
  });
});
