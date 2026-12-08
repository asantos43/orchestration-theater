// SPDX-License-Identifier: MPL-2.0
import { NormalizedUpdateSchema, StopReasonSchema } from '@otheater/core';
import { z } from 'zod';
import {
  CHAT_ASK_CLOSED_STATES,
  ChatToolCallSchema,
  ChatTurnFiguresSchema,
} from '../chat-events.js';
import { IdeaQueueHeldPayloadSchema } from '../idea-events.js';
import { ScenarioSystemMessagePayloadSchema } from '../scenario-events.js';
import {
  ShellCommandFinishedPayloadSchema,
  ShellCommandStartedPayloadSchema,
} from '../shell-events.js';
import { ApiErrorBodySchema } from './errors.js';
import { SlashCommandResultSchema } from './commands.js';
import { ScenarioIdSchema } from './ids.js';
import { defineRoute, defineRoutes } from './route.js';

/**
 * Chat of the Producer with the Orchestrator over a WebSocket (architecture 5.4 and 5.12, P7 of
 * the plan docs/17). It replaces the polling channel of N78 (a loopback HTTP server, removed in P8): the
 * same things its routes and `poll` exchanged, in both directions, as a discriminated union by
 * `type`.
 * The attachment itself goes by REST; the message carries only the ids of attachments already
 * sent. [proposta] Every message shape of this file is a proposal of the plan.
 */

/** How long a chat ticket lives, in milliseconds. */
export const CHAT_TICKET_TTL_MS = 30_000;

/** Header-less authentication of the socket: the ticket goes in the `ticket` query parameter. */
export const CHAT_TICKET_PARAM = 'ticket';

const DecisionIdSchema = z.string().min(1);
const AnswerSchema = z.record(z.string(), z.json());

/**
 * The most events a `history` asks the daemon to bring (P26, N203 item 2). [proposta] The client
 * asks for a count; the daemon never reads more than this.
 */
export const CHAT_HISTORY_MAX = 200;

/** The longest `clientId` of a `message`. */
export const CHAT_CLIENT_ID_MAX = 64;

/** What the client sends. */
export const ChatClientMessageSchema = z.discriminatedUnion('type', [
  /** A message for the Director. It goes in the single prompt queue with the Producer's source. */
  z.strictObject({
    type: z.literal('message'),
    text: z.string(),
    /** Ids of attachments already sent by REST. */
    attachments: z.array(z.string().min(1)).optional(),
    /**
     * An id the client chose for the line (P26, N205). The `error` frame that refuses a `!` line
     * gives it back in `details.clientId`, so a client with several lines in flight knows which
     * one it is. The daemon also gives it back in `message_accepted` once it took the message, and in
     * `details.clientId` of the `error` frame of a normal message that failed (N460). Optional; a
     * line without it is refused all the same. [proposta]
     */
    clientId: z.string().min(1).max(CHAT_CLIENT_ID_MAX).optional(),
  }),
  /** The answer to a pending decision (a question of the Director, or a menu). */
  z.strictObject({
    type: z.literal('answer'),
    decisionId: DecisionIdSchema,
    answer: AnswerSchema,
  }),
  /**
   * A command typed with a slash. The daemon looks it up in its registry of commands (Phase 7, P3;
   * `POST /v1/scenarios/:scenarioId/commands` is the same thing by REST) and answers with a
   * `command_result`. `confirm` confirms a command that asked for it.
   */
  z.strictObject({
    type: z.literal('command'),
    text: z.string().regex(/^\//),
    confirm: z.boolean().optional(),
  }),
  /**
   * After a reconnection: the id of the last event the client got. The daemon sends again what
   * came after it, as the event stream does.
   */
  z.strictObject({
    type: z.literal('resume'),
    lastEventId: z.int().min(0),
  }),
  /**
   * On a first opening, with nothing in hand (P26, N203 item 2): the daemon sends again the last
   * `count` events of this scenario that the chat shows (the replies, the notices, the commands, the
   * plays...), then goes on live. Like `resume`, it is only taken as the first message; a client
   * with a cursor sends `resume`, not this. `0` is the same as sending neither. Additive. [proposta]
   */
  z.strictObject({
    type: z.literal('history'),
    count: z.int().min(0).max(CHAT_HISTORY_MAX),
  }),
]);
export type ChatClientMessage = z.infer<typeof ChatClientMessageSchema>;

/** What a play is waiting for an Executor on, as the chat shows it (`waits` of the old poll). */
export const ChatWaitSchema = z.strictObject({
  role: z.string().min(1),
  playId: z.string().min(1).nullable(),
  demandId: z.string().min(1).nullable(),
  on: z.array(z.strictObject({ profile: z.string().min(1), reason: z.string().min(1) })),
  /** The earliest known end, epoch milliseconds, or `null`. */
  until: z.int().min(0).nullable(),
});
export type ChatWait = z.infer<typeof ChatWaitSchema>;

/**
 * `eventId` of every message of the daemon but `error`, `command_result` and `message_accepted`: the id of the event of the log that
 * produced it, so the client keeps one cursor for the stream and the chat.
 */
const eventId = z.int().min(1);

/** What the daemon sends. */
export const ChatServerMessageSchema = z.discriminatedUnion('type', [
  /** A reply of the Director: whole (`final` at once) or in parts, the last one with `final`. */
  z.strictObject({
    type: z.literal('director_reply'),
    eventId,
    /** The turn this reply belongs to: parts of one reply share it. */
    replyId: z.int().min(1),
    text: z.string(),
    final: z.boolean(),
    /**
     * `true` when the daemon wrote the reply because the turn of the Director ended without text
     * (`chat.silent_turn: notice`, N183); `tools` and `playId` (the play the turn opened) are what
     * a client needs to say it in its own language. Absent from a reply of the Director. [proposta]
     */
    generated: z.literal(true).optional(),
    tools: z.array(ChatToolCallSchema).optional(),
    playId: z.string().min(1).optional(),
    /**
     * The figures of the turn for its footer (#570): the duration, the tokens and the cost, each
     * when known, and `at`, the time the turn ended (epoch ms, the `timestamp` of the event).
     * Absent from a reply written before #570. [proposta]
     */
    turn: ChatTurnFiguresSchema.extend({ at: z.int().min(0) }).optional(),
  }),
  /**
   * What the Director does while its turn runs (#570): one update of its session (text, thought,
   * tool call, plan), from the trajectory of the chat (`scenarios.chat_trajectory`, #568). With
   * `tools` only the tool calls come; with `off`, none. The `director_reply` that follows closes
   * the turn. [proposta]
   */
  z.strictObject({
    type: z.literal('turn_update'),
    eventId,
    sessionId: z.string().min(1),
    update: NormalizedUpdateSchema,
  }),
  /** The turn of the Director ended (#570): before its `director_reply`. [proposta] */
  z.strictObject({
    type: z.literal('turn_finished'),
    eventId,
    sessionId: z.string().min(1),
    stopReason: StopReasonSchema,
    durationMs: z.int().min(0).optional(),
  }),
  /** A question or a menu waiting for the Producer's answer. */
  z.strictObject({
    type: z.literal('ask'),
    eventId,
    decisionId: DecisionIdSchema,
    /** `producer_question`, `producer_menu`, or another kind the daemon adds. */
    kind: z.string().min(1),
    playId: z.string().min(1).nullable(),
    input: AnswerSchema,
  }),
  /**
   * A question the daemon showed is not pending any more: it was answered by another client or by
   * the REST route, or cancelled (N179). The client takes it back. [proposta]
   */
  z.strictObject({
    type: z.literal('ask_closed'),
    eventId,
    decisionId: DecisionIdSchema,
    state: z.enum(CHAT_ASK_CLOSED_STATES),
  }),
  /** A message of the daemon itself (the reconciliation of the start-up, a handoff, a wait...). */
  z.strictObject({
    type: z.literal('system'),
    eventId,
    message: ScenarioSystemMessagePayloadSchema,
  }),
  /** The idea queue stopped and why (architecture 5.20). */
  z.strictObject({
    type: z.literal('queue_held'),
    eventId,
    held: IdeaQueueHeldPayloadSchema,
  }),
  /** A play of the scenario changed state. */
  z.strictObject({
    type: z.literal('play_state'),
    eventId,
    playId: z.string().min(1),
    state: z.string().min(1),
  }),
  /** What waits for an Executor now: the state of the moment, sent again when it changes. */
  z.strictObject({
    type: z.literal('waits'),
    eventId,
    waits: z.array(ChatWaitSchema),
  }),
  /** Whether something is still going on that the Producer does not have to answer. */
  z.strictObject({
    type: z.literal('busy'),
    eventId,
    busy: z.boolean(),
  }),
  /** A `!` command began (N43, N187). The payload is the one of `chat.shell_command.started`. [proposta] */
  z.strictObject({
    type: z.literal('shell_started'),
    eventId,
    command: ShellCommandStartedPayloadSchema,
  }),
  /**
   * A `!` command ended. `result` is the payload of `chat.shell_command.finished` (no output in
   * the event); `snippet` is the output the snippet kept (`terminal.snippet.max_lines` lines, as
   * the `terminal_snippet` attachment holds them; `result.totalLines - result.shownLines` lines were
   * left out, from the start or the end as `result.keep` says). `snippet` is empty when there was
   * no output or the attachment is gone. [proposta]
   */
  z.strictObject({
    type: z.literal('shell_finished'),
    eventId,
    result: ShellCommandFinishedPayloadSchema,
    snippet: z.string(),
  }),
  /**
   * The answer to a `command` of the client (Phase 7, P3): what the command did, or that it waits
   * for a confirmation. `eventId` is `null`: it answers one client, no event of the log produced
   * it. A command that failed answers an `error`.
   */
  z.strictObject({
    type: z.literal('command_result'),
    eventId: z.null(),
    result: SlashCommandResultSchema,
  }),
  /**
   * The daemon took a `message` of the client that carried a `clientId` (N460): the text went to
   * the Director (or the `!` line started) and the `clientId` is echoed so the client knows which
   * message it was. Never sent for a message without `clientId`. `eventId` is `null`: it answers
   * one client, no event of the log produced it. A message that failed answers an `error` (with
   * `details.clientId`). Additive. [proposta]
   */
  z.strictObject({
    type: z.literal('message_accepted'),
    eventId: z.null(),
    clientId: z.string().min(1).max(CHAT_CLIENT_ID_MAX),
  }),
  /**
   * A message of the client the daemon refused, or a failure of the socket. `eventId` is `null`
   * because no event of the log produced it.
   */
  z.strictObject({
    type: z.literal('error'),
    eventId: z.null(),
    error: ApiErrorBodySchema,
  }),
]);
export type ChatServerMessage = z.infer<typeof ChatServerMessageSchema>;

/**
 * `details.source` of an `error` frame that refuses a `!` line (P26, N205). The frame then also
 * carries `details.command` (the command, cut at {@link CHAT_ERROR_COMMAND_MAX} characters) and,
 * when the line had one, `details.clientId`. The `code` is the code of the refusal. Additive:
 * the other `error` frames carry none of these. [proposta]
 */
export const CHAT_ERROR_SOURCE_SHELL = 'shell';
export const CHAT_ERROR_COMMAND_MAX = 200;

/** Where a refused `!` line is told apart in an `error` frame: its command and its id. */
export interface ShellRefusalOrigin {
  readonly command: string;
  readonly clientId: string | undefined;
}

/** The origin of an `error` frame of a `!` line; `undefined` for any other error. */
export function shellRefusalOf(
  details: Readonly<Record<string, unknown>> | undefined,
): ShellRefusalOrigin | undefined {
  if (details?.source !== CHAT_ERROR_SOURCE_SHELL) return undefined;
  const { command, clientId } = details;
  return {
    command: typeof command === 'string' ? command : '',
    clientId: typeof clientId === 'string' ? clientId : undefined,
  };
}

/** The `type`s a message may have, per direction. */
export const CHAT_CLIENT_MESSAGE_TYPES = ChatClientMessageSchema.options.map(
  (option) => option.shape.type.value,
);
export const CHAT_SERVER_MESSAGE_TYPES = ChatServerMessageSchema.options.map(
  (option) => option.shape.type.value,
);

/**
 * A ticket for the socket. The browser cannot set `Authorization` on a WebSocket, and the token
 * must never travel in a URL, so the client trades the token for a ticket that works once, for
 * one scenario, for {@link CHAT_TICKET_TTL_MS}.
 */
export const ChatTicketRequestSchema = z.strictObject({ scenarioId: ScenarioIdSchema });
export const ChatTicketSchema = z.strictObject({
  ticket: z.string().min(16).max(256),
  /** Milliseconds the ticket is good for, from the answer. */
  expiresInMs: z.int().min(1),
});
export type ChatTicket = z.infer<typeof ChatTicketSchema>;

export const createChatTicket = defineRoute({
  id: 'createChatTicket',
  scope: 'use',
  method: 'POST',
  path: '/v1/chat-tickets',
  summary: 'One-use ticket to open the chat socket of a scenario (valid for 30 s)',
  body: ChatTicketRequestSchema,
  response: ChatTicketSchema,
  errors: ['not_found', 'recovering'],
});

export const openChatSocket = defineRoute({
  id: 'openChatSocket',
  scope: 'use',
  method: 'GET',
  path: '/v1/scenarios/:id/chat',
  kind: 'websocket',
  summary: 'WebSocket of the chat with the Director; authenticated by a ticket, not by the token',
  params: z.strictObject({ id: ScenarioIdSchema }),
  query: z.strictObject({ [CHAT_TICKET_PARAM]: ChatTicketSchema.shape.ticket }),
  response: ChatServerMessageSchema,
  clientMessage: ChatClientMessageSchema,
  errors: ['not_found'],
});

export const CHAT_ROUTES = defineRoutes(createChatTicket, openChatSocket);
