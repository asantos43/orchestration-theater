// SPDX-License-Identifier: MPL-2.0
import type { ChatWait, ScenarioSystemMessagePayload } from '@otheater/protocol';
import { oneLine, outputLines, SHELL_COMMAND_SHOWN } from './shell.js';
import type { ChatEntry, EntryBody } from './model.js';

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
export function noticeText(t: EntryTranslate, notice: ScenarioSystemMessagePayload): string {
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
        role: notice.role,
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

function terminalText(block: ShellBlock): string {
  return [block.header, ...block.output, ...block.notes.map((note) => note.text)].join('\n');
}

/** The words of the body of one entry. */
export function bodyText(t: EntryTranslate, body: EntryBody): string {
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
      return noticeText(t, body.notice);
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
}

export function entryTextOf(t: EntryTranslate, entry: ChatEntry): EntryText {
  let text = bodyText(t, entry.body);
  if (entry.queued === true) text = `${text} ${t('queued')}`;
  if (entry.partial === true) text = `${text} …`;
  const message: EntryText = { id: entry.id, who: entry.who, at: clockOf(entry.at), text };
  if (entry.body.kind !== 'shellStarted' && entry.body.kind !== 'shellFinished') return message;
  return { ...message, terminal: shellBlock(t, entry.body) };
}
