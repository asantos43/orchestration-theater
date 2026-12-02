// SPDX-License-Identifier: MPL-2.0
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Chat } from './components/Chat.js';
import { ChatResizer } from './components/ChatResizer.js';
import { Sidebar } from './components/Sidebar.js';
import { Workspace } from './components/Workspace.js';
import {
  ShellContext,
  useLayout,
  useLayoutStore,
  useTabRegistry,
  type ShellActions,
} from './context.js';
import { CHAT_DEFAULT_WIDTH, DEFAULT_OPEN_TABS, type SettingsSub } from './defaults.js';
import { clampChatWidth } from './chat-width.js';
import { SelectedScenarioProvider } from './selected-scenario.js';
import { FilesShownWatcher } from './files/shown-watcher.js';
import { readStored, writeStored } from './storage.js';
import { applyTheme, nextThemeMode, readThemeMode, saveThemeMode } from './theme.js';

const WORK_ON_KEY = 'work-on';
const ACTIVE_TAB_KEY = 'tab';

/** The mockup's shortcut map: Ctrl on Linux and Windows, Cmd on macOS. [proposta] `userAgent` reads the system. */
function isMacSystem(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.userAgent);
}

/**
 * The shell of the web app: the structure and the behavior of `docs/framework-ideas/mockup/app.html`
 * (side bar, chat, resizer and work panel). What is kept for the next visit: the layout
 * preferences go to the `LayoutStore`; the work panel on or off, the active tab and the theme are
 * not in the layout schema, so they stay in the browser storage. [proposta]
 */
export function App() {
  const store = useLayoutStore();
  const layout = useLayout();
  const registry = useTabRegistry();
  const appRef = useRef<HTMLDivElement>(null);

  const [themeMode, setThemeMode] = useState(() => readThemeMode());
  const [workOn, setWorkOn] = useState(() => readStored(WORK_ON_KEY) !== 'false');
  const [activeId, setActiveId] = useState<string | undefined>(() => readStored(ACTIVE_TAB_KEY));
  const [settingsSub, setSettingsSub] = useState<SettingsSub>('subscriptions');
  const [selectedScenario, setSelectedScenario] = useState<string | undefined>(undefined);
  const [preview, setPreview] = useState<number | undefined>(undefined);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);

  // The tabs that are drawn: open in the layout and known to the registry.
  const openIds = useMemo(
    () => layout.openTabs.filter((id) => registry.has(id)),
    [layout.openTabs, registry],
  );
  const active = activeId !== undefined && openIds.includes(activeId) ? activeId : openIds[0];

  useEffect(() => {
    applyTheme(themeMode);
    saveThemeMode(themeMode);
  }, [themeMode]);

  useEffect(() => {
    writeStored(WORK_ON_KEY, String(workOn));
  }, [workOn]);

  useEffect(() => {
    if (active !== undefined) writeStored(ACTIVE_TAB_KEY, active);
  }, [active]);

  useEffect(() => {
    const onResize = () => {
      setViewportWidth(window.innerWidth);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const sideWidth = useCallback(
    () => appRef.current?.querySelector('.side')?.getBoundingClientRect().width ?? 0,
    [],
  );

  // `--chat-w` on the root, as the mockup's `setChat`: the width kept, held inside what fits now.
  useLayoutEffect(() => {
    const width = clampChatWidth(preview ?? layout.chatWidth, viewportWidth, sideWidth());
    document.documentElement.style.setProperty('--chat-w', String(width) + 'px');
  }, [preview, layout.chatWidth, layout.sidebarCollapsed, workOn, viewportWidth, sideWidth]);

  const toggleSide = useCallback(() => {
    store.setSidebarCollapsed(!store.layout.sidebarCollapsed);
  }, [store]);
  const toggleWork = useCallback(() => {
    setWorkOn((on) => !on);
  }, []);

  useEffect(() => {
    const mac = isMacSystem();
    const onKeyDown = (event: KeyboardEvent) => {
      const modifier = mac ? event.metaKey : event.ctrlKey;
      if (!modifier || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() === 'b') {
        event.preventDefault();
        toggleSide();
      } else if (event.key === '.') {
        event.preventDefault();
        toggleWork();
      } else if (event.key === '\\' && workOn) {
        event.preventDefault();
        setWorkOn(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [toggleSide, toggleWork, workOn]);

  const shell = useMemo<ShellActions>(
    () => ({
      openTab(id, sub) {
        store.openTab(id);
        setActiveId(id);
        setWorkOn(true);
        if (sub !== undefined) setSettingsSub(sub);
      },
      settingsSub,
      setSettingsSub,
    }),
    [store, settingsSub],
  );

  const closeTab = (id: string) => {
    const index = openIds.indexOf(id);
    const rest = openIds.filter((tab) => tab !== id);
    if (active === id) setActiveId(rest[Math.min(index, rest.length - 1)]);
    store.closeTab(id);
  };

  const classes = [
    'app',
    layout.sidebarCollapsed ? 'side-off' : undefined,
    workOn ? undefined : 'work-off',
  ]
    .filter((c) => c !== undefined)
    .join(' ');

  return (
    <ShellContext.Provider value={shell}>
      <FilesShownWatcher />
      <SelectedScenarioProvider>
        <div className={classes} id="app" ref={appRef}>
          <Sidebar
            themeMode={themeMode}
            onToggleTheme={() => {
              setThemeMode(nextThemeMode(themeMode));
            }}
            onToggleSide={toggleSide}
            onSelect={setSelectedScenario}
          />
          <Chat workOn={workOn} onToggleWork={toggleWork} scenarioId={selectedScenario} />
          <ChatResizer
            measureChat={() =>
              appRef.current?.querySelector('.chat')?.getBoundingClientRect().width ??
              layout.chatWidth
            }
            onPreview={setPreview}
            onCommit={(width) => {
              store.setChatWidth(clampChatWidth(width, window.innerWidth, sideWidth()));
            }}
            onReset={() => {
              store.setChatWidth(
                clampChatWidth(CHAT_DEFAULT_WIDTH, window.innerWidth, sideWidth()),
              );
            }}
          />
          <Workspace
            active={active}
            onActivate={setActiveId}
            onClose={closeTab}
            onOpen={(id) => {
              shell.openTab(id);
            }}
            onRestoreDefaults={() => {
              store.update({ openTabs: [...DEFAULT_OPEN_TABS] });
              setActiveId(DEFAULT_OPEN_TABS[0]);
            }}
            onHide={() => {
              setWorkOn(false);
            }}
          />
        </div>
      </SelectedScenarioProvider>
    </ShellContext.Provider>
  );
}
