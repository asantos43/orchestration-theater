// SPDX-License-Identifier: MPL-2.0
import type { ApiSchedule, ApiScheduleRun } from '@otheater/protocol';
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
import { safeText } from '../tabs/plugins/model.js';
import { errorText } from '../tabs/settings/settings-tab.js';
import { apiOf, type AgendaApi } from './api.js';
import {
  SECTION_IDS,
  canPause,
  canResume,
  clampCursor,
  detailRows,
  historyLine,
  runTone,
  stateTone,
  taskLine,
  type RowTone,
  type Translate,
} from './model.js';

/**
 * The tab Agenda (P12 of Phase 9b): the scheduled tasks with their state, next moment and last
 * run, the details of the one under the cursor, its history of moments (what came of each one:
 * fired, skipped, deferred, missed, finished or failed) and the three things a Producer does with
 * a task that exists: pause it, resume it and run it now. Creating and deleting a task stay in the
 * terminal (`ot schedule add|rm`), so a schedule is never made by a key press by mistake. The
 * daemon decides everything (the next moment, the overlap, the missed moments); the tab shows what
 * it answers and re-reads when a `schedule.*` event says something changed, also when the change
 * came from the terminal or from another client. [proposta] A pause and a run now ask first
 * (`ui.agenda.confirm`: `y` confirms, any other key cancels, the rule of the other tabs); a resume
 * never asks.
 */

export interface AgendaTabDefinition {
  readonly sections: readonly string[];
  readonly render: (props: TabContentProps) => ReactNode;
}

export interface AgendaTabOptions {
  /** The routes of the tab; default: the client of the daemon the TUI is connected to. */
  readonly api?: AgendaApi | undefined;
}

type Tone = 'ok' | 'warn' | 'error';

interface Message {
  readonly tone: Tone;
  readonly text: string;
}

type Mode =
  | { readonly kind: 'idle' }
  | { readonly kind: 'pause'; readonly schedule: ApiSchedule }
  | { readonly kind: 'run'; readonly schedule: ApiSchedule };

const IDLE: Mode = { kind: 'idle' };

const TONE_COLOR: Readonly<Record<Tone, string>> = {
  ok: TOKEN.ok,
  warn: TOKEN.warn,
  error: TOKEN.error,
};

const ROW_COLOR: Readonly<Record<RowTone, string | undefined>> = {
  text: undefined,
  dim: undefined,
  ok: TOKEN.ok,
  warn: TOKEN.warn,
  error: TOKEN.error,
};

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

/** Wait of the tab before it reads what an event said changed, so a burst of events is one read. */
const RELOAD_MS = 30;

interface TabProps {
  readonly content: TabContentProps;
  readonly options: AgendaTabOptions;
}

function AgendaTab({ content, options }: TabProps): ReactNode {
  const { t } = useTranslation();
  const { stores, keymap, capture, settings } = useTabHost();
  const spaced = useDensity().sections;
  const { afterKey } = useRenderControl();
  const api = useMemo(() => options.api ?? apiOf(stores.client), [options.api, stores]);
  const tr = t as unknown as Translate;
  const historyRows = settings.agenda.historyRows;
  const confirmMode = settings.agenda.confirm;

  const [schedules, setSchedules] = useState<readonly ApiSchedule[] | undefined>(undefined);
  const [lasts, setLasts] = useState<Readonly<Record<string, ApiScheduleRun | undefined>>>({});
  const [loadError, setLoadError] = useState<string | undefined>(undefined);
  /** Grows with every read of the list, so the history of the selected task is read again too. */
  const [version, setVersion] = useState(0);
  const [history, setHistory] = useState<
    { readonly id: string; readonly runs: readonly ApiScheduleRun[] } | undefined
  >(undefined);
  const [historyError, setHistoryError] = useState<string | undefined>(undefined);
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
        // The Shell saw the key that closed the question; it must not act as a command of the tab too.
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
      say(t('agenda.result.failed', { message: safeText(errorText(error)) }), 'error');
    },
    [say, t],
  );

  const reloadList = useCallback(async (): Promise<void> => {
    try {
      const list = await api.list();
      // The last run of each task; a task whose history cannot be read just shows none.
      const found = await Promise.all(
        list.map(async (schedule) => {
          try {
            return [schedule.id, (await api.runs(schedule.id, 1))[0]] as const;
          } catch {
            return [schedule.id, undefined] as const;
          }
        }),
      );
      if (!mounted.current) return;
      setSchedules(list);
      setLasts(Object.fromEntries(found));
      setLoadError(undefined);
      setVersion((now) => now + 1);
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

  // What the events say: a task came, went, was paused or resumed, or a moment of it fired, was
  // skipped, finished or failed (also from the terminal, the scheduler or another client).
  const lastEvent = useRef(
    stores.events.getState().events.reduce((top, event) => Math.max(top, event.id), 0),
  );
  const onEvent = useEffectEvent((type: string): void => {
    if (type.startsWith('schedule.')) reloadSoon();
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

  const selected: ApiSchedule | undefined =
    schedules === undefined ? undefined : schedules[clampCursor(cursor, schedules.length)];
  const selectedId = selected?.id;

  // The history of the task under the cursor: read when the cursor moves to another task and again
  // after every read of the list (so a moment that just ended shows up).
  useEffect(() => {
    if (selectedId === undefined) return;
    let current = true;
    api
      .runs(selectedId, historyRows)
      .then((runs) => {
        if (!current) return;
        setHistory({ id: selectedId, runs });
        setHistoryError(undefined);
      })
      .catch((error: unknown) => {
        if (current) setHistoryError(safeText(errorText(error)));
      });
    return () => {
      current = false;
    };
  }, [api, selectedId, version, historyRows]);

  const keyOf = (id: string): string => keyLabel(keymap, `agenda.${id}`) ?? '';
  const yesKey = (): string => t('agenda.prompt.yes').toUpperCase();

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

  const name = (schedule: ApiSchedule): string => safeText(schedule.target);

  const doPause = (schedule: ApiSchedule): void => {
    run(t('agenda.working.pause'), async () => {
      await api.pause(schedule.id);
      say(t('agenda.result.paused', { target: name(schedule) }), 'ok');
      await reloadList();
    });
  };

  const doResume = (schedule: ApiSchedule): void => {
    run(t('agenda.working.resume'), async () => {
      await api.resume(schedule.id);
      say(t('agenda.result.resumed', { target: name(schedule) }), 'ok');
      await reloadList();
    });
  };

  const doRun = (schedule: ApiSchedule): void => {
    run(t('agenda.working.run'), async () => {
      const started = await api.runNow(schedule.id);
      if (started > 0) say(t('agenda.result.ran', { target: name(schedule) }), 'ok');
      else say(t('agenda.result.notStarted', { target: name(schedule) }), 'warn');
      await reloadList();
    });
  };

  const askPause = (): void => {
    if (selected === undefined) return;
    if (selected.state === 'completed') {
      say(t('agenda.result.completed', { target: name(selected) }), 'warn');
    } else if (!canPause(selected)) {
      say(t('agenda.result.alreadyPaused', { target: name(selected) }), 'warn');
    } else if (confirmMode === 'direct') {
      doPause(selected);
    } else {
      setMode({ kind: 'pause', schedule: selected });
    }
  };

  const askResume = (): void => {
    if (selected === undefined) return;
    if (selected.state === 'completed') {
      say(t('agenda.result.completed', { target: name(selected) }), 'warn');
    } else if (!canResume(selected)) {
      say(t('agenda.result.notPaused', { target: name(selected) }), 'warn');
    } else {
      doResume(selected);
    }
  };

  const askRun = (): void => {
    if (selected === undefined) return;
    if (confirmMode === 'direct') doRun(selected);
    else setMode({ kind: 'run', schedule: selected });
  };

  const confirm = (current: Exclude<Mode, { kind: 'idle' }>): void => {
    setMode(IDLE);
    if (current.kind === 'pause') doPause(current.schedule);
    else doRun(current.schedule);
  };

  const move = (delta: -1 | 1): void => {
    const length = schedules?.length ?? 0;
    setCursor((now) => clampCursor(clampCursor(now, length) + delta, length));
  };

  const handleIdle = (event: KeyEvent): void => {
    if (event.combo === undefined) return;
    const action = keymap.match(event.combo, ['agenda']);
    if (!action?.startsWith('agenda.')) return;
    if (message !== undefined) setMessage(undefined);
    switch (action.slice('agenda.'.length)) {
      case 'itemPrev':
        move(-1);
        break;
      case 'itemNext':
        move(1);
        break;
      case 'pause':
        askPause();
        break;
      case 'resume':
        askResume();
        break;
      case 'runNow':
        askRun();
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
    // The question of a pause or a run now: `y` confirms, any other key cancels (the rule of the
    // tabs Settings, Plugins and Bundles).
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

  if (working !== undefined) {
    head.push({ key: 'working', kind: 'row', color: TOKEN.accent, text: working });
  }
  if (message !== undefined) {
    head.push({ key: 'm', kind: 'row', color: TONE_COLOR[message.tone], text: message.text });
  }
  if (mode.kind !== 'idle') {
    head.push({
      key: 'q',
      kind: 'row',
      color: TOKEN.warn,
      bold: true,
      text: t(mode.kind === 'pause' ? 'agenda.pause.question' : 'agenda.run.question', {
        target: name(mode.schedule),
      }),
    });
    head.push({ key: 'q.hint', kind: 'row', dim: true, text: t('agenda.prompt.hint') });
  }

  if (schedules === undefined) {
    head.push({
      key: 'load',
      kind: 'row',
      dim: loadError === undefined,
      color: loadError === undefined ? undefined : TOKEN.error,
      text:
        loadError === undefined
          ? t('agenda.loading')
          : t('agenda.loadFailed', { message: loadError }),
    });
  } else {
    lines.push({
      key: 'h.tasks',
      kind: 'header',
      section: 'agenda.tasks',
      title: t('agenda.sections.tasks'),
      right: String(schedules.length),
    });
    if (schedules.length === 0) {
      lines.push({ key: 'e.tasks', kind: 'row', dim: true, text: t('agenda.empty') });
    }
    const at = clampCursor(cursor, schedules.length);
    schedules.forEach((schedule, index) => {
      lines.push({
        key: `s.${schedule.id}`,
        kind: 'row',
        section: 'agenda.tasks',
        text: taskLine(schedule, lasts[schedule.id], tr),
        color: ROW_COLOR[stateTone(schedule.state)],
        dim: schedule.state === 'completed',
        selected: index === at,
      });
    });

    lines.push({
      key: 'h.detail',
      kind: 'header',
      section: 'agenda.detail',
      title: t('agenda.sections.detail'),
      right: selected === undefined ? undefined : safeText(selected.id),
    });
    if (selected !== undefined) {
      detailRows(selected, tr).forEach((row, index) => {
        lines.push({
          key: `d.${String(index)}`,
          kind: 'row',
          section: 'agenda.detail',
          text: row.text,
          color: ROW_COLOR[row.tone],
          dim: row.tone === 'dim',
        });
      });
      lines.push({
        key: 'd.keys',
        kind: 'row',
        section: 'agenda.detail',
        dim: true,
        text: t('agenda.detail.keys', {
          prev: keyOf('itemPrev'),
          next: keyOf('itemNext'),
          pause: keyOf('pause'),
          resume: keyOf('resume'),
          runNow: keyOf('runNow'),
          reload: keyOf('reload'),
        }),
      });

      const shown = history?.id === selected.id ? history.runs : undefined;
      lines.push({
        key: 'h.history',
        kind: 'header',
        section: 'agenda.history',
        title: t('agenda.sections.history'),
        right: shown === undefined ? undefined : String(shown.length),
      });
      if (shown === undefined) {
        lines.push({
          key: 'h.wait',
          kind: 'row',
          section: 'agenda.history',
          dim: historyError === undefined,
          color: historyError === undefined ? undefined : TOKEN.error,
          text:
            historyError === undefined
              ? t('agenda.history.loading')
              : t('agenda.history.failed', { message: historyError }),
        });
      } else if (shown.length === 0) {
        lines.push({
          key: 'h.none',
          kind: 'row',
          section: 'agenda.history',
          dim: true,
          text: t('agenda.history.empty'),
        });
      } else {
        shown.forEach((moment) => {
          lines.push({
            key: `r.${moment.id}`,
            kind: 'row',
            section: 'agenda.history',
            text: historyLine(moment, selected.timezone, tr),
            color: ROW_COLOR[runTone(moment.state)],
          });
        });
      }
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

/** The tab Agenda with its routes; the tests give it a fake API. */
export function createAgendaTab(options: AgendaTabOptions = {}): AgendaTabDefinition {
  return {
    sections: SECTION_IDS,
    render: (content) => createElement(AgendaTab, { content, options }),
  };
}

export const agendaTab: AgendaTabDefinition = createAgendaTab();
