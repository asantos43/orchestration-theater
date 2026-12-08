// SPDX-License-Identifier: MPL-2.0
import type { ConnectionState } from '../../connection.js';
import type {
  ApiErrorBody,
  ChatServerMessage,
  ChatToolCall,
  ChatWait,
  IdeaQueueHeldPayload,
  ScenarioSystemMessagePayload,
  ShellCommandFinishedPayload,
  ShellCommandStartedPayload,
  SlashCommandResult,
} from '@otheater/protocol';
import { shellAskMarkOf, shellRefusalOf } from '@otheater/protocol';
import type { ShellAsk } from './shell.js';

/**
 * The state of the chat of one scenario, as a pure reducer (P12 of docs/18): what the frames of the
 * `ChatSocket` and what the Producer does become. The session (`session.ts`) feeds it and the view
 * reads it. The rules that keep a drop of the socket from losing or repeating text live here:
 * - a reply is joined by its `replyId`, and a frame whose `eventId` is not past the last one
 *   applied to that reply is a repeat, which is dropped;
 * - the frames that stand for an event of the log (`system`, `queue_held`, `play_state`, the shell
 *   ones) are applied once: only a frame past the last one applied counts;
 * - an `ask` is kept once per `decisionId`, and one that was closed does not come back;
 * - a `!` command (P18) is one entry that changes in place: the line that says it runs becomes the
 *   output when it ends; the question of `chat.shell_command.context: ask` and the refusal of a `!`
 *   line carry their own mark (`source: 'shell'`, N205), so neither is guessed.
 */

/** One update of the Director's session, as the `turn_update` frame brings it (#570). */
export type TurnUpdate = Extract<ChatServerMessage, { type: 'turn_update' }>['update'];
type ToolCallUpdate = Extract<TurnUpdate, { kind: 'tool_call' }>;
type PlanUpdate = Extract<TurnUpdate, { kind: 'plan' }>;
/** The change a tool call made to one file, as unified diff lines (#570 part 4, N423). */
export type TurnToolDiff = NonNullable<ToolCallUpdate['diffs']>[number];

/** The figures of a turn for its footer (#570), with the time it ended. */
export type TurnFigures = NonNullable<
  Extract<ChatServerMessage, { type: 'director_reply' }>['turn']
>;

/**
 * One line of a turn of the Director in the chat (#570): its text and thoughts as they stream,
 * each tool call it makes (one item per `toolCallId`, changed in place by its updates) and its
 * plan (one item, replaced by each new plan). [proposta]
 */
export type TurnItem =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'thought'; readonly text: string }
  | {
      readonly kind: 'tool';
      readonly toolCallId: string;
      readonly title: string;
      readonly toolKind: ToolCallUpdate['toolKind'];
      readonly status: ToolCallUpdate['status'];
      readonly locations: readonly string[];
      /** The changes it made to files (N423): the last update that brought them wins. */
      readonly diffs: readonly TurnToolDiff[];
    }
  | { readonly kind: 'plan'; readonly entries: PlanUpdate['entries'] };

/** How a turn of the Director ended (the `turn_finished` frame). */
export interface TurnEnd {
  readonly stopReason: Extract<ChatServerMessage, { type: 'turn_finished' }>['stopReason'];
  readonly durationMs: number | undefined;
}

export type EntryBody =
  | { readonly kind: 'text'; readonly text: string }
  /**
   * A turn of the Director (#570): live while `closed` is false; its reply (the `director_reply`
   * that follows) closes it, and its text then lives in the reply, so a closed turn keeps only
   * its thoughts, tools and plan.
   */
  | {
      readonly kind: 'turn';
      readonly sessionId: string;
      readonly items: readonly TurnItem[];
      readonly ended: TurnEnd | undefined;
      readonly closed: boolean;
    }
  | {
      readonly kind: 'generated';
      readonly tools: readonly ChatToolCall[];
      readonly playId: string | undefined;
    }
  | { readonly kind: 'system'; readonly notice: ScenarioSystemMessagePayload }
  | { readonly kind: 'held'; readonly held: IdeaQueueHeldPayload }
  | { readonly kind: 'play'; readonly playId: string; readonly state: string }
  | { readonly kind: 'shellStarted'; readonly command: ShellCommandStartedPayload }
  | {
      readonly kind: 'shellFinished';
      readonly result: ShellCommandFinishedPayload;
      readonly snippet: string;
      /** What the Producer typed after the `!`; empty when the start was not seen. */
      readonly command: string;
    }
  /**
   * The daemon refused a `!` command (`chat.shell_command: off`, too many running...). The frame
   * says it is the refusal of a `!` line and which one (N205): `command` is the line, `clientId`
   * the id the TUI gave it.
   */
  | {
      readonly kind: 'shellRefused';
      readonly error: ApiErrorBody;
      readonly command: string;
      readonly clientId: string | undefined;
    }
  | { readonly kind: 'command'; readonly result: SlashCommandResult }
  | { readonly kind: 'error'; readonly error: ApiErrorBody }
  /** A line of the TUI itself: `key` is under `layout.chat.local` in the catalog. */
  | {
      readonly kind: 'local';
      readonly key: string;
      readonly params: Readonly<Record<string, string | number>>;
    };

export interface ChatEntry {
  readonly id: string;
  readonly who: 'you' | 'director' | 'system';
  /** Epoch milliseconds. */
  readonly at: number;
  readonly body: EntryBody;
  /** The message of the Producer waits (the Director is in a turn, or the box holds it). */
  readonly queued?: boolean | undefined;
  /** The box itself holds the message (`ui.chat.queue: hold`): only its release takes the mark off. */
  readonly held?: boolean | undefined;
  /** The turn of the Director this text belongs to. */
  readonly replyId?: number | undefined;
  /** More parts of this reply are still to come. */
  readonly partial?: boolean | undefined;
  /** The figures of the turn of a reply, for its footer (#570). */
  readonly turn?: TurnFigures | undefined;
}

export interface PendingAsk {
  readonly decisionId: string;
  readonly kind: string;
  readonly playId: string | null;
  readonly input: Readonly<Record<string, unknown>>;
  /** Set when the question is the one of `chat.shell_command.context: ask` (P18). */
  readonly shell?: ShellAsk | undefined;
}

/** A `!` command that began and has not ended. */
export interface RunningShell {
  readonly commandId: string;
  readonly command: string;
  readonly place: string;
  /** The entry that says it runs; the end of the command replaces its body. */
  readonly entryId: string;
}

/** A command that asked for a confirmation. */
export interface PendingConfirm {
  /** The line the Producer typed, to send again with `confirm: true`. */
  readonly text: string;
  readonly command: string;
  /** What the daemon says about it. */
  readonly prompt: string;
}

export interface ChatState {
  readonly entries: readonly ChatEntry[];
  readonly nextId: number;
  readonly asks: readonly PendingAsk[];
  /** The decisions that were closed, so a late `ask` does not bring one back. */
  readonly closed: readonly string[];
  /** The highest `eventId` applied of the frames that stand for one event of the log. */
  readonly lastEvent: number;
  /** `replyId` to the highest `eventId` applied to that reply. */
  readonly replies: Readonly<Record<number, number>>;
  readonly busy: boolean;
  readonly waits: readonly ChatWait[];
  readonly connection: ConnectionState;
  /** Whether the socket was open once (to tell a first opening from a coming back). */
  readonly everOpen: boolean;
  /** The decision whose answer was sent and not yet closed by the daemon. */
  readonly answering: string | undefined;
  readonly confirm: PendingConfirm | undefined;
  /** The line of the last `command` sent, for the confirmation. */
  readonly lastCommand: string | undefined;
  /** The `!` commands that run now, oldest first. */
  readonly shells: readonly RunningShell[];
}

export type ChatEvent =
  | { readonly type: 'frame'; readonly frame: ChatServerMessage; readonly at: number }
  | {
      readonly type: 'sent';
      readonly text: string;
      readonly at: number;
      readonly queued: boolean;
      readonly held?: boolean;
    }
  | { readonly type: 'released'; readonly entryId: string }
  | { readonly type: 'commandSent'; readonly text: string }
  | { readonly type: 'answerSent'; readonly decisionId: string }
  | { readonly type: 'connection'; readonly state: ConnectionState; readonly at: number }
  | { readonly type: 'confirmDone' }
  | {
      readonly type: 'local';
      readonly key: string;
      readonly params?: Readonly<Record<string, string | number>>;
      readonly at: number;
    };

export function createChatState(): ChatState {
  return {
    entries: [],
    nextId: 1,
    asks: [],
    closed: [],
    lastEvent: 0,
    replies: {},
    busy: false,
    waits: [],
    connection: 'connecting',
    everOpen: false,
    answering: undefined,
    confirm: undefined,
    lastCommand: undefined,
    shells: [],
  };
}

/** The most entries kept in memory; the oldest go first (the layout draws a window anyway). */
export const MAX_ENTRIES = 5000;

function push(
  state: ChatState,
  entry: Omit<ChatEntry, 'id'>,
  patch: Partial<ChatState> = {},
): ChatState {
  const entries = [...state.entries, { ...entry, id: `e${String(state.nextId)}` }];
  return {
    ...state,
    ...patch,
    entries: entries.length > MAX_ENTRIES ? entries.slice(entries.length - MAX_ENTRIES) : entries,
    nextId: state.nextId + 1,
  };
}

function reply(
  state: ChatState,
  frame: Extract<ChatServerMessage, { type: 'director_reply' }>,
  at: number,
): ChatState {
  const last = state.replies[frame.replyId] ?? 0;
  // A frame sent again after a resume: already applied.
  if (frame.eventId <= last) return state;
  const replies = { ...state.replies, [frame.replyId]: frame.eventId };
  // The Director answered: what was waiting for its turn has been taken.
  const entries = state.entries.map((entry) =>
    entry.queued === true && entry.held !== true ? { ...entry, queued: false } : entry,
  );
  const base = { ...state, replies, entries: frame.final ? closeTurns(entries) : entries };
  const figures = frame.turn === undefined ? {} : { turn: frame.turn };
  if (frame.generated === true) {
    return push(
      base,
      {
        who: 'director',
        at,
        replyId: frame.replyId,
        body: { kind: 'generated', tools: frame.tools ?? [], playId: frame.playId },
        ...figures,
      },
      {},
    );
  }
  const at$ = base.entries.findIndex(
    (entry) => entry.replyId === frame.replyId && entry.body.kind === 'text',
  );
  const existing = at$ === -1 ? undefined : base.entries[at$];
  if (existing?.body.kind === 'text') {
    const merged: ChatEntry = {
      ...existing,
      body: { kind: 'text', text: existing.body.text + frame.text },
      partial: !frame.final,
      ...figures,
    };
    return {
      ...base,
      entries: base.entries.map((entry, index) => (index === at$ ? merged : entry)),
    };
  }
  return push(base, {
    who: 'director',
    at,
    replyId: frame.replyId,
    partial: !frame.final,
    body: { kind: 'text', text: frame.text },
    ...figures,
  });
}

/**
 * The reply of the Director came: the turns still open are closed. Their text is the reply's
 * now, so they keep only the thoughts, the tools and the plan; a turn left with nothing goes.
 */
function closeTurns(entries: readonly ChatEntry[]): ChatEntry[] {
  const out: ChatEntry[] = [];
  for (const entry of entries) {
    if (entry.body.kind !== 'turn' || entry.body.closed) {
      out.push(entry);
      continue;
    }
    const items = entry.body.items.filter((item) => item.kind !== 'text');
    if (items.length === 0) continue;
    out.push({ ...entry, body: { ...entry.body, items, closed: true } });
  }
  return out;
}

/** The open turn of this session, as an index of the entries; -1 when none. */
function openTurn(state: ChatState, sessionId: string): number {
  for (let index = state.entries.length - 1; index >= 0; index -= 1) {
    const body = state.entries[index]?.body;
    if (body?.kind === 'turn' && !body.closed && body.sessionId === sessionId) return index;
  }
  return -1;
}

/** The items of a turn with one more update of its session. */
export function turnItemsWith(items: readonly TurnItem[], update: TurnUpdate): readonly TurnItem[] {
  switch (update.kind) {
    case 'agent_message_chunk':
    case 'agent_thought_chunk': {
      const kind = update.kind === 'agent_message_chunk' ? 'text' : 'thought';
      const text = update.content.type === 'text' ? update.content.text : '';
      if (text === '') return items;
      const last = items.at(-1);
      // A chunk goes on the text (or the thought) it follows; anything between starts another.
      if (last?.kind === kind) return [...items.slice(0, -1), { kind, text: last.text + text }];
      return [...items, { kind, text }];
    }
    case 'tool_call':
      return [
        ...items.filter((item) => item.kind !== 'tool' || item.toolCallId !== update.toolCallId),
        {
          kind: 'tool',
          toolCallId: update.toolCallId,
          title: update.title,
          toolKind: update.toolKind,
          status: update.status,
          locations: (update.locations ?? []).map((location) => location.path),
          diffs: update.diffs ?? [],
        },
      ];
    case 'tool_call_update': {
      const at = items.findIndex(
        (item) => item.kind === 'tool' && item.toolCallId === update.toolCallId,
      );
      const found = items[at];
      if (found?.kind !== 'tool') {
        // An update of a call the chat did not see start (a resume in the middle): it starts it.
        return [
          ...items,
          {
            kind: 'tool',
            toolCallId: update.toolCallId,
            title: update.title ?? '',
            toolKind: update.toolKind ?? 'other',
            status: update.status ?? 'pending',
            locations: (update.locations ?? []).map((location) => location.path),
            diffs: update.diffs ?? [],
          },
        ];
      }
      const changed: TurnItem = {
        ...found,
        ...(update.title === undefined ? {} : { title: update.title }),
        ...(update.toolKind === undefined ? {} : { toolKind: update.toolKind }),
        ...(update.status === undefined ? {} : { status: update.status }),
        ...(update.locations === undefined
          ? {}
          : { locations: update.locations.map((location) => location.path) }),
        ...(update.diffs === undefined ? {} : { diffs: update.diffs }),
      };
      return items.map((item, index) => (index === at ? changed : item));
    }
    case 'plan': {
      const at = items.findIndex((item) => item.kind === 'plan');
      const plan: TurnItem = { kind: 'plan', entries: update.entries };
      return at === -1
        ? [...items, plan]
        : items.map((item, index) => (index === at ? plan : item));
    }
    default:
      // The usage, the commands, the options... are not lines of the turn.
      return items;
  }
}

function turnUpdate(
  state: ChatState,
  frame: Extract<ChatServerMessage, { type: 'turn_update' }>,
  at: number,
): ChatState {
  const index = openTurn(state, frame.sessionId);
  const entry = state.entries[index];
  if (entry?.body.kind !== 'turn') {
    const items = turnItemsWith([], frame.update);
    if (items.length === 0) return state;
    return push(state, {
      who: 'director',
      at,
      body: { kind: 'turn', sessionId: frame.sessionId, items, ended: undefined, closed: false },
    });
  }
  const items = turnItemsWith(entry.body.items, frame.update);
  if (items === entry.body.items) return state;
  const changed: ChatEntry = { ...entry, body: { ...entry.body, items } };
  return { ...state, entries: state.entries.map((item, at$) => (at$ === index ? changed : item)) };
}

function turnFinished(
  state: ChatState,
  frame: Extract<ChatServerMessage, { type: 'turn_finished' }>,
): ChatState {
  const index = openTurn(state, frame.sessionId);
  const entry = state.entries[index];
  if (entry?.body.kind !== 'turn') return state;
  const changed: ChatEntry = {
    ...entry,
    body: {
      ...entry.body,
      ended: { stopReason: frame.stopReason, durationMs: frame.durationMs },
    },
  };
  return { ...state, entries: state.entries.map((item, at$) => (at$ === index ? changed : item)) };
}

/** An event-like frame: applied once, in the order of the log. */
function once(state: ChatState, eventId: number, make: (state: ChatState) => ChatState): ChatState {
  if (eventId <= state.lastEvent) return state;
  return make({ ...state, lastEvent: eventId });
}

/** The end of a `!` command: the entry that said it ran now holds its output. */
function finishShell(
  state: ChatState,
  frame: Extract<ChatServerMessage, { type: 'shell_finished' }>,
  at: number,
): ChatState {
  const { result } = frame;
  const running = state.shells.find((shell) => shell.commandId === result.commandId);
  const command = running?.command ?? '';
  const body: EntryBody = { kind: 'shellFinished', result, snippet: frame.snippet, command };
  const shells = state.shells.filter((shell) => shell.commandId !== result.commandId);
  const patch = { shells };
  const index =
    running === undefined ? -1 : state.entries.findIndex((entry) => entry.id === running.entryId);
  if (index === -1) return push(state, { who: 'system', at, body }, patch);
  return {
    ...state,
    ...patch,
    entries: state.entries.map((entry, at$) => (at$ === index ? { ...entry, body } : entry)),
  };
}

function applyFrame(state: ChatState, frame: ChatServerMessage, at: number): ChatState {
  switch (frame.type) {
    case 'director_reply':
      return reply(state, frame, at);
    case 'turn_update':
      return once(state, frame.eventId, (next) => turnUpdate(next, frame, at));
    case 'turn_finished':
      return once(state, frame.eventId, (next) => turnFinished(next, frame));
    case 'ask': {
      if (state.closed.includes(frame.decisionId)) return state;
      if (state.asks.some((ask) => ask.decisionId === frame.decisionId)) return state;
      // The question of `context: ask` carries its own mark (N205): no guess from its options.
      const mark = frame.kind === 'producer_question' ? shellAskMarkOf(frame.input) : undefined;
      const shell: ShellAsk | undefined =
        mark === undefined
          ? undefined
          : { command: mark.command, exitCode: mark.exitCode, lines: mark.lines };
      const ask: PendingAsk = {
        decisionId: frame.decisionId,
        kind: frame.kind,
        playId: frame.playId,
        input: frame.input,
        ...(shell === undefined ? {} : { shell }),
      };
      return { ...state, asks: [...state.asks, ask] };
    }
    case 'ask_closed': {
      const closed = state.closed.includes(frame.decisionId)
        ? state.closed
        : [...state.closed, frame.decisionId];
      return {
        ...state,
        closed,
        asks: state.asks.filter((ask) => ask.decisionId !== frame.decisionId),
        answering: state.answering === frame.decisionId ? undefined : state.answering,
      };
    }
    case 'system':
      return once(state, frame.eventId, (next) =>
        push(next, { who: 'system', at, body: { kind: 'system', notice: frame.message } }),
      );
    case 'queue_held':
      return once(state, frame.eventId, (next) =>
        push(next, { who: 'system', at, body: { kind: 'held', held: frame.held } }),
      );
    case 'play_state':
      return once(state, frame.eventId, (next) =>
        push(next, {
          who: 'system',
          at,
          body: { kind: 'play', playId: frame.playId, state: frame.state },
        }),
      );
    case 'shell_started':
      return once(state, frame.eventId, (next) => {
        const entryId = `e${String(next.nextId)}`;
        const running: RunningShell = {
          commandId: frame.command.commandId,
          command: frame.command.command,
          place: frame.command.place,
          entryId,
        };
        return push(
          next,
          { who: 'system', at, body: { kind: 'shellStarted', command: frame.command } },
          {
            shells: [...next.shells, running],
          },
        );
      });
    case 'shell_finished':
      return once(state, frame.eventId, (next) => finishShell(next, frame, at));
    case 'waits':
      return { ...state, waits: frame.waits };
    case 'busy':
      return {
        ...state,
        busy: frame.busy,
        entries: frame.busy
          ? state.entries
          : state.entries.map((entry) =>
              entry.queued === true && entry.who === 'you' && entry.held !== true
                ? { ...entry, queued: false }
                : entry,
            ),
      };
    case 'message_accepted':
      // N460: the confirmation of a message with a clientId is for whoever waits for it (the
      // quick chat); the transcript has nothing to show.
      return state;
    case 'command_result': {
      const pending =
        frame.result.status === 'confirm' && state.lastCommand !== undefined
          ? {
              text: state.lastCommand,
              command: frame.result.command,
              prompt: frame.result.text,
            }
          : undefined;
      return push(
        state,
        { who: 'system', at, body: { kind: 'command', result: frame.result } },
        { confirm: pending },
      );
    }
    case 'error': {
      // The daemon says when an error is the refusal of a `!` line, and which line (N205).
      const origin = shellRefusalOf(frame.error.details);
      return push(
        state,
        {
          who: 'system',
          at,
          body:
            origin === undefined
              ? { kind: 'error', error: frame.error }
              : {
                  kind: 'shellRefused',
                  error: frame.error,
                  command: origin.command,
                  clientId: origin.clientId,
                },
        },
        // An answer the daemon refused is still pending: the Producer can answer again.
        { answering: undefined, confirm: undefined },
      );
    }
  }
}

export function reduceChat(state: ChatState, event: ChatEvent): ChatState {
  switch (event.type) {
    case 'frame':
      return applyFrame(state, event.frame, event.at);
    case 'sent':
      return push(state, {
        who: 'you',
        at: event.at,
        queued: event.queued,
        ...(event.held === true ? { held: true } : {}),
        body: { kind: 'text', text: event.text },
      });
    case 'released':
      return {
        ...state,
        entries: state.entries.map((entry) =>
          entry.id === event.entryId ? { ...entry, queued: false, held: false } : entry,
        ),
      };
    case 'commandSent':
      return { ...state, lastCommand: event.text, confirm: undefined };
    case 'answerSent':
      return { ...state, answering: event.decisionId };
    case 'confirmDone':
      return { ...state, confirm: undefined };
    case 'connection': {
      if (event.state === state.connection) return state;
      const base = { ...state, connection: event.state };
      // Leaving the chat (or a socket that ended) is not a drop: the next opening is a first one.
      if (event.state === 'closed') return { ...base, everOpen: false };
      if (event.state === 'open') {
        const back = state.everOpen;
        const next = { ...base, everOpen: true };
        return back
          ? push(next, {
              who: 'system',
              at: event.at,
              body: { kind: 'local', key: 'reconnected', params: {} },
            })
          : next;
      }
      if (event.state === 'retrying' && state.everOpen && state.connection === 'open') {
        return push(base, {
          who: 'system',
          at: event.at,
          body: { kind: 'local', key: 'connectionLost', params: {} },
        });
      }
      return base;
    }
    case 'local':
      return push(state, {
        who: 'system',
        at: event.at,
        body: { kind: 'local', key: event.key, params: event.params ?? {} },
      });
  }
}
