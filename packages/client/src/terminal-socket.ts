// SPDX-License-Identifier: MPL-2.0
import {
  CHAT_TICKET_PARAM,
  TerminalClientMessageSchema,
  TerminalServerMessageSchema,
  invalidInputDetails,
  openTerminalSocket,
  routePath,
  type ChatTicket,
  type DaemonId,
  type TerminalClientMessage,
  type TerminalServerMessage,
} from '@otheater/protocol';
import { WEBSOCKET_OPEN, type WebSocketConstructor, type WebSocketLike } from './chat-socket.js';
import {
  ConnectionFailure,
  Listeners,
  ReconnectingConnection,
  type ReconnectOptions,
} from './connection.js';
import {
  ApiClientError,
  ApiInputError,
  ApiNetworkError,
  ApiProtocolError,
  type ApiErrorContext,
} from './errors.js';
import { ticketFailure } from './ticket-failure.js';

/**
 * Client of the terminal WebSocket (plan of Phase 12, P13a; daemon side in `terminal/socket.ts`):
 * one scenario, both directions, every frame checked against the unions of the contract. It trades
 * the token for a one-use ticket (`POST /v1/terminal-tickets`) before each connection and opens
 * `GET /v1/scenarios/:id/terminal?ticket=...`, so the token never goes in a URL.
 *
 * The sessions live in the daemon, not in the socket. After a drop the client comes back by itself
 * and sends `attach` for every session it was attached to; the daemon answers each with `attached`
 * and then the buffer (`output` frames, the first one at the first byte the buffer still holds),
 * so a view of a terminal starts it afresh on `attached`. [proposta]
 */

/** What the Producer sends. */
export type TerminalOutgoing = TerminalClientMessage;

const PROTOCOL_ERROR_CLOSE_CODE = 1002;
const NORMAL_CLOSE_CODE = 1000;

/**
 * A frame was sent while the socket was not open (connecting, retrying or closed). Nothing was
 * sent and nothing is queued: keys typed during a drop are not replayed after it, because a shell
 * that gets them late is worse than one that does not.
 */
export class TerminalNotOpenError extends ApiClientError {
  override name = 'TerminalNotOpenError';
  readonly state: string;

  constructor(state: string, context: ApiErrorContext = {}) {
    super(`The terminal socket is ${state}: the frame was not sent`, context);
    this.state = state;
  }
}

export interface TerminalSocketTarget {
  /** Base URL of the daemon (`http` or `https`); the socket uses `ws` or `wss` for the same host. */
  readonly url: string;
  readonly daemonId?: DaemonId | undefined;
  /** Gets a one-use ticket for the scenario: the REST call, with the token held by the `ApiClient`. */
  readonly createTicket: (scenarioId: string, signal: AbortSignal) => Promise<ChatTicket>;
  /** The socket class. Default: the `WebSocket` of the runtime. */
  readonly webSocket?: WebSocketConstructor | undefined;
}

export interface TerminalSocketOptions extends ReconnectOptions {
  /**
   * What to do with a frame of the daemon outside the contract. `fail` (default) closes the socket
   * with an {@link ApiProtocolError}; `skip` drops it and tells {@link TerminalSocket.onInvalid}.
   */
  readonly invalidMessages?: 'fail' | 'skip' | undefined;
}

export class TerminalSocket extends ReconnectingConnection {
  readonly #target: TerminalSocketTarget;
  readonly #scenarioId: string;
  readonly #base: string;
  readonly #invalidMessages: 'fail' | 'skip';
  readonly #messages = new Listeners<[TerminalServerMessage]>();
  readonly #invalid = new Listeners<[ApiClientError]>();
  /** The sessions the socket is attached to: they are attached again after a drop. */
  readonly #attached = new Set<string>();
  #socket: WebSocketLike | undefined;

  constructor(
    target: TerminalSocketTarget,
    scenarioId: string,
    options: TerminalSocketOptions = {},
  ) {
    const base = target.url.replace(/\/+$/, '');
    super(
      {
        origin: new URL(base).origin,
        daemonId: target.daemonId,
        routeId: openTerminalSocket.id,
      },
      options,
    );
    const params = openTerminalSocket.params.safeParse({ id: scenarioId });
    if (!params.success) {
      throw new ApiInputError(
        { part: 'params', issues: invalidInputDetails(params.error).issues },
        { daemonId: target.daemonId, routeId: openTerminalSocket.id },
      );
    }
    this.#target = target;
    this.#scenarioId = scenarioId;
    this.#base = base;
    this.#invalidMessages = options.invalidMessages ?? 'fail';
  }

  /** The sessions this socket is attached to (they are attached again after a reconnection). */
  get attached(): readonly string[] {
    return [...this.#attached];
  }

  /** Watches the frames of the daemon, in order. Returns the function that stops watching. */
  onMessage(listener: (message: TerminalServerMessage) => void): () => void {
    return this.#messages.add(listener);
  }

  /** Watches the frames dropped under `invalidMessages: 'skip'`. */
  onInvalid(listener: (error: ApiClientError) => void): () => void {
    return this.#invalid.add(listener);
  }

  /**
   * Sends a frame. It is checked against the contract first (`ApiInputError`, nothing sent). If the
   * socket is not open it throws {@link TerminalNotOpenError} and queues nothing.
   */
  send(message: TerminalOutgoing): void {
    const context = this.#context();
    const parsed = TerminalClientMessageSchema.safeParse(message);
    if (!parsed.success) {
      throw new ApiInputError(
        { part: 'body', issues: invalidInputDetails(parsed.error).issues },
        context,
      );
    }
    const socket = this.#socket;
    if (this.state !== 'open' || socket?.readyState !== WEBSOCKET_OPEN) {
      throw new TerminalNotOpenError(this.state, context);
    }
    try {
      socket.send(JSON.stringify(parsed.data));
    } catch (cause) {
      throw new ApiNetworkError(
        { reason: 'connection', origin: new URL(this.#base).origin, detail: 'send failed' },
        context,
        { cause },
      );
    }
    if (parsed.data.type === 'detach' || parsed.data.type === 'close') {
      this.#attached.delete(parsed.data.terminalId);
    }
  }

  protected override onClosed(): void {
    this.#messages.clear();
    this.#invalid.clear();
    this.#attached.clear();
  }

  protected override async connectOnce(signal: AbortSignal, opened: () => void): Promise<void> {
    const context = this.#context();
    const origin = new URL(this.#base).origin;
    let ticket: ChatTicket;
    try {
      ticket = await this.#target.createTicket(this.#scenarioId, signal);
    } catch (thrown) {
      if (signal.aborted) return;
      throw ticketFailure(thrown, context);
    }
    if (signal.aborted) return;

    const Socket = this.#target.webSocket ?? runtimeWebSocket();
    if (Socket === undefined) {
      throw new ConnectionFailure({
        error: new ApiNetworkError(
          { reason: 'connection', origin, detail: 'no WebSocket in this runtime' },
          context,
        ),
        retryable: false,
      });
    }
    let socket: WebSocketLike;
    try {
      socket = new Socket(this.#socketUrl(ticket.ticket));
    } catch (cause) {
      throw new ConnectionFailure({
        error: new ApiNetworkError(
          { reason: 'connection', origin, detail: 'bad socket URL' },
          context,
          { cause },
        ),
        retryable: false,
      });
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let wasOpen = false;
      const finish = (failure?: ConnectionFailure): void => {
        if (settled) return;
        settled = true;
        this.#socket = undefined;
        signal.removeEventListener('abort', onAbort);
        if (failure === undefined) resolve();
        else reject(failure);
      };
      // `finish` comes first: a socket may answer `close` at once, and that must not count as a drop.
      const onAbort = (): void => {
        finish();
        try {
          socket.close(NORMAL_CLOSE_CODE);
        } catch {
          // A socket that cannot close is already gone.
        }
      };
      signal.addEventListener('abort', onAbort, { once: true });

      socket.addEventListener('open', () => {
        if (settled) return;
        wasOpen = true;
        this.#socket = socket;
        // After a drop: attach again to what the socket was attached to; the daemon replays each
        // buffer. A session that is gone answers with an `error` frame that names it.
        try {
          for (const terminalId of this.#attached) {
            socket.send(JSON.stringify({ type: 'attach', terminalId }));
          }
        } catch (cause) {
          finish(
            new ConnectionFailure({
              error: new ApiNetworkError(
                { reason: 'connection', origin, detail: 'attach failed' },
                context,
                { cause },
              ),
              retryable: true,
            }),
          );
          return;
        }
        opened();
      });
      socket.addEventListener('message', (event) => {
        if (settled) return;
        const failure = this.#receive(event.data, context);
        if (failure === undefined) return;
        finish(failure);
        try {
          socket.close(PROTOCOL_ERROR_CLOSE_CODE, 'message outside the contract');
        } catch {
          // See above.
        }
      });
      socket.addEventListener('error', () => {
        // The event carries no reason (a browser hides it); the `close` that follows ends the connection.
      });
      socket.addEventListener('close', (event) => {
        const code = event.code === undefined ? '' : ` (code ${String(event.code)})`;
        finish(
          new ConnectionFailure({
            error: new ApiNetworkError(
              {
                reason: 'connection',
                origin,
                detail: wasOpen ? `socket closed${code}` : `socket did not open${code}`,
              },
              context,
            ),
            retryable: true,
          }),
        );
      });
    });
  }

  #context(): ApiErrorContext {
    return { daemonId: this.#target.daemonId, routeId: openTerminalSocket.id };
  }

  /** `ws(s)://host/v1/scenarios/:id/terminal?ticket=...`: the ticket is the only secret in the URL, and it works once. */
  #socketUrl(ticket: string): string {
    const url = new URL(`${this.#base}${routePath(openTerminalSocket, { id: this.#scenarioId })}`);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set(CHAT_TICKET_PARAM, ticket);
    return url.toString();
  }

  /** Delivers a frame of the daemon. Returns a failure when the socket must close because of it. */
  #receive(data: unknown, context: ApiErrorContext): ConnectionFailure | undefined {
    // 101: the status of the upgrade, the only HTTP status this exchange has.
    const status = 101;
    let error: ApiProtocolError | undefined;
    let message: TerminalServerMessage | undefined;
    if (typeof data !== 'string') {
      error = new ApiProtocolError({ reason: 'invalid_stream', status }, context);
    } else {
      let json: unknown;
      try {
        json = JSON.parse(data) as unknown;
      } catch {
        error = new ApiProtocolError({ reason: 'invalid_json', status }, context);
      }
      if (error === undefined) {
        const parsed = TerminalServerMessageSchema.safeParse(json);
        if (parsed.success) message = parsed.data;
        else {
          error = new ApiProtocolError(
            {
              reason: 'invalid_response',
              status,
              issues: invalidInputDetails(parsed.error).issues,
            },
            context,
          );
        }
      }
    }
    if (message !== undefined) {
      this.#track(message);
      this.#messages.emit(message);
      return undefined;
    }
    if (error === undefined) return undefined;
    if (this.#invalidMessages === 'skip') {
      this.#invalid.emit(error);
      return undefined;
    }
    return new ConnectionFailure({ error, retryable: false });
  }

  /** Keeps the set of the attached sessions as the daemon says it. */
  #track(message: TerminalServerMessage): void {
    if (message.type === 'opened' || message.type === 'attached') {
      this.#attached.add(message.terminal.id);
    } else if (message.type === 'error' && message.terminalId !== undefined) {
      this.#attached.delete(message.terminalId);
    }
  }
}

/** The `WebSocket` of the runtime (Node 24, a browser), or `undefined` where there is none. */
function runtimeWebSocket(): WebSocketConstructor | undefined {
  return typeof WebSocket === 'undefined' ? undefined : WebSocket;
}
