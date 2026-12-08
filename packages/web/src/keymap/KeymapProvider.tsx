// SPDX-License-Identifier: MPL-2.0
import {
  DEFAULT_UI_REGISTRY,
  derivePalette,
  formatKeyLabel,
  keyEventToCombo,
  matchKey,
  paletteItemsOf,
} from '@otheater/client';
import { API_ROUTES, type AppKeymapPreset } from '@otheater/protocol';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { AboutOverlay } from '../about/AboutOverlay.js';
import { useApiClient, useDaemonStores, useStoreState } from '../api-context.js';
import { errorText } from '../components/chat/texts.js';
import { newIdempotencyKey } from '../components/chat/use-director.js';
import { useShell } from '../context.js';
import { DICTATE_EVENT } from '../dictation/use-dictation.js';
import { useSidebarScenarios } from '../scenario-items.js';
import { SAMPLE_PALETTE } from '../sample.js';
import { useSelectedScenario } from '../selected-scenario.js';
import { useOptionalSetupUi } from '../setup/SetupProvider.js';
import { readSurface, type WebSurface } from '../surface.js';
import { useTuiTranslate } from '../tui-translate.js';
import { HANDLED_ACTIONS, SKIPPED_IN_TEXT, TAB_OF_ACTION } from './handled-actions.js';
import {
  detectWebEnvironment,
  resolveWebKeymap,
  useKeymapSettings,
  type KeymapSettings,
  type WebKeymap,
} from './keymap-config.js';
import { Palette, type PaletteEntry, type PaletteMode } from './Palette.js';
import { RenameDialog } from './RenameDialog.js';
import { goNumber, lastArchived, neighbourOf, scenarioAt, stepScenario } from './scenario-nav.js';
import { scenarioIdFromHash, scenarioHash, scenarioShareLink } from './scenario-route.js';

/*
 * The keys of the web (P10 of docs/32): one listener on the document that turns each key press into
 * a combination (`keyEventToCombo`), finds the action the keymap of the `web` surface gives it
 * (`matchKey`) and runs it. The keymap is the client's, the same the terminal resolves, so a key
 * means the same thing in both. The palette, the rename dialog and the address of the scenario
 * (`#/s/<id>`) are here too, because the keys open them.
 */

/** What the shell gives the keys to act on: the parts of the page the App owns. */
export interface KeymapShellActions {
  readonly toggleSide: () => void;
  readonly toggleWork: () => void;
  readonly hideWork: () => void;
  readonly closeActiveTab: () => void;
}

export interface KeymapUi {
  /** The keymap in force, with the reasons an override was refused and the keys the browser keeps. */
  readonly webKeymap: WebKeymap;
  readonly settings: KeymapSettings;
  /**
   * Uses another preset now and keeps it as `app.keymap.preset` of the daemon. The page takes it at
   * once; the daemon's own interfaces (the terminal) read the key when they start again. [proposta]
   */
  readonly setPreset: (preset: AppKeymapPreset) => Promise<void>;
  /** The first key of an action as the person reads it (`Ctrl+K`); empty when it has none. */
  readonly labelOf: (actionId: string) => string;
  /** Runs an action as the key would (the palette and the shortcuts tab use it). */
  readonly run: (actionId: string) => void;
  readonly openPalette: () => void;
}

const KeymapContext = createContext<KeymapUi | undefined>(undefined);

/** The keymap and the actions, or `undefined` outside the provider (a part drawn alone, in a test). */
export function useOptionalKeymapUi(): KeymapUi | undefined {
  return useContext(KeymapContext);
}

/** The keymap and the actions of the page; outside the provider, an error (a pane is always inside it). */
export function useKeymapUi(): KeymapUi {
  const ui = useContext(KeymapContext);
  if (ui === undefined) throw new Error('useKeymapUi needs a KeymapProvider');
  return ui;
}

type Overlay = 'palette' | 'search' | 'about' | undefined;

/** The palette line that opens the setup assistant (it is not an action of the registry). */
const SETUP_WIZARD_ENTRY = 'setup:wizard';
/** The palette line that opens the new project dialog (only in the `sample` list, where the mockup has it). */
const SETUP_PROJECT_ENTRY = 'setup:project';

interface RenameState {
  readonly id: string;
  readonly name: string;
  readonly busy: boolean;
  readonly failure: string | undefined;
}

/** The areas F6 walks, in the order of the page. */
const AREAS = ['.side', '.chat', '.work'] as const;
const FOCUSABLE = 'textarea, input, select, button, a[href], [tabindex]:not([tabindex="-1"])';

function isTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
}

/** Moves the focus to the first thing the next (or the previous) area of the page holds. */
function moveFocus(step: 1 | -1): void {
  const app = document.getElementById('app');
  const areas = AREAS.filter(
    (selector) => !(selector === '.work' && app?.classList.contains('work-off')),
  )
    .map((selector) => document.querySelector(selector))
    .filter((area): area is Element => area !== null);
  if (areas.length === 0) return;
  const here = areas.findIndex((area) => area.contains(document.activeElement));
  const next = areas[(here + step + areas.length) % areas.length];
  const target = next?.querySelector(FOCUSABLE);
  if (target instanceof HTMLElement) target.focus();
}

export interface KeymapProviderProps {
  readonly shell: KeymapShellActions;
  /** The surface the page runs in; the address and the browser session say it when omitted. */
  readonly surface?: WebSurface | undefined;
  readonly children: ReactNode;
}

export function KeymapProvider(props: KeymapProviderProps) {
  const { t } = useTranslation();
  const tuiT = useTuiTranslate();
  const saved = useKeymapSettings();
  const [chosen, setChosen] = useState<AppKeymapPreset | undefined>(undefined);
  const settings = useMemo<KeymapSettings>(
    () => (chosen === undefined ? saved : { ...saved, preset: chosen }),
    [saved, chosen],
  );
  const client = useApiClient();
  const stores = useDaemonStores();
  const scenarios = useStoreState(stores?.scenarios);
  const sidebar = useSidebarScenarios();
  const { selected, select } = useSelectedScenario();
  const shell = useShell();
  const setup = useOptionalSetupUi();

  const environment = useMemo(() => detectWebEnvironment(navigator.userAgent), []);
  const surface = useMemo(
    () => props.surface ?? readSurface(window.location.search),
    [props.surface],
  );
  const webKeymap = useMemo(
    () => resolveWebKeymap(settings, environment, surface),
    [settings, environment, surface],
  );

  const [overlay, setOverlay] = useState<Overlay>(undefined);
  const [rename, setRename] = useState<RenameState | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);

  const ids = useMemo(() => sidebar.items.map((item) => item.id), [sidebar.items]);

  // ---- the address of the scenario: `#/s/<id>` ---------------------------------------------

  // `written` is the address the page wrote last: the event a write may raise (happy-dom raises
  // `hashchange` for it) is not a move of the person and must not undo a newer choice.
  const applied = useRef<{
    pending: string | undefined;
    wrote: boolean;
    read: boolean;
    written: string | undefined;
  }>({
    pending: undefined,
    wrote: false,
    read: false,
    written: undefined,
  });

  // The address the page was opened with picks the scenario, once the scenarios are known.
  useEffect(() => {
    const state = applied.current;
    if (state.read || !sidebar.loaded) return;
    state.read = true;
    const id = scenarioIdFromHash(window.location.hash);
    if (id !== undefined && ids.includes(id) && id !== selected) {
      state.pending = id;
      select(id);
    }
  }, [sidebar.loaded, ids, selected, select]);

  // The scenario selected is written to the address: the first one replaces the entry, the next
  // ones add one, so Back and Forward walk through the scenarios.
  useEffect(() => {
    const state = applied.current;
    if (!state.read) return;
    if (state.pending !== undefined) {
      if (state.pending !== selected) return;
      state.pending = undefined;
    }
    if (selected === undefined) return;
    if (scenarioIdFromHash(window.location.hash) === selected) {
      state.wrote = true;
      state.written = window.location.hash;
      return;
    }
    const hash = scenarioHash(selected);
    if (state.wrote) window.history.pushState(null, '', hash);
    else window.history.replaceState(null, '', hash);
    state.wrote = true;
    state.written = window.location.hash;
  }, [selected]);

  // Back and Forward (and an address typed by hand) select the scenario the address names.
  useEffect(() => {
    const onNavigate = () => {
      const state = applied.current;
      if (window.location.hash === state.written) return;
      state.written = window.location.hash;
      const id = scenarioIdFromHash(window.location.hash);
      if (id !== undefined && ids.includes(id)) select(id);
    };
    window.addEventListener('popstate', onNavigate);
    window.addEventListener('hashchange', onNavigate);
    return () => {
      window.removeEventListener('popstate', onNavigate);
      window.removeEventListener('hashchange', onNavigate);
    };
  }, [ids, select]);

  // ---- the scenario actions ------------------------------------------------------------------

  const update = useCallback(
    async (id: string, body: { name?: string; state?: 'active' | 'archived' }) => {
      if (client === undefined) return;
      await client.call(API_ROUTES.updateScenario, {
        params: { scenarioId: id },
        body,
        headers: { 'idempotency-key': newIdempotencyKey() },
      });
      // Rename and reopen carry no event: the stores read the scenarios again.
      await stores?.resync().catch(() => undefined);
    },
    [client, stores],
  );

  const setPreset = useCallback(
    async (preset: AppKeymapPreset) => {
      setChosen(preset);
      if (client === undefined) return;
      await client.call(API_ROUTES.putConfig, {
        body: { set: [{ path: ['app', 'keymap', 'preset'], value: preset }] },
        headers: { 'idempotency-key': newIdempotencyKey() },
      });
    },
    [client],
  );

  const showNotice = useCallback((text: string) => {
    setNotice(text);
  }, []);
  useEffect(() => {
    if (notice === undefined) return undefined;
    const timer = window.setTimeout(() => {
      setNotice(undefined);
    }, 2500);
    return () => {
      window.clearTimeout(timer);
    };
  }, [notice]);

  const run = useCallback(
    (actionId: string): void => {
      const tab = TAB_OF_ACTION[actionId];
      if (tab !== undefined) {
        shell.openTab(tab);
        return;
      }
      const n = goNumber(actionId);
      if (n !== undefined) {
        const id = scenarioAt(ids, n);
        if (id !== undefined) select(id);
        return;
      }
      switch (actionId) {
        case 'layout.toggleSidebar':
          props.shell.toggleSide();
          return;
        case 'layout.togglePanel':
          props.shell.toggleWork();
          return;
        case 'layout.closePanel':
          props.shell.hideWork();
          return;
        case 'layout.focusNext':
          moveFocus(1);
          return;
        case 'layout.focusPrev':
          moveFocus(-1);
          return;
        case 'tabs.add': {
          const add = document.querySelector('#menu-add > .ib');
          if (add instanceof HTMLElement) add.click();
          return;
        }
        case 'tabs.close':
          props.shell.closeActiveTab();
          return;
        case 'palette.open':
          setOverlay('palette');
          return;
        case 'navigation.search':
          setOverlay('search');
          return;
        case 'help.show':
          shell.openTab('shortcuts');
          return;
        case 'help.about':
          setOverlay('about');
          return;
        case 'scenarios.next':
        case 'scenarios.prev': {
          const id = stepScenario(ids, selected, actionId === 'scenarios.next' ? 1 : -1);
          if (id !== undefined) select(id);
          return;
        }
        case 'navigation.back':
          window.history.back();
          return;
        case 'navigation.forward':
          window.history.forward();
          return;
        case 'scenarios.copyLink': {
          if (selected === undefined) return;
          const link = scenarioShareLink(window.location, selected, {
            surface,
            deepLink: settings.deepLink,
          });
          navigator.clipboard.writeText(link).then(
            () => {
              showNotice(t('keys.linkCopied'));
            },
            () => {
              showNotice(t('keys.linkNotCopied'));
            },
          );
          return;
        }
        case 'chat.dictate':
          // The composer owns the dictation: it listens for this event while it is on the page.
          document.dispatchEvent(new CustomEvent(DICTATE_EVENT));
          return;
        case 'scenarios.new':
          setup?.openProject();
          return;
        case 'scenarios.rename': {
          if (selected === undefined) return;
          const name = sidebar.items.find((item) => item.id === selected)?.name ?? selected;
          setRename({ id: selected, name, busy: false, failure: undefined });
          return;
        }
        case 'scenarios.archive': {
          if (selected === undefined || client === undefined) return;
          const next = neighbourOf(ids, selected);
          update(selected, { state: 'archived' }).then(
            () => {
              if (next !== undefined) select(next);
            },
            (error: unknown) => {
              showNotice(t('keys.archiveFailed', { code: errorText(error) }));
            },
          );
          return;
        }
        case 'scenarios.reopen': {
          const archived = lastArchived(scenarios?.byId ?? {});
          if (archived === undefined) {
            showNotice(t('keys.noneArchived'));
            return;
          }
          update(archived.id, { state: 'active' }).then(
            () => {
              select(archived.id);
            },
            (error: unknown) => {
              showNotice(t('keys.reopenFailed', { code: errorText(error) }));
            },
          );
          return;
        }
        default:
          return;
      }
    },
    [
      shell,
      props.shell,
      ids,
      selected,
      select,
      sidebar.items,
      client,
      scenarios,
      update,
      showNotice,
      setup,
      t,
      surface,
      settings.deepLink,
    ],
  );

  const submitRename = useCallback(
    (name: string) => {
      const current = rename;
      if (current === undefined) return;
      setRename({ ...current, busy: true, failure: undefined });
      update(current.id, { name }).then(
        () => {
          setRename(undefined);
        },
        (error: unknown) => {
          setRename({
            ...current,
            busy: false,
            failure: t('rename.failed', { code: errorText(error) }),
          });
        },
      );
    },
    [rename, update, t],
  );

  // ---- the keys ------------------------------------------------------------------------------

  const dialogOpen = overlay !== undefined || rename !== undefined || setup?.open === true;
  const latest = useRef({ run, overlay: dialogOpen });
  latest.current = { run, overlay: dialogOpen };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const combo = keyEventToCombo(event);
      if (combo === undefined) return;
      const id = matchKey(webKeymap.keymap, DEFAULT_UI_REGISTRY, combo);
      if (id === undefined || !HANDLED_ACTIONS.has(id)) return;
      if (SKIPPED_IN_TEXT.has(id) && isTextTarget(event.target)) return;
      // With a dialog open only the keys that open the palette act (and close it again).
      if (latest.current.overlay && id !== 'palette.open' && id !== 'navigation.search') return;
      event.preventDefault();
      if (latest.current.overlay) {
        setOverlay(undefined);
        return;
      }
      latest.current.run(id);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [webKeymap]);

  // ---- the palette ---------------------------------------------------------------------------

  const allRows = useMemo(
    () =>
      derivePalette(DEFAULT_UI_REGISTRY, webKeymap.keymap).filter((row) =>
        HANDLED_ACTIONS.has(row.id),
      ),
    [webKeymap],
  );
  // The scenarios are listed themselves, so the nine `go` lines would only repeat them.
  const rows = useMemo(() => allRows.filter((row) => goNumber(row.id) === undefined), [allRows]);

  const scenarioEntries = useMemo<PaletteEntry[]>(
    () =>
      sidebar.items.map((item, index) => ({
        id: `scenario:${item.id}`,
        section: 'scenarios',
        title: item.name,
        right:
          allRows.find((row) => row.id === `scenarios.go${String(index + 1)}`)?.labels[0] ?? '',
        group: t('palette.groupScenarios'),
      })),
    [sidebar.items, allRows, t],
  );

  const commandEntries = useMemo<PaletteEntry[]>(() => {
    const items = paletteItemsOf(rows, tuiT);
    return rows.flatMap((row, index) => {
      const item = items[index];
      if (item === undefined) return [];
      const group = row.section === 'screens' ? t('palette.groupScreens') : tuiT(row.groupTextKey);
      return [{ ...item, group }];
    });
  }, [rows, tuiT, t]);

  // The assistant has no key of its own: it is a line of the palette (mockup: "Configuração"). [proposta]
  const setupEntries = useMemo<PaletteEntry[]>(
    () =>
      setup === undefined
        ? []
        : [
            {
              id: SETUP_WIZARD_ENTRY,
              section: 'commands',
              title: t('setup.palette.wizard'),
              right: '',
              group: t('palette.groupSetup'),
            },
          ],
    [setup, t],
  );

  // With no daemon (the `sample` data mode) the palette lists the mockup's own commands, as the
  // shortcuts tab does (N440); with one, the registry of the client, the terminal's list (P10).
  const sampleMode = client === undefined;
  const sampleEntries = useMemo<PaletteEntry[]>(
    () =>
      SAMPLE_PALETTE.map((line) => ({
        id: line.id,
        section: line.section,
        title: t(line.title),
        right: line.keys,
        group: t(line.group),
      })),
    [t],
  );

  const entries = useMemo<readonly PaletteEntry[]>(
    () =>
      overlay === 'search'
        ? scenarioEntries
        : sampleMode
          ? sampleEntries
          : [
              ...commandEntries.filter((entry) => entry.section === 'screens'),
              ...commandEntries.filter((entry) => entry.section !== 'screens'),
              ...setupEntries,
              ...scenarioEntries,
            ],
    [overlay, sampleMode, sampleEntries, commandEntries, setupEntries, scenarioEntries],
  );

  const runEntry = useCallback(
    (entry: PaletteEntry) => {
      const line = sampleMode ? SAMPLE_PALETTE.find((one) => one.id === entry.id) : undefined;
      if (entry.id.startsWith('scenario:')) select(entry.id.slice('scenario:'.length));
      else if (entry.id === SETUP_WIZARD_ENTRY) setup?.openWizard();
      else if (entry.id === SETUP_PROJECT_ENTRY) setup?.openProject();
      else if (line !== undefined) {
        // A line of the mockup's list: it opens its tab or runs its action; the demo-only ones only draw.
        if (line.tab !== undefined) shell.openTab(line.tab);
        else if (line.action !== undefined) run(line.action);
      } else run(entry.id);
    },
    [select, run, setup, sampleMode, shell],
  );

  const mode: PaletteMode = overlay === 'search' ? 'scenarios' : 'commands';
  const openPalette = useCallback(() => {
    setOverlay('palette');
  }, []);
  const labelOf = useCallback(
    (actionId: string): string => {
      const { keymap } = webKeymap;
      const combo = keymap.bindings.get(actionId)?.[0];
      return combo === undefined ? '' : formatKeyLabel(combo, keymap.platform, keymap.labelStyle);
    },
    [webKeymap],
  );
  const ui = useMemo<KeymapUi>(
    () => ({ webKeymap, settings, setPreset, labelOf, run, openPalette }),
    [webKeymap, settings, setPreset, labelOf, run, openPalette],
  );

  return (
    <KeymapContext.Provider value={ui}>
      {props.children}
      {overlay === 'about' && (
        <AboutOverlay
          onClose={() => {
            setOverlay(undefined);
          }}
        />
      )}
      <Palette
        open={overlay === 'palette' || overlay === 'search'}
        mode={mode}
        entries={entries}
        onRun={runEntry}
        onClose={() => {
          setOverlay(undefined);
        }}
      />
      {rename === undefined ? null : (
        <RenameDialog
          name={rename.name}
          failure={rename.failure}
          busy={rename.busy}
          onSubmit={submitRename}
          onClose={() => {
            setRename(undefined);
          }}
        />
      )}
      {notice === undefined ? null : (
        <div className="keys-note" role="status">
          {notice}
        </div>
      )}
    </KeymapContext.Provider>
  );
}
