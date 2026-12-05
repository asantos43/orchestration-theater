// SPDX-License-Identifier: MPL-2.0
import { NotFound, isOTheaterError, type JsonValue, type Store } from '@otheater/core';
import {
  BrowserClientMessageSchema,
  apiError,
  apiErrorCodeOf,
  invalidInputDetails,
  type ApiErrorCode,
  type BrowserClientMessage,
  type BrowserServerMessage,
} from '@otheater/protocol';
import type { WSContext } from 'hono/ws';
import type { WebSocket } from 'ws';
import { ChatTickets } from '../api/chat-tickets.js';
import { redactDetails, redactPaths } from '../api/error-paths.js';
import { ApiFailure, type ApiSocketEvents } from '../api/handlers.js';
import { jsonDepthExceeds } from '../api/json-depth.js';
import type { ApiServer } from '../api/server.js';
import type { BrowserConfig } from '../config.js';
import type { Logger } from '../logger.js';
import type { SituationSink } from '../situations.js';
import type { BrowserScreenService, ScreenFrameShare, ScreenViewer } from './screen.js';

/**
 * The browser WebSocket of the API (architecture 5.19; plan of Phase 12, P16). [proposta] It is a
 * window on the page of one scenario, as the terminal's is on its shells: the screencast, the page
 * and the control live in the {@link BrowserScreenService}, so a socket that drops and comes back
 * finds the page where it was, and closing a socket gives the control back but never closes the page.
 *
 * The authentication is the chat's, and so are its limits (`api.chat.*`): a one-use ticket
 * (`POST /v1/browser-tickets`) tied to the web session that asked for it, checked against the
 * rotation of the token and against `Origin` by the server before the route runs.
 */

type Details = Readonly<Record<string, JsonValue>>;

export interface BrowserScreenRoutesOptions {
  readonly api: ApiServer;
  readonly store: Pick<Store, 'scenarios'>;
  readonly screen: BrowserScreenService;
  readonly situations: SituationSink;
  readonly logger: Logger;
  readonly now: () => number;
  /** `api.chat.ticket_ttl`. */
  readonly ticketTtlMs: number;
  /** `api.chat.max_tickets`. */
  readonly maxTickets: number;
  /** `api.chat.max_sockets`: counts the browser sockets with the chat's (`ApiServer.openSockets`). */
  readonly maxSockets: number;
  /** `api.chat.max_queued_messages`. */
  readonly maxQueuedMessages: number;
  /** `api.chat.heartbeat`. */
  readonly heartbeatMs: number;
}

const CLOSE = {
  stop: { code: 1001, reason: 'The daemon is stopping' },
  rotated: { code: 1008, reason: 'The API token was rotated' },
  session: { code: 1008, reason: 'The web session ended' },
  overflow: { code: 1008, reason: 'Too many messages are waiting to be handled' },
  slow: { code: 1013, reason: 'The client is too slow to follow the browser screen' },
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

/** Registers `createBrowserTicket` and `openBrowserSocket`. Returns the tickets, for the tests. */
export function registerBrowserScreenRoutes(options: BrowserScreenRoutesOptions): ChatTickets {
  const { api, store, screen } = options;
  const tickets = new ChatTickets({
    ttlMs: options.ticketTtlMs,
    now: options.now,
    maxTickets: options.maxTickets,
    epoch: () => api.tokenEpoch,
  });
  api.onTokenRotated(() => {
    tickets.clear();
  });
  api.handlers.register('createBrowserTicket', async ({ body, tokenEpoch, sessionSignal }) => {
    if ((await store.scenarios.get(body.scenarioId)) === undefined) {
      throw new NotFound(`There is no scenario "${body.scenarioId}"`);
    }
    return tickets.issue(body.scenarioId, tokenEpoch, sessionSignal);
  });
  api.handlers.register(
    'openBrowserSocket',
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
      // `off` and a full scenario are refused here, with the core's errors, before the upgrade.
      const settings = await screen.admit(params.id);
      if (api.tokenEpoch !== epoch || taken.session?.aborted === true) {
        return api.rejectTicket(request);
      }
      return upgrade(
        new BrowserSocket(options, params.id, epoch, settings, taken.session).events(),
      );
    },
    { command: false },
  );
  return tickets;
}

/** One open browser socket. */
class BrowserSocket implements ScreenViewer {
  watching = false;
  readonly #options: BrowserScreenRoutesOptions;
  readonly #scenarioId: string;
  readonly #epoch: number;
  readonly #settings: BrowserConfig;
  readonly #session: AbortSignal | undefined;
  #ws: WSContext<WebSocket> | undefined;
  #raw: WebSocket | undefined;
  #timers: NodeJS.Timeout[] = [];
  #unsubscribe: (() => void) | undefined;
  #onStop: (() => void) | undefined;
  #onSession: (() => void) | undefined;
  #inbox: Promise<void> = Promise.resolve();
  #queued = 0;
  #closed = false;
  #joined = false;
  #reason: CloseReason | undefined;
  #ponged = true;
  #seq = 0;

  constructor(
    options: BrowserScreenRoutesOptions,
    scenarioId: string,
    epoch: number,
    settings: BrowserConfig,
    session?: AbortSignal,
  ) {
    this.#options = options;
    this.#scenarioId = scenarioId;
    this.#epoch = epoch;
    this.#settings = settings;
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
          'a browser socket failed',
        );
      },
    };
  }

  // ---- what the service asks of the socket ----

  send(message: BrowserServerMessage): void {
    const ws = this.#ws;
    if (this.#closed || ws?.readyState !== 1) return;
    ws.send(JSON.stringify(message));
  }

  /**
   * A frame: not sent while the socket still holds more than `browser.screen.busy_bytes` (the frame
   * is dropped, which is what keeps one slow tab from slowing the others), and the socket is closed
   * above `browser.screen.slow_bytes`.
   */
  offer(frame: ScreenFrameShare): 'sent' | 'busy' {
    if (this.#closed || this.#reason !== undefined) return 'busy';
    const buffered = this.#raw?.bufferedAmount ?? 0;
    const { screen } = this.#settings;
    if (screen.slow_bytes > 0 && buffered > screen.slow_bytes) {
      this.#reason = 'slow_client';
      this.#options.situations.record(
        'browser.screen.degraded',
        { scenarioId: this.#scenarioId, reason: 'slow_client' },
        { scenarioId: this.#scenarioId },
      );
      this.#end(CLOSE.slow);
      return 'busy';
    }
    if (buffered > screen.busy_bytes) return 'busy';
    this.send({
      type: 'frame',
      seq: this.#seq,
      width: frame.width,
      height: frame.height,
      mimeType: 'image/jpeg',
      data: frame.base64,
    });
    this.#seq += 1;
    return 'sent';
  }

  // ---- life of the socket ----

  #open(ws: WSContext<WebSocket>): void {
    const { api, heartbeatMs, screen } = this.#options;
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
        this.#options.logger.warn({ err: error }, 'a browser ping failed');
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
    if (this.#closed || this.#reason !== undefined) return;
    screen.join(this.#scenarioId, this, this.#settings);
    this.#joined = true;
    this.#inbox = this.#inbox.then(() => this.#sendState());
  }

  #end(close: { readonly code: number; readonly reason: string }): void {
    try {
      this.#ws?.close(close.code, close.reason);
    } catch (error) {
      this.#options.logger.warn({ err: error }, 'a browser socket could not be closed');
    }
  }

  #closedBy(code: number): void {
    if (this.#closed) return;
    this.#closed = true;
    this.watching = false;
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers = [];
    this.#unsubscribe?.();
    this.#onStop?.();
    this.#onSession?.();
    const reason: CloseReason =
      this.#reason ?? (PROTOCOL_CLOSE_CODES.has(code) ? 'protocol_error' : 'client_closed');
    if (code === 1009) this.#options.api.recordMessageRejected();
    // The page goes on: only the window closed. The control, if this socket held it, goes back.
    if (this.#joined) {
      void this.#options.screen.leave(this.#scenarioId, this).catch((error: unknown) => {
        this.#options.logger.warn({ err: error }, 'a browser socket could not leave the screen');
      });
    }
    this.#options.situations.record(
      'browser.screen.socket_closed',
      { scenarioId: this.#scenarioId, reason, code: code >= 1000 && code <= 4999 ? code : null },
      { scenarioId: this.#scenarioId },
    );
  }

  // ---- what the client says ----

  async #sendState(): Promise<void> {
    if (this.#closed) return;
    try {
      const state = await this.#options.screen.snapshot(this.#scenarioId);
      this.send({
        type: 'state',
        scenarioId: this.#scenarioId,
        mode: state.mode,
        control: state.control,
        page: state.page,
        available: true,
      });
    } catch (error) {
      this.#fail(error);
    }
  }

  async #receive(data: unknown): Promise<void> {
    if (this.#closed) return;
    const message = this.#parse(data);
    if (message === undefined) return;
    try {
      await this.#handle(message);
    } catch (error) {
      this.#fail(error, message.type);
    }
  }

  #parse(data: unknown): BrowserClientMessage | undefined {
    if (typeof data !== 'string') {
      this.#refuse('invalid_input', 'The browser screen takes text frames only');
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
    const parsed = BrowserClientMessageSchema.safeParse(json);
    if (!parsed.success) {
      this.#refuse('invalid_input', 'The message does not fit the browser screen contract', {
        details: invalidInputDetails(parsed.error),
      });
      return undefined;
    }
    return parsed.data;
  }

  async #handle(message: BrowserClientMessage): Promise<void> {
    const { screen } = this.#options;
    const scenarioId = this.#scenarioId;
    switch (message.type) {
      case 'watch':
        await screen.watch(scenarioId, this);
        return;
      case 'unwatch':
        await screen.unwatch(scenarioId, this);
        this.send({ type: 'stopped', reason: 'unwatched' });
        return;
      case 'take':
        await screen.take(scenarioId, this);
        return;
      case 'release':
        screen.release(scenarioId, this);
        return;
      case 'mouse':
        await screen.input(scenarioId, this, 'mouse', {
          kind: 'mouse',
          action: message.action,
          x: message.x,
          y: message.y,
          ...(message.button === undefined ? {} : { button: message.button }),
          ...(message.clickCount === undefined ? {} : { clickCount: message.clickCount }),
          ...(message.deltaX === undefined ? {} : { deltaX: message.deltaX }),
          ...(message.deltaY === undefined ? {} : { deltaY: message.deltaY }),
        });
        return;
      case 'key':
        await screen.input(scenarioId, this, 'key', {
          kind: 'key',
          action: message.action,
          key: message.key,
        });
        return;
      case 'text':
        await screen.input(scenarioId, this, 'text', { kind: 'text', text: message.text });
        return;
      case 'navigate':
        await screen.navigate(scenarioId, this, message.url);
        return;
      case 'inspect':
        await screen.inspect(scenarioId, this, {
          ref: message.ref,
          x: message.x,
          y: message.y,
          pick: message.pick,
        });
        return;
    }
  }

  #fail(error: unknown, request?: string): void {
    const code = apiErrorCodeOf(error);
    if (code === 'internal') {
      this.#options.logger.error(
        { err: error, scenarioId: this.#scenarioId },
        'a browser message failed',
      );
    }
    this.#sendError(
      code,
      code !== 'internal' && isOTheaterError(error)
        ? error.message
        : 'The daemon failed this message',
      undefined,
      request,
    );
  }

  #refuse(code: ApiErrorCode, message: string, extra: { readonly details?: Details } = {}): void {
    this.#options.api.recordMessageRejected();
    this.#sendError(code, message, extra.details);
  }

  #sendError(code: ApiErrorCode, message: string, details?: Details, request?: string): void {
    this.send({
      type: 'error',
      error: apiError(code, redactPaths(message), redactDetails(details)).error,
      ...(request === undefined ? {} : { request }),
    });
  }
}
