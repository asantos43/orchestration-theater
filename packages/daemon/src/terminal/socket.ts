// SPDX-License-Identifier: MPL-2.0
import { NotFound, isOTheaterError, type JsonValue, type Store } from '@otheater/core';
import {
  TerminalClientMessageSchema,
  apiError,
  apiErrorCodeOf,
  invalidInputDetails,
  type ApiErrorCode,
  type TerminalClientMessage,
  type TerminalServerMessage,
} from '@otheater/protocol';
import type { WSContext } from 'hono/ws';
import type { WebSocket } from 'ws';
import { ChatTickets } from '../api/chat-tickets.js';
import { redactDetails, redactPaths } from '../api/error-paths.js';
import { ApiFailure, type ApiSocketEvents } from '../api/handlers.js';
import { jsonDepthExceeds } from '../api/json-depth.js';
import type { ApiServer } from '../api/server.js';
import type { Logger } from '../logger.js';
import type { SituationSink } from '../situations.js';
import type { TerminalService } from './service.js';

/**
 * The terminal WebSocket of the API (architecture section 10; plan of Phase 12, P13a). [proposta]
 * It is a window on the sessions of one scenario, not their owner: the sessions live in the
 * {@link TerminalService}, so a socket that drops and comes back finds them with their recent
 * output (`attach` replays the buffer), and closing a socket never ends a shell.
 *
 * The authentication is the chat's: a one-use ticket (`POST /v1/terminal-tickets`) asked for with
 * the token or the web cookie, tied to the web session that asked for it, checked against the
 * rotation of the token and against `Origin` by the server before the route runs. The limits
 * (`api.chat.ticket_ttl`, `max_tickets`, `max_sockets`, `max_queued_messages`, `heartbeat`) are the
 * chat's: the terminal is another socket of the same kind, not a new set of keys.
 */

type Details = Readonly<Record<string, JsonValue>>;

export interface TerminalRoutesOptions {
  readonly api: ApiServer;
  readonly store: Pick<Store, 'scenarios'>;
  readonly terminals: TerminalService;
  readonly situations: SituationSink;
  readonly logger: Logger;
  readonly now: () => number;
  /** `api.chat.ticket_ttl`. */
  readonly ticketTtlMs: number;
  /** `api.chat.max_tickets`. */
  readonly maxTickets: number;
  /** `api.chat.max_sockets`: counts the terminal sockets with the chat's (`ApiServer.openSockets`). */
  readonly maxSockets: number;
  /** `api.chat.max_queued_messages`. */
  readonly maxQueuedMessages: number;
  /** `api.chat.heartbeat`. */
  readonly heartbeatMs: number;
  /**
   * A client that has this many bytes waiting in the socket is too slow and is closed (the session
   * goes on). [proposta] The caller derives it from `terminal.session.buffer_size`.
   */
  readonly slowClientBytes: number;
}

const CLOSE = {
  stop: { code: 1001, reason: 'The daemon is stopping' },
  rotated: { code: 1008, reason: 'The API token was rotated' },
  session: { code: 1008, reason: 'The web session ended' },
  overflow: { code: 1008, reason: 'Too many messages are waiting to be handled' },
  slow: { code: 1013, reason: 'The client is too slow to follow the terminal' },
} as const;

/** Close codes that say the client broke the protocol (RFC 6455): protocol, data, size. */
const PROTOCOL_CLOSE_CODES = new Set([1002, 1003, 1007, 1008, 1009]);

type CloseReason =
  | 'daemon_stop'
  | 'token_rotated'
  | 'session_ended'
  | 'no_pong'
  | 'client_closed'
  | 'protocol_error'
  | 'slow_client';

/** Registers `createTerminalTicket` and `openTerminalSocket`. Returns the tickets, for the tests. */
export function registerTerminalRoutes(options: TerminalRoutesOptions): ChatTickets {
  const { api, store } = options;
  const tickets = new ChatTickets({
    ttlMs: options.ticketTtlMs,
    now: options.now,
    maxTickets: options.maxTickets,
    epoch: () => api.tokenEpoch,
  });
  api.onTokenRotated(() => {
    tickets.clear();
  });
  api.handlers.register('createTerminalTicket', async ({ body, tokenEpoch, sessionSignal }) => {
    if ((await store.scenarios.get(body.scenarioId)) === undefined) {
      throw new NotFound(`There is no scenario "${body.scenarioId}"`);
    }
    return tickets.issue(body.scenarioId, tokenEpoch, sessionSignal);
  });
  api.handlers.register(
    'openTerminalSocket',
    async ({ params, query, request, upgrade }) => {
      if (upgrade === undefined || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        throw new ApiFailure('invalid_input', 'This route opens a WebSocket');
      }
      if (api.openSockets.size >= options.maxSockets) {
        throw new ApiFailure('unavailable', 'Too many sockets are open', {
          details: { maxSockets: options.maxSockets },
          headers: { 'retry-after': '1' },
        });
      }
      const taken = tickets.take(query.ticket, params.id);
      if (taken === undefined) return api.rejectTicket(request);
      const epoch = api.tokenEpoch;
      if ((await store.scenarios.get(params.id)) === undefined) {
        throw new NotFound(`There is no scenario "${params.id}"`);
      }
      if (api.tokenEpoch !== epoch || taken.session?.aborted === true) {
        return api.rejectTicket(request);
      }
      return upgrade(new TerminalSocket(options, params.id, epoch, taken.session).events());
    },
    { command: false },
  );
  return tickets;
}

/** One open terminal socket. */
class TerminalSocket {
  readonly #options: TerminalRoutesOptions;
  readonly #scenarioId: string;
  readonly #epoch: number;
  readonly #session: AbortSignal | undefined;
  /** The sessions this socket hears: terminal id to the function that stops hearing it. */
  readonly #attached = new Map<string, () => void>();
  #ws: WSContext<WebSocket> | undefined;
  #raw: WebSocket | undefined;
  #timers: NodeJS.Timeout[] = [];
  #unsubscribe: (() => void) | undefined;
  #onStop: (() => void) | undefined;
  #onSession: (() => void) | undefined;
  #inbox: Promise<void> = Promise.resolve();
  #queued = 0;
  #closed = false;
  #reason: CloseReason | undefined;
  #ponged = true;

  constructor(
    options: TerminalRoutesOptions,
    scenarioId: string,
    epoch: number,
    session?: AbortSignal,
  ) {
    this.#options = options;
    this.#scenarioId = scenarioId;
    this.#epoch = epoch;
    this.#session = session;
  }

  events(): ApiSocketEvents {
    return {
      onOpen: (_event, ws) => {
        this.#open(ws);
      },
      onMessage: (event) => {
        const data: unknown = event.data;
        if (this.#queued >= this.#options.maxQueuedMessages) {
          if (!this.#closed && this.#reason === undefined) {
            this.#reason = 'protocol_error';
            this.#options.api.recordMessageRejected();
            this.#end(CLOSE.overflow);
          }
          return;
        }
        this.#queued += 1;
        const done = (): void => {
          this.#queued -= 1;
        };
        this.#inbox = this.#inbox.then(() => this.#receive(data)).then(done, done);
      },
      onClose: (event) => {
        this.#closedBy(event.code);
      },
      onError: (event) => {
        this.#options.logger.warn(
          { err: (event as { error?: unknown }).error, scenarioId: this.#scenarioId },
          'a terminal socket failed',
        );
      },
    };
  }

  // ---- life of the socket ----

  #open(ws: WSContext<WebSocket>): void {
    const { api, heartbeatMs } = this.#options;
    this.#ws = ws;
    this.#raw = ws.raw;
    this.#raw?.on('pong', () => {
      this.#ponged = true;
    });
    const beat = setInterval(() => {
      if (!this.#ponged) {
        this.#reason = 'no_pong';
        this.#raw?.terminate();
        return;
      }
      this.#ponged = false;
      try {
        this.#raw?.ping();
      } catch (error) {
        this.#options.logger.warn({ err: error }, 'a terminal ping failed');
      }
    }, heartbeatMs);
    beat.unref();
    this.#timers.push(beat);
    this.#unsubscribe = api.onTokenRotated(() => {
      this.#reason = 'token_rotated';
      this.#end(CLOSE.rotated);
    });
    if (api.tokenEpoch !== this.#epoch) {
      this.#reason = 'token_rotated';
      this.#end(CLOSE.rotated);
    }
    const session = this.#session;
    if (session !== undefined) {
      const ended = (): void => {
        if (session.reason === 'rotated') return;
        this.#reason = 'session_ended';
        this.#end(CLOSE.session);
      };
      if (session.aborted) ended();
      else {
        session.addEventListener('abort', ended, { once: true });
        this.#onSession = () => {
          session.removeEventListener('abort', ended);
        };
      }
    }
    const stop = (): void => {
      this.#reason = 'daemon_stop';
      this.#end(CLOSE.stop);
    };
    if (api.stopSignal.aborted) stop();
    else {
      api.stopSignal.addEventListener('abort', stop, { once: true });
      this.#onStop = () => {
        api.stopSignal.removeEventListener('abort', stop);
      };
    }
    this.#sendSessions();
  }

  #end(close: { readonly code: number; readonly reason: string }): void {
    try {
      this.#ws?.close(close.code, close.reason);
    } catch (error) {
      this.#options.logger.warn({ err: error }, 'a terminal socket could not be closed');
    }
  }

  #closedBy(code: number): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers = [];
    for (const stop of this.#attached.values()) stop();
    this.#attached.clear();
    this.#unsubscribe?.();
    this.#onStop?.();
    this.#onSession?.();
    const reason: CloseReason =
      this.#reason ?? (PROTOCOL_CLOSE_CODES.has(code) ? 'protocol_error' : 'client_closed');
    if (code === 1009) this.#options.api.recordMessageRejected();
    // The sessions go on: only the window closed.
    this.#options.situations.record(
      'terminal.socket_closed',
      { scenarioId: this.#scenarioId, reason, code: code >= 1000 && code <= 4999 ? code : null },
      { scenarioId: this.#scenarioId },
    );
  }

  // ---- what the client says ----

  async #receive(data: unknown): Promise<void> {
    if (this.#closed) return;
    const message = this.#parse(data);
    if (message === undefined) return;
    try {
      await this.#handle(message);
    } catch (error) {
      this.#fail(error, 'terminalId' in message ? message.terminalId : undefined);
    }
  }

  #parse(data: unknown): TerminalClientMessage | undefined {
    if (typeof data !== 'string') {
      this.#refuse('invalid_input', 'The terminal takes text frames only');
      return undefined;
    }
    const maxDepth = this.#options.api.maxJsonDepth;
    if (jsonDepthExceeds(data, maxDepth)) {
      this.#refuse('invalid_input', 'The message is nested too deep', {
        details: { reason: 'json_too_deep', maxDepth },
      });
      return undefined;
    }
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      this.#refuse('invalid_input', 'The message is not JSON');
      return undefined;
    }
    const parsed = TerminalClientMessageSchema.safeParse(json);
    if (!parsed.success) {
      this.#refuse('invalid_input', 'The message does not fit the terminal contract', {
        details: invalidInputDetails(parsed.error),
      });
      return undefined;
    }
    return parsed.data;
  }

  async #handle(message: TerminalClientMessage): Promise<void> {
    const { terminals } = this.#options;
    const scenarioId = this.#scenarioId;
    switch (message.type) {
      case 'list':
        this.#sendSessions();
        return;
      case 'open': {
        const size =
          message.cols !== undefined && message.rows !== undefined
            ? { cols: message.cols, rows: message.rows }
            : undefined;
        const terminal = await terminals.open({
          scenarioId,
          origin: 'producer',
          label: 'shell',
          size,
        });
        this.#send({
          type: 'opened',
          terminal,
          ...(message.clientId === undefined ? {} : { clientId: message.clientId }),
        });
        this.#attach(terminal.id);
        return;
      }
      case 'attach':
        this.#attach(message.terminalId);
        return;
      case 'detach':
        this.#attached.get(message.terminalId)?.();
        this.#attached.delete(message.terminalId);
        return;
      case 'input':
        await terminals.write(scenarioId, message.terminalId, message.data);
        return;
      case 'resize': {
        const result = await terminals.resize(scenarioId, message.terminalId, {
          cols: message.cols,
          rows: message.rows,
        });
        this.#send({ type: 'resized', terminalId: message.terminalId, ...result });
        return;
      }
      case 'close': {
        const attached = this.#attached.has(message.terminalId);
        const info = await terminals.close(scenarioId, message.terminalId);
        // An attached socket hears the end of the session itself; any other is told here.
        if (!attached) {
          this.#send({
            type: 'exit',
            terminalId: info.id,
            exitCode: info.exitCode,
            signal: info.signal,
          });
        }
        return;
      }
    }
  }

  /**
   * Starts to hear a session: `attached`, the recent output, then the live output. The read of the
   * buffer and the subscription happen in one step with no `await` between, so nothing is lost and
   * nothing is repeated.
   */
  #attach(terminalId: string): void {
    const { terminals } = this.#options;
    const scenarioId = this.#scenarioId;
    this.#attached.get(terminalId)?.();
    this.#attached.delete(terminalId);
    const terminal = terminals.get(scenarioId, terminalId);
    const read = terminals.read(scenarioId, terminalId);
    this.#send({ type: 'attached', terminal });
    if (read.text.length > 0) {
      this.#send({ type: 'output', terminalId, offset: read.startOffset, data: read.text });
    }
    if (terminal.state === 'exited') {
      this.#send({
        type: 'exit',
        terminalId,
        exitCode: terminal.exitCode,
        signal: terminal.signal,
      });
      return;
    }
    const stop = terminals.subscribe(scenarioId, terminalId, (event) => {
      if (event.kind === 'output') {
        this.#send({ type: 'output', terminalId, offset: event.offset, data: event.data });
        this.#checkSlow();
      } else if (event.kind === 'exit') {
        this.#send({
          type: 'exit',
          terminalId,
          exitCode: event.info.exitCode,
          signal: event.info.signal,
        });
        this.#attached.get(terminalId)?.();
        this.#attached.delete(terminalId);
      }
    });
    this.#attached.set(terminalId, stop);
  }

  /** A client that does not read is closed, not waited for: the daemon's memory is not its buffer. */
  #checkSlow(): void {
    if (this.#closed || this.#reason !== undefined) return;
    const buffered = this.#raw?.bufferedAmount ?? 0;
    if (buffered <= this.#options.slowClientBytes) return;
    this.#reason = 'slow_client';
    this.#options.terminals.recordSlowClient(this.#scenarioId);
    this.#end(CLOSE.slow);
  }

  #fail(error: unknown, terminalId?: string): void {
    const code = apiErrorCodeOf(error);
    if (code === 'internal') {
      this.#options.logger.error(
        { err: error, scenarioId: this.#scenarioId },
        'a terminal message failed',
      );
    }
    this.#sendError(
      code,
      code !== 'internal' && isOTheaterError(error)
        ? error.message
        : 'The daemon failed this message',
      undefined,
      terminalId,
    );
  }

  #refuse(code: ApiErrorCode, message: string, extra: { readonly details?: Details } = {}): void {
    this.#options.api.recordMessageRejected();
    this.#sendError(code, message, extra.details);
  }

  #sendError(code: ApiErrorCode, message: string, details?: Details, terminalId?: string): void {
    this.#send({
      type: 'error',
      error: apiError(code, redactPaths(message), redactDetails(details)).error,
      ...(terminalId === undefined ? {} : { terminalId }),
    });
  }

  #sendSessions(): void {
    this.#send({ type: 'sessions', sessions: this.#options.terminals.list(this.#scenarioId) });
  }

  #send(message: TerminalServerMessage): void {
    const ws = this.#ws;
    if (this.#closed || ws?.readyState !== 1) return;
    ws.send(JSON.stringify(message));
  }
}
