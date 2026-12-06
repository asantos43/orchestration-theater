// SPDX-License-Identifier: MPL-2.0
import {
  deriveHelp,
  derivePalette,
  deriveShortcutBar,
  translateUiText,
  type ApiClient,
  type DaemonStores,
  type LayoutStore,
  tabContextOf,
  type UiContext,
  type UiTranslate,
  DEFAULT_UI_SETTINGS,
  THEME_MODES,
  type ThemeMode,
  type UiPaletteItem,
  type UiSettings,
  type UiSetupSettings,
  type UiTuiLayoutSettings,
  firstRunNeeded,
  setupApiOf,
  type SetupApi,
  type SetupFlow,
} from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';
import { Box, useApp, useWindowSize } from 'ink';
import { randomUUID } from 'node:crypto';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from './themed-text.js';
import { keyLabel, pairLabel } from '../keys/labels.js';
import { useMouseCopy, type CopyOutcome, type DragInfo } from '../mouse/index.js';
import { isCtrlC, useRawKeys, type KeyEvent, type TuiKeymap } from '../keys/use-keymap.js';
import { useRenderControl } from '../render-control.js';
import { useStoreValue, type ReadableStore } from '../use-store-value.js';
import {
  useChatPanel,
  type ChatNewProject,
  type ChatPanelConfig,
  type NewScenarioPromptOptions,
} from '../chat/use-chat-panel.js';
import { SetupScreen } from '../setup/index.js';
import { ContextColumn } from '../variants/context-column.js';
import { useActorsBlock } from '../variants/actors-block.js';
import { StyledLines } from '../variants/lines.js';
import { Chat, chatMessageRows } from './chat.js';
import {
  useFinishedRows,
  useLink,
  usePendingDecisions,
  useQuotaRows,
  useScenarioRows,
} from './data.js';
import { computeGeometry, steppedChatWidth, steppedSidebarWidth } from './geometry.js';
import { Header } from './header.js';
import { openProjectFolders } from './folder-picker.js';
import { initialRepo, NewProjectPrompt, type NewScenarioRequest } from './new-project.js';
import { AboutOverlay } from '../about/about-overlay.js';
import { openUrl, runOpenCommand, type OpenOutcome } from '../open-url.js';
import { HelpOverlay, PaletteOverlay, TabPickerOverlay, ThemeOverlay, chipOf } from './overlays.js';
import { useThemeControl } from './theme-context.js';
import { DensityProvider, frameInner, useDensity } from './density-context.js';
import { Panel, panelContentSize } from './panel.js';
import type { TabBarHit } from './tab-bar-hit.js';
import { scrollStepLines } from './scroll.js';
import {
  Sidebar,
  SIDEBAR_SECTIONS,
  sidebarItems,
  type SidebarFinished,
  type SidebarItem,
} from './sidebar.js';
import { Hints, ShortcutBar, type Hint } from './shortcut-bar.js';
import { TAB_CONTENT, type TabContentMap } from './tab-content.js';
import { bannerOf, useSecurityStatus } from './use-security-status.js';
import { useShownFiles } from './use-shown-files.js';
import { useUpdateHint } from './use-update-status.js';
import { useWatched } from './use-watched.js';
import { TabHostProvider, type TabHost } from './tab-host.js';
import {
  foldedSections,
  isPanelOpen,
  saveActiveTab,
  savedActiveTab,
  setPanelOpen,
  useLayoutPreferences,
} from './use-layout.js';
import { TOKEN } from './theme.js';
import { useUiTranslate } from './use-ui-translate.js';

/** The areas the focus walks, in the order Tab takes it. */
type Focus = 'chat' | 'edge' | 'panel' | 'sidebar' | 'sidebarEdge';
type Overlay = 'palette' | 'help' | 'picker' | 'theme' | 'about';

const FOCUS_CONTEXT: Readonly<Record<Focus, UiContext>> = {
  chat: 'chat',
  edge: 'edge',
  panel: 'panel',
  sidebar: 'sidebar',
  sidebarEdge: 'sidebarEdge',
};

/** What the overlay lets through of the global keys: the palette (to toggle it) and the way out. */
function overlayAllows(actionId: string): boolean {
  return actionId.startsWith('overlay.') || actionId === 'palette.open' || actionId === 'app.quit';
}

const TO_THE_END = Number.MAX_SAFE_INTEGER;

export interface ShellProps {
  readonly stores: DaemonStores;
  readonly layout: LayoutStore;
  readonly address: string;
  readonly tuning: UiTuiLayoutSettings;
  readonly keymap: TuiKeymap;
  /** What the chat needs to talk to the Director: the client of the daemon and the settings (P12). */
  readonly chat: ChatPanelConfig;
  /** What each tab of the panel draws; the tabs come in empty (P9) and each step fills its own. */
  readonly tabContent?: TabContentMap | undefined;
  /** [P13] The REST client and the settings the tabs read (see `tab-host.tsx`). */
  readonly client?: ApiClient | undefined;
  readonly settings?: UiSettings | undefined;
  /** Opens the address of a link of the chat (`ui.chat.links: click`, #570); tests pass a fake one. */
  readonly openLink?: ((url: string) => Promise<OpenOutcome>) | undefined;
  /** The clock of the tabs (epoch ms); tests pass a fake one. */
  readonly now?: (() => number) | undefined;
  /** [P17] The routes of the setup assistant; default: the ones of `client`. Tests pass a fake. */
  readonly setupApi?: SetupApi | undefined;
  /**
   * [P17] What decides if the first run opens the assistant: `ui.setup` as the daemon says, or
   * `pending` while that is not read (the gate waits, so a `never` of the daemon is not outrun).
   * Default: `settings.setup`.
   */
  readonly setupGate?: SetupGate | undefined;
  /** [P22] The folder the TUI was opened in, where "new project" starts; default: this process's. */
  readonly cwd?: string | undefined;
  /** [N404] The version the daemon says it is, for the window "Sobre o OTheater". */
  readonly daemonVersion?: string | undefined;
  /** [N404] The keys of `ui.about` that held an unknown value; the first line warns about them. */
  readonly aboutProblems?: readonly string[] | undefined;
}

/** `ui.setup` for the gate of the first run, or `pending` while the daemon's one is being read. */
export type SetupGate = UiSetupSettings | 'pending';

/** The screen of the TUI once the daemon answered: header, side bar, chat, panel of tabs and the bar of shortcuts. */
export function Shell(props: ShellProps): ReactNode {
  return (
    <DensityProvider mode={props.tuning.density}>
      <ShellBody {...props} />
    </DensityProvider>
  );
}

function ShellBody(props: ShellProps): ReactNode {
  const { stores, layout: layoutStore, keymap: tuiKeymap, tuning } = props;
  const { pad } = useDensity();
  const { t } = useTranslation();
  const ut = useUiTranslate();
  const { exit } = useApp();
  const { afterKey } = useRenderControl();
  const { columns, rows } = useWindowSize();
  const preferences = useLayoutPreferences(layoutStore);
  const tabContent = props.tabContent ?? TAB_CONTENT;

  const [focusState, setFocus] = useState<Focus>('chat');
  const [overlay, setOverlay] = useState<Overlay | undefined>(undefined);
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const [sideCursor, setSideCursor] = useState<string | undefined>(undefined);
  const [panelCursor, setPanelCursor] = useState<string | undefined>(undefined);
  const [chatOffset, setChatOffset] = useState(0);
  const [panelScroll, setPanelScroll] = useState(0);
  const [helpOffset, setHelpOffset] = useState(0);
  const [notice, setNotice] = useState<string | undefined>(
    () =>
      firstProblem(tuiKeymap, ut) ??
      (props.aboutProblems === undefined || props.aboutProblems.length === 0
        ? undefined
        : t('about.problem', { keys: props.aboutProblems.join(', ') })),
  );
  // A tab that reads text (a form, P15) takes the keyboard by setting this (see `TabHost.capture`).
  const capture = useRef(false);
  // The setup assistant (P17) takes the whole screen while it is open.
  const [assistant, setAssistant] = useState<SetupFlow | undefined>(undefined);
  // The prompt of a new scenario (P22, N329): what it starts with, while it is open, and what the
  // chat does once it opens one (the message sent with no scenario).
  const [newProject, setNewProject] = useState<
    | {
        readonly initial: string;
        readonly type: string;
        /** The path was given (`/new project <path>`): the prompt opens in the field, not in the browser. */
        readonly startInField: boolean;
        readonly onOpened?: ((scenarioId: string) => void) | undefined;
      }
    | undefined
  >(undefined);
  const cwd = props.cwd ?? process.cwd();
  const settings = props.settings ?? DEFAULT_UI_SETTINGS;
  const setupApi = useMemo(
    () => props.setupApi ?? (props.client === undefined ? undefined : setupApiOf(props.client)),
    [props.setupApi, props.client],
  );

  const scenarioRowsNow = useScenarioRows(stores);
  const quotas = useQuotaRows(stores, settings.quota.show);
  const decisions = usePendingDecisions(stores);
  const link = useLink(stores);
  const live = link === 'live';
  const update = useUpdateHint(props.client, stores, live);
  // N334 [proposta]: the fixed row about the protection (no layer 3), when `ui.security.banner` is `on`.
  const securityStatus = useSecurityStatus(props.client, stores, live);
  // P12b [proposta]: an Actor offers a file (`show_file`): the notice says so and a copy is opened.
  useShownFiles(props.client, stores, (file, outcome) => {
    const path = file.path;
    if (outcome === undefined) {
      setNotice(t('layout.showFile.shown', { demand: file.demandId ?? '-', path }));
    } else {
      setNotice(
        t(outcome.ok ? 'layout.showFile.opened' : `layout.showFile.${outcome.reason}`, { path }),
      );
    }
  });
  const securityBanner = bannerOf(securityStatus, settings.security.banner);
  const bannerRoom = securityBanner !== undefined && rows >= 6;
  const plays = useStoreValue(stores.plays, (s) => s.byId);
  // The "Terminadas" section (P11 of docs/19): `ui.sidebar.finishedPlays` says whether it exists
  // and how it starts; the person opens and closes it for the session.
  const finishedMode = (props.settings ?? DEFAULT_UI_SETTINGS).sidebar.finishedPlays;
  const finishedLimit = (props.settings ?? DEFAULT_UI_SETTINGS).sidebar.finishedLimit;
  const finishedRowsNow = useFinishedRows(stores, finishedLimit);
  const [finishedToggled, setFinishedToggled] = useState<boolean | undefined>(undefined);
  const finishedOpen = finishedToggled ?? finishedMode === 'expanded';
  const finished = useMemo(
    (): SidebarFinished | undefined =>
      finishedMode === 'hidden' ? undefined : { rows: finishedRowsNow, open: finishedOpen },
    [finishedMode, finishedRowsNow, finishedOpen],
  );
  // The stores read the last finished plays with their snapshot; they only need to be told how many.
  useEffect(() => {
    void stores.loadFinishedPlays(finishedMode === 'hidden' ? 0 : finishedLimit);
  }, [stores, finishedMode, finishedLimit, live]);

  const geometry = computeGeometry({
    columns,
    rows,
    sidebarCollapsed: preferences.sidebarCollapsed,
    panelOpen: isPanelOpen(preferences),
    chatWidth: preferences.chatWidth,
    sidebarWidth: preferences.sidebarWidth,
    tuning,
    // [P22d] `ui.tuiLayout.columns = three`: a column beside the chat, with the changes or the attention queue.
    contextWidth: tuning.columns === 'three' ? tuning.contextWidth : undefined,
    // The row of the protection needs the screen to have room for a body of 3 rows beside it.
    reservedRows: bannerRoom ? 1 : 0,
  });

  // `ui.tuiLayout.sidebarEdge` (N277): `tab` has the border as a stop of Tab and a drag, `mouse` the drag only, `off` neither.
  const sidebarAdjustable = tuning.sidebarEdge !== 'off' && geometry.sidebar.mode === 'expanded';
  const folded = useMemo(() => foldedSections(preferences), [preferences]);

  // The focus falls back to the chat when the area it was on is not on screen.
  const order = useMemo(
    (): Focus[] => [
      'chat',
      ...(geometry.panel === undefined ? [] : (['edge', 'panel'] as const)),
      ...(geometry.sidebar.mode === 'hidden' ? [] : (['sidebar'] as const)),
      ...(sidebarAdjustable && tuning.sidebarEdge === 'tab' ? (['sidebarEdge'] as const) : []),
    ],
    [geometry.panel, geometry.sidebar.mode, sidebarAdjustable, tuning.sidebarEdge],
  );
  const focus: Focus = order.includes(focusState) ? focusState : 'chat';

  // The tabs the person opened, in the order they keep.
  const registry = tuiKeymap.registry;
  const openTabs = useMemo(
    () =>
      preferences.openTabs
        .map((id) => registry.tabs.find((tab) => tab.id === id))
        .filter((tab) => tab !== undefined)
        .map((tab) => ({ id: tab.id, label: t(tab.textKey) })),
    [preferences.openTabs, registry, t],
  );
  const activeTab = savedActiveTab(preferences);
  const currentTab = openTabs.some((tab) => tab.id === activeTab) ? activeTab : openTabs[0]?.id;
  const definition = currentTab === undefined ? undefined : tabContent[currentTab];
  const watched = useMemo(() => definition?.watch?.(stores) ?? NO_STORES, [definition, stores]);
  const watchVersion = useWatched(watched);

  // The scenario the chat is about, and what the header says of it.
  const selectedRow = scenarioRowsNow.find((row) => row.id === selected) ?? scenarioRowsNow[0];
  const tabSettings = props.settings ?? DEFAULT_UI_SETTINGS;
  const tabSections = useMemo(
    () => {
      const sections = definition?.sections;
      if (sections === undefined) return NO_SECTIONS;
      return typeof sections === 'function'
        ? sections({ stores, scenarioId: selectedRow?.id, settings: tabSettings }, folded)
        : sections;
    },
    // `watchVersion` changes when a store the tab named changes: the list is asked again.
    [definition, stores, selectedRow?.id, tabSettings, folded, watchVersion],
  );
  const cursorInTab =
    panelCursor !== undefined && tabSections.includes(panelCursor) ? panelCursor : tabSections[0];
  const play = useMemo(() => {
    if (selectedRow === undefined) return undefined;
    let found: { need: string; updatedAt: number } | undefined;
    for (const candidate of Object.values(plays)) {
      if (candidate.scenarioId !== selectedRow.id || candidate.finishedAt !== null) continue;
      if (found === undefined || candidate.updatedAt > found.updatedAt) found = candidate;
    }
    return found?.need;
  }, [plays, selectedRow]);

  const items = useMemo(
    () =>
      sidebarItems(
        scenarioRowsNow,
        folded,
        geometry.sidebar.mode === 'rail' ? 'rail' : 'expanded',
        finished,
      ),
    [scenarioRowsNow, folded, geometry.sidebar.mode, finished],
  );
  const cursorInSide = items.some((item) => item.id === sideCursor) ? sideCursor : items[0]?.id;

  // "New project" (P22): the same opening as `ot chat --type project --repo .`, and the screen goes to it.
  const selectScenario = useCallback((id: string): void => {
    setSelected(id);
    setChatOffset(0);
    setFocus('chat');
  }, []);
  const projectRepo = settings.newProject.repo;
  const projectType = settings.newProject.type;
  const promptNewScenario = useCallback(
    (options: NewScenarioPromptOptions = {}): void => {
      setNewProject({
        initial: options.repo ?? initialRepo(projectRepo, cwd),
        type: options.type ?? projectType,
        startInField: options.repo !== undefined,
        onOpened: options.onOpened,
      });
    },
    [projectRepo, projectType, cwd],
  );
  const chatNewProject = useMemo(
    (): ChatNewProject => ({ cwd, prompt: promptNewScenario, opened: selectScenario }),
    [cwd, promptNewScenario, selectScenario],
  );
  const projectClient = props.client ?? props.chat.client;
  // N332: the folders of the projects open, and the favorites (saved in `ui.newProject.favorites`;
  // the settings are read once, so the shell keeps the list it saved).
  const scenariosById = useStoreValue(stores.scenarios, (s) => s.byId);
  const projectFolders = useMemo(() => openProjectFolders(scenariosById), [scenariosById]);
  const [favorites, setFavorites] = useState<readonly string[]>(settings.newProject.favorites);
  const saveFavorites = useCallback(
    (next: readonly string[]): void => {
      setFavorites(next);
      if (projectClient === undefined) return;
      projectClient
        .call(API_ROUTES.putConfig, {
          body: { set: [{ path: ['ui', 'newProject', 'favorites'], value: [...next] }] },
          headers: { 'idempotency-key': randomUUID() },
        })
        .catch((failure: unknown) => {
          setNotice(
            t('layout.newProject.picker.favoritesFailed', {
              message: failure instanceof Error ? failure.message : String(failure),
            }),
          );
        });
    },
    [projectClient, t],
  );
  // N329: the types the daemon says it opens; a daemon without the route leaves the fallback.
  const readScenarioTypes = useMemo(
    () =>
      projectClient === undefined
        ? undefined
        : async () => (await projectClient.call(API_ROUTES.listScenarioTypes)).items,
    [projectClient],
  );
  // P8 of Phase 11c: the templates of the bundles; a daemon without the route leaves the prompt with none.
  const readScenarioTemplates = useMemo(
    () =>
      projectClient === undefined
        ? undefined
        : async () => (await projectClient.listScenarioTemplates()).items,
    [projectClient],
  );
  // N332: what a folder is, before a project is opened on it; a daemon without the route fails, and the prompt opens as before.
  const inspectFolder = useMemo(
    () =>
      projectClient === undefined
        ? undefined
        : async (path: string) => projectClient.inspectFolder(path),
    [projectClient],
  );
  const openNewScenario = useCallback(
    async (
      request: NewScenarioRequest,
      onOpened: ((scenarioId: string) => void) | undefined,
    ): Promise<void> => {
      if (projectClient === undefined) throw new Error(t('layout.newProject.noConnection'));
      const opened = await projectClient.call(API_ROUTES.openScenario, {
        body:
          request.type === 'project'
            ? {
                type: 'project',
                repo: request.repo,
                ...(request.init === undefined ? {} : { init: request.init }),
                ...(request.newProject === true ? { newProject: true } : {}),
                ...(request.template === undefined ? {} : { template: request.template }),
              }
            : {
                type: 'chat',
                ...(request.name === undefined ? {} : { name: request.name }),
                ...(request.template === undefined ? {} : { template: request.template }),
              },
        headers: { 'idempotency-key': randomUUID() },
      });
      selectScenario(opened.scenario.id);
      setNotice(t('layout.newProject.opened', { name: opened.scenario.name }));
      onOpened?.(opened.scenario.id);
    },
    [projectClient, selectScenario, t],
  );

  const chat = useChatPanel({
    stores,
    config: props.chat,
    scenarioId: selectedRow?.id,
    keymap: tuiKeymap,
    width: Math.max(1, frameInner(geometry.chat.width, pad)),
    height: geometry.bodyHeight,
    active:
      focus === 'chat' &&
      overlay === undefined &&
      assistant === undefined &&
      newProject === undefined,
    newProject: chatNewProject,
    now: props.now ?? Date.now,
  });
  // [P22d] "Atores do turno" above the messages, in three columns; the messages keep at least 4 rows.
  const actorsBlock = useActorsBlock(
    stores,
    selectedRow?.id,
    Math.max(1, frameInner(geometry.chat.width, pad)),
    Math.max(0, chatMessageRows(geometry.bodyHeight, chat.inputRows) - 4),
    tuning.columns === 'three' && geometry.context !== undefined,
    props.now ?? Date.now,
  );
  const messageRows = chatMessageRows(
    geometry.bodyHeight,
    chat.inputRows,
    actorsBlock.lines.length,
  );
  const step = scrollStepLines(tuning.scrollStep, messageRows);

  const quit = useCallback((): void => {
    layoutStore
      .flush()
      .catch(() => undefined)
      .finally(() => {
        exit();
      });
  }, [layoutStore, exit]);

  // The first run (N121, N195): the daemon says there is no configuration, and the TUI opens straight
  // in the assistant. [proposta] The read is not waited for: the layout is drawn at once and the
  // assistant takes over when the answer says so; what cannot be read is said in the notice.
  const firstRunChecked = useRef(false);
  const onGateFailed = useEffectEvent((message: string): void => {
    setNotice(t('setup.gateFailed', { message }));
  });
  const gate = props.setupGate ?? settings.setup;
  const gateOpen = gate === 'pending' ? undefined : gate.open;
  const gateTimeoutMs = gate === 'pending' ? undefined : gate.readTimeoutMs;
  useEffect(() => {
    if (firstRunChecked.current || setupApi === undefined) return;
    if (gateOpen !== 'auto' || gateTimeoutMs === undefined) return;
    firstRunChecked.current = true;
    let mounted = true;
    firstRunNeeded(setupApi, gateTimeoutMs)
      .then((needed) => {
        if (needed && mounted) setAssistant('first_run');
      })
      .catch((error: unknown) => {
        if (mounted) onGateFailed(error instanceof Error ? error.message : String(error));
      });
    return () => {
      mounted = false;
    };
  }, [setupApi, gateOpen, gateTimeoutMs]);

  // Whatever way the TUI ends (Ctrl+Q, Ctrl+C, the terminal going away), the layout is saved.
  useEffect(
    () => () => {
      layoutStore.flush().catch(() => undefined);
    },
    [layoutStore],
  );

  const showPanel = useCallback(
    (tab: string): void => {
      layoutStore.openTab(tab);
      setPanelOpen(layoutStore, true);
      saveActiveTab(layoutStore, tab);
      setPanelScroll(0);
    },
    [layoutStore],
  );

  const moveFocus = (delta: 1 | -1): void => {
    const at = order.indexOf(focus);
    setFocus(order[(at + delta + order.length) % order.length] ?? 'chat');
  };

  const widenTo = (width: number): void => {
    if (geometry.panel === undefined) return;
    layoutStore.setChatWidth(width);
  };

  const widenSidebarTo = (width: number): void => {
    if (!sidebarAdjustable) return;
    layoutStore.setSidebarWidth(width);
  };

  const widenSidebar = (cells: number): void => {
    if (!sidebarAdjustable) return;
    // From the width the store has now (or the setting it starts from): two presses in the same tick both count.
    layoutStore.setSidebarWidth(
      steppedSidebarWidth(geometry, cells, layoutStore.layout.sidebarWidth ?? tuning.sidebarWidth),
    );
  };

  const widen = (cells: number): void => {
    if (geometry.panel === undefined) return;
    // From the width the store has now: two presses in the same tick (key repeat) both count.
    layoutStore.setChatWidth(steppedChatWidth(geometry, cells, layoutStore.layout.chatWidth));
  };

  const walk = <T extends string>(
    list: readonly T[],
    from: T | undefined,
    delta: number,
  ): T | undefined => {
    if (list.length === 0) return undefined;
    const at = from === undefined ? 0 : Math.max(0, list.indexOf(from));
    return list[Math.min(list.length - 1, Math.max(0, at + delta))];
  };

  // What the mouse does (N34): the same actions as the keys, reached by a click, the wheel or a drag.
  const closeTab = (id: string): void => {
    const at = openTabs.findIndex((tab) => tab.id === id);
    if (at < 0) return;
    const next =
      id === currentTab
        ? (openTabs[at + 1] ?? openTabs[at - 1])
        : openTabs.find((tab) => tab.id === currentTab);
    layoutStore.closeTab(id);
    saveActiveTab(layoutStore, next?.id);
    setPanelScroll(0);
    setPanelCursor(undefined);
  };

  const activateSideItem = (item: SidebarItem): void => {
    if (item.kind === 'section') {
      if (item.id === SIDEBAR_SECTIONS.finished) setFinishedToggled(!finishedOpen);
      else layoutStore.setSectionCollapsed(item.id);
    } else if (item.kind === 'finished') {
      // A finished play has no screen of its own: the chat goes to the scenario it belongs to.
      if (item.scenarioId !== undefined) selectScenario(item.scenarioId);
    } else {
      setSelected(item.id);
      setChatOffset(0);
      setFocus('chat');
    }
  };

  const chatDragFrom = useRef(0);
  const dragChatEdge = (drag: DragInfo): void => {
    if (drag.phase === 'start') {
      chatDragFrom.current = geometry.chat.width;
      setFocus('edge');
      return;
    }
    widenTo(steppedChatWidth(geometry, drag.dx, chatDragFrom.current));
  };

  const sidebarDragFrom = useRef(0);
  const dragSidebarEdge = (drag: DragInfo): void => {
    if (drag.phase === 'start') {
      sidebarDragFrom.current = geometry.sidebar.width;
      if (tuning.sidebarEdge === 'tab') setFocus('sidebarEdge');
      return;
    }
    widenSidebarTo(steppedSidebarWidth(geometry, drag.dx, sidebarDragFrom.current));
  };

  const copyNotice = useCallback(
    (outcome: CopyOutcome): void => {
      if (outcome.ok) {
        setNotice(t('layout.mouse.copied', { chars: outcome.chars }));
      } else if (outcome.reason !== 'empty') {
        setNotice(t(`layout.mouse.copyFailed.${outcome.reason}`));
      }
    },
    [t],
  );
  useMouseCopy(copyNotice);

  // A click on a link of the chat (`ui.chat.links: click`, #570): the browser of the system opens it.
  const openLinkWith = props.openLink;
  const openLink = useCallback(
    (url: string): void => {
      const open =
        openLinkWith ??
        ((address: string) =>
          openUrl(address, {
            run: runOpenCommand,
            environment: { platform: process.platform, env: process.env },
          }));
      void open(url).then((outcome) => {
        setNotice(
          outcome.ok
            ? t('layout.chat.link.opened', { command: outcome.command })
            : t(`layout.chat.link.failed.${outcome.reason}`, { command: outcome.command ?? '' }),
        );
      });
    },
    [openLinkWith, t],
  );

  const runAction = (id: string): void => {
    if (id.startsWith('tabs.open.')) {
      const tab = id.slice('tabs.open.'.length);
      if (registry.tabs.some((candidate) => candidate.id === tab)) {
        showPanel(tab);
        setFocus('panel');
      }
      return;
    }
    switch (id) {
      case 'app.quit':
        quit();
        return;
      case 'layout.toggleSidebar':
        layoutStore.setSidebarCollapsed(!preferences.sidebarCollapsed);
        return;
      case 'layout.togglePanel':
        setPanelOpen(layoutStore, !isPanelOpen(preferences));
        return;
      case 'layout.narrowChat':
      case 'edge.narrow':
        widen(-tuning.chatStep);
        return;
      case 'layout.widenChat':
      case 'edge.widen':
        widen(tuning.chatStep);
        return;
      case 'sidebarEdge.narrow':
        widenSidebar(-tuning.chatStep);
        return;
      case 'sidebarEdge.widen':
        widenSidebar(tuning.chatStep);
        return;
      case 'layout.focusNext':
        moveFocus(1);
        return;
      case 'layout.focusPrev':
        moveFocus(-1);
        return;
      case 'tabs.add':
        setOverlay('picker');
        return;
      case 'tabs.close':
        if (currentTab !== undefined) closeTab(currentTab);
        return;
      case 'palette.open':
        setOverlay((now) => (now === 'palette' ? undefined : 'palette'));
        return;
      case 'help.show':
        setHelpOffset(0);
        setOverlay('help');
        return;
      case 'theme.open':
        setOverlay('theme');
        return;
      case 'help.about':
        setOverlay('about');
        return;
      case 'overlay.close':
        setOverlay(undefined);
        return;
      case 'overlay.pageUp':
        setHelpOffset((offset) => Math.max(0, offset - step));
        return;
      case 'overlay.pageDown':
        setHelpOffset((offset) => offset + step);
        return;
      case 'chat.scrollUp':
        setChatOffset((offset) => offset + step);
        return;
      case 'chat.scrollDown':
        setChatOffset((offset) => Math.max(0, offset - step));
        return;
      case 'chat.scrollTop':
        setChatOffset(TO_THE_END);
        return;
      case 'chat.scrollBottom':
        setChatOffset(0);
        return;
      case 'sidebar.up':
      case 'sidebar.down': {
        const ids = items.map((item) => item.id);
        setSideCursor(walk(ids, cursorInSide, id === 'sidebar.up' ? -1 : 1));
        return;
      }
      case 'sidebar.toggleFinished':
        if (finished !== undefined) setFinishedToggled(!finishedOpen);
        return;
      case 'sidebar.newProject':
        promptNewScenario();
        return;
      case 'sidebar.activate': {
        const item = items.find((candidate) => candidate.id === cursorInSide);
        if (item !== undefined) activateSideItem(item);
        return;
      }
      case 'panel.prevTab':
      case 'panel.nextTab': {
        const ids = openTabs.map((tab) => tab.id);
        saveActiveTab(layoutStore, walk(ids, currentTab, id === 'panel.prevTab' ? -1 : 1));
        setPanelScroll(0);
        setPanelCursor(undefined);
        return;
      }
      case 'panel.up':
      case 'panel.down':
        setPanelCursor(walk(tabSections, cursorInTab, id === 'panel.up' ? -1 : 1));
        return;
      case 'panel.pageUp':
        setPanelScroll((offset) => Math.max(0, offset - step));
        return;
      case 'panel.pageDown':
        setPanelScroll((offset) => offset + step);
        return;
      case 'panel.activate':
        if (cursorInTab !== undefined) layoutStore.setSectionCollapsed(cursorInTab);
        return;
      default:
        return;
    }
  };

  const clickTabBar = (hit: TabBarHit): void => {
    switch (hit.kind) {
      case 'tab':
        saveActiveTab(layoutStore, hit.id);
        setPanelScroll(0);
        setPanelCursor(undefined);
        setFocus('panel');
        return;
      case 'close':
        closeTab(hit.id);
        return;
      case 'add':
        runAction('tabs.add');
        return;
      case 'toggle':
        runAction('layout.togglePanel');
        return;
    }
  };

  useRawKeys((event: KeyEvent) => {
    if (notice !== undefined) setNotice(undefined);
    if (isCtrlC(event)) {
      quit();
      return;
    }
    if (capture.current || assistant !== undefined) {
      afterKey();
      return;
    }
    // [N404] The link "Sobre" in the footer of the help.
    if (overlay === 'help' && event.data === 'a') {
      setOverlay('about');
      afterKey();
      return;
    }
    // The decision card and the confirmation of a command answer first (P12).
    const inChat = overlay === undefined && focus === 'chat';
    if (inChat && chat.onKey(event)) {
      afterKey();
      return;
    }
    if (event.combo !== undefined) {
      const contexts: UiContext[] =
        overlay === undefined
          ? [
              'global',
              ...(inChat && chat.decisionFocused
                ? (['decision', 'chat'] as const)
                : [FOCUS_CONTEXT[focus]]),
            ]
          : ['overlay', 'global'];
      const id = tuiKeymap.match(event.combo, contexts);
      if (id !== undefined && (overlay === undefined || overlayAllows(id))) {
        if (!inChat || !chat.onAction(id)) runAction(id);
      }
    }
    afterKey();
  });

  const contexts: UiContext[] =
    overlay === undefined
      ? ['global', focus === 'chat' && chat.decisionFocused ? 'decision' : FOCUS_CONTEXT[focus]]
      : ['overlay'];
  const barItems = deriveShortcutBar(registry, tuiKeymap.keymap, contexts);
  // The panel's keys and those of the open tab (each tab has a context of its own).
  const panelTabContext = tabContextOf(currentTab);
  const panelFooter = useMemo(
    (): Hint[] =>
      deriveShortcutBar(
        registry,
        tuiKeymap.keymap,
        panelTabContext === undefined ? ['panel'] : ['panel', panelTabContext],
      ).map((item) => ({
        id: item.id,
        label: item.label,
        text: translateUiText(ut, item.text),
      })),
    [registry, tuiKeymap, ut, panelTabContext],
  );
  const paletteRows = useMemo(
    () => derivePalette(registry, tuiKeymap.keymap),
    [registry, tuiKeymap],
  );
  const helpGroups = useMemo(() => deriveHelp(registry, tuiKeymap.keymap), [registry, tuiKeymap]);
  // The sections of the palette that are made of what is alive (N403): the scenarios, and the
  // Actors in flight with their state at the right.
  const actors = useStoreValue(stores.activity, (s) => s.actors);
  const paletteExtra = useMemo(
    (): UiPaletteItem[] => [
      ...scenarioRowsNow.map((row): UiPaletteItem => ({
        id: `scenario:${row.id}`,
        section: 'scenarios',
        title: row.name,
        right: '',
      })),
      ...Object.values(actors).map((actor): UiPaletteItem => ({
        id: `agent:${actor.key}`,
        section: 'agents',
        title: `${actor.executor.model}@${actor.executor.client}/${actor.executor.profile}`,
        right: t(
          actor.paused === undefined
            ? 'layout.palette.agent.running'
            : 'layout.palette.agent.paused',
        ),
      })),
    ],
    [scenarioRowsNow, actors, t],
  );
  const runPaletteItem = (id: string): void => {
    setOverlay(undefined);
    if (id.startsWith('scenario:')) {
      selectScenario(id.slice('scenario:'.length));
    } else if (id.startsWith('agent:')) {
      const actor = actors[id.slice('agent:'.length)];
      const scenarioId = actor?.playId === undefined ? undefined : plays[actor.playId]?.scenarioId;
      if (scenarioId !== undefined) selectScenario(scenarioId);
    } else if (!chat.onAction(id)) {
      runAction(id);
    }
  };
  // The theme picker (N403): Enter makes the theme the one in force and saves it in `ui.theme`.
  const themeControl = useThemeControl();
  const chooseTheme = (mode: ThemeMode): void => {
    setOverlay(undefined);
    const changed = mode !== themeControl.mode;
    themeControl.commit(mode);
    if (!changed || projectClient === undefined) return;
    projectClient
      .call(API_ROUTES.putConfig, {
        body: { set: [{ path: ['ui', 'theme'], value: mode }] },
        headers: { 'idempotency-key': randomUUID() },
      })
      .catch((failure: unknown) => {
        setNotice(
          t('layout.theme.saveFailed', {
            message: failure instanceof Error ? failure.message : String(failure),
          }),
        );
      });
  };
  const closeKey = keyLabel(tuiKeymap, 'overlay.close') ?? '';
  // The footer of the screen under the palette and the theme picker follows the overlay (the mockup's `footV`).
  const overlayFooter = useMemo((): Hint[] | undefined => {
    const close = chipOf(closeKey);
    if (overlay === 'palette')
      return [
        { id: 'open', label: 'enter', text: t('layout.palette.footer.open') },
        ...(settings.paletteLayout === 'sections'
          ? [{ id: 'section', label: 'tab', text: t('layout.palette.footer.section') }]
          : []),
        { id: 'close', label: close, text: t('layout.palette.footer.close') },
      ];
    if (overlay === 'theme')
      return [
        { id: 'move', label: '↑↓', text: t('layout.theme.footer.move') },
        { id: 'pick', label: 'enter', text: t('layout.theme.footer.pick') },
        { id: 'back', label: close, text: t('layout.theme.footer.back') },
      ];
    return undefined;
  }, [overlay, closeKey, settings.paletteLayout, t]);
  const closeHint = t('layout.overlay.closeHint', { key: closeKey });
  const helpHint = `${closeHint} · ${t('about.helpLink')}`;
  const paletteKey = keyLabel(tuiKeymap, 'palette.open') ?? '';
  const pickerChoices = registry.tabs
    .filter((tab) => !preferences.openTabs.includes(tab.id))
    .map((tab) => ({ id: tab.id, label: t(tab.textKey) }));

  const screen = { columns: geometry.columns, rows: geometry.rows };
  const height = geometry.bodyHeight;
  const resizable = geometry.panel !== undefined;
  const resizeKeys = pairLabel(
    keyLabel(tuiKeymap, 'layout.narrowChat'),
    keyLabel(tuiKeymap, 'layout.widenChat'),
  );
  const tabHost = useMemo(
    (): TabHost => ({
      stores,
      client: props.client,
      keymap: tuiKeymap,
      settings,
      now: props.now ?? Date.now,
      capture,
      openAssistant: setupApi === undefined ? undefined : setAssistant,
    }),
    [stores, props.client, tuiKeymap, settings, props.now, setupApi],
  );
  const content =
    geometry.panel === undefined ? undefined : panelContentSize(geometry.panel.width, height, pad);

  if (assistant !== undefined && setupApi !== undefined) {
    return (
      <SetupScreen
        flow={assistant}
        api={setupApi}
        keymap={tuiKeymap}
        reviewNotes={settings.setup.reviewNotes}
        modelPick={settings.setup.modelPick}
        effortStart={settings.setup.effortStart}
        executorsInput={settings.setup.executorsInput}
        executorsLayout={settings.setup.executorsLayout}
        onClose={() => {
          setAssistant(undefined);
        }}
      />
    );
  }

  return (
    <TabHostProvider host={tabHost}>
      <Box flexDirection="column" width={geometry.columns} height={geometry.rows}>
        <Header
          width={geometry.columns}
          scenarioName={selectedRow?.name}
          play={play}
          mark={selectedRow?.mark}
          decisions={decisions}
          address={props.address}
          link={link}
          update={update}
        />
        {securityBanner !== undefined && bannerRoom && (
          <Text color={TOKEN.warn} wrap="truncate">
            {` ⚠ ${
              securityBanner.kind === 'refuse'
                ? t('layout.security.refuse', {
                    key: keyLabel(tuiKeymap, 'settings.assistantFirstRun') ?? '',
                  })
                : t('layout.security.reduced', { value: securityBanner.value })
            }`}
          </Text>
        )}
        <Box height={height}>
          {geometry.sidebar.mode !== 'hidden' && (
            <Sidebar
              mode={geometry.sidebar.mode}
              width={geometry.sidebar.width}
              height={height}
              focused={focus === 'sidebar'}
              onFocus={() => {
                setFocus('sidebar');
              }}
              resizable={sidebarAdjustable}
              edgeFocused={focus === 'sidebarEdge'}
              widthLabel={
                focus === 'sidebarEdge'
                  ? t('layout.sidebar.widthLabel', { cols: geometry.sidebar.width })
                  : undefined
              }
              onResizeDrag={dragSidebarEdge}
              rows={scenarioRowsNow}
              finished={finished}
              quotas={quotas}
              folded={folded}
              selectedId={selectedRow?.id}
              cursor={cursorInSide}
              live={live}
              keys={{
                toggle: keyLabel(tuiKeymap, 'layout.toggleSidebar'),
                settings: keyLabel(tuiKeymap, 'tabs.open.settings'),
                plugins: keyLabel(tuiKeymap, 'tabs.open.plugins'),
              }}
              onActivate={(item) => {
                setSideCursor(item.id);
                activateSideItem(item);
                if (item.kind === 'section') setFocus('sidebar');
              }}
              onSettings={() => {
                runAction('tabs.open.settings');
              }}
              onPlugins={() => {
                runAction('tabs.open.plugins');
              }}
              onToggle={() => {
                runAction('layout.toggleSidebar');
              }}
              onNewProject={() => {
                runAction('sidebar.newProject');
              }}
            />
          )}
          <Chat
            width={geometry.chat.width}
            height={height}
            focused={focus === 'chat'}
            edgeFocused={focus === 'edge'}
            onFocus={() => {
              setFocus('chat');
            }}
            resizable={resizable}
            widthLabel={
              resizable
                ? t('layout.chat.widthLabel', {
                    cols: geometry.chat.width,
                    keys: resizeKeys,
                  })
                : undefined
            }
            title={selectedRow?.name ?? t('layout.header.noScenario')}
            markdown={props.chat.chat.markdown}
            colors={props.chat.chat.colors}
            highlight={props.chat.chat.highlight === 'on'}
            links={props.chat.chat.links}
            onLink={openLink}
            empty={
              selectedRow === undefined
                ? t(
                    props.chat.chat.noScenario === 'open'
                      ? 'layout.chat.noScenario'
                      : 'layout.chat.noScenarioNotice',
                    { key: keyLabel(tuiKeymap, 'sidebar.newProject') ?? '' },
                  )
                : undefined
            }
            stateLine={
              selectedRow === undefined
                ? ''
                : [
                    t('layout.chat.state', { state: t(`layout.state.${selectedRow.mark}`) }),
                    ...chat.stateParts,
                  ].join(' · ')
            }
            messages={chat.messages}
            offset={chatOffset}
            onOffset={setChatOffset}
            onResizeDrag={dragChatEdge}
            input={chat.input}
            inputRows={chat.inputRows}
            header={
              actorsBlock.lines.length === 0 ? undefined : <StyledLines lines={actorsBlock.lines} />
            }
            headerRows={actorsBlock.lines.length}
          />
          {geometry.context !== undefined && (
            <ContextColumn
              stores={stores}
              scenarioId={selectedRow?.id}
              width={geometry.context.width}
              height={height}
              mode={tuning.contextColumn}
              forecast={tuning.quotaForecast}
              now={props.now ?? Date.now}
            />
          )}
          {geometry.panel !== undefined && content !== undefined && (
            <Panel
              width={geometry.panel.width}
              height={height}
              focused={focus === 'panel'}
              onFocus={() => {
                setFocus('panel');
              }}
              tabs={openTabs}
              active={currentTab}
              keys={{
                add: keyLabel(tuiKeymap, 'tabs.add'),
                toggle: keyLabel(tuiKeymap, 'layout.togglePanel'),
              }}
              footer={panelFooter}
              onBarClick={clickTabBar}
              onWheel={(lines) => {
                setPanelScroll((offset) => Math.max(0, offset + lines));
              }}
            >
              {definition === undefined ? (
                <Text dimColor wrap="truncate">
                  {openTabs.length === 0 ? t('layout.panel.noTabs') : t('layout.panel.empty')}
                </Text>
              ) : (
                <Box
                  marginTop={-panelScroll}
                  flexShrink={0}
                  flexDirection="column"
                  width={content.width}
                >
                  {definition.render({
                    width: content.width,
                    height: content.height,
                    focused: focus === 'panel' && overlay === undefined,
                    scroll: panelScroll,
                    scenarioId: selectedRow?.id,
                    sections: {
                      folded,
                      cursor: focus === 'panel' ? cursorInTab : undefined,
                      toggle: (id) => {
                        layoutStore.setSectionCollapsed(id);
                        setPanelCursor(id);
                        setFocus('panel');
                      },
                    },
                  })}
                </Box>
              )}
            </Panel>
          )}
        </Box>
        {notice === undefined ? (
          overlayFooter === undefined ? (
            <ShortcutBar width={geometry.columns} items={barItems} />
          ) : (
            <Hints width={geometry.columns} hints={overlayFooter} />
          )
        ) : (
          <Text color={TOKEN.warn} wrap="truncate">
            {` ${notice}`}
          </Text>
        )}
        {overlay === 'palette' && (
          <PaletteOverlay
            screen={screen}
            rows={paletteRows}
            extra={paletteExtra}
            layout={settings.paletteLayout}
            closeKey={chipOf(closeKey)}
            onRun={runPaletteItem}
          />
        )}
        {overlay === 'theme' && (
          <ThemeOverlay
            screen={screen}
            modes={THEME_MODES}
            current={themeControl.mode}
            preview={settings.themePreview === 'live'}
            onPreview={themeControl.preview}
            onPick={chooseTheme}
            closeKey={chipOf(closeKey)}
          />
        )}
        {overlay === 'help' && (
          <HelpOverlay
            screen={screen}
            groups={helpGroups}
            offset={helpOffset}
            onOffset={setHelpOffset}
            hint={helpHint}
          />
        )}
        {overlay === 'about' && (
          <AboutOverlay
            screen={screen}
            about={settings.about}
            daemonVersion={props.daemonVersion}
            address={props.address}
            closeKey={closeKey}
            paletteKey={paletteKey}
          />
        )}
        {overlay === 'picker' && (
          <TabPickerOverlay
            screen={screen}
            choices={pickerChoices}
            hint={closeHint}
            onPick={(id) => {
              setOverlay(undefined);
              showPanel(id);
            }}
          />
        )}
        {newProject !== undefined && (
          <NewProjectPrompt
            screen={screen}
            initial={newProject.initial}
            initialType={newProject.type}
            picker={settings.newProject.picker}
            showHidden={settings.newProject.hidden === 'show'}
            startInField={newProject.startInField}
            projects={projectFolders}
            favorites={favorites}
            onFavorites={saveFavorites}
            cwd={cwd}
            {...(readScenarioTypes === undefined ? {} : { types: readScenarioTypes })}
            {...(readScenarioTemplates === undefined ? {} : { templates: readScenarioTemplates })}
            {...(inspectFolder === undefined ? {} : { inspect: inspectFolder })}
            open={(request) => openNewScenario(request, newProject.onOpened)}
            capture={capture}
            onClose={() => {
              setNewProject(undefined);
            }}
          />
        )}
      </Box>
    </TabHostProvider>
  );
}

const NO_SECTIONS: readonly string[] = [];
const NO_STORES: readonly ReadableStore<unknown>[] = [];

/** The first thing wrong with the keymap, or the first notice, in the person's language. */
function firstProblem(keymap: TuiKeymap, t: UiTranslate): string | undefined {
  const error = keymap.errors[0];
  if (error !== undefined) return translateUiText(t, error.text);
  const warning = keymap.warnings[0];
  return warning === undefined ? undefined : translateUiText(t, warning.text);
}
