// SPDX-License-Identifier: MPL-2.0
import {
  addEdge,
  addNode,
  checkYaml,
  elsewhereOf,
  entryOf,
  issueTargetOf,
  issueText,
  layoutGraph,
  mainPath,
  markedLines,
  newWorkflowYaml,
  paletteOf,
  readWorkflowGraph,
  removeEdge,
  removeNode,
  renameNode,
  setEdgeWhen,
  setNodeField,
  setNodeParam,
  STEP_DEFAULT_PARAMS,
  stepCatalog,
  type EditorIssue,
  type Elsewhere,
  type GraphEdit,
  type GraphRead,
  type LibraryChange,
  type NodeState,
  type SimulationView,
  type WorkflowGraph,
} from '@otheater/client';
import type { WebWorkflowsEditorMode } from '@otheater/protocol';
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { i18n as I18n } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useApiClient, useDaemonStores } from '../../api-context.js';
import { Card } from '../../components/Card.js';
import { Badge } from '../../components/ui.js';
import { SAMPLE_WORKFLOW_GROUPS, SAMPLE_WORKFLOW_SELECTED } from '../../sample.js';
import '../../styles/workflows.css';
import {
  createApiBackend,
  createSampleBackend,
  type BackendSettings,
  type LibraryRow,
  type RunningOnChange,
  type SaveOutcome,
} from './backend.js';
import { GraphView, type GraphPick, type GraphSim } from './GraphView.js';
import { Properties, type NodeProblem } from './Properties.js';
import { YamlEditor } from './YamlEditor.js';

/*
 * The tab Workflows (P15b of Phase 12, N393 and N398): the library of versions, and the editor with
 * the graph and the YAML side by side. The YAML is the single truth: the graph is read from it and every
 * edit of the graph writes it again (`@otheater/client`, which keeps the comments and the order of the
 * keys of what the edit does not touch), so the validator and the save always look at one text. The
 * mode `web.workflows.editor` says which side edits: `sync` both, `graph` only the graph, `yaml` only
 * the text. The data comes from a backend (`backend.ts`): the daemon, or the example data.
 */

export interface WorkflowsPaneProps {
  /** The time each node of the simulation stays "running" before the next, in ms; 0 shows the result at once. */
  readonly stepMs?: number;
}

type Tone = 'ok' | 'warn' | 'err';
interface Message {
  readonly tone: Tone;
  readonly text: string;
}
type Load =
  | { readonly state: 'loading' }
  | { readonly state: 'ready' }
  | { readonly state: 'error'; readonly message: string };
type ReadOk = Extract<GraphRead, { readonly ok: true }>;

const EMPTY_GRAPH: WorkflowGraph = { nodes: [], edges: [] };
const EMPTY_SETTINGS: BackendSettings = {
  editor: 'sync',
  graphFit: 'mockup',
  graphMaxHeight: 430,
  running: 'pin',
  roles: [],
  validate: {},
};
const EDITOR_MODES: readonly WebWorkflowsEditorMode[] = ['sync', 'graph', 'yaml'];
const RUNNING_MODES: readonly RunningOnChange[] = ['pin', 'migrate_at_safe_point'];
/** The names of the config keys the tab writes, shown as they are (not translated). */
const KEY_RUNNING = 'workflows.running_on_change';
const KEY_EDITOR = 'web.workflows.editor';
const SOURCE_TONE = { builtin: 'ok', user: 'run', package: 'info' } as const;
const TONE_COLOR: Record<Tone, string> = {
  ok: 'var(--ok)',
  warn: 'var(--warn)',
  err: 'var(--err)',
};
const STATE_KEY: Record<NodeState, 'pending' | 'running' | 'done' | 'failed'> = {
  pending: 'pending',
  running: 'running',
  ok: 'done',
  fail: 'failed',
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function cut(text: string, size: number): string {
  return text.length > size ? `${text.slice(0, size - 1)}…` : text;
}

/** The `seg` of the mockup: a row of buttons, one of them `on`. */
function Seg<Value extends string>(props: {
  readonly name: string;
  readonly value: Value;
  readonly options: readonly { readonly value: Value; readonly label: string }[];
  readonly onPick: (value: Value) => void;
  readonly className?: string;
  readonly label: string;
}) {
  return (
    <div
      className={props.className === undefined ? 'seg' : `seg ${props.className}`}
      role="group"
      aria-label={props.label}
    >
      {props.options.map((option) => (
        <button
          type="button"
          key={option.value}
          data-seg={props.name}
          data-v={option.value}
          aria-pressed={props.value === option.value}
          className={props.value === option.value ? 'on' : undefined}
          onClick={() => {
            props.onPick(option.value);
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function WorkflowsPane({ stepMs = 450 }: WorkflowsPaneProps) {
  const { t, i18n } = useTranslation();
  const client = useApiClient();
  const stores = useDaemonStores();
  const backend = useMemo(
    () =>
      client !== undefined && stores !== undefined
        ? createApiBackend(client, stores)
        : createSampleBackend(),
    [client, stores],
  );

  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [rows, setRows] = useState<readonly LibraryRow[]>([]);
  const [settings, setSettings] = useState<BackendSettings>(EMPTY_SETTINGS);
  const [edMode, setEdMode] = useState<WebWorkflowsEditorMode>('sync');
  const [running, setRunning] = useState<RunningOnChange>('pin');

  const [text, setText] = useState('');
  const [origin, setOrigin] = useState<
    { readonly id: string; readonly version: string } | undefined
  >();
  const [lost, setLost] = useState<readonly string[]>([]);
  const [before, setBefore] = useState<string | undefined>();
  const [pick, setPick] = useState<GraphPick | undefined>();
  const [link, setLink] = useState<string | undefined>();
  const [good, setGood] = useState<ReadOk | undefined>();

  const [sim, setSim] = useState<GraphSim | undefined>();
  const [simDone, setSimDone] = useState<SimulationView | undefined>();
  const [simFail, setSimFail] = useState<'ok' | 'fail'>('ok');
  const [simBusy, setSimBusy] = useState(false);
  const [note, setNote] = useState<Message | undefined>();
  const [result, setResult] = useState<Message | undefined>();
  const [serverIssues, setServerIssues] = useState<readonly EditorIssue[]>([]);
  const [elsewhere, setElsewhere] = useState<Elsewhere | undefined>();
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [ghost, setGhost] = useState<
    { readonly step: string; readonly x: number; readonly y: number } | undefined
  >();

  const box = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const justDragged = useRef(false);
  const dragCleanup = useRef<(() => void) | undefined>(undefined);
  const refreshTimer = useRef<number | undefined>(undefined);

  // ---- What the text says ---------------------------------------------------------------------
  const read = useMemo(() => readWorkflowGraph(text), [text]);
  if (read.ok && good !== read) setGood(read);
  const shown = read.ok ? read : good;
  const graph = shown?.graph ?? EMPTY_GRAPH;
  const layout = useMemo(() => layoutGraph(graph), [graph]);
  const catalog = useMemo(() => stepCatalog(), []);
  // Without a daemon (`sample`), the catalog and the notes are the mockup's own (N440); with one, every type of the registry.
  const sampleMode = backend.mode === 'sample';
  const palette = useMemo(() => (sampleMode ? SAMPLE_WORKFLOW_GROUPS : paletteOf()), [sampleMode]);
  const check = useMemo(() => checkYaml(text, settings.validate), [text, settings.validate]);
  const editable = read.ok && read.editable && edMode !== 'yaml';
  const yamlLocked = edMode === 'graph';
  const issues = useMemo(() => [...check.issues, ...serverIssues], [check.issues, serverIssues]);
  const marks = useMemo(() => markedLines(issues), [issues]);
  const entry = entryOf(graph);

  const pickNow =
    pick !== undefined &&
    (pick.t === 'n'
      ? graph.nodes.some((node) => node.id === pick.id)
      : graph.edges.some((edge) => edge.index === pick.index))
      ? pick
      : undefined;
  const linkNow =
    link !== undefined && graph.nodes.some((node) => node.id === link) ? link : undefined;

  const { bad, warn, badEdges } = useMemo(() => {
    const badNodes = new Map<string, string>();
    const warnNodes = new Map<string, string>();
    const edges = new Set<number>();
    for (const issue of issues) {
      const target = issueTargetOf(issue.path);
      if (target === undefined) continue;
      if (target.kind === 'edge') {
        if (issue.severity === 'error') edges.add(target.index);
      } else if (issue.severity === 'error') {
        if (!badNodes.has(target.id)) badNodes.set(target.id, issue.message);
      } else if (!warnNodes.has(target.id)) warnNodes.set(target.id, issue.message);
    }
    return { bad: badNodes, warn: warnNodes, badEdges: edges };
  }, [issues]);

  const nodeProblems = useMemo((): readonly NodeProblem[] => {
    if (pickNow?.t !== 'n') return [];
    return issues
      .filter((issue) => {
        const target = issueTargetOf(issue.path);
        return target?.kind === 'node' && target.id === pickNow.id;
      })
      .map((issue) => ({ tone: issue.severity === 'error' ? 'err' : 'warn', text: issue.message }));
  }, [issues, pickNow]);

  // ---- Loading ---------------------------------------------------------------------------------
  const stopSim = (): void => {
    for (const timer of timers.current) window.clearTimeout(timer);
    timers.current = [];
  };

  const resetEdit = (): void => {
    stopSim();
    setLost([]);
    setBefore(undefined);
    setPick(undefined);
    setLink(undefined);
    setSim(undefined);
    setSimDone(undefined);
    setSimBusy(false);
    setNote(undefined);
    setResult(undefined);
    setServerIssues([]);
    setElsewhere(undefined);
  };

  const refresh = async (): Promise<void> => {
    try {
      const lib = await backend.load();
      setRows(lib.rows);
      setSettings(lib.settings);
    } catch {
      // The library on screen stays as it was; the next change of the library tries again.
    }
  };

  const openWorkflow = async (id: string): Promise<void> => {
    try {
      const opened = await backend.open(id);
      resetEdit();
      setText(opened.text);
      setOrigin({ id: opened.id, version: opened.version });
    } catch (error) {
      setResult({ tone: 'err', text: t('workflows.result.opened', { message: messageOf(error) }) });
    }
  };

  const startNew = (ids: readonly string[]): void => {
    resetEdit();
    setText(newWorkflowYaml(ids, translatorOf(i18n)));
    setOrigin(undefined);
  };

  useEffect(() => {
    const run = { alive: true };
    const stale = (): boolean => !run.alive;
    void (async () => {
      try {
        const lib = await backend.load();
        if (stale()) return;
        setRows(lib.rows);
        setSettings(lib.settings);
        setEdMode(lib.settings.editor);
        setRunning(lib.settings.running);
        const first =
          lib.rows.find(
            (row) => backend.mode === 'sample' && row.id === SAMPLE_WORKFLOW_SELECTED,
          ) ?? lib.rows[0];
        if (first === undefined) {
          setText(newWorkflowYaml([], translatorOf(i18n)));
        } else {
          const opened = await backend.open(first.id);
          if (stale()) return;
          setText(opened.text);
          setOrigin({ id: opened.id, version: opened.version });
        }
        setLoad({ state: 'ready' });
      } catch (error) {
        if (!stale()) setLoad({ state: 'error', message: messageOf(error) });
      }
    })();
    return () => {
      run.alive = false;
    };
  }, [backend, i18n]);

  // The library changed somewhere else: read it again, and warn when it is the workflow under edit.
  const onLibraryChange = useEffectEvent((change: LibraryChange) => {
    window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => {
      void refresh();
    }, 30);
    const found = elsewhereOf(change, origin, check.workflow?.id);
    if (found !== undefined) setElsewhere(found);
  });
  useEffect(() => {
    const stop = backend.onChange((change) => {
      onLibraryChange(change);
    });
    return () => {
      stop();
      window.clearTimeout(refreshTimer.current);
    };
  }, [backend]);

  useEffect(
    () => () => {
      for (const timer of timers.current) window.clearTimeout(timer);
      dragCleanup.current?.();
    },
    [],
  );

  // ---- Edits -----------------------------------------------------------------------------------
  const changeText = (next: string): void => {
    stopSim();
    setText(next);
    setSim(undefined);
    setSimDone(undefined);
    setSimBusy(false);
    setNote(undefined);
    setServerIssues([]);
  };

  /** Takes the result of an edit of the graph: the new text, or the reason it was refused. */
  const apply = (edit: GraphEdit): GraphEdit => {
    if (!edit.ok) {
      setNote({ tone: 'warn', text: t(`workflows.refuse.${edit.reason}`) });
      return edit;
    }
    if (edit.lost.length > 0) {
      setLost((current) => [...current, ...edit.lost]);
      setBefore((current) => current ?? text);
    }
    changeText(edit.text);
    return edit;
  };

  const roleFor = (step: string): string | undefined => {
    const role = catalog.get(step)?.role;
    if (role === null || role === undefined) return undefined;
    if (role.default !== undefined) return role.default;
    if (!role.required) return undefined;
    return role.allowed === 'registered' ? settings.roles[0] : role.allowed[0];
  };

  const addStep = (step: string): void => {
    if (!editable) return;
    const role = roleFor(step);
    const params = STEP_DEFAULT_PARAMS[step];
    const edit = apply(
      addNode(text, {
        step,
        ...(role === undefined ? {} : { role }),
        ...(params === undefined ? {} : { params }),
      }),
    );
    if (edit.ok && edit.id !== undefined) setPick({ t: 'n', id: edit.id });
  };

  const deletePicked = (): void => {
    if (!editable || pickNow === undefined) return;
    if (pickNow.t === 'n') apply(removeNode(text, pickNow.id));
    else apply(removeEdge(text, pickNow.index));
    setPick(undefined);
  };

  const connect = (from: string, to: string): void => {
    if (!editable) return;
    const edit = apply(addEdge(text, from, to));
    setLink(undefined);
    if (edit.ok && edit.index !== undefined) setPick({ t: 'e', index: edit.index });
  };

  const onGraphKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      setLink(undefined);
      setPick(undefined);
    } else if (
      (event.key === 'Delete' || event.key === 'Backspace') &&
      event.target === event.currentTarget
    ) {
      event.preventDefault();
      deletePicked();
    }
  };

  const undo = (): void => {
    if (before === undefined) return;
    changeText(before);
    setLost([]);
    setBefore(undefined);
  };

  // ---- Dragging a type of the palette onto the graph --------------------------------------------
  const startDrag = (event: PointerEvent<HTMLButtonElement>, step: string): void => {
    if (!editable || event.button !== 0) return;
    const from = { x: event.clientX, y: event.clientY };
    let moved = false;
    const inside = (x: number, y: number): boolean => {
      const rect = box.current?.getBoundingClientRect();
      return (
        rect !== undefined && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
      );
    };
    const move = (e: globalThis.PointerEvent): void => {
      if (!moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 5) return;
      moved = true;
      setGhost({ step, x: e.clientX, y: e.clientY });
      setOver(inside(e.clientX, e.clientY));
    };
    const stop = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      dragCleanup.current = undefined;
    };
    const up = (e: globalThis.PointerEvent): void => {
      stop();
      setGhost(undefined);
      setOver(false);
      if (!moved) return;
      // The click that follows the release is not a click of the person.
      justDragged.current = true;
      window.setTimeout(() => {
        justDragged.current = false;
      }, 0);
      if (e.type === 'pointerup' && inside(e.clientX, e.clientY)) addStep(step);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    dragCleanup.current = stop;
  };

  // ---- Simulation ------------------------------------------------------------------------------
  const simulate = async (): Promise<void> => {
    if (simBusy) return;
    if (graph.nodes.length === 0) {
      setNote({ tone: 'warn', text: t('workflows.sim.noNodes') });
      return;
    }
    if (!check.ok) {
      setNote({ tone: 'warn', text: t('workflows.sim.fix') });
      return;
    }
    stopSim();
    setNote(undefined);
    setSimDone(undefined);
    setSim(undefined);
    const steps = mainPath(graph).filter((id) => graph.nodes.some((node) => node.id === id));
    const failing =
      simFail === 'fail' && steps.length > 0 ? [steps[Math.floor(steps.length / 2)] ?? ''] : [];
    setSimBusy(true);
    const outcome = await backend.simulate(
      text,
      failing.filter((id) => id !== ''),
    );
    if (!outcome.ok) {
      setSimBusy(false);
      setNote({ tone: 'err', text: t('workflows.sim.refused', { message: outcome.message }) });
      return;
    }
    const view = outcome.view;
    const order = Object.keys(view.states);
    const final = (count: number): GraphSim => ({
      states: Object.fromEntries(order.slice(0, count).map((id) => [id, view.states[id] ?? 'ok'])),
      edges: new Set(
        view.edges.filter((edge) => order.slice(0, count).includes(edge.split('>')[0] ?? '')),
      ),
    });
    if (stepMs <= 0) {
      setSim({ states: view.states, edges: new Set(view.edges) });
      setSimDone(view);
      setSimBusy(false);
      return;
    }
    order.forEach((id, index) => {
      timers.current.push(
        window.setTimeout(() => {
          const prior = final(index);
          setSim({ states: { ...prior.states, [id]: 'running' }, edges: prior.edges });
        }, index * stepMs),
      );
    });
    timers.current.push(
      window.setTimeout(() => {
        setSim({ states: view.states, edges: new Set(view.edges) });
        setSimDone(view);
        setSimBusy(false);
      }, order.length * stepMs),
    );
  };

  // ---- Validate, save, activate ----------------------------------------------------------------
  const lostSuffix =
    lost.length > 0 ? ` ${t('workflows.result.lostSuffix', { count: lost.length })}` : '';

  const messageOfOutcome = (outcome: SaveOutcome): Message => {
    switch (outcome.kind) {
      case 'saved': {
        const key =
          outcome.step === 'activated'
            ? 'workflows.result.activated'
            : outcome.step === 'savedActive'
              ? 'workflows.result.savedActive'
              : outcome.step === 'alreadyActive'
                ? 'workflows.result.alreadyActive'
                : 'workflows.result.saved';
        const effect =
          outcome.step === 'activated' && outcome.running !== undefined
            ? ` ${t(`workflows.running.${outcome.running}`)}`
            : '';
        return {
          tone: 'ok',
          text: `${t(key, { id: outcome.id, version: outcome.version })}${effect}${lostSuffix}`,
        };
      }
      case 'refused':
        return {
          tone: 'err',
          text: t('workflows.result.refused', { count: outcome.issues.length }),
        };
      case 'conflict':
        return {
          tone: 'err',
          text: t('workflows.result.conflict', { id: outcome.id, version: outcome.version }),
        };
      case 'failed':
        return { tone: 'err', text: t('workflows.result.failed', { message: outcome.message }) };
      case 'example':
        return { tone: 'warn', text: t('workflows.result.exampleOnly') };
    }
  };

  const save = async (activate: boolean): Promise<void> => {
    if (busy) return;
    if (!check.ok || check.workflow === undefined) {
      setResult({
        tone: 'err',
        text: t('workflows.result.blocked', { count: Math.max(check.errors, 1) }),
      });
      return;
    }
    setBusy(true);
    setResult(undefined);
    const outcome = await backend.save(text, activate, check.workflow);
    setBusy(false);
    setResult(messageOfOutcome(outcome));
    if (outcome.kind === 'refused') setServerIssues(outcome.issues);
    if (outcome.kind === 'saved') {
      setServerIssues([]);
      setOrigin({ id: outcome.id, version: outcome.version });
      setLost([]);
      setBefore(undefined);
      setElsewhere(undefined);
      void refresh();
    }
  };

  const validate = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setResult(undefined);
    try {
      const found = await backend.validate(text);
      const known = new Set(
        check.issues.map((issue) => `${issue.path}|${issue.code}|${issue.message}`),
      );
      setServerIssues(
        found.filter((issue) => !known.has(`${issue.path}|${issue.code}|${issue.message}`)),
      );
    } catch (error) {
      setResult({ tone: 'err', text: t('workflows.result.failed', { message: messageOf(error) }) });
    }
    setBusy(false);
  };

  const pickEditor = (mode: WebWorkflowsEditorMode): void => {
    setEdMode(mode);
    setLink(undefined);
    backend.setEditor(mode).catch((error: unknown) => {
      setResult({ tone: 'err', text: t('workflows.result.failed', { message: messageOf(error) }) });
    });
  };

  const pickRunning = (value: RunningOnChange): void => {
    const previous = running;
    setRunning(value);
    backend.setRunning(value).catch((error: unknown) => {
      setRunning(previous);
      setResult({ tone: 'err', text: t('workflows.result.failed', { message: messageOf(error) }) });
    });
  };

  // ---- Drawing ---------------------------------------------------------------------------------
  if (load.state === 'loading') return <p className="cmp">{t('workflows.loading')}</p>;
  if (load.state === 'error') {
    return <div className="note err">{t('workflows.loadFailed', { message: load.message })}</div>;
  }

  const errorCount = issues.filter((issue) => issue.severity === 'error').length;
  const warningCount = issues.length - errorCount;
  const summaryTone: Tone = !read.ok || errorCount > 0 ? 'err' : warningCount > 0 ? 'warn' : 'ok';
  const glyph = (tone: Tone): string => (tone === 'ok' ? '✓' : tone === 'warn' ? '⚠' : '✗');
  const counts = [
    errorCount > 0 ? t('workflows.problems.errors', { count: errorCount }) : '',
    warningCount > 0 ? t('workflows.problems.warnings', { count: warningCount }) : '',
  ].filter((part) => part !== '');
  const summary = read.ok
    ? [
        t('workflows.problems.read', { nodes: graph.nodes.length, edges: graph.edges.length }),
        ...counts,
      ].join(' · ')
    : t('workflows.problems.unreadable', { message: read.errors[0]?.message ?? '' });
  const goto = (issue: EditorIssue): GraphPick | undefined => {
    const target = issueTargetOf(issue.path);
    if (target === undefined) return undefined;
    if (target.kind === 'node')
      return graph.nodes.some((node) => node.id === target.id)
        ? { t: 'n', id: target.id }
        : undefined;
    return graph.edges.some((edge) => edge.index === target.index)
      ? { t: 'e', index: target.index }
      : undefined;
  };
  const issueNote = (issue: EditorIssue, index: number, prefix: string) => {
    const tone: Tone = issue.severity === 'error' ? 'err' : 'warn';
    const target = goto(issue);
    const body = `${glyph(tone)} ${prefix === '' ? issueText(issue) : t('workflows.problems.server', { text: issueText(issue) })}`;
    return target === undefined ? (
      <div className={`note ${tone}`} key={`${prefix}${String(index)}`}>
        {body}
      </div>
    ) : (
      <div
        className={`note ${tone}`}
        key={`${prefix}${String(index)}`}
        data-goto={target.t === 'n' ? `n:${target.id}` : `e:${String(target.index)}`}
        role="button"
        tabIndex={0}
        onClick={() => {
          setPick(target);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') setPick(target);
        }}
      >
        {body}
      </div>
    );
  };

  const unreadable = read.ok ? undefined : (read.errors[0]?.message ?? '');
  const readOnlyWhy = read.ok && !read.editable && edMode !== 'yaml' ? read.why : undefined;
  const simEntries = Object.entries(sim?.states ?? {});
  const titleText =
    origin === undefined
      ? t('workflows.editor.titleNew')
      : t('workflows.editor.title', { id: origin.id, version: origin.version });

  return (
    <>
      <div className="note info">
        {t('workflows.running.note')}
        <span className="sp"></span>
        <span className="mono">{KEY_RUNNING}</span>
        <Seg
          name="running"
          label={t('workflows.running.note')}
          value={running}
          options={RUNNING_MODES.map((value) => ({ value, label: value }))}
          onPick={pickRunning}
        />
      </div>
      {sampleMode ? null : (
        <p className="cmp" data-testid="wf-running">
          {t(`workflows.running.${running}`)}
        </p>
      )}

      <Card
        id="workflows.library"
        title={t('workflows.library.title')}
        aside={t('workflows.library.aside')}
        bodyClassName="tw"
      >
        {rows.length === 0 ? (
          <p className="cmp" style={{ margin: 12 }}>
            {t('workflows.empty')}
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>{t('workflows.library.workflow')}</th>
                <th>{t('workflows.library.active')}</th>
                <th>{t('workflows.library.versions')}</th>
                <th>{t('workflows.library.source')}</th>
                <th>{t('workflows.library.live')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <b>{row.id}</b>
                    {origin?.id === row.id ? (
                      <>
                        {' '}
                        <Badge tone="run">{t('workflows.library.inEditor')}</Badge>
                      </>
                    ) : null}
                  </td>
                  <td className="mono">{row.active ?? t('workflows.library.none')}</td>
                  <td>{row.versions}</td>
                  <td>
                    <Badge tone={SOURCE_TONE[row.source]}>
                      {t(`workflows.source.${row.source}`)}
                    </Badge>
                    {row.bundle === undefined ? null : (
                      <>
                        {' '}
                        <span className="faint" style={{ fontSize: '11.5px' }}>
                          {row.bundle}
                        </span>
                      </>
                    )}
                  </td>
                  <td>{row.live}</td>
                  <td className="right">
                    <button
                      type="button"
                      className="btn sm"
                      data-act="w-edit"
                      data-arg={row.id}
                      onClick={() => {
                        void openWorkflow(row.id);
                      }}
                    >
                      {t('workflows.library.edit')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card id="workflows.editor" title={titleText} aside={t('workflows.editor.aside')}>
        <div className="note info">
          {t('workflows.editor.modeNote')}
          <span className="sp"></span>
          <span className="mono">{KEY_EDITOR}</span>
          <Seg
            name="editor"
            className="wf-seg"
            label={t('workflows.editor.modeNote')}
            value={edMode}
            options={EDITOR_MODES.map((value) => ({ value, label: value }))}
            onPick={pickEditor}
          />
        </div>
        <p className="cmp" data-testid="wf-hint">
          {t(`workflows.editor.hint.${edMode}`)}
        </p>

        {unreadable === undefined ? null : (
          <div className="note err">
            ✗ {t('workflows.loss.unreadable', { message: unreadable })}
          </div>
        )}
        {readOnlyWhy === undefined ? null : (
          <div className="note info">{t(`workflows.loss.readOnly.${readOnlyWhy}`)}</div>
        )}
        {lost.length > 0 ? (
          <div className="note warn" data-testid="wf-lost">
            <b>{t('workflows.loss.title')}</b>{' '}
            {t('workflows.loss.lost', {
              count: lost.length,
              list: lost.map((comment) => cut(comment, 48)).join(' · '),
            })}
            <span className="sp"></span>
            <button type="button" className="btn sm" data-act="w-undo" onClick={undo}>
              {t('workflows.loss.undo')}
            </button>
          </div>
        ) : read.ok && read.comments > 0 && edMode !== 'yaml' ? (
          <div className="note warn" data-testid="wf-before">
            <b>{t('workflows.loss.title')}</b>{' '}
            {sampleMode
              ? t('workflows.loss.beforeSample', { count: read.comments })
              : t('workflows.loss.before', { count: read.comments })}
          </div>
        ) : null}
        {elsewhere === undefined ? null : (
          <div className="note warn" data-testid="wf-elsewhere">
            {elsewhere.originRemoved
              ? t('workflows.edit.originRemoved', {
                  id: elsewhere.workflowId,
                  version: elsewhere.version,
                })
              : t('workflows.edit.elsewhere', {
                  id: elsewhere.workflowId,
                  version: elsewhere.version,
                  change: t(`workflows.libraryChange.${elsewhere.change}`),
                })}
          </div>
        )}

        <div className="wg">
          <div className="wc">
            <div className="wh">
              {t('workflows.graph.title')}
              {edMode === 'yaml' ? <Badge>{t('workflows.graph.readOnly')}</Badge> : null}
            </div>
            <div className="wp" data-testid="wf-palette">
              {palette.map((group) => (
                <PaletteGroup
                  key={group.id}
                  label={t(`workflows.groups.${group.id}`)}
                  steps={group.steps}
                  disabled={!editable}
                  title={t('workflows.graph.paletteTip')}
                  onDown={startDrag}
                  onAdd={(step) => {
                    if (justDragged.current) {
                      justDragged.current = false;
                      return;
                    }
                    addStep(step);
                  }}
                />
              ))}
            </div>
            <GraphView
              graph={graph}
              layout={layout}
              pick={pickNow}
              link={linkNow}
              editable={editable}
              bad={bad}
              warn={warn}
              badEdges={badEdges}
              sim={sim}
              fit={settings.graphFit}
              maxHeight={settings.graphMaxHeight}
              label={t('workflows.graph.label')}
              boxRef={box}
              over={over}
              onPickNode={(id) => {
                setPick({ t: 'n', id });
              }}
              onPickEdge={(index) => {
                setPick({ t: 'e', index });
              }}
              onClear={() => {
                setPick(undefined);
                setLink(undefined);
              }}
              onLink={connect}
              onKey={onGraphKey}
            />
            <div className="legend">
              <span>
                <i style={{ background: 'var(--line-2)' }}></i>
                {t('workflows.legend.pending')}
              </span>
              <span>
                <i style={{ background: 'var(--accent)' }}></i>
                {t('workflows.legend.running')}
              </span>
              <span>
                <i style={{ background: 'var(--ok)' }}></i>
                {t('workflows.legend.ok')}
              </span>
              <span>
                <i style={{ background: 'var(--err)' }}></i>
                {t('workflows.legend.fail')}
              </span>
              <span>{t('workflows.legend.when')}</span>
              <span>{t('workflows.legend.layout')}</span>
            </div>
            <div className="rowbar" style={{ marginTop: 10 }}>
              <button
                type="button"
                className="btn sm"
                data-act="w-sim"
                disabled={simBusy}
                onClick={() => {
                  void simulate();
                }}
              >
                {t('workflows.sim.run')}
              </button>
              <Seg
                name="simres"
                label={t('workflows.sim.run')}
                value={simFail}
                options={[
                  { value: 'ok', label: t('workflows.sim.ok') },
                  { value: 'fail', label: t('workflows.sim.fail') },
                ]}
                onPick={setSimFail}
              />
            </div>
            <div className="wsim" data-testid="wf-sim">
              {note !== undefined ? (
                <span style={{ color: TONE_COLOR[note.tone] }}>{note.text}</span>
              ) : simEntries.length > 0 ? (
                <>
                  <span className="wsl">
                    {simEntries.map(([id, state]) => (
                      <span className="wsi" key={id} data-state={state}>
                        {id}: {t(`workflows.sim.${STATE_KEY[state]}`)}
                      </span>
                    ))}
                  </span>
                  {simDone === undefined ? null : (
                    <div>
                      {t('workflows.sim.ended', { status: simDone.status, node: simDone.ended })}
                    </div>
                  )}
                </>
              ) : (
                <span className="faint">{t('workflows.sim.hint')}</span>
              )}
            </div>
            <div className="wpr">
              <Properties
                graph={graph}
                pick={pickNow}
                link={linkNow}
                editable={editable}
                catalog={catalog}
                roles={settings.roles}
                entry={entry}
                problems={nodeProblems}
                onRename={(id, to) => {
                  const edit = apply(renameNode(text, id, to));
                  if (edit.ok) setPick({ t: 'n', id: to });
                }}
                onStep={(id, step) => {
                  apply(setNodeField(text, id, 'step', step));
                }}
                onRole={(id, role) => {
                  apply(setNodeField(text, id, 'role', role));
                }}
                onParam={(id, name, value) => {
                  apply(setNodeParam(text, id, name, value));
                }}
                onWhen={(index, when) => {
                  apply(setEdgeWhen(text, index, when));
                }}
                onDeleteNode={(id) => {
                  apply(removeNode(text, id));
                  setPick(undefined);
                }}
                onDeleteEdge={(index) => {
                  apply(removeEdge(text, index));
                  setPick(undefined);
                }}
                onLink={setLink}
              />
            </div>
          </div>
          <div className="wc">
            <div className="wh">
              {t('workflows.yaml.title')}
              {yamlLocked ? <Badge>{t('workflows.graph.readOnly')}</Badge> : null}
            </div>
            <YamlEditor
              value={text}
              onChange={changeText}
              readOnly={yamlLocked}
              marks={marks}
              label={t('workflows.yaml.label')}
            />
            <div className="wprob" style={{ marginTop: 10 }}>
              <div className={`note ${summaryTone}`} data-testid="wf-summary">
                {glyph(summaryTone)} {summary}
              </div>
              {check.issues.map((issue, index) => issueNote(issue, index, ''))}
              {serverIssues.map((issue, index) => issueNote(issue, index, 'server'))}
              <p className="cmp">{t('workflows.problems.approvalNote')}</p>
              {result === undefined ? null : (
                <div className={`note ${result.tone}`} data-testid="wf-result">
                  {result.text}
                </div>
              )}
            </div>
            <div className="actions" style={{ marginTop: 6 }}>
              <button
                type="button"
                className="btn sm"
                data-act="w-val"
                disabled={busy}
                onClick={() => {
                  void validate();
                }}
              >
                {t('workflows.actions.validate')}
              </button>
              <button
                type="button"
                className="btn sm"
                data-act="w-save"
                disabled={busy}
                onClick={() => {
                  void save(false);
                }}
              >
                {t('workflows.actions.save')}
              </button>
              <button
                type="button"
                className="btn pri sm"
                data-act="w-act"
                disabled={busy}
                onClick={() => {
                  void save(true);
                }}
              >
                {t('workflows.actions.saveActivate')}
              </button>
              <button
                type="button"
                className="btn ghost sm"
                data-act="w-new"
                onClick={() => {
                  startNew(rows.map((row) => row.id));
                }}
              >
                {t('workflows.actions.new')}
              </button>
            </div>
          </div>
        </div>
      </Card>
      {ghost === undefined ? null : (
        <button
          type="button"
          className="chip wp-t wp-ghost"
          tabIndex={-1}
          aria-hidden="true"
          style={{ left: ghost.x, top: ghost.y }}
        >
          {ghost.step}
        </button>
      )}
    </>
  );
}

/** The `Translate` the model of the client takes, over the i18n instance (it does not change with the language). */
function translatorOf(i18n: I18n): (key: string, options?: Record<string, unknown>) => string {
  return (key, options) => (options === undefined ? i18n.t(key) : i18n.t(key, options));
}

function PaletteGroup(props: {
  readonly label: string;
  readonly steps: readonly string[];
  readonly disabled: boolean;
  readonly title: string;
  readonly onDown: (event: PointerEvent<HTMLButtonElement>, step: string) => void;
  readonly onAdd: (step: string) => void;
}) {
  return (
    <>
      <span className="wpg">{props.label}</span>
      {props.steps.map((step) => (
        <button
          type="button"
          key={step}
          className="chip wp-t"
          data-tipo={step}
          title={props.title}
          disabled={props.disabled}
          onPointerDown={(event) => {
            props.onDown(event, step);
          }}
          onClick={() => {
            props.onAdd(step);
          }}
        >
          {step}
        </button>
      ))}
    </>
  );
}
