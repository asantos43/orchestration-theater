// SPDX-License-Identifier: MPL-2.0
import type { TFunction } from 'i18next';
import { useEffect, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { publishActiveScenarioId } from '../active-scenario.js';
import { useApiClient, useApiConnection } from '../api-context.js';
import { useLayoutStore, useLayout, useShell } from '../context.js';
import type { ThemeMode } from '../defaults.js';
import { useOptionalKeymapUi } from '../keymap/KeymapProvider.js';
import { useOptionalSetupUi } from '../setup/SetupProvider.js';
import { FILTER_KIND, useSidebarScenarios } from '../scenario-items.js';
import { SAMPLE_DAEMON_ADDRESS, SAMPLE_FILTERS, WARN_PERCENT } from '../sample.js';
import { useSelectedScenario } from '../selected-scenario.js';
import { useSidebarPluginCount, useSidebarSubscriptions, type SubRow } from '../sidebar-subs.js';
import { SideToggleIcon } from './icons.js';

export const SIDEBAR_SECTIONS = {
  scenarios: 'sidebar.scenarios',
  subscriptions: 'sidebar.subs',
  tools: 'sidebar.tools',
};

/**
 * The tools of the side bar (`data-sec="fer"` of the mockup), in its order: the tab each opens and
 * the glyph of the button. The terminal's glyph is set in the mono font, as in the mockup.
 */
const TOOLS = [
  { id: 'terminal', glyph: '>_', mono: true },
  { id: 'browser', glyph: '◎', mono: false },
  { id: 'changes', glyph: '±', mono: false },
  { id: 'files', glyph: '▤', mono: false },
  { id: 'agenda', glyph: '◷', mono: false },
  { id: 'orders', glyph: '⚑', mono: false },
  { id: 'workflows', glyph: '⇉', mono: false },
  { id: 'bundles', glyph: '▣', mono: false },
  { id: 'direct', glyph: '✎', mono: false },
] as const;
/** The tools that also have a button on the retracted rail (the first four). */
const RAIL_TOOLS = TOOLS.slice(0, 4);

function DotSpan(props: { readonly kind: string }) {
  return <span className={props.kind === '' ? 'dot' : `dot ${props.kind}`}></span>;
}

const NONE = '—';

/** The tooltip with what the numbers are, "left" or "used" (`ui.quota.show`, N443); the example data labels nothing. */
function withShown(t: TFunction, title: string, sub: SubRow): string {
  return sub.show === undefined ? title : `${title} · ${t(`quotaShown.${sub.show}`)}`;
}

function SubscriptionRow(props: { readonly sub: SubRow }) {
  const { t } = useTranslation();
  const { sub } = props;
  if (sub.kind === 'plan') {
    const title = t('sidebar.planTitle', {
      id: sub.id,
      five: sub.five,
      resetFive: sub.resetFive ?? NONE,
      week: sub.week ?? NONE,
      resetWeek: sub.resetWeek ?? NONE,
    });
    return (
      <div className="sub" title={withShown(t, title, sub)}>
        <div className="row">
          <span>{sub.id}</span>
          <span>
            {sub.five}%{' '}
            {sub.week === undefined ? null : (
              <span className="wv">{t('sidebar.weekValue', { week: sub.week })}</span>
            )}
          </span>
        </div>
        <div className="bar">
          <i
            className={sub.fiveUsed >= WARN_PERCENT ? 'w' : undefined}
            style={{ width: String(sub.five) + '%' }}
          ></i>
        </div>
        <div className="bar wk">
          <i style={{ width: String(sub.week ?? 0) + '%' }}></i>
        </div>
      </div>
    );
  }
  return (
    <div className="sub" {...(sub.show === undefined ? {} : { title: withShown(t, sub.id, sub) })}>
      <div className="row">
        <span>{sub.id}</span>
        <span>{sub.side}</span>
      </div>
      <div className="bar">
        <i className="a" style={{ width: String(sub.five) + '%' }}></i>
      </div>
    </div>
  );
}

function RailQuota(props: { readonly sub: SubRow }) {
  const { t } = useTranslation();
  const { sub } = props;
  if (sub.kind === 'plan') {
    return (
      <div
        className="q"
        title={withShown(
          t,
          t('sidebar.railPlan', { id: sub.id, five: sub.five, week: sub.week ?? NONE }),
          sub,
        )}
      >
        <div className="bar">
          <i
            className={sub.fiveUsed >= WARN_PERCENT ? 'w' : undefined}
            style={{ width: String(sub.five) + '%' }}
          ></i>
        </div>
        <div className="bar wk">
          <i style={{ width: String(sub.week ?? 0) + '%' }}></i>
        </div>
      </div>
    );
  }
  return (
    <div
      className="q"
      title={withShown(t, t('sidebar.railOther', { id: sub.id, usage: sub.side ?? NONE }), sub)}
    >
      <div className="bar">
        <i className="a" style={{ width: String(sub.five) + '%' }}></i>
      </div>
    </div>
  );
}

export interface SidebarProps {
  readonly themeMode: ThemeMode;
  readonly onToggleTheme: () => void;
  readonly onToggleSide: () => void;
  /** The scenario the Producer chose (the chat opens it); called with the id of the item clicked. */
  readonly onSelect?: ((scenarioId: string) => void) | undefined;
}

/** The side bar of the mockup (`aside.side`): scenarios and subscriptions, or the rail when it is retracted. */
export function Sidebar(props: SidebarProps) {
  const { t } = useTranslation();
  const layout = useLayout();
  const store = useLayoutStore();
  const shell = useShell();
  const helpKey = useOptionalKeymapUi()?.labelOf('help.show') ?? '';
  const setup = useOptionalSetupUi();
  const collapsed = layout.sidebarCollapsed;
  const [filter, setFilter] = useState<string>('all');
  const scenarios = useSidebarScenarios();
  const subscriptions = useSidebarSubscriptions();
  const pluginCount = useSidebarPluginCount();
  // Shared with the panes of one scenario (P8); the mockup opens with its first example selected.
  const { selected, select: setSelected } = useSelectedScenario();
  // The work area's panels (Files, P12c) read the pick; it goes away with the side bar.
  useEffect(() => {
    publishActiveScenarioId(selected);
    return () => {
      publishActiveScenarioId(undefined);
    };
  }, [selected]);
  const connection = useApiConnection();
  const client = useApiClient();
  const daemonAddress = client === undefined ? SAMPLE_DAEMON_ADDRESS : new URL(client.url).host;
  const daemonDot =
    connection === undefined || connection === 'open'
      ? 'ok'
      : connection === 'closed'
        ? 'err'
        : 'wait';
  // The mockup's chips only mark themselves; with the daemon's scenarios they also filter. [proposta]
  const kind = scenarios.live ? FILTER_KIND[filter] : undefined;
  const visible = scenarios.items.filter((s) => kind === undefined || s.kind === kind);

  const toggleSection = (id: string) => (event: MouseEvent<HTMLDivElement>) => {
    if ((event.target as Element).closest('.add') !== null) return;
    store.setSectionCollapsed(id);
  };
  const scenariosClosed = layout.collapsedSections.includes(SIDEBAR_SECTIONS.scenarios);
  const subsClosed = layout.collapsedSections.includes(SIDEBAR_SECTIONS.subscriptions);
  const toolsClosed = layout.collapsedSections.includes(SIDEBAR_SECTIONS.tools);

  return (
    <aside className="side">
      <div className="side-top">
        <div className="logo">{t('brand.logo')}</div>
        <div className="brand">{t('brand.name')}</div>
        <button
          className="ib"
          id="side-toggle"
          title={collapsed ? t('sidebar.expand') : t('sidebar.collapse')}
          onClick={props.onToggleSide}
        >
          <SideToggleIcon collapsed={collapsed} />
        </button>
      </div>

      <div className="side-scroll">
        <div className={scenariosClosed ? 'sec closed' : 'sec'} data-sec="cen">
          <div className="sec-h" onClick={toggleSection(SIDEBAR_SECTIONS.scenarios)}>
            <span className="chev">▾</span>
            {t('sidebar.scenarios')}
            <button
              className="add"
              title={t('sidebar.newScenario')}
              aria-label={t('sidebar.newScenario')}
              onClick={(event) => {
                event.stopPropagation();
                setup?.openProject();
              }}
            >
              +
            </button>
          </div>
          <div className="sec-b">
            <div className="filters">
              {SAMPLE_FILTERS.map((id) => (
                <span
                  key={id}
                  className={filter === id ? 'chip on' : 'chip'}
                  onClick={() => {
                    setFilter(id);
                  }}
                >
                  {t(`sidebar.filters.${id}`)}
                </span>
              ))}
            </div>
            {visible.map((s) => (
              <div
                key={s.id}
                className={selected === s.id ? 'item on' : 'item'}
                onClick={() => {
                  setSelected(s.id);
                  props.onSelect?.(s.id);
                }}
              >
                <span className={`ic ${s.kind}`}>{t(`sidebar.kinds.${s.kind}`)}</span>
                <div className="nm">
                  <div>{s.name}</div>
                  <small>{s.status}</small>
                </div>
                <DotSpan kind={s.dot} />
              </div>
            ))}
            {scenarios.live && scenarios.loaded && visible.length === 0 ? (
              <div className="item">
                <div className="nm">
                  <small>{t('sidebar.noScenarios')}</small>
                </div>
              </div>
            ) : null}
          </div>
        </div>
        <div className={subsClosed ? 'sec closed' : 'sec'} data-sec="ass">
          <div className="sec-h" onClick={toggleSection(SIDEBAR_SECTIONS.subscriptions)}>
            <span className="chev">▾</span>
            {t('sidebar.subscriptions')}
            <span className="leg" title={t('sidebar.legendTitle')}>
              <i style={{ height: '4px' }}></i>
              {t('sidebar.legendFive')} <i style={{ height: '2px' }}></i>
              {t('sidebar.legendWeek')}
            </span>
            <button
              className="add"
              title={t('sidebar.addSubscription')}
              data-open="settings"
              data-sub="subscriptions"
              onClick={() => {
                shell.openTab('settings', 'subscriptions');
              }}
            >
              +
            </button>
          </div>
          <div className="sec-b">
            {subscriptions.rows.map((sub) => (
              <SubscriptionRow key={sub.key} sub={sub} />
            ))}
            {subscriptions.live && subscriptions.rows.length === 0 ? (
              <div className="sub">
                <div className="row">
                  <span>{t('sidebar.noSubscriptions')}</span>
                </div>
              </div>
            ) : null}
          </div>
        </div>
        <div className={toolsClosed ? 'sec closed' : 'sec'} data-sec="fer">
          <div className="sec-h" onClick={toggleSection(SIDEBAR_SECTIONS.tools)}>
            <span className="chev">▾</span>
            {t('sidebar.tools')}
          </div>
          <div className="sec-b">
            {TOOLS.map((tool) => (
              <button
                key={tool.id}
                className="nav"
                data-open={tool.id}
                title={t(`tabs.${tool.id}`)}
                onClick={() => {
                  shell.openTab(tool.id);
                }}
              >
                <span className={tool.mono ? 'gl mono' : 'gl'}>{tool.glyph}</span>
                <span className="lbl">{t(`tabs.${tool.id}`)}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="rail">
        {visible.map((s) => (
          <div
            key={s.id}
            className={selected === s.id ? 'item on' : 'item'}
            title={t('sidebar.railTitle', { name: s.name, status: s.status })}
            onClick={() => {
              setSelected(s.id);
              props.onSelect?.(s.id);
            }}
          >
            <span className={`ic ${s.kind}`}>{s.initial}</span>
            <DotSpan kind={s.dot} />
          </div>
        ))}
        <button
          className="ib"
          title={t('sidebar.newScenario')}
          aria-label={t('sidebar.newScenario')}
          onClick={() => {
            setup?.openProject();
          }}
        >
          +
        </button>
        <hr />
        {subscriptions.rows.map((sub) => (
          <RailQuota key={sub.key} sub={sub} />
        ))}
        <hr />
        {RAIL_TOOLS.map((tool) => (
          <button
            key={tool.id}
            className="ib"
            data-open={tool.id}
            title={t(`tabs.${tool.id}`)}
            onClick={() => {
              shell.openTab(tool.id);
            }}
          >
            {tool.mono ? (
              <span className="mono" style={{ fontSize: '12px' }}>
                {tool.glyph}
              </span>
            ) : (
              tool.glyph
            )}
          </button>
        ))}
      </div>

      <div className="side-foot">
        <button
          className="nav"
          data-open="plugins"
          title={t('sidebar.plugins')}
          onClick={() => {
            shell.openTab('plugins');
          }}
        >
          <span className="gl">◫</span>
          <span className="lbl">{t('sidebar.plugins')}</span>
          <span className="cnt">{pluginCount}</span>
        </button>
        <button
          className="nav"
          data-open="settings"
          title={t('sidebar.settings')}
          onClick={() => {
            shell.openTab('settings');
          }}
        >
          <span className="gl">⚙</span>
          <span className="lbl">{t('sidebar.settings')}</span>
        </button>
        <button
          className="nav"
          data-open="shortcuts"
          title={
            helpKey === '' ? t('sidebar.shortcuts') : t('sidebar.shortcutsTitle', { key: helpKey })
          }
          onClick={() => {
            shell.openTab('shortcuts');
          }}
        >
          <span className="gl">⌨</span>
          <span className="lbl">{t('sidebar.shortcuts')}</span>
        </button>
        <div
          className="daemon"
          data-open="daemons"
          role="button"
          tabIndex={0}
          title={t('sidebar.daemonTitle', { address: daemonAddress })}
          onClick={() => {
            shell.openTab('daemons');
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              shell.openTab('daemons');
            }
          }}
        >
          <span className={`dot ${daemonDot}`}></span>
          <span className="lbl">{t('sidebar.daemon', { address: daemonAddress })}</span>
        </div>
        <button
          className="nav"
          id="theme"
          title={t('sidebar.themeTitle', { mode: t(`theme.${props.themeMode}`) })}
          onClick={props.onToggleTheme}
        >
          <span className="gl">◐</span>
          <span className="lbl">{t('sidebar.theme')}</span>
        </button>
      </div>
    </aside>
  );
}
