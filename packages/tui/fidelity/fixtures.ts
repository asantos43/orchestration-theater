// SPDX-License-Identifier: MPL-2.0
import { LAYOUT_VERSION, type LayoutPreferences, type UiColumnsMode } from '@otheater/protocol';
import type { DaemonStores } from '@otheater/client';
import { play, quota, scenario } from '../src/layout.test-support.js';

/**
 * What the TUI is given to draw each screen of the mockup: the layout of the screen (what `F2` to `F5`
 * of the mockup mean in the product: the side bar open or a rail, the width of the chat, the tabs of the
 * panel and the one in front) and the data of the mockup in the stores of a fake daemon. A screen of the
 * mockup with no fixture here is not compared (the report says so): the screens drawn in P22b get one
 * when the TUI has them.
 */

/** The address the mockup shows in the header and in the side bar. */
export const MOCKUP_ADDRESS = '127.0.0.1:7420';

export interface ScreenFixture {
  /** The id of the screen in the mockup (`data-s`). */
  readonly id: string;
  readonly layout: Partial<LayoutPreferences>;
  /**
   * The columns the mockup draws the screen with (`ui.tuiLayout.columns`, N403). The first screens of
   * the mockup (`main`, `traj`, `config`, `focus`) are drawn in two columns; the three-column layout,
   * the default since N408, has a screen of its own (`tres`). Absent, `two`.
   */
  readonly columns?: UiColumnsMode;
}

const TABS = ['overview', 'trajectories', 'usage'];
const active = (tab: string): string => `layout.activeTab.${tab}`;

export const FIXTURES: readonly ScreenFixture[] = [
  { id: 'main', layout: { chatWidth: 56, openTabs: TABS } },
  {
    id: 'traj',
    layout: {
      sidebarCollapsed: true,
      chatWidth: 50,
      openTabs: TABS,
      collapsedSections: [active('trajectories')],
    },
  },
  {
    id: 'config',
    layout: {
      chatWidth: 46,
      openTabs: ['overview', 'trajectories', 'settings'],
      collapsedSections: [active('settings')],
    },
  },
  {
    id: 'focus',
    layout: {
      sidebarCollapsed: true,
      chatWidth: 135,
      openTabs: ['overview'],
      collapsedSections: ['layout.panelClosed'],
    },
  },
];

/** The layout file of a screen, as the TUI saves it. */
export function layoutText(fixture: ScreenFixture): string {
  const base: LayoutPreferences = {
    version: LAYOUT_VERSION,
    sidebarCollapsed: false,
    chatWidth: 60,
    openTabs: ['overview'],
    collapsedSections: [],
  };
  return JSON.stringify({ ...base, ...fixture.layout });
}

/**
 * The scenarios, the play and the accounts of the mockup, in the stores: `loja-api` running its play
 * `Login OAuth`, one scenario waiting for the Producer, one idle, and three accounts with their quotas.
 */
export function seedMockupData(stores: DaemonStores): void {
  const scenarios = [
    scenario('loja-api'),
    scenario('relatorio-mensal'),
    scenario('app-mobile'),
    scenario('pesquisa-acp'),
    scenario('migracao-db'),
  ];
  const [first, second] = scenarios;
  stores.scenarios.setState({
    byId: Object.fromEntries(scenarios.map((item) => [item.id, item])),
  } as never);
  const running = play(first?.id ?? '', { need: 'Login OAuth (Google e GitHub) na API' });
  stores.plays.setState({ byId: { [running.id]: running } } as never);
  stores.decisions.setState({ byScenario: { [second?.id ?? '']: [{ id: 'D1' }] } } as never);
  stores.quotas.setState({
    byProfile: {
      'cc/empresa': quota('cc/empresa', 62, 31),
      'cc/pessoal': quota('cc/pessoal', 91, 58, 'near_limit'),
      'cx/conta-1': quota('cx/conta-1', 34, 22),
    },
  } as never);
}
