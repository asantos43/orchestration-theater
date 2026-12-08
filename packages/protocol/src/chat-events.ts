// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the events the chat WebSocket needs so that each message of the daemon has an event
 * of its own (Phase 6, P7 of docs/17). Registered in `DAEMON_EVENT_DEFINITIONS` (events.ts) at
 * `schemaVersion` 1. [proposta] Every payload is a strict object. The scenario and the play are in
 * the envelope (`scenarioId`, `playId`), as for the other events of a scenario.
 */

/** Who put a prompt in the single queue (`PromptOrigin` of the core). */
export const PROMPT_QUEUE_SOURCES = ['producer', 'director', 'daemon', 'schedule'] as const;

/**
 * `prompt.queued`: a prompt entered the single prompt queue of the Director (architecture 5.4,
 * 5.21). The text is not in the payload (the store of the queue keeps it): the log says that and
 * when a message was queued, with which priority and by whom.
 */
export const PromptQueuedPayloadSchema = z.strictObject({
  promptId: z.string().min(1),
  source: z.enum(PROMPT_QUEUE_SOURCES),
  priority: z.int(),
});

/** Status of a tool call as the Director's session reported it last (ACP `ToolCallStatus`). */
export const CHAT_TOOL_CALL_STATUSES = ['pending', 'in_progress', 'completed', 'failed'] as const;

/**
 * A tool the Director called in a turn (N183): its name as the client reported it (the title of
 * the ACP `tool_call`) and the last status it saw, or `null` when it saw none. [proposta]
 */
export const ChatToolCallSchema = z.strictObject({
  name: z.string().min(1),
  status: z.enum(CHAT_TOOL_CALL_STATUSES).nullable(),
});
export type ChatToolCall = z.infer<typeof ChatToolCallSchema>;

/**
 * `chat.director_reply`: the Director ended a turn and what it said is a reply for the chat.
 * `replyId` is the `seq` of the reply of the scenario (1, 2, 3...); `to` is who put the prompt
 * the reply answers in the queue. The reply goes whole, so the WebSocket message has
 * `final: true`.
 *
 * [proposta] (N183) `generated: true` marks a reply the daemon wrote because the turn of the Director
 * ended without text (`chat.silent_turn: notice`); `text` is then a short English line, and `tools`
 * and `playId` (the play the turn opened, when one was) are what a client needs to show it in its
 * own language. All three are absent from a reply of the Director itself, so the events written
 * before N183 stay valid.
 */
/** Whether the cost of a turn was spent (a profile of API) or is what the same tokens would cost by API. */
export const CHAT_TURN_COST_KINDS = ['real', 'api_equivalent'] as const;

/**
 * What the footer of a turn of the Director shows in the chat (#570, `ui.chat.turn_footer`): how
 * long it took and, when the usage of the turn was known, its tokens and cost. Every field is
 * optional: each part of the footer shows only when its figure is there. The time of the turn is
 * the `timestamp` of the event. [proposta]
 */
export const ChatTurnFiguresSchema = z.strictObject({
  durationMs: z.int().min(0).optional(),
  inputTokens: z.int().min(0).optional(),
  outputTokens: z.int().min(0).optional(),
  costUsd: z.number().min(0).optional(),
  /** With `costUsd`; absent when the turn had calls whose cost nobody could work out. */
  costKind: z.enum(CHAT_TURN_COST_KINDS).optional(),
});
export type ChatTurnFigures = z.infer<typeof ChatTurnFiguresSchema>;

export const ChatDirectorReplyPayloadSchema = z.strictObject({
  replyId: z.int().min(1),
  to: z.enum(PROMPT_QUEUE_SOURCES),
  text: z.string(),
  generated: z.literal(true).optional(),
  tools: z.array(ChatToolCallSchema).optional(),
  playId: z.string().min(1).optional(),
  /** The figures of the turn (#570): absent from the replies written before it. [proposta] */
  turn: ChatTurnFiguresSchema.optional(),
});

/** What `chat.silent_turn` was when the turn ended (the modes of the key, see the daemon config). */
export const CHAT_SILENT_TURN_MODES = ['notice', 'none'] as const;

/**
 * `chat.director_silent` (N183, [proposta]): a turn of the Director ended without any text. `tools`
 * are the tools it called, in the order they started; `playId` is the play it opened, if one was
 * created during the turn, else `null`; `mode` is `chat.silent_turn`: with `notice` the chat got a
 * generated `chat.director_reply`, with `none` it got nothing. The scenario is in the envelope.
 * Written for a turn that ended without error only: a failed turn keeps its `[error]` reply.
 */
export const ChatDirectorSilentPayloadSchema = z.strictObject({
  tools: z.array(ChatToolCallSchema),
  playId: z.string().min(1).nullable(),
  mode: z.enum(CHAT_SILENT_TURN_MODES),
});

/**
 * `chat.ask`: a decision the Producer has to answer was created (a question of the Director, the
 * menu of a play, an effect the start-up could not settle, a group of ideas). The play is in the
 * envelope. `input` is what the decision carries (`DecisionRecord.input`).
 */
export const ChatAskPayloadSchema = z.strictObject({
  decisionId: z.string().min(1),
  kind: z.string().min(1),
  input: z.record(z.string(), z.json()),
});

/** How a decision the chat asked the Producer about ended (`DecisionState` without `pending`). */
export const CHAT_ASK_CLOSED_STATES = ['decided', 'cancelled'] as const;

/**
 * `chat.ask_closed`: a decision announced by `chat.ask` is not pending any more, because somebody
 * answered it (the socket of another client, the REST route, the Director...) or it was cancelled
 * (N179, item 2). The chat takes the question back from the clients that still show it. [proposta]
 * The answer is not in the payload: it stays in the decision record. The play is in the envelope.
 */
export const ChatAskClosedPayloadSchema = z.strictObject({
  decisionId: z.string().min(1),
  kind: z.string().min(1),
  state: z.enum(CHAT_ASK_CLOSED_STATES),
});

/**
 * `chat.message_deduplicated` (N461, item 2, [proposta]): the daemon dropped a message of the chat
 * because its `clientId` had already been taken (or was being taken) for the scenario: the client
 * sent it again after a timeout, usually on a new socket. The first one is the only one that went
 * in; the repeat got `message_accepted` again. The scenario is in the envelope. Never the text of
 * the message. The daemon writes at most one per scenario and `clientId`.
 */
export const ChatMessageDeduplicatedPayloadSchema = z.strictObject({
  clientId: z.string().min(1),
});

/**
 * Why the daemon closed a chat WebSocket (or the client went away). `feed_failed` is the feed of
 * events that broke while the socket was open ([proposta], P7): the socket ends with 1011 and the
 * client reconnects with `resume`, so nothing is lost.
 */
export const CHAT_CLOSE_REASONS = [
  'daemon_stop',
  'token_rotated',
  'session_ended',
  'no_pong',
  'client_closed',
  'protocol_error',
  'feed_failed',
] as const;

/**
 * `api.chat_closed`: a chat socket ended. `reason` says why; `code` is the WebSocket close code
 * the daemon sent or got. The ticket and the token never appear. The scenario is in the envelope.
 */
export const ApiChatClosedPayloadSchema = z.strictObject({
  reason: z.enum(CHAT_CLOSE_REASONS),
  code: z.int().min(1000).max(4999).nullable(),
});

/**
 * Why a chat socket did not send the message of an event: `unfit` when the event does not fit
 * its chat message (a payload that does not parse), `prepare_failed` when building or sending
 * the message threw. [proposta]
 */
export const CHAT_DROP_REASONS = ['unfit', 'prepare_failed'] as const;

/**
 * `api.chat_message_dropped`: a chat socket skipped the message of an event, so the situation is
 * not only in the log. `eventId` and `eventType` name the event when it is known; the error text
 * stays in the log. The scenario is in the envelope. [proposta]
 */
export const ApiChatMessageDroppedPayloadSchema = z.strictObject({
  reason: z.enum(CHAT_DROP_REASONS),
  eventId: z.int().min(1).nullable(),
  eventType: z.string().min(1).nullable(),
});
