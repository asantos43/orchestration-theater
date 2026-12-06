// SPDX-License-Identifier: MPL-2.0
import type { ChatWait, ScenarioSystemMessagePayload } from '@otheater/protocol';
import { oneLine, outputLines, SHELL_COMMAND_SHOWN } from './shell.js';
import type { ChatDiffMode, ChatToolsMode, ChatTurnFooterMode } from '../settings.js';
import type { ChatEntry, EntryBody, TurnFigures, TurnItem } from './model.js';
import { highlightLines, languageOfPath, type CodeSpan } from './highlight.js';

/**
 * From the entries of the chat state to the words each interface draws (the TUI in `chat/lines.ts`,
 * the web in its chat). Pure: it only needs a `EntryTranslate` already scoped to the `entry` block of
 * the catalog of the interface (`layout.chat.entry` in `tui`, `chat.entry` in `web`), so both read
 * the same keys. The daemon's own texts (the answer of a command, an error) are shown as it sent
 * them, which are already in the language of the Producer.
 */

export type EntryTranslate = (key: string, options?: Record<string, unknown>) => string;

/** `HH:MM` of the machine's own clock. */
export function clockOf(at: number): string {
  const date = new Date(at);
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${two(date.getHours())}:${two(date.getMinutes())}`;
}

function whenOf(t: EntryTranslate, at: number | null): string {
  return at === null ? t('sometime') : clockOf(at);
}

function profiles(on: readonly { profile: string }[]): string {
  return [...new Set(on.map((item) => item.profile))].join(', ');
}

/** The reasons a wait names, as the words the catalog has (`quota`, `budget`...), or the raw reason. */
export function waitReason(t: EntryTranslate, wait: Pick<ChatWait, 'on'>): string {
  const reasons = [...new Set(wait.on.map((item) => item.reason))];
  return reasons
    .map((reason) =>
      t(`waitReason.${reason}`, { defaultValue: reason, profiles: profiles(wait.on) }),
    )
    .join('; ');
}

/**
 * N417 (issue #562): the Director waits in the queue of the session pool, or got in after it (or
 * with little free RAM). The RAM figures in MB; an unknown free RAM shows as `?`.
 */
function directorAdmissionText(
  t: EntryTranslate,
  notice: Extract<ScenarioSystemMessagePayload, { kind: 'director_admission' }>,
): string {
  const figures = {
    free: notice.freeMb === null ? '?' : String(notice.freeMb),
    needed: notice.neededMb,
    floor: notice.minFreeMb,
    executor: notice.executor ?? '?',
  };
  if (notice.outcome === 'waiting') {
    const reason = notice.reason ?? 'ram';
    return t(
      `directorAdmission.waiting.${reason === 'ram' || reason === 'ram_unknown' ? reason : 'other'}`,
      {
        ...figures,
        reason: t(`waitReason.${reason}`, { defaultValue: reason, profiles: figures.executor }),
      },
    );
  }
  const seconds = Math.round((notice.waitedMs ?? 0) / 1000);
  return notice.lowRam
    ? t('directorAdmission.lowRam', figures)
    : t('directorAdmission.admitted', { ...figures, seconds });
}

/** The words of a notice of the system (`handoff`, `director_failover`, `director_switch`...). */
export function noticeText(
  t: EntryTranslate,
  notice: ScenarioSystemMessagePayload,
  roleName: (id: string) => string = (id) => id,
): string {
  switch (notice.kind) {
    case 'handoff':
      return t('handoff', {
        attemptId: notice.attemptId,
        from: notice.fromExecutor,
        to: notice.toExecutor,
        cause: notice.cause,
      });
    case 'selection_wait':
      return t('selectionWait', {
        role: roleName(notice.role),
        on: notice.on.map((item) => `${item.profile} (${item.reason})`).join(', '),
        until: whenOf(t, notice.until),
      });
    case 'reset_wait':
      return t('resetWait', {
        attemptId: notice.attemptId,
        executor: notice.executor,
        until: whenOf(t, notice.resetsAt),
      });
    case 'director_failover': {
      const said = t(`failover.${notice.outcome}`, {
        from: notice.fromExecutor ?? '?',
        to: notice.toExecutor ?? '?',
        // [proposta] (N334) The cause in words, not the code (`permission` is "refused by the policy").
        cause: t(`failover.cause.${notice.cause}`),
        until: whenOf(t, notice.resetsAt),
      });
      if (notice.outcome !== 'unavailable') return said;
      // [proposta] (N331) Why the Director is unavailable: the error, masked and cut by the daemon.
      const why =
        notice.detail === null
          ? said
          : `${said} ${t('failover.detail', { detail: notice.detail })}`;
      // [proposta] (N334) A refusal of the policy says what can be done about it.
      return notice.cause === 'permission' ? `${why} ${t('failover.permissionHint')}` : why;
    }
    case 'director_switch':
      return t(`directorSwitch.${notice.form}`, {
        from: notice.fromExecutor ?? '?',
        what: [
          notice.toExecutor ?? t('directorSwitch.defaultExecutor'),
          notice.model,
          notice.effort,
        ]
          .filter((item): item is string => item !== null)
          .join(' / '),
        source: t(`directorSwitch.${notice.override ? 'override' : 'default'}`),
      });
    case 'director_admission':
      return directorAdmissionText(t, notice);
    case 'workflow_budget':
      return t(`workflowBudget.${notice.action}`, {
        bindingId: notice.bindingId,
        workflowId: notice.workflowId,
        spent: notice.spentUsd.toFixed(2),
        budget: notice.budgetUsd.toFixed(2),
      });
    case 'notification':
      return t(`notification.${notice.notificationKind}`, { title: notice.title });
    case 'recovery':
      return t('recovery', {
        resumed: notice.resumed.length,
        settled: notice.settled.length,
        waiting: notice.waiting.length,
      });
  }
}

export interface ShellBlockNote {
  readonly text: string;
  readonly tone: 'ok' | 'warn' | 'error' | 'dim';
}

/** A `!` command as a block: the command, its output as the `terminal_snippet` holds it and a few notes. */
export interface ShellBlock {
  readonly header: string;
  readonly output: readonly string[];
  readonly notes: readonly ShellBlockNote[];
}

/** The line that names the command, as the Producer typed it (shortened to one line). */
function commandHeader(command: string): string {
  return command === '' ? '!' : `! ${oneLine(command, SHELL_COMMAND_SHOWN)}`;
}

/** A `!` command as the block an interface draws: the command, the output, how it ended. */
export function shellBlock(
  t: EntryTranslate,
  body: Extract<EntryBody, { kind: 'shellStarted' | 'shellFinished' }>,
): ShellBlock {
  if (body.kind === 'shellStarted') {
    return {
      header: commandHeader(body.command.command),
      output: [],
      notes: [{ text: t('shellStarted', { place: body.command.place }), tone: 'dim' }],
    };
  }
  const { result } = body;
  const notes: ShellBlockNote[] = [];
  if (result.shownLines < result.totalLines) {
    notes.push({
      text: t(`shellCut.${result.keep}`, { shown: result.shownLines, total: result.totalLines }),
      tone: 'dim',
    });
  }
  const failed = result.outcome === 'failed' || result.outcome === 'timeout';
  notes.push({
    text: t(`shell.${result.outcome}`, {
      code: result.exitCode ?? '?',
      seconds: Math.round(result.durationMs / 1000),
      error: result.error ?? '',
    }),
    tone: result.outcome === 'failed' ? 'error' : failed || result.exitCode !== 0 ? 'warn' : 'ok',
  });
  if (result.askedInput) notes.push({ text: t('shellAskedInput'), tone: 'warn' });
  if (result.context !== 'none') {
    notes.push({ text: t(`shellContext.${result.context}`), tone: 'dim' });
  }
  return {
    header: commandHeader(body.command),
    output: outputLines(body.snippet),
    notes,
  };
}

/** The tone of a row of a turn: how an interface colors it (and whether its mark turns). */
export type TurnRowTone =
  | 'ok'
  | 'run'
  | 'fail'
  | 'wait'
  | 'dim'
  | 'plain'
  /** A line of a diff (N423): added, removed, or the `@@` head of a hunk. */
  | 'add'
  | 'del'
  | 'hunk';

/**
 * One row of a turn of the Director (#570): a tool call with its state, a thought, the plan and its
 * steps, the text as it streams. `depth` indents it under the row before it. [proposta] The marks
 * follow the mockup of `docs/32` (`✓` done, `⠹` running, `✗` failed, `○` waiting, `∴` thought, `☰`
 * plan); an interface may turn the mark of a `run` row.
 */
export interface TurnRow {
  readonly mark: string;
  readonly text: string;
  readonly tone: TurnRowTone;
  readonly depth: number;
  /** A line of code (a diff, N423): an interface keeps every space when it breaks it. */
  readonly verbatim?: boolean | undefined;
  /**
   * The syntax colours of the code after the first character of `text` (the `+`, `-` or space of a
   * diff line), with `ui.chat.highlight: on` (N424): an interface paints the spans with a class by
   * their class and the others in the colour of `tone`.
   */
  readonly code?: readonly CodeSpan[] | undefined;
}

/** What a thought shows in `collapsed`: its first words in one line. */
const THOUGHT_SHOWN = 100;

const TOOL_MARK = {
  completed: ['✓', 'ok'],
  in_progress: ['⠹', 'run'],
  pending: ['○', 'wait'],
  failed: ['✗', 'fail'],
} as const;

const PLAN_MARK = {
  completed: ['✓', 'ok'],
  in_progress: ['◐', 'run'],
  pending: ['○', 'wait'],
} as const;

/** The tone of a line of a diff under `ui.chat.diff: color`, by its first character. */
function diffTone(line: string): TurnRowTone {
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  return 'dim';
}

/**
 * The syntax colours of the lines of a diff (N424), one list per line (`undefined` for a `@@` head):
 * each hunk is parsed as one piece of code, with the mark taken off each line, so a string or a
 * comment that spans lines keeps its colour. A file with no known language gets none.
 */
function diffCode(path: string, lines: readonly string[]): readonly (CodeSpan[] | undefined)[] {
  const language = languageOfPath(path);
  if (language === undefined) return lines.map(() => undefined);
  const out: (CodeSpan[] | undefined)[] = [];
  let hunk: string[] = [];
  const flush = (): void => {
    if (hunk.length === 0) return;
    out.push(...highlightLines(hunk.join('\n'), language));
    hunk = [];
  };
  for (const line of lines) {
    if (line.startsWith('@@')) {
      flush();
      out.push(undefined);
    } else hunk.push(line.slice(1));
  }
  flush();
  return out;
}

/**
 * The rows of the diffs of a tool call (#570, N423): the path of each file, then its lines as they
 * came (the mark `+`, `-` or space stays at the start of the text, so `plain` still reads as a
 * diff), then how many lines the daemon cut, if any.
 */
function diffRows(
  t: EntryTranslate,
  item: Extract<TurnItem, { kind: 'tool' }>,
  diff: ChatDiffMode,
  highlight: boolean,
): readonly TurnRow[] {
  if (diff === 'off') return [];
  return item.diffs.flatMap((file): readonly TurnRow[] => {
    const code = diff === 'color' && highlight ? diffCode(file.path, file.lines) : [];
    return [
      { mark: '±', tone: 'dim', depth: 1, text: file.path },
      ...file.lines.map((line, index): TurnRow => {
        const spans = code[index];
        return {
          mark: '',
          tone: diff === 'color' ? diffTone(line) : 'plain',
          depth: 2,
          text: line,
          verbatim: true,
          ...(spans === undefined ? {} : { code: spans }),
        };
      }),
      ...(file.omitted === undefined
        ? []
        : [
            {
              mark: '',
              tone: 'dim' as const,
              depth: 2,
              text: t('turn.diffOmitted', { count: file.omitted }),
            },
          ]),
    ];
  });
}

function toolRows(
  t: EntryTranslate,
  item: Extract<TurnItem, { kind: 'tool' }>,
  tools: ChatToolsMode,
  diff: ChatDiffMode,
  highlight: boolean,
): readonly TurnRow[] {
  const [mark, tone] = TOOL_MARK[item.status];
  const title = item.title === '' ? item.toolKind : item.title;
  const head: TurnRow = { mark, tone, depth: 0, text: oneLine(title, SHELL_COMMAND_SHOWN) };
  if (tools !== 'expanded') return [head];
  // A file the diff names is not repeated as a place.
  const changed = new Set(diff === 'off' ? [] : item.diffs.map((file) => file.path));
  return [
    head,
    ...item.locations
      .filter((place) => !changed.has(place))
      .map((place) => ({ mark: '→', tone: 'dim' as const, depth: 1, text: place })),
    ...diffRows(t, item, diff, highlight),
  ];
}

function planRows(
  t: EntryTranslate,
  item: Extract<TurnItem, { kind: 'plan' }>,
  tools: ChatToolsMode,
): readonly TurnRow[] {
  const done = item.entries.filter((entry) => entry.status === 'completed').length;
  const head: TurnRow = {
    mark: '☰',
    tone: 'dim',
    depth: 0,
    text: t('turn.plan', { done, count: item.entries.length }),
  };
  // `collapsed` shows only the step in progress; `expanded` and `hidden` (which hides the tools,
  // not the plan) show them all.
  const steps = item.entries.filter(
    (entry) => tools !== 'collapsed' || entry.status === 'in_progress',
  );
  return [
    head,
    ...steps.map((entry) => {
      const [mark, tone] = PLAN_MARK[entry.status];
      return { mark, tone, depth: 1, text: oneLine(entry.content, SHELL_COMMAND_SHOWN) };
    }),
  ];
}

/**
 * The rows of a turn of the Director (#570), with the tool calls as `ui.chat.tools` says and the
 * diffs of the edit tools as `ui.chat.diff` says, coloured by their language when `highlight`
 * (`ui.chat.highlight: on`). A turn that ended without its reply (cancelled,
 * refused, out of tokens) says how it ended.
 */
export function turnRows(
  t: EntryTranslate,
  body: Extract<EntryBody, { kind: 'turn' }>,
  tools: ChatToolsMode = 'collapsed',
  diff: ChatDiffMode = 'color',
  highlight = true,
): readonly TurnRow[] {
  const rows = body.items.flatMap((item): readonly TurnRow[] => {
    switch (item.kind) {
      case 'text':
        return [{ mark: '', tone: 'plain', depth: 0, text: item.text }];
      case 'thought':
        return [
          {
            mark: '∴',
            tone: 'dim',
            depth: 0,
            text:
              tools === 'expanded'
                ? t('turn.thought', { text: item.text.trim() })
                : t('turn.thought', { text: oneLine(item.text, THOUGHT_SHOWN) }),
          },
        ];
      case 'tool':
        return tools === 'hidden' ? [] : toolRows(t, item, tools, diff, highlight);
      case 'plan':
        return planRows(t, item, tools);
    }
  });
  const { ended } = body;
  if (ended !== undefined && ended.stopReason !== 'end_turn') {
    rows.push({
      mark: '✗',
      tone: 'fail',
      depth: 0,
      text: t(`turn.stopped.${ended.stopReason}`, { defaultValue: ended.stopReason }),
    });
  }
  return rows;
}

/** `1 min 32 s`, `6 s`. */
export function turnDuration(t: EntryTranslate, ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return t('turn.seconds', { seconds });
  return t('turn.minutes', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 });
}

/** The locale of the numbers of the footer, from the catalog (`pt-BR`, `en`). */
function localeOf(t: EntryTranslate): string | undefined {
  const locale = t('turn.locale');
  return locale === '' || locale === 'turn.locale' ? undefined : locale;
}

function compact(locale: string | undefined, value: number): string {
  try {
    return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(
      value,
    );
  } catch {
    return String(value);
  }
}

function dollars(locale: string | undefined, value: number): string {
  const digits = value > 0 && value < 0.01 ? 4 : 2;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: digits,
    }).format(value);
  } catch {
    return `US$ ${value.toFixed(digits)}`;
  }
}

/**
 * The footer of a turn (#570) as `ui.chat.turnFooter` says: `full` the duration, the time it
 * ended, the tokens and the cost, each only when known; `time` the first two; `off` none. The
 * cost of a subscription is what the API would have charged, and the footer says so.
 */
export function turnFooterText(
  t: EntryTranslate,
  turn: TurnFigures,
  mode: ChatTurnFooterMode = 'full',
): string | undefined {
  if (mode === 'off') return undefined;
  const locale = localeOf(t);
  const parts: string[] = [];
  if (turn.durationMs !== undefined) {
    parts.push(t('turn.took', { duration: turnDuration(t, turn.durationMs) }));
  }
  parts.push(t('turn.ended', { time: clockOf(turn.at) }));
  if (mode === 'full') {
    const { inputTokens, outputTokens } = turn;
    if (inputTokens !== undefined || outputTokens !== undefined) {
      const input = inputTokens ?? 0;
      const output = outputTokens ?? 0;
      parts.push(
        t('turn.tokens', {
          total: compact(locale, input + output),
          input: compact(locale, input),
          output: compact(locale, output),
        }),
      );
    }
    if (turn.costUsd !== undefined) {
      const cost = dollars(locale, turn.costUsd);
      parts.push(turn.costKind === 'api_equivalent' ? t('turn.costEquivalent', { cost }) : cost);
    }
  }
  return `✓ ${parts.join(' · ')}`;
}

function terminalText(block: ShellBlock): string {
  return [block.header, ...block.output, ...block.notes.map((note) => note.text)].join('\n');
}

/** The words of the body of one entry. */
export function bodyText(
  t: EntryTranslate,
  body: EntryBody,
  roleName?: (id: string) => string,
): string {
  switch (body.kind) {
    case 'text':
      return body.text;
    case 'generated': {
      if (body.tools.length === 0) return t('generatedNone');
      const tools = body.tools
        .map((tool) =>
          tool.status === 'failed' ? t('toolFailed', { name: tool.name }) : tool.name,
        )
        .join(', ');
      return t('generatedTools', {
        tools,
        play: body.playId === undefined ? '' : ` ${t('generatedPlay', { id: body.playId })}`,
      });
    }
    case 'system':
      return noticeText(t, body.notice, roleName);
    case 'held':
      return t('held', {
        what: t(`heldWhat.${body.held.cause}`, {
          defaultValue: body.held.cause,
          playId: body.held.playId ?? '',
        }),
        reason: body.held.reason,
      });
    case 'play':
      return t('play', { id: body.playId, state: body.state });
    case 'shellStarted':
    case 'shellFinished':
      return terminalText(shellBlock(t, body));
    case 'shellRefused': {
      const reason = t(`shellRefused.${body.error.code}`, {
        defaultValue: t('shellRefused.other', { message: body.error.message }),
        message: body.error.message,
      });
      // N205: the refusal says which line it is for (several may be in flight).
      return body.command === ''
        ? reason
        : t('shellRefusedFor', { command: oneLine(body.command, SHELL_COMMAND_SHOWN), reason });
    }
    case 'command':
      return body.result.text;
    case 'error':
      return t('error', { message: body.error.message });
    case 'local':
      return t(`local.${body.key}`, body.params);
    case 'turn':
      return turnRows(t, body)
        .map(
          (row) => `${'  '.repeat(row.depth)}${row.mark === '' ? '' : `${row.mark} `}${row.text}`,
        )
        .join('\n');
  }
}

/** The entry as the words an interface draws: the time, the text, and the `!` block when it is one. */
export interface EntryText {
  readonly id: string;
  readonly who: ChatEntry['who'];
  /** `09:12`. */
  readonly at: string;
  readonly text: string;
  readonly terminal?: ShellBlock | undefined;
  /** A turn of the Director (#570): drawn as rows, not as wrapped text. */
  readonly turn?: readonly TurnRow[] | undefined;
  /** The footer of the reply that closed a turn (#570), as `ui.chat.turnFooter` says. */
  readonly footer?: string | undefined;
}

/**
 * How the chat draws the turns of the Director (`ui.chat.tools`, `ui.chat.turn_footer`,
 * `ui.chat.diff`, `ui.chat.highlight`).
 */
export interface EntryTextOptions {
  readonly tools?: ChatToolsMode | undefined;
  readonly diff?: ChatDiffMode | undefined;
  /** Syntax colours in the diffs (N424); on unless `false`. */
  readonly highlight?: boolean | undefined;
  readonly turnFooter?: ChatTurnFooterMode | undefined;
  /** The name of a role on the screen (`Diretor`); with none, a notice shows the id of the role. */
  readonly roleName?: ((id: string) => string) | undefined;
}

export function entryTextOf(
  t: EntryTranslate,
  entry: ChatEntry,
  options: EntryTextOptions = {},
): EntryText {
  const { body } = entry;
  if (body.kind === 'turn') {
    const rows = turnRows(t, body, options.tools, options.diff, options.highlight ?? true);
    return {
      id: entry.id,
      who: entry.who,
      at: clockOf(entry.at),
      text: bodyText(t, body, options.roleName),
      turn: rows,
    };
  }
  let text = bodyText(t, body, options.roleName);
  if (entry.queued === true) text = `${text} ${t('queued')}`;
  if (entry.partial === true) text = `${text} …`;
  const footer =
    entry.turn === undefined ? undefined : turnFooterText(t, entry.turn, options.turnFooter);
  const message: EntryText = {
    id: entry.id,
    who: entry.who,
    at: clockOf(entry.at),
    text,
    ...(footer === undefined ? {} : { footer }),
  };
  if (body.kind !== 'shellStarted' && body.kind !== 'shellFinished') return message;
  return { ...message, terminal: shellBlock(t, body) };
}
