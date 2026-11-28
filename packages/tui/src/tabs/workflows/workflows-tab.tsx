// SPDX-License-Identifier: MPL-2.0
import type { ApiWorkflowVersion } from '@otheater/protocol';
import type { PublicWrite } from '@otheater/workflows';
import { ApiRequestError } from '@otheater/client';
import { Box } from 'ink';
import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { createEditor, lineStartOf, type EditorState } from '../../input/editor.js';
import { keyLabel } from '../../keys/labels.js';
import { useRawKeys, type KeyEvent } from '../../keys/use-keymap.js';
import { useDensity } from '../../layout/density-context.js';
import { Section } from '../../layout/section.js';
import { useTabHost } from '../../layout/tab-host.js';
import type { TabContentProps } from '../../layout/tab-types.js';
import { Text } from '../../layout/themed-text.js';
import { cellWidth, fit, fitRight, sliceCells, wrapText } from '../../layout/text.js';
import { TOKEN, paint } from '../../layout/theme.js';
import { useRenderControl } from '../../render-control.js';
import { dateText } from '../directives/view.js';
import { errorText } from '../settings/settings-tab.js';
import { apiOf, type WorkflowsApi } from './api.js';
import {
  SECTION_IDS,
  activeOf,
  checkYaml,
  cursorPosition,
  definitionYaml,
  editKey,
  elsewhereOf,
  issueText,
  issuesOfError,
  libraryChangeOf,
  markedLines,
  newWorkflowYaml,
  nextIssue,
  requireApprovalOf,
  scrollLeft,
  scrollTop,
  sortVersions,
  versionRow,
  workflowIds,
  OwnChanges,
  type Check,
  type EditorIssue,
  type Elsewhere,
  type Translate,
} from './model.js';

/**
 * The tab Workflows (P11 of Phase 11b): the library of workflows with its versions and the active
 * one, and a text editor of the YAML. While the person types, the text is checked in the client
 * with the same validator the daemon runs (`@otheater/workflows`, D9) and every problem is pointed
 * at by line and column (or by path) with its message; a save and an activation go through the
 * API, and an activation says what happens to the runs in progress (N295). The visual editor is
 * Phase 12. [proposta] The whole screen is this one; a daemon with no client leaves it empty.
 */

export interface WorkflowsTabDefinition {
  readonly sections: readonly string[];
  readonly render: (props: TabContentProps) => ReactNode;
}

export interface WorkflowsTabOptions {
  /** The routes of the tab; default: the client of the daemon the TUI is connected to. */
  readonly api?: WorkflowsApi | undefined;
}

type Tone = 'ok' | 'warn' | 'error' | 'dim';

interface Message {
  readonly lines: readonly { readonly tone: Tone; readonly text: string }[];
}

/** The text in the editor and what the person has done to it. */
interface Edit {
  /** The version it was opened from or last saved as; `undefined` for a new one never saved. */
  readonly origin: { readonly id: string; readonly version: string } | undefined;
  readonly editor: EditorState;
  /** The text as it is saved, to know whether there are changes. */
  readonly savedText: string;
  /** `true` after the first Esc with changes: the next one leaves without saving. */
  readonly discard: boolean;
  /** What the daemon refused, for the text it was sent. */
  readonly server: { readonly text: string; readonly issues: readonly EditorIssue[] } | undefined;
  /** What changed in the library, from elsewhere, for the workflow under edit (P10e); the text is not touched. */
  readonly elsewhere: Elsewhere | undefined;
}

/** A question waiting for `y`: the other keys cancel it. */
type Ask =
  | { readonly kind: 'activate'; readonly id: string; readonly version: string }
  | { readonly kind: 'deactivate'; readonly id: string; readonly version: string }
  | { readonly kind: 'saveActivate'; readonly id: string; readonly version: string };

const TONE_COLOR: Readonly<Record<Tone, string | undefined>> = {
  ok: TOKEN.ok,
  warn: TOKEN.warn,
  error: TOKEN.error,
  dim: undefined,
};

/** The commands of the editor that a key of the registry can start (the rest is text). */
const EDIT_COMMANDS: ReadonlySet<string> = new Set(['save', 'saveActivate', 'nextIssue', 'close']);

/** Most issues listed under the text; the others are counted. */
const MAX_ISSUE_ROWS = 4;

/** The pause (ms) that makes the events of one burst (a package of workflows) count as one reload. */
const RELOAD_MS = 30;

/** A key that types a character (so it is text in the editor, whatever the registry says). */
function isPlainKey(combo: string | undefined): boolean {
  return combo !== undefined && /^(Shift\+)?[^+]$|^(Shift\+)?\+$|^Space$/u.test(combo);
}

function safe(text: string): string {
  // eslint-disable-next-line no-control-regex -- no control character of a message reaches the screen
  return text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ' ');
}

interface Line {
  readonly key: string;
  readonly kind: 'header' | 'row';
  readonly section?: string;
  readonly title?: string;
  readonly right?: string | undefined;
  readonly text?: string;
  readonly color?: string | undefined;
  readonly dim?: boolean;
  readonly bold?: boolean;
  readonly selected?: boolean;
}

interface TabProps {
  readonly content: TabContentProps;
  readonly options: WorkflowsTabOptions;
}

function WorkflowsTab({ content, options }: TabProps): ReactNode {
  const { t } = useTranslation();
  const { stores, keymap, capture, settings } = useTabHost();
  const spaced = useDensity().sections;
  const { afterKey } = useRenderControl();
  const api = useMemo(() => options.api ?? apiOf(stores.client), [options.api, stores]);
  const tr = t as unknown as Translate;
  const config = settings.workflowsTab;

  const [versions, setVersions] = useState<readonly ApiWorkflowVersion[] | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | undefined>(undefined);
  const [cursor, setCursor] = useState(0);
  const [message, setMessage] = useState<Message | undefined>(undefined);
  const [edit, setEditState] = useState<Edit | undefined>(undefined);
  const [ask, setAskState] = useState<Ask | undefined>(undefined);
  const [checked, setChecked] = useState<
    { readonly text: string; readonly check: Check } | undefined
  >(undefined);
  const [approval, setApproval] = useState<readonly PublicWrite[] | undefined>(undefined);
  const topRef = useRef(0);
  const textRowsRef = useRef(10);
  const editRef = useRef<Edit | undefined>(undefined);
  const askRef = useRef<Ask | undefined>(undefined);
  const mounted = useRef(true);
  const busy = useRef(false);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The versions this tab is changing itself, so their events are not taken for a change from elsewhere.
  const [own] = useState(() => new OwnChanges());

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      capture.current = false;
      if (reloadTimer.current !== undefined) clearTimeout(reloadTimer.current);
    };
  }, [capture]);

  const syncCapture = useCallback((): void => {
    if (editRef.current !== undefined || askRef.current !== undefined) {
      capture.current = true;
    } else {
      // The Shell saw the key that closed the editor; it must not act as a command of the panel too.
      queueMicrotask(() => {
        if (editRef.current === undefined && askRef.current === undefined) capture.current = false;
      });
    }
  }, [capture]);

  const setEdit = useCallback(
    (next: Edit | undefined): void => {
      editRef.current = next;
      setEditState(next);
      syncCapture();
    },
    [syncCapture],
  );

  const setAsk = useCallback(
    (next: Ask | undefined): void => {
      askRef.current = next;
      setAskState(next);
      syncCapture();
    },
    [syncCapture],
  );

  const say = useCallback((lines: Message['lines']): void => {
    if (mounted.current) setMessage({ lines });
  }, []);

  const sayOne = useCallback(
    (text: string, tone: Tone): void => {
      say([{ tone, text }]);
    },
    [say],
  );

  const failure = useCallback(
    (error: unknown): void => {
      sayOne(t('workflows.result.failed', { message: safe(errorText(error)) }), 'error');
    },
    [sayOne, t],
  );

  const reloadList = useCallback(
    async (select?: { readonly id: string; readonly version: string }): Promise<void> => {
      try {
        const list = sortVersions(await api.list());
        if (!mounted.current) return;
        setVersions(list);
        setLoadError(undefined);
        if (select !== undefined) {
          const at = list.findIndex(
            (entry) => entry.workflowId === select.id && entry.version === select.version,
          );
          if (at >= 0) setCursor(at);
        }
      } catch (error) {
        if (mounted.current) setLoadError(safe(errorText(error)));
      }
    },
    [api],
  );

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

  // The one key of the configuration the local validator needs. A daemon that does not answer
  // leaves the default of the validator (every public write needs an approval).
  useEffect(() => {
    let cancelled = false;
    void api
      .config()
      .then((value) => {
        if (!cancelled) setApproval(requireApprovalOf(value));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api]);

  const validateOptions = useMemo(
    () => (approval === undefined ? {} : { requireApproval: approval }),
    [approval],
  );

  // The check while typing: the validator runs `validateDelayMs` after the last key.
  const text = edit?.editor.text;
  useEffect(() => {
    if (text === undefined || config.validate !== 'typing') return undefined;
    const timer = setTimeout(() => {
      if (mounted.current) setChecked({ text, check: checkYaml(text, validateOptions) });
    }, config.validateDelayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [text, config.validate, config.validateDelayMs, validateOptions]);

  const list = versions ?? [];
  const selected: ApiWorkflowVersion | undefined = list[Math.min(cursor, list.length - 1)];

  // The library changed somewhere else (P10e): `workflow.library.changed`. What the list does is
  // `ui.workflowsTab.onLibraryChange`; the editor is never touched, it only warns when the workflow
  // under edit is the one that changed. The tab's own changes are told apart by `own`.
  const lastEvent = useRef(
    stores.events.getState().events.reduce((top, event) => Math.max(top, event.id), 0),
  );
  const onEvent = useEffectEvent((type: string, payload: unknown): void => {
    if (type !== 'workflow.library.changed') return;
    const change = libraryChangeOf(payload);
    if (change === undefined || own.has(change.workflowId, change.version)) return;
    const current = editRef.current;
    if (current !== undefined) {
      const textId = checked?.text === current.editor.text ? checked.check.workflow?.id : undefined;
      const where = elsewhereOf(change, current.origin, textId);
      if (where !== undefined) setEdit({ ...current, elsewhere: where });
    }
    if (config.onLibraryChange === 'reload') {
      reloadSoon();
    } else if (config.onLibraryChange === 'notify' && current === undefined) {
      sayOne(
        t('workflows.libraryChange.notify', {
          id: change.workflowId,
          version: change.version,
          change: t(`workflows.libraryChange.${change.change}`),
          reload: keyLabel(keymap, 'workflows.reload') ?? '',
        }),
        'warn',
      );
    }
  });
  useEffect(
    () =>
      stores.events.subscribe((state) => {
        for (const event of state.events) {
          if (event.id <= lastEvent.current) continue;
          lastEvent.current = event.id;
          onEvent(event.type, event.payload);
        }
      }),
    [stores],
  );

  // ---- Commands ----

  const run = (job: () => Promise<void>): void => {
    if (busy.current) return;
    busy.current = true;
    void job()
      .catch((error: unknown) => {
        failure(error);
      })
      .finally(() => {
        busy.current = false;
      });
  };

  const runningText = (mode: 'pin' | 'migrate_at_safe_point'): string =>
    t(`workflows.running.${mode}`);

  const doActivate = (id: string, version: string): void => {
    run(async () => {
      own.mark(id, version);
      const result = await api.activate(id, version);
      own.mark(id, version);
      say([
        { tone: 'ok', text: t('workflows.result.activated', { id, version }) },
        { tone: 'dim', text: runningText(result.runningOnChange) },
      ]);
      await reloadList({ id, version });
    });
  };

  const doDeactivate = (id: string, version: string): void => {
    run(async () => {
      own.mark(id, version);
      await api.deactivate(id, version);
      own.mark(id, version);
      sayOne(t('workflows.result.deactivated', { id, version }), 'ok');
      await reloadList({ id, version });
    });
  };

  const openVersion = (entry: ApiWorkflowVersion): void => {
    run(async () => {
      let detail;
      try {
        detail = await api.version(entry.workflowId, entry.version);
      } catch (error) {
        sayOne(t('workflows.result.opened', { message: safe(errorText(error)) }), 'error');
        return;
      }
      if (!mounted.current) return;
      const yaml = definitionYaml(detail.definition);
      setChecked(undefined);
      topRef.current = 0;
      setEdit({
        origin: { id: entry.workflowId, version: entry.version },
        editor: createEditor(yaml),
        savedText: yaml,
        discard: false,
        server: undefined,
        elsewhere: undefined,
      });
    });
  };

  const openNew = (): void => {
    const yaml = newWorkflowYaml(workflowIds(list), tr);
    setChecked(undefined);
    topRef.current = 0;
    setEdit({
      origin: undefined,
      editor: createEditor(yaml),
      savedText: '',
      discard: false,
      server: undefined,
      elsewhere: undefined,
    });
  };

  const askActivate = (): void => {
    if (selected === undefined) {
      sayOne(t('workflows.result.nothing'), 'warn');
      return;
    }
    const { workflowId: id, version } = selected;
    if (selected.state === 'active') {
      sayOne(t('workflows.result.alreadyActive', { id, version }), 'warn');
      return;
    }
    if (config.activate === 'confirm') setAsk({ kind: 'activate', id, version });
    else doActivate(id, version);
  };

  const askDeactivate = (): void => {
    if (selected === undefined) {
      sayOne(t('workflows.result.nothing'), 'warn');
      return;
    }
    const { workflowId: id, version } = selected;
    if (selected.state !== 'active') {
      sayOne(t('workflows.result.notActive', { id, version }), 'warn');
      return;
    }
    setAsk({ kind: 'deactivate', id, version });
  };

  /** Checks the text here, then saves it (and activates it when asked). The daemon has the last word. */
  const save = (activate: boolean, confirmed: boolean): void => {
    const current = editRef.current;
    if (current === undefined || busy.current) return;
    const body = current.editor.text;
    const local = checkYaml(body, validateOptions);
    setChecked({ text: body, check: local });
    if (local.errors > 0 || local.workflow === undefined) {
      sayOne(t('workflows.result.blocked', { count: Math.max(1, local.errors) }), 'error');
      const at = nextIssue(body, current.editor.cursor, local.issues);
      if (at !== undefined) setEdit({ ...current, editor: { ...current.editor, cursor: at } });
      return;
    }
    const { id, version } = local.workflow;
    if (activate && !confirmed && config.activate === 'confirm') {
      setAsk({ kind: 'saveActivate', id, version });
      return;
    }
    run(async () => {
      const hadActive = activeOf(list, id) !== undefined;
      let result: ApiWorkflowVersion;
      own.mark(id, version);
      try {
        result = await api.save(body);
        own.mark(id, version);
      } catch (error) {
        const issues = issuesOfError(error);
        const now = editRef.current;
        if (issues !== undefined && now !== undefined) {
          const at =
            now.editor.text === body ? nextIssue(body, now.editor.cursor, issues) : undefined;
          setEdit({
            ...now,
            server: { text: body, issues },
            editor: at === undefined ? now.editor : { ...now.editor, cursor: at },
          });
          sayOne(t('workflows.result.refused', { count: issues.length }), 'error');
        } else if (error instanceof ApiRequestError && error.code === 'conflict') {
          sayOne(t('workflows.result.conflict', { id, version }), 'error');
        } else {
          failure(error);
        }
        return;
      }
      const now = editRef.current;
      if (now !== undefined) {
        setEdit({
          ...now,
          origin: { id, version },
          savedText: body,
          discard: false,
          server: undefined,
          elsewhere: undefined,
        });
      }
      if (activate && result.state !== 'active') {
        const done = await api.activate(id, version);
        own.mark(id, version);
        say([
          { tone: 'ok', text: t('workflows.result.saved', { id, version }) },
          { tone: 'ok', text: t('workflows.result.activated', { id, version }) },
          { tone: 'dim', text: runningText(done.runningOnChange) },
        ]);
      } else if (result.state === 'active' && !hadActive) {
        sayOne(t('workflows.result.savedActive', { id, version }), 'ok');
      } else if (activate) {
        sayOne(t('workflows.result.alreadyActive', { id, version }), 'ok');
      } else {
        sayOne(t('workflows.result.saved', { id, version }), 'ok');
      }
      await reloadList({ id, version });
    });
  };

  const confirm = (question: Ask): void => {
    setAsk(undefined);
    if (question.kind === 'activate') doActivate(question.id, question.version);
    else if (question.kind === 'deactivate') doDeactivate(question.id, question.version);
    else save(true, true);
  };

  const move = (delta: -1 | 1): void => {
    const last = Math.max(0, list.length - 1);
    setCursor((now) => Math.min(last, Math.max(0, Math.min(now, last) + delta)));
  };

  const handleIdle = (event: KeyEvent): void => {
    if (event.combo === undefined) return;
    const action = keymap.match(event.combo, ['workflows']);
    if (!action?.startsWith('workflows.')) return;
    if (message !== undefined) setMessage(undefined);
    switch (action.slice('workflows.'.length)) {
      case 'itemPrev':
        move(-1);
        break;
      case 'itemNext':
        move(1);
        break;
      case 'edit':
        if (selected === undefined) sayOne(t('workflows.result.nothing'), 'warn');
        else openVersion(selected);
        break;
      case 'new':
        openNew();
        break;
      case 'activate':
        askActivate();
        break;
      case 'deactivate':
        askDeactivate();
        break;
      case 'reload':
        void reloadList();
        break;
      default:
        break;
    }
  };

  const handleEdit = (event: KeyEvent, current: Edit): void => {
    const action =
      event.combo === undefined || isPlainKey(event.combo)
        ? undefined
        : keymap.match(event.combo, ['workflows']);
    const command = action?.startsWith('workflows.')
      ? action.slice('workflows.'.length)
      : undefined;
    if (command !== undefined && EDIT_COMMANDS.has(command)) {
      if (command === 'close') {
        const dirty = current.editor.text !== current.savedText;
        if (dirty && !current.discard) {
          setEdit({ ...current, discard: true });
          setMessage({
            lines: [
              {
                tone: 'warn',
                text: t('workflows.edit.discard', {
                  close: keyLabel(keymap, 'workflows.close') ?? '',
                }),
              },
            ],
          });
          return;
        }
        setMessage(undefined);
        setEdit(undefined);
        return;
      }
      setMessage(undefined);
      if (current.discard) setEdit({ ...current, discard: false });
      if (command === 'save') save(false, false);
      else if (command === 'saveActivate') save(true, false);
      else {
        const body = current.editor.text;
        const issues = shownIssues(current, checked);
        const at = nextIssue(body, current.editor.cursor, issues);
        if (at !== undefined) setEdit({ ...current, editor: { ...current.editor, cursor: at } });
      }
      return;
    }
    const next = editKey(current.editor, event.combo, event.data, {
      indent: config.indent,
      page: Math.max(1, textRowsRef.current - 1),
    });
    if (next === undefined) return;
    if (message !== undefined) setMessage(undefined);
    setEdit({ ...current, editor: next, discard: false });
  };

  const handleAsk = (event: KeyEvent, question: Ask): void => {
    const yes = t('workflows.prompt.yes').toUpperCase();
    if ((event.combo ?? '').toUpperCase() === yes) confirm(question);
    else setAsk(undefined);
  };

  useRawKeys(
    (event) => {
      const question = askRef.current;
      const current = editRef.current;
      if (question !== undefined) handleAsk(event, question);
      else if (current !== undefined) handleEdit(event, current);
      else handleIdle(event);
      afterKey();
    },
    { isActive: content.focused || edit !== undefined || ask !== undefined },
  );

  // ---- What it draws ----

  const width = content.width;
  const keyOf = (id: string): string => keyLabel(keymap, `workflows.${id}`) ?? '';

  const messageNodes = (): ReactNode[] => {
    const nodes: ReactNode[] = [];
    message?.lines.forEach((line, index) => {
      wrapText(line.text, Math.max(1, width - 1)).forEach((piece, at) => {
        nodes.push(
          <Text
            key={`m${String(index)}.${String(at)}`}
            wrap="truncate"
            dimColor={line.tone === 'dim'}
            {...paint(TONE_COLOR[line.tone], undefined)}
          >
            {fit(` ${piece}`, width)}
          </Text>,
        );
      });
    });
    return nodes;
  };

  const askNodes = (): ReactNode[] => {
    if (ask === undefined) return [];
    const key = `workflows.confirm.${ask.kind}`;
    const rows = wrapText(t(key, { id: ask.id, version: ask.version }), Math.max(1, width - 1));
    const nodes: ReactNode[] = rows.map((piece, index) => (
      <Text
        key={`q${String(index)}`}
        wrap="truncate"
        {...paint(ask.kind === 'activate' ? TOKEN.accent : TOKEN.warn, undefined)}
      >
        {fit(` ${piece}`, width)}
      </Text>
    ));
    nodes.push(
      <Text key="q.hint" wrap="truncate" dimColor>
        {fit(` ${t('workflows.confirm.hint')}`, width)}
      </Text>,
    );
    return nodes;
  };

  if (edit !== undefined) {
    return renderEdit();
  }

  const lines: Line[] = [];
  const head: ReactNode[] = [...askNodes(), ...messageNodes()];
  if (versions === undefined) {
    head.push(
      <Text
        key="load"
        wrap="truncate"
        dimColor={loadError === undefined}
        {...paint(loadError === undefined ? undefined : TOKEN.error, undefined)}
      >
        {fit(
          ` ${loadError === undefined ? t('workflows.loading') : t('workflows.loadFailed', { message: loadError })}`,
          width,
        )}
      </Text>,
    );
  } else {
    lines.push({
      key: 'h.library',
      kind: 'header',
      section: 'workflows.library',
      title: t('workflows.sections.library'),
      right: String(list.length),
    });
    if (list.length === 0) {
      lines.push({
        key: 'e.library',
        kind: 'row',
        dim: true,
        text: t('workflows.empty', { new: keyOf('new') }),
      });
    }
    list.forEach((entry, index) => {
      lines.push({
        key: `v.${entry.workflowId}.${entry.version}`,
        kind: 'row',
        section: 'workflows.library',
        text: versionRow(entry, tr),
        color: entry.state === 'active' ? TOKEN.ok : undefined,
        selected: index === Math.min(cursor, list.length - 1),
      });
    });
    lines.push({
      key: 'h.detail',
      kind: 'header',
      section: 'workflows.detail',
      title: t('workflows.sections.detail'),
      right: selected === undefined ? undefined : `${selected.workflowId} ${selected.version}`,
    });
    if (selected !== undefined) {
      const row = (key: string, text: string, extra: Partial<Line> = {}): void => {
        lines.push({ key: `d.${key}`, kind: 'row', section: 'workflows.detail', text, ...extra });
      };
      row(
        'source',
        t('workflows.detail.source', { source: t(`workflows.source.${selected.source}`) }),
      );
      if (selected.packageId !== null) {
        row('package', t('workflows.detail.package', { package: safe(selected.packageId) }));
      }
      row('hash', t('workflows.detail.hash', { hash: selected.hash }));
      row(
        'saved',
        t('workflows.detail.saved', { date: `${dateText(selected.createdAt, 'UTC')} UTC` }),
      );
      row(
        'activated',
        selected.activatedAt === null
          ? t('workflows.detail.neverActive')
          : t('workflows.detail.activated', {
              date: `${dateText(selected.activatedAt, 'UTC')} UTC`,
            }),
        { dim: selected.activatedAt === null },
      );
      const active = activeOf(list, selected.workflowId);
      row(
        'now',
        active === undefined
          ? t('workflows.detail.noneActive', { id: selected.workflowId })
          : t('workflows.detail.activeIs', { id: selected.workflowId, version: active.version }),
        { color: active === undefined ? TOKEN.warn : TOKEN.ok },
      );
      row(
        'keys',
        t('workflows.detail.keys', {
          edit: keyOf('edit'),
          new: keyOf('new'),
          activate: keyOf('activate'),
          deactivate: keyOf('deactivate'),
          reload: keyOf('reload'),
        }),
        { dim: true },
      );
    }
  }

  // The folded sections keep their header only.
  const visible = lines.filter(
    (line) => line.kind === 'header' || !content.sections.folded.has(line.section ?? ''),
  );
  const wrapped: ReactNode[] = [...head];
  let cursorLine = 0;
  for (const line of visible) {
    if (line.kind === 'header') {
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
    if (line.selected === true) cursorLine = wrapped.length;
    const lead = spaced ? ' ' : '';
    wrapText(line.text ?? '', Math.max(1, width - 1 - lead.length)).forEach((piece, index) => {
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

  // ---- The editor ----

  function renderEdit(): ReactNode {
    const current = edit;
    if (current === undefined) return null;
    const body = current.editor.text;
    const rows = body.split('\n');
    const issues = shownIssues(current, checked);
    const verdict = checked?.text === body ? checked.check : undefined;
    const dirty = body !== current.savedText;
    const marks = markedLines(issues);
    const at = cursorPosition(body, current.editor.cursor);

    // Title: what is open, whether it has changes, and the verdict of the validator.
    const title =
      current.origin === undefined
        ? t('workflows.edit.new')
        : t('workflows.edit.title', { id: current.origin.id, version: current.origin.version });
    const left = `${title}  ${dirty ? t('workflows.edit.modified') : t('workflows.edit.saved')}`;
    let status: string;
    let statusColor: string | undefined;
    const errorCount = issues.filter((issue) => issue.severity === 'error').length;
    const warningCount = issues.length - errorCount;
    if (current.server?.text === body) {
      status = t('workflows.edit.errors', { count: errorCount });
      statusColor = TOKEN.error;
    } else if (verdict !== undefined) {
      if (errorCount > 0) {
        status = t('workflows.edit.errors', { count: errorCount });
        statusColor = TOKEN.error;
      } else {
        status = t('workflows.edit.valid');
        statusColor = TOKEN.ok;
      }
      if (warningCount > 0) status += `, ${t('workflows.edit.warnings', { count: warningCount })}`;
    } else if (config.validate === 'typing') {
      status = t('workflows.edit.pending');
      statusColor = undefined;
    } else {
      status = t('workflows.edit.onSave');
      statusColor = undefined;
    }
    const right = `${status}  ${t('workflows.edit.position', { line: at.line, column: at.column })}`;
    const rightWidth = Math.min(cellWidth(right), Math.max(0, width - 8));

    const issueNodes: ReactNode[] = [];
    issues.slice(0, MAX_ISSUE_ROWS).forEach((issue, index) => {
      issueNodes.push(
        <Text
          key={`i${String(index)}`}
          wrap="truncate"
          {...paint(issue.severity === 'error' ? TOKEN.error : TOKEN.warn, undefined)}
        >
          {fit(` ${issue.severity === 'error' ? '●' : '!'} ${safe(issueText(issue))}`, width)}
        </Text>,
      );
    });
    if (issues.length > MAX_ISSUE_ROWS) {
      issueNodes.push(
        <Text key="i.more" wrap="truncate" dimColor>
          {fit(` ${t('workflows.edit.more', { count: issues.length - MAX_ISSUE_ROWS })}`, width)}
        </Text>,
      );
    }

    const elsewhereNodes: ReactNode[] =
      current.elsewhere === undefined
        ? []
        : wrapText(
            t(
              current.elsewhere.originRemoved
                ? 'workflows.edit.originRemoved'
                : 'workflows.edit.elsewhere',
              {
                id: current.elsewhere.workflowId,
                version: current.elsewhere.version,
                change: t(`workflows.libraryChange.${current.elsewhere.change}`),
              },
            ),
            Math.max(1, width - 1),
          ).map((piece, index) => (
            <Text key={`w${String(index)}`} wrap="truncate" {...paint(TOKEN.warn, undefined)}>
              {fit(` ${piece}`, width)}
            </Text>
          ));
    const lower = [...elsewhereNodes, ...askNodes(), ...messageNodes()];
    const hint = t('workflows.edit.hint', {
      save: keyOf('save'),
      saveActivate: keyOf('saveActivate'),
      nextIssue: keyOf('nextIssue'),
      close: keyOf('close'),
    });
    const fixed = 1 + lower.length + issueNodes.length + 1;
    const textRows = Math.max(3, content.height - fixed);
    textRowsRef.current = textRows;

    const gutter = Math.max(3, String(rows.length).length) + 2;
    const columns = Math.max(1, width - gutter);
    const cursorRow = at.line - 1;
    const cursorText = body.slice(lineStartOf(body, current.editor.cursor), current.editor.cursor);
    const cursorCell = cellWidth(cursorText);
    const left0 = scrollLeft(cursorCell, columns);
    const topRow = scrollTop(topRef.current, cursorRow, textRows, rows.length);
    topRef.current = topRow;

    const area: ReactNode[] = [];
    for (let row = topRow; row < Math.min(rows.length, topRow + textRows); row += 1) {
      const lineText = rows[row] ?? '';
      const mark = marks.get(row + 1);
      const markChar = mark === undefined ? ' ' : mark === 'error' ? '●' : '!';
      const label = `${markChar}${String(row + 1).padStart(gutter - 2)} `;
      const markColor =
        mark === 'error' ? TOKEN.error : mark === 'warning' ? TOKEN.warn : undefined;
      let bodyNode: ReactNode;
      if (row === cursorRow) {
        const before = sliceCells(lineText, left0, cursorCell);
        const rest = Array.from(sliceCells(lineText, cursorCell, cursorCell + 1 + columns));
        const under = rest[0] ?? ' ';
        const after = sliceCells(lineText, cursorCell + cellWidth(under), left0 + columns);
        const used = cellWidth(before) + cellWidth(under) + cellWidth(after);
        bodyNode = (
          <>
            <Text>{before}</Text>
            <Text caret>{under}</Text>
            <Text>{after + ' '.repeat(Math.max(0, columns - used))}</Text>
          </>
        );
      } else {
        bodyNode = <Text>{fit(sliceCells(lineText, left0, left0 + columns), columns)}</Text>;
      }
      area.push(
        <Text key={`r${String(row)}`} wrap="truncate">
          <Text dimColor={mark === undefined} {...paint(markColor, undefined)}>
            {label}
          </Text>
          {bodyNode}
        </Text>,
      );
    }
    // Rows the text does not fill stay empty, so the lines under it do not jump.
    for (let row = area.length; row < textRows; row += 1) {
      area.push(<Text key={`pad${String(row)}`}>{' '.repeat(width)}</Text>);
    }

    return (
      <Box flexDirection="column" width={width}>
        <Text wrap="truncate">
          <Text bold>{fit(` ${left}`, Math.max(1, width - rightWidth))}</Text>
          <Text {...paint(statusColor, undefined)} dimColor={statusColor === undefined}>
            {fitRight(right, rightWidth)}
          </Text>
        </Text>
        {area}
        {issueNodes}
        {lower}
        <Text wrap="truncate" dimColor>
          {fit(` ${hint}`, width)}
        </Text>
      </Box>
    );
  }
}

/** What the editor points at: the verdict of the daemon for this very text, else the local one. */
function shownIssues(
  current: Edit,
  checked: { readonly text: string; readonly check: Check } | undefined,
): readonly EditorIssue[] {
  const body = current.editor.text;
  if (current.server?.text === body) return current.server.issues;
  if (checked?.text === body) return checked.check.issues;
  return [];
}

/** The tab Workflows with its routes; the tests give it a fake API. */
export function createWorkflowsTab(options: WorkflowsTabOptions = {}): WorkflowsTabDefinition {
  return {
    sections: SECTION_IDS,
    render: (content) => createElement(WorkflowsTab, { content, options }),
  };
}

export const workflowsTab: WorkflowsTabDefinition = createWorkflowsTab();
