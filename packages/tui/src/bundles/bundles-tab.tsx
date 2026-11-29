// SPDX-License-Identifier: MPL-2.0
import type {
  ApiInstalledBundle,
  ApiPlugin,
  ApiPluginDetail,
  InstallBundleResult,
} from '@otheater/protocol';
import { Box } from 'ink';
import {
  createElement,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { keyLabel } from '../keys/labels.js';
import { useRawKeys, type KeyEvent } from '../keys/use-keymap.js';
import { useDensity } from '../layout/density-context.js';
import { Section } from '../layout/section.js';
import { useTabHost } from '../layout/tab-host.js';
import type { TabContentProps } from '../layout/tab-types.js';
import { fit, wrapText } from '../layout/text.js';
import { Text } from '../layout/themed-text.js';
import { TOKEN, paint } from '../layout/theme.js';
import { useRenderControl } from '../render-control.js';
import {
  editLine,
  EMPTY_LINE,
  splitAtCursor,
  type LineState,
} from '../tabs/directives/line-input.js';
import { activationRows, safeText } from '../tabs/plugins/model.js';
import { errorText } from '../tabs/settings/settings-tab.js';
import { apiOf, type BundlesApi } from './api.js';
import {
  SECTION_IDS,
  approvalOf,
  changeRows,
  detailRows,
  installedKey,
  originText,
  pluginsOf,
  pluginsToTurnOff,
  pluginsToTurnOn,
  previewRows,
  projectStateOf,
  type Row,
  type RowTone,
  type Translate,
} from './model.js';

/**
 * The tab Bundles (P14 of Phase 11c): the extensions installed (version, origin, signature and
 * state), the install of one with its full preview and the approval, the update with a preview of
 * what changed, the turn on and off in the project selected in the side bar (the plugins a bundle
 * brought, which are what is turned on per project; P6), the turn on and off of the whole bundle,
 * and the removal. Nothing of a bundle runs here: the daemon reads the folder, checks the
 * signature and answers the preview, and the tab only shows it and sends the hash the Producer
 * approved, so what is installed is what was shown (a hash that moved is a 409). [proposta] The
 * approval is Enter for a bundle whose signature checked and that asks for nothing new, and a typed
 * `y` when the daemon says it needs a confirmation (unsigned, new permissions).
 */

export interface BundlesTabDefinition {
  readonly sections: readonly string[];
  readonly render: (props: TabContentProps) => ReactNode;
}

export interface BundlesTabOptions {
  /** The routes of the tab; default: the client of the daemon the TUI is connected to. */
  readonly api?: BundlesApi | undefined;
}

type Tone = 'ok' | 'warn' | 'error';

interface Message {
  readonly tone: Tone;
  readonly text: string;
}

/** The plugin of a bundle with what the Producer is asked to approve before it is turned on. */
interface PluginToApprove {
  readonly plugin: ApiPlugin;
  readonly detail: ApiPluginDetail;
}

type Mode =
  | { readonly kind: 'idle' }
  | { readonly kind: 'origin'; readonly line: LineState }
  | {
      readonly kind: 'preview';
      readonly origin: string;
      readonly result: InstallBundleResult;
      /** The bundle being updated; `undefined` for a first install. */
      readonly installed: ApiInstalledBundle | undefined;
      readonly scroll: number;
    }
  | {
      readonly kind: 'enable';
      readonly bundle: ApiInstalledBundle;
      readonly project: string;
      readonly projectName: string;
      readonly plugins: readonly PluginToApprove[];
    }
  | {
      readonly kind: 'disable';
      readonly bundle: ApiInstalledBundle;
      readonly project: string;
      readonly projectName: string;
      readonly plugins: readonly ApiPlugin[];
    }
  | { readonly kind: 'turnOff'; readonly bundle: ApiInstalledBundle }
  | { readonly kind: 'remove'; readonly bundle: ApiInstalledBundle };

const IDLE: Mode = { kind: 'idle' };

const TONE_COLOR: Readonly<Record<Tone, string>> = {
  ok: TOKEN.ok,
  warn: TOKEN.warn,
  error: TOKEN.error,
};

const ROW_COLOR: Readonly<Record<RowTone, string | undefined>> = {
  title: TOKEN.accent,
  text: undefined,
  dim: undefined,
  ok: TOKEN.ok,
  warn: TOKEN.warn,
  error: TOKEN.error,
};

interface Line {
  readonly key: string;
  readonly kind: 'header' | 'row' | 'input';
  readonly section?: string;
  readonly title?: string;
  readonly right?: string | undefined;
  readonly text?: string;
  readonly color?: string | undefined;
  readonly dim?: boolean;
  readonly bold?: boolean;
  readonly selected?: boolean;
  readonly line?: LineState;
}

/** Wait of the tab before it reads what an event said changed, so a burst of events is one read. */
const RELOAD_MS = 30;

interface TabProps {
  readonly content: TabContentProps;
  readonly options: BundlesTabOptions;
}

function BundlesTab({ content, options }: TabProps): ReactNode {
  const { t, i18n } = useTranslation();
  const { stores, keymap, capture, settings } = useTabHost();
  const spaced = useDensity().sections;
  const { afterKey } = useRenderControl();
  const scenarioId = content.scenarioId;
  const api = useMemo(() => options.api ?? apiOf(stores.client), [options.api, stores]);
  const language = i18n.language;
  const tr = t as unknown as Translate;

  const [bundles, setBundles] = useState<readonly ApiInstalledBundle[] | undefined>(undefined);
  const [plugins, setPlugins] = useState<readonly ApiPlugin[]>([]);
  const [loadError, setLoadError] = useState<string | undefined>(undefined);
  const [cursor, setCursor] = useState(0);
  const [mode, setModeState] = useState<Mode>(IDLE);
  const [message, setMessage] = useState<Message | undefined>(undefined);
  const [working, setWorking] = useState<string | undefined>(undefined);
  const modeRef = useRef<Mode>(IDLE);
  const mounted = useRef(true);
  const busy = useRef(false);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (reloadTimer.current !== undefined) clearTimeout(reloadTimer.current);
      capture.current = false;
    };
  }, [capture]);

  const setMode = useCallback(
    (next: Mode): void => {
      modeRef.current = next;
      setModeState(next);
      if (next.kind !== 'idle') {
        capture.current = true;
      } else {
        // The Shell saw the key that closed the card; it must not act as a command of the tab too.
        queueMicrotask(() => {
          if (modeRef.current.kind === 'idle') capture.current = false;
        });
      }
    },
    [capture],
  );

  const say = useCallback((text: string, tone: Tone): void => {
    if (mounted.current) setMessage({ tone, text });
  }, []);

  const failure = useCallback(
    (error: unknown): void => {
      say(t('bundles.result.failed', { message: safeText(errorText(error)) }), 'error');
    },
    [say, t],
  );

  const reloadList = useCallback(async (): Promise<void> => {
    try {
      const [list, installedPlugins] = await Promise.all([api.list(), api.plugins()]);
      if (!mounted.current) return;
      setBundles(list);
      setPlugins(installedPlugins);
      setLoadError(undefined);
    } catch (error) {
      if (mounted.current) setLoadError(safeText(errorText(error)));
    }
  }, [api]);

  useEffect(() => {
    void reloadList();
  }, [reloadList]);

  const reloadSoon = useCallback((): void => {
    if (reloadTimer.current !== undefined) clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(() => {
      reloadTimer.current = undefined;
      void reloadList();
    }, RELOAD_MS);
  }, [reloadList]);

  // What the events say: a bundle came, went or changed (also from the terminal or another client),
  // or a plugin was turned on or off (what the state of a bundle in a project is made of).
  const lastEvent = useRef(
    stores.events.getState().events.reduce((top, event) => Math.max(top, event.id), 0),
  );
  const onEvent = useEffectEvent((type: string): void => {
    if (
      type.startsWith('bundle.') ||
      type === 'plugin.installed' ||
      type === 'plugin.removed' ||
      type === 'plugin.enabled' ||
      type === 'plugin.disabled'
    ) {
      reloadSoon();
    }
  });
  useEffect(
    () =>
      stores.events.subscribe((state) => {
        for (const event of state.events) {
          if (event.id <= lastEvent.current) continue;
          lastEvent.current = event.id;
          onEvent(event.type);
        }
      }),
    [stores],
  );

  const selected: ApiInstalledBundle | undefined =
    bundles === undefined ? undefined : bundles[Math.min(cursor, bundles.length - 1)];

  const projectName = (project: string): string =>
    stores.scenarios.getState().byId[project]?.name ?? project;

  const keyOf = (id: string): string => keyLabel(keymap, `bundles.${id}`) ?? '';
  const yesKey = (): string => t('bundles.prompt.yes').toUpperCase();

  // ---- Commands ----

  const run = (label: string, job: () => Promise<void>): void => {
    if (busy.current) return;
    busy.current = true;
    if (mounted.current) setWorking(label);
    void job()
      .catch((error: unknown) => {
        failure(error);
      })
      .finally(() => {
        busy.current = false;
        if (mounted.current) setWorking(undefined);
      });
  };

  const openInstall = (): void => {
    setMessage(undefined);
    setMode({ kind: 'origin', line: EMPTY_LINE });
  };

  /** Reads the origin and shows the full preview; nothing is saved until the Producer approves. */
  const showPreview = (origin: string, installed: ApiInstalledBundle | undefined): void => {
    run(t('bundles.working.preview'), async () => {
      try {
        const result = await api.preview(origin);
        if (!mounted.current) return;
        setMessage(undefined);
        setMode({ kind: 'preview', origin, result, installed, scroll: 0 });
      } catch (error) {
        // The line stays as it was typed, for the Producer to correct it.
        if (installed === undefined && modeRef.current.kind === 'origin') {
          failure(error);
          return;
        }
        throw error;
      }
    });
  };

  const openUpdate = (): void => {
    if (selected === undefined) return;
    showPreview(originText(selected.origin), selected);
  };

  const approve = (current: Extract<Mode, { kind: 'preview' }>): void => {
    const { result, origin, installed } = current;
    setMode(IDLE);
    run(t('bundles.working.install'), async () => {
      const done = await api.install(origin, result.preview.hash);
      say(
        t(installedKey(done), {
          id: safeText(done.preview.bundleId),
          version: safeText(done.preview.version),
          previous: safeText(installed?.version ?? done.preview.previousVersion ?? ''),
        }),
        'ok',
      );
      await reloadList();
    });
  };

  const openEnable = (): void => {
    if (selected === undefined) return;
    const bundle = selected;
    if (pluginsOf(bundle).length === 0) {
      say(t('bundles.result.noPlugins', { id: safeText(bundle.id), key: keyOf('turnOn') }), 'warn');
      return;
    }
    if (scenarioId === undefined) {
      say(t('bundles.result.noProject'), 'warn');
      return;
    }
    const project = scenarioId;
    const state = projectStateOf(bundle, plugins, project);
    if (state === 'broken') {
      say(t('bundles.result.broken', { id: safeText(bundle.id) }), 'warn');
      return;
    }
    const pending = pluginsToTurnOn(bundle, plugins, project);
    if (pending.length === 0) {
      say(t('bundles.result.alreadyOn', { id: safeText(bundle.id) }), 'warn');
      return;
    }
    run(t('bundles.working.read'), async () => {
      const found: PluginToApprove[] = [];
      for (const plugin of pending) {
        found.push({ plugin, detail: await api.pluginDetail(plugin.id, language) });
      }
      if (!mounted.current) return;
      setMessage(undefined);
      setMode({
        kind: 'enable',
        bundle,
        project,
        projectName: projectName(project),
        plugins: found,
      });
    });
  };

  const openDisable = (): void => {
    if (selected === undefined) return;
    const bundle = selected;
    if (pluginsOf(bundle).length === 0) {
      say(
        t('bundles.result.noPlugins', { id: safeText(bundle.id), key: keyOf('turnOff') }),
        'warn',
      );
      return;
    }
    if (scenarioId === undefined) {
      say(t('bundles.result.noProject'), 'warn');
      return;
    }
    const touched = pluginsToTurnOff(bundle, plugins, scenarioId);
    if (touched.length === 0) {
      say(t('bundles.result.notOn', { id: safeText(bundle.id) }), 'warn');
      return;
    }
    setMessage(undefined);
    setMode({
      kind: 'disable',
      bundle,
      project: scenarioId,
      projectName: projectName(scenarioId),
      plugins: touched,
    });
  };

  const turnOn = (): void => {
    if (selected === undefined) return;
    const bundle = selected;
    if (bundle.enabled) {
      say(t('bundles.result.wholeAlreadyOn', { id: safeText(bundle.id) }), 'warn');
      return;
    }
    run(t('bundles.working.turnOn'), async () => {
      await api.turnOn(bundle.id);
      say(t('bundles.result.turnedOn', { id: safeText(bundle.id) }), 'ok');
      await reloadList();
    });
  };

  const openTurnOff = (): void => {
    if (selected === undefined) return;
    if (!selected.enabled) {
      say(t('bundles.result.wholeNotOn', { id: safeText(selected.id) }), 'warn');
      return;
    }
    setMessage(undefined);
    setMode({ kind: 'turnOff', bundle: selected });
  };

  const openRemove = (): void => {
    if (selected === undefined) return;
    setMessage(undefined);
    setMode({ kind: 'remove', bundle: selected });
  };

  const confirm = (current: Exclude<Mode, { kind: 'idle' | 'origin' | 'preview' }>): void => {
    setMode(IDLE);
    switch (current.kind) {
      case 'enable':
        run(t('bundles.working.enable'), async () => {
          for (const { plugin, detail } of current.plugins) {
            await api.enableInProject(plugin.id, current.project, detail.currentManifestHash);
          }
          say(
            t('bundles.result.enabled', {
              id: safeText(current.bundle.id),
              project: safeText(current.projectName),
            }),
            'ok',
          );
          await reloadList();
        });
        return;
      case 'disable':
        run(t('bundles.working.disable'), async () => {
          for (const plugin of current.plugins) {
            await api.disableInProject(plugin.id, current.project);
          }
          say(
            t('bundles.result.disabled', {
              id: safeText(current.bundle.id),
              project: safeText(current.projectName),
            }),
            'ok',
          );
          await reloadList();
        });
        return;
      case 'turnOff':
        run(t('bundles.working.turnOff'), async () => {
          await api.turnOff(current.bundle.id);
          say(t('bundles.result.turnedOff', { id: safeText(current.bundle.id) }), 'ok');
          await reloadList();
        });
        return;
      case 'remove':
        run(t('bundles.working.remove'), async () => {
          await api.remove(current.bundle.id);
          say(t('bundles.result.removed', { id: safeText(current.bundle.id) }), 'ok');
          await reloadList();
        });
        return;
    }
  };

  const move = (delta: -1 | 1): void => {
    const last = Math.max(0, (bundles?.length ?? 0) - 1);
    setCursor((now) => Math.min(last, Math.max(0, Math.min(now, last) + delta)));
  };

  const handleIdle = (event: KeyEvent): void => {
    if (event.combo === undefined) return;
    const action = keymap.match(event.combo, ['bundles']);
    if (!action?.startsWith('bundles.')) return;
    if (message !== undefined) setMessage(undefined);
    switch (action.slice('bundles.'.length)) {
      case 'itemPrev':
        move(-1);
        break;
      case 'itemNext':
        move(1);
        break;
      case 'install':
        openInstall();
        break;
      case 'update':
        openUpdate();
        break;
      case 'enable':
        openEnable();
        break;
      case 'disable':
        openDisable();
        break;
      case 'turnOn':
        turnOn();
        break;
      case 'turnOff':
        openTurnOff();
        break;
      case 'remove':
        openRemove();
        break;
      case 'reload':
        void reloadList();
        break;
      default:
        break;
    }
  };

  const handleMode = (event: KeyEvent, current: Exclude<Mode, { kind: 'idle' }>): void => {
    if (busy.current) return;
    if (current.kind === 'origin') {
      if (event.combo === 'Esc') {
        setMode(IDLE);
        setMessage(undefined);
      } else if (event.combo === 'Enter') {
        const origin = current.line.value.trim();
        if (origin === '') return;
        showPreview(origin, undefined);
      } else {
        const line = editLine(current.line, event);
        if (line !== current.line) setMode({ kind: 'origin', line });
      }
      return;
    }
    if (current.kind === 'preview') {
      const how = approvalOf(current.result.preview);
      if (event.combo === 'Esc') {
        setMode(IDLE);
      } else if (event.combo === 'Down' || event.combo === 'PageDown') {
        setMode({ ...current, scroll: current.scroll + (event.combo === 'Down' ? 1 : 5) });
      } else if (event.combo === 'Up' || event.combo === 'PageUp') {
        setMode({
          ...current,
          scroll: Math.max(0, current.scroll - (event.combo === 'Up' ? 1 : 5)),
        });
      } else if (how === 'enter' && event.combo === 'Enter') {
        approve(current);
      } else if (how === 'yes' && (event.combo ?? '').toUpperCase() === yesKey()) {
        approve(current);
      }
      return;
    }
    if (current.kind === 'enable') {
      if (event.combo === 'Enter') confirm(current);
      else if (event.combo === 'Esc') setMode(IDLE);
      return;
    }
    // The question of a turn off or a removal: `y` confirms, any other key cancels (the rule of the
    // tabs Settings and Plugins).
    if ((event.combo ?? '').toUpperCase() === yesKey()) confirm(current);
    else setMode(IDLE);
  };

  useRawKeys(
    (event) => {
      const current = modeRef.current;
      if (current.kind === 'idle') handleIdle(event);
      else handleMode(event, current);
      afterKey();
    },
    { isActive: content.focused || mode.kind !== 'idle' },
  );

  // ---- What it draws ----

  const width = content.width;
  const lines: Line[] = [];
  const head: Line[] = [];

  const pushRows = (into: Line[], prefix: string, rows: readonly Row[], indent = ''): void => {
    rows.forEach((row, index) => {
      into.push({
        key: `${prefix}${String(index)}`,
        kind: 'row',
        text: `${indent}${row.text}`,
        color: ROW_COLOR[row.tone],
        bold: row.tone === 'title',
        dim: row.tone === 'dim',
      });
    });
  };

  head.push({
    key: 'scope',
    kind: 'row',
    dim: true,
    text:
      scenarioId === undefined
        ? t('bundles.scope.none')
        : t('bundles.scope.project', { name: safeText(projectName(scenarioId)) }),
  });
  if (working !== undefined) {
    head.push({ key: 'working', kind: 'row', color: TOKEN.accent, text: working });
  }
  if (message !== undefined) {
    head.push({ key: 'm', kind: 'row', color: TONE_COLOR[message.tone], text: message.text });
  }

  // A mode that shows a card (the install, the preview, the questions) takes the place of the list.
  const card: Line[] = [];
  if (mode.kind === 'origin') {
    card.push({
      key: 'o.q',
      kind: 'row',
      color: TOKEN.accent,
      text: t('bundles.install.question'),
    });
    card.push({ key: 'o.in', kind: 'input', line: mode.line });
    card.push({ key: 'o.hint', kind: 'row', dim: true, text: t('bundles.install.hint') });
  } else if (mode.kind === 'preview') {
    const preview = mode.result.preview;
    const how = approvalOf(preview);
    const installed = mode.installed;
    card.push({
      key: 'p.q',
      kind: 'row',
      color: TOKEN.accent,
      bold: true,
      text:
        installed !== undefined
          ? t('bundles.approve.update', {
              id: safeText(preview.bundleId),
              from: safeText(installed.version),
              to: safeText(preview.version),
            })
          : t('bundles.approve.install', {
              id: safeText(preview.bundleId),
              version: safeText(preview.version),
            }),
    });
    card.push({
      key: 'p.hint',
      kind: 'row',
      dim: how !== 'yes',
      color: how === 'yes' ? TOKEN.warn : how === 'refused' ? TOKEN.error : undefined,
      text: t(`bundles.approve.hint.${how}`, { yes: t('bundles.prompt.yes') }),
    });
    const body: Row[] = [
      ...(mode.installed === undefined ? [] : changeRows(mode.installed, preview, tr)),
      ...previewRows(preview, tr, settings.bundlePluginHash),
    ];
    const rest: Line[] = [];
    pushRows(rest, 'p.r', body);
    card.push(...rest.slice(Math.min(mode.scroll, Math.max(0, rest.length - 1))));
  } else if (mode.kind === 'enable') {
    card.push({
      key: 'e.q',
      kind: 'row',
      color: TOKEN.accent,
      bold: true,
      text: t('bundles.enable.question', {
        id: safeText(mode.bundle.id),
        project: safeText(mode.projectName),
      }),
    });
    card.push({ key: 'e.hint', kind: 'row', dim: true, text: t('bundles.enable.hint') });
    for (const { plugin, detail } of mode.plugins) {
      card.push({
        key: `e.p.${plugin.id}`,
        kind: 'row',
        bold: true,
        text: t('bundles.enable.plugin', {
          plugin: safeText(plugin.id),
          version: safeText(detail.version),
        }),
      });
      for (const [index, text] of activationRows(detail, width - 4).entries()) {
        card.push({ key: `e.a.${plugin.id}.${String(index)}`, kind: 'row', text: `  ${text}` });
      }
    }
  } else if (mode.kind === 'disable') {
    card.push({
      key: 'd.q',
      kind: 'row',
      color: TOKEN.warn,
      text: t('bundles.disable.question', {
        id: safeText(mode.bundle.id),
        project: safeText(mode.projectName),
      }),
    });
    card.push({ key: 'd.hint', kind: 'row', dim: true, text: t('bundles.prompt.hint') });
  } else if (mode.kind === 'turnOff') {
    card.push({
      key: 't.q',
      kind: 'row',
      color: TOKEN.warn,
      text: t('bundles.turnOff.question', { id: safeText(mode.bundle.id) }),
    });
    card.push({ key: 't.hint', kind: 'row', dim: true, text: t('bundles.prompt.hint') });
  } else if (mode.kind === 'remove') {
    card.push({
      key: 'x.q',
      kind: 'row',
      color: TOKEN.warn,
      text: t('bundles.remove.question', { id: safeText(mode.bundle.id) }),
    });
    card.push({ key: 'x.hint', kind: 'row', dim: true, text: t('bundles.prompt.hint') });
  }

  if (bundles === undefined) {
    head.push({
      key: 'load',
      kind: 'row',
      dim: loadError === undefined,
      color: loadError === undefined ? undefined : TOKEN.error,
      text:
        loadError === undefined
          ? t('bundles.loading')
          : t('bundles.loadFailed', { message: loadError }),
    });
  }

  if (card.length > 0) {
    lines.push(...card);
  } else if (bundles !== undefined) {
    lines.push({
      key: 'h.installed',
      kind: 'header',
      section: 'bundles.installed',
      title: t('bundles.sections.installed'),
      right: String(bundles.length),
    });
    if (bundles.length === 0) {
      lines.push({
        key: 'e.installed',
        kind: 'row',
        dim: true,
        text: t('bundles.empty', { key: keyOf('install') }),
      });
    }
    bundles.forEach((bundle, index) => {
      lines.push({
        key: `b.${bundle.id}`,
        kind: 'row',
        section: 'bundles.installed',
        text: `${safeText(bundle.id)}  ${safeText(bundle.version)}  ${t(`bundles.origin.${bundle.origin.kind}`)}  ${t(`bundles.signature.${bundle.signature}`)}  ${t(bundle.enabled ? 'bundles.state.on' : 'bundles.state.off')}`,
        color: bundle.enabled ? TOKEN.ok : undefined,
        selected: index === Math.min(cursor, bundles.length - 1),
      });
    });

    lines.push({
      key: 'h.detail',
      kind: 'header',
      section: 'bundles.detail',
      title: t('bundles.sections.detail'),
      right: selected === undefined ? undefined : safeText(selected.id),
    });
    if (selected !== undefined) {
      const state = projectStateOf(selected, plugins, scenarioId);
      const rows = detailRows(
        selected,
        state,
        scenarioId,
        scenarioId === undefined ? undefined : projectName(scenarioId),
        tr,
      );
      rows.forEach((row, index) => {
        lines.push({
          key: `d.${String(index)}`,
          kind: 'row',
          section: 'bundles.detail',
          text: row.text,
          color: ROW_COLOR[row.tone],
          dim: row.tone === 'dim',
        });
      });
      lines.push({
        key: 'd.keys',
        kind: 'row',
        section: 'bundles.detail',
        dim: true,
        text: t('bundles.detail.keys', {
          install: keyOf('install'),
          update: keyOf('update'),
          enable: keyOf('enable'),
          disable: keyOf('disable'),
          turnOn: keyOf('turnOn'),
          turnOff: keyOf('turnOff'),
          remove: keyOf('remove'),
        }),
      });
    }
  }

  // The folded sections keep their header only.
  const visible = lines.filter(
    (line) => line.kind === 'header' || !content.sections.folded.has(line.section ?? ''),
  );

  // Wrapped rows: a long one takes more than one line, none is cut.
  const wrapped: ReactNode[] = [];
  let cursorLine = 0;
  for (const line of [...head, ...visible]) {
    if (line.kind === 'header') {
      // The mockup's sections: a blank row before each one but the first.
      if (spaced && wrapped.length > 0) wrapped.push(<Text key={`gap.${line.key}`}> </Text>);
      wrapped.push(
        <Section
          key={line.key}
          id={line.section ?? line.key}
          title={line.title ?? ''}
          right={line.right}
          width={width}
          control={content.sections}
        />,
      );
      continue;
    }
    if (line.kind === 'input' && line.line !== undefined) {
      const split = splitAtCursor(line.line);
      wrapped.push(
        <Text key={line.key} wrap="truncate">
          {'› '}
          {split.before}
          <Text caret>{split.under}</Text>
          {split.after}
        </Text>,
      );
      continue;
    }
    if (line.selected === true) cursorLine = wrapped.length;
    // In the mockup the content of a section is indented by 2 (the cursor mark takes the first column).
    const lead = spaced ? ' ' : '';
    const pieces = wrapText(line.text ?? '', Math.max(1, width - 1 - lead.length));
    pieces.forEach((piece, index) => {
      wrapped.push(
        <Text
          key={`${line.key}.${String(index)}`}
          wrap="truncate"
          bold={line.bold === true}
          dimColor={line.dim === true}
          {...paint(
            line.color,
            line.selected === true && content.focused ? TOKEN.selected : undefined,
          )}
        >
          {fit(`${line.selected === true && index === 0 ? '›' : ' '}${lead}${piece}`, width)}
        </Text>,
      );
    });
  }
  const first = Math.max(0, cursorLine - Math.max(1, content.height - 1));
  return (
    <Box flexDirection="column" width={width}>
      {wrapped.slice(first)}
    </Box>
  );
}

/** The tab Bundles with its routes; the tests give it a fake API. */
export function createBundlesTab(options: BundlesTabOptions = {}): BundlesTabDefinition {
  return {
    sections: SECTION_IDS,
    render: (content) => createElement(BundlesTab, { content, options }),
  };
}

export const bundlesTab: BundlesTabDefinition = createBundlesTab();
