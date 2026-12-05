// SPDX-License-Identifier: MPL-2.0
import type { Server as HttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import {
  serve,
  upgradeWebSocket,
  type Http2Bindings,
  type HttpBindings,
  type WebSocketLike,
} from '@hono/node-server';
import { AdapterUnavailable, isOTheaterError } from '@otheater/core';
import {
  API_ROUTE_LIST,
  API_VERSION,
  apiError,
  apiErrorCodeOf,
  apiErrorStatus,
  invalidInputDetails,
  type AnyApiRoute,
  type ApiDiscovery,
  type ApiErrorCode,
  type ApiRejectionReason,
  type DaemonId,
} from '@otheater/protocol';
import { Hono, type Context } from 'hono';
import type { WSEvents } from 'hono/ws';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ZodType } from 'zod';
import type { ApiTokenMode } from '../config.js';
import type { Logger } from '../logger.js';
import type { RecoveryGate } from '../recovery/gate.js';
import type { SituationSink } from '../situations.js';
import {
  generateApiToken,
  publishDiscovery,
  readDiscovery,
  removeDiscovery,
  sameToken,
  writePrivateFile,
} from './files.js';
import { PROMETHEUS_CONTENT_TYPE } from '../telemetry/prometheus.js';
import { redactDetails, redactPaths } from './error-paths.js';
import { ApiFailure, ApiHandlers, type HandlerEntry } from './handlers.js';
import { jsonDepthExceeds } from './json-depth.js';
import type { Channel, RemoteGateway } from './remote/index.js';
import type { WebGateway } from './web/index.js';

/**
 * Where the API listens: the loopback, like the MCP server and the Producer channel. With
 * `api.remote: vpn` it also listens, with TLS, on the address of the VPN interface (`RemoteGateway`).
 */
export const API_HOST = '127.0.0.1';

/** The requests the TLS listener of the VPN received (the loopback listener tags nothing). */
const VPN_REQUESTS = new WeakSet<Request>();

/**
 * The requests the dedicated loopback listener of the reverse proxy received (Phase 12, P21a). The mark
 * is the whole of what makes a request `proxy` there: no header is read to decide it.
 */
const PROXY_REQUESTS = new WeakSet<Request>();

/** The path `ot run` calls (`RUN_FIRE_ROUTE` of `commands/run.ts`). */
const SCHEDULE_FIRE_PATH = '/v1/schedules/fire';

/**
 * What answers `POST /v1/schedules/fire`: fires what is due (`task` undefined) or the one schedule,
 * and says how many it fired; `undefined` means the schedule does not exist.
 */
export type ScheduleFireHandler = (task: string | undefined) => Promise<number | undefined>;

/** The `task` of the body of the fire route: absent for `{}` or no body, else a schedule id. */
function scheduleFireTaskOf(body: unknown): string | undefined {
  if (body === undefined || body === null) return undefined;
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiFailure('invalid_input', 'The body of the request must be an object');
  }
  const task = (body as Record<string, unknown>).task;
  if (task === undefined) return undefined;
  if (typeof task !== 'string' || task.length === 0 || task.length > 256) {
    throw new ApiFailure('invalid_input', '`task` must be the id of a schedule');
  }
  return task;
}

/** The headers a page of an allowed origin may send. [proposta] Fixed: the contract names them. */
const CORS_ALLOWED_HEADERS =
  'authorization, content-type, last-event-id, idempotency-key, x-ot-client-id';
const CORS_ALLOWED_METHODS = 'GET, POST, PUT, PATCH, DELETE';

export interface ApiServerOptions {
  /** The handlers of the routes. Default: an empty table (every route answers 404). */
  readonly handlers?: ApiHandlers;
  /** `auto` lets the system pick a free port (`api.port`). */
  readonly port: number | 'auto';
  /** The token of this start (see `loadOrCreateApiToken`). */
  readonly token: string;
  /** `api.token`, only to say it in `api.started`. */
  readonly tokenMode: ApiTokenMode;
  /** Where a rotation writes the new token (`api-token`, mode 0600). */
  readonly tokenFile: string;
  /** Where `api.json` is published once the server listens (removed on stop). */
  readonly discoveryFile: string;
  readonly daemonId: DaemonId;
  /** `api.cors.origins`: the only origins a browser page may call from. Default: none. */
  readonly corsOrigins?: readonly string[];
  /** `api.max_body_bytes`. */
  readonly maxBodyBytes: number;
  /** `api.max_json_depth`: the deepest nesting of a JSON body. Default: 64. */
  readonly maxJsonDepth?: number;
  /** `api.rejection_events.every`: the window of the rate limit of `api.client_rejected`, in ms. */
  readonly rejectionWindowMs: number;
  readonly now: () => number;
  readonly logger: Logger;
  /** Where `api.started` and `api.client_rejected` go. Default: nowhere (tests of the server alone). */
  readonly situations?: SituationSink;
  /** Command routes wait here while the reconciliation of the start-up runs (5.21). Default: no wait. */
  readonly gate?: Pick<RecoveryGate, 'wait'>;
  /** The WebSocket routes (P7): the limits of `api.chat`. Default: 1 MiB, 60 pongs, 2 s. */
  readonly websocket?: ApiWebSocketOptions;
  /**
   * The web interface (Phase 12, P4): the files of the build on this port and the sign-in by a one-use
   * code and a cookie (`web.serve: daemon`). Default: none, and the API is exactly what it was.
   */
  readonly web?: WebGateway;
  /**
   * The remote side (Phase 12, P18a): the TLS listener on the VPN (`api.remote: vpn`) or the rules for a
   * reverse proxy (`api.remote: proxy`), the tokens of the paired devices and the pairing routes.
   * Default: none, and the API is on the loopback only, exactly as it was.
   */
  readonly remote?: RemoteGateway;
  /**
   * The browser extension of the Producer (Phase 12, P17): the four routes it calls (the pairing, the challenge,
   * the ticket and the socket) are let in on the loopback by `Host` and an extension `Origin`, and
   * their handlers check the credential (the code, the device token, the ticket). Default: none.
   */
  readonly extension?: ExtensionHooks;
}

/**
 * What the server asks of the extension gateway (Phase 12, P17). The server owns the checks of
 * the guard (`Host`, channel); the gateway owns what an extension is (its paths, its origins,
 * its events).
 */
export interface ExtensionHooks {
  /** Whether `request` is for one of the routes the extension calls with no owner token. */
  isRequest(request: Request): boolean;
  /** Whether the `Origin` of `request` is an extension's, and its id one of `browser.extension.allowed_ids` (P21b). */
  allows(request: Request): boolean;
  /** An extension request the guard refused (an event, `browser.extension.refused`). */
  refused(request: Request): void;
  /** Hands the server over to the gateway, once it listens, and then lets it register its handlers. */
  attach(api: ApiServer): void;
  register(handlers: ApiHandlers): void;
}

/** What the server asks of the sockets of the routes that upgrade the connection (P7). */
export interface ApiWebSocketOptions {
  /** `api.chat.max_message_bytes`. */
  readonly maxPayloadBytes: number;
  /** `api.chat.max_pending_pongs`. */
  readonly maxPendingPongs: number;
  /** `api.chat.close_grace`: how long `stop()` waits for the sockets to close before it ends them. */
  readonly closeGraceMs: number;
}

const DEFAULT_WEBSOCKET: ApiWebSocketOptions = {
  maxPayloadBytes: 1_048_576,
  maxPendingPongs: 60,
  closeGraceMs: 2000,
};

/** The routes that upgrade the connection, with the pattern of their path. */
const WEBSOCKET_ROUTES = API_ROUTE_LIST.filter((route) => route.kind === 'websocket').map(
  (route) => ({ route, pattern: new RegExp(`^${route.path.replace(/:[^/]+/g, '[^/]+')}$`) }),
);

/** [proposta] `api.max_json_depth` when the server is made with no value (the tests of the server alone). */
const DEFAULT_MAX_JSON_DEPTH = 64;

type Listener = () => void;

/**
 * The HTTP API of the daemon (architecture 5.12, P3 of docs/17): Hono on `@hono/node-server`, bound to
 * `127.0.0.1` only. Every request, status included, goes through the same guard before any route:
 *
 * 1. `Host` must be `127.0.0.1:<port>` or `localhost:<port>` (DNS rebinding), else 403;
 * 2. an `Origin` must be in `api.cors.origins`, else 403 (a client that is not a browser sends none);
 * 3. `Authorization: Bearer <token>` must hold the current token, else 401.
 *
 * Then the route is matched in the registry of the protocol, its parts are validated with the
 * schemas of the route, a command waits for the recovery gate, and the handler of the route
 * (`handlers`) runs. Every error answer is `{ error: { code, message, details? } }`. No
 * `Access-Control-Allow-*` header is ever sent for an origin that is not in the list.
 */
export class ApiServer {
  readonly handlers: ApiHandlers;
  readonly host = API_HOST;
  readonly port: number;
  readonly #http: HttpServer;
  readonly #options: ApiServerOptions;
  readonly #origins: ReadonlySet<string>;
  readonly #stopController = new AbortController();
  readonly #sockets: WebSocketServer;
  readonly #rotationListeners = new Set<Listener>();
  readonly #rejections = new Map<ApiRejectionReason, { lastAt: number; suppressed: number }>();
  #token: string;
  /**
   * Counts the rotations. A request remembers the epoch its token was checked in, and what it does
   * after an `await` (a body read, the recovery gate, a handler) is checked against it again, so a
   * token that was rotated while the request ran does not carry the request through (see `#dispatch`).
   */
  #epoch = 0;
  readonly #requestEpochs = new WeakMap<Request, number>();
  /** The signal of the web session a request was let in with (only a request with the cookie has one). */
  readonly #requestSessions = new WeakMap<Request, AbortSignal>();
  /** The device a request was let in with (its token is the credential; its signal is in `#requestSessions`). */
  readonly #requestDevices = new WeakMap<Request, string>();
  /** How each request came in (Phase 12, P18a), worked out once. */
  readonly #channels = new WeakMap<Request, Channel>();
  /** The TLS listener of the VPN, when `api.remote: vpn` came up. */
  #vpn: HttpServer | undefined;
  /** The dedicated loopback listener of the reverse proxy, when `api.proxy.listener: dedicated` came up (P21a). */
  #proxy: HttpServer | undefined;
  #rotating: Promise<void> = Promise.resolve();
  #metrics: (() => Promise<string>) | undefined;
  #scheduleFire: ScheduleFireHandler | undefined;
  #stopped: Promise<void> | undefined;

  private constructor(
    options: ApiServerOptions,
    http: HttpServer,
    port: number,
    sockets: WebSocketServer,
  ) {
    this.#options = options;
    this.#sockets = sockets;
    this.#origins = new Set(options.corsOrigins ?? []);
    this.#http = http;
    this.port = port;
    this.#token = options.token;
    this.handlers = options.handlers ?? new ApiHandlers();
  }

  /**
   * Starts listening, publishes `api.json` and records `api.started`. A port that cannot be taken
   * (`api.port` fixed and busy) is `AdapterUnavailable`, like the other servers of the daemon.
   */
  static async start(options: ApiServerOptions): Promise<ApiServer> {
    const handlers = options.handlers ?? new ApiHandlers();
    const resolved: ApiServerOptions = { ...options, handlers };
    const app = new Hono();
    // The server needs its own port to check `Host`, and the port is known only after listening:
    // the guard reads it from `holder` at each request.
    const holder: { server?: ApiServer } = {};
    ApiServer.#mount(app, holder, resolved);
    const limits = options.websocket ?? DEFAULT_WEBSOCKET;
    const sockets = new WebSocketServer({
      noServer: true,
      maxPayload: limits.maxPayloadBytes,
      maxPendingAutoPongs: limits.maxPendingPongs,
    });
    const http = await new Promise<HttpServer>((resolve, reject) => {
      const server = serve(
        {
          fetch: app.fetch,
          hostname: API_HOST,
          port: options.port === 'auto' ? 0 : options.port,
          websocket: { server: sockets },
        },
        () => {
          server.off('error', onError);
          resolve(server);
        },
      ) as HttpServer;
      const onError = (error: NodeJS.ErrnoException): void => {
        reject(new AdapterUnavailable(`The API could not listen on ${API_HOST}: ${error.message}`));
      };
      server.once('error', onError);
    });
    const { port } = http.address() as AddressInfo;
    const api = new ApiServer(resolved, http, port, sockets);
    holder.server = api;
    if (options.remote !== undefined) {
      // The routes of the pairing and of the devices; a request reaches them only through the guard.
      options.remote.register(api.handlers);
      if (options.remote.vpn !== undefined) {
        await api.#listenVpn(options.remote, options.remote.vpn, app, sockets);
      }
      if (options.remote.proxy?.listener === 'dedicated') {
        await api.#listenProxy(options.remote, options.remote.proxy, app, sockets);
      }
    }
    // [proposta] The rotation is a route of the contract (`POST /v1/api-token/rotate`), always there.
    if (!api.handlers.has('rotateApiToken')) {
      api.handlers.register(
        'rotateApiToken',
        async () => {
          await api.rotateToken();
          return { rotated: true };
        },
        // Not held by the recovery gate: swapping the token touches no orchestration state, and a
        // leaked token should be revocable even while the daemon is still reconciling.
        { command: false },
      );
    }
    if (options.web !== undefined) {
      options.web.attach(port);
      options.web.register(api.handlers);
      // A new token closes the web sessions too: the cookie is a way in that the rotation must cut.
      api.onTokenRotated(() => {
        options.web?.sessions.endAll('rotated');
      });
    }
    if (options.extension !== undefined) {
      options.extension.attach(api);
      options.extension.register(api.handlers);
    }
    try {
      await api.#publish();
    } catch (error) {
      await api.stop().catch(() => undefined);
      throw error;
    }
    options.remote?.started();
    return api;
  }

  /**
   * The second listener (`api.remote: vpn`): TLS, on one address of the VPN interface and never a
   * wildcard. [proposta] A listener that cannot come up (the port is taken, the address is gone) does not
   * stop the daemon: `api.remote.degraded` says so and the API stays on the loopback.
   */
  async #listenVpn(
    remote: RemoteGateway,
    vpn: NonNullable<RemoteGateway['vpn']>,
    app: Hono,
    sockets: WebSocketServer,
  ): Promise<void> {
    try {
      const server = await new Promise<HttpServer>((resolve, reject) => {
        const listening = serve(
          {
            // The mark says which listener a request came in on; the guard reads it, nothing else can set it.
            fetch: (request: Request, env: HttpBindings | Http2Bindings) => {
              VPN_REQUESTS.add(request);
              return app.fetch(request, env);
            },
            hostname: vpn.address,
            port: vpn.port === 'auto' ? 0 : vpn.port,
            websocket: { server: sockets },
            createServer: createHttpsServer,
            serverOptions: { key: vpn.tls.key, cert: vpn.tls.cert, minVersion: 'TLSv1.2' },
          },
          () => {
            listening.off('error', onError);
            resolve(listening as unknown as HttpServer);
          },
        );
        const onError = (error: Error): void => {
          reject(error);
        };
        listening.once('error', onError);
      });
      this.#vpn = server;
      remote.attachVpn((server.address() as AddressInfo).port);
    } catch (error) {
      remote.vpnFailed(error);
    }
  }

  /**
   * The dedicated listener of the reverse proxy (`api.proxy.listener: dedicated`, P21a; N396, N439): a
   * second port on `127.0.0.1`, plain HTTP like the main one (the proxy ends the TLS). Whatever arrives
   * here is the `proxy` channel, tagged by the listener and not by a header. [proposta] A port that
   * cannot be taken does not stop the daemon: `api.remote.degraded` says so, the proxy reaches nothing
   * and the API stays on the main loopback port.
   */
  async #listenProxy(
    remote: RemoteGateway,
    proxy: NonNullable<RemoteGateway['proxy']>,
    app: Hono,
    sockets: WebSocketServer,
  ): Promise<void> {
    try {
      const server = await new Promise<HttpServer>((resolve, reject) => {
        const listening = serve(
          {
            fetch: (request: Request, env: HttpBindings | Http2Bindings) => {
              PROXY_REQUESTS.add(request);
              return app.fetch(request, env);
            },
            hostname: API_HOST,
            port: proxy.port === 'auto' ? 0 : proxy.port,
            websocket: { server: sockets },
          },
          () => {
            listening.off('error', onError);
            resolve(listening as unknown as HttpServer);
          },
        );
        const onError = (error: Error): void => {
          reject(error);
        };
        listening.once('error', onError);
      });
      this.#proxy = server;
      remote.attachProxy((server.address() as AddressInfo).port);
    } catch (error) {
      remote.proxyFailed(error);
    }
  }

  /** The base URL, with no token and no trailing slash. */
  get url(): string {
    return `http://${API_HOST}:${String(this.port)}`;
  }

  get daemonId(): DaemonId {
    return this.#options.daemonId;
  }

  /** Aborts when the server stops: what a long answer (a stream) ends on. */
  get stopSignal(): AbortSignal {
    return this.#stopController.signal;
  }

  /**
   * The epoch of the token: it changes (`rotateToken`) in the same synchronous step as the token, so
   * what was vouched for under an epoch is vouched for only while this still reads the same.
   */
  get tokenEpoch(): number {
    return this.#epoch;
  }

  /** `api.max_json_depth`: what the chat uses for the messages of its socket. */
  get maxJsonDepth(): number {
    return this.#options.maxJsonDepth ?? DEFAULT_MAX_JSON_DEPTH;
  }

  /** The underlying Node server, for a route that upgrades the connection (the chat socket, P7). */
  get httpServer(): HttpServer {
    return this.#http;
  }

  /** The open sockets of the routes that upgrade the connection (the chat, P7). */
  get openSockets(): ReadonlySet<WebSocket> {
    return this.#sockets.clients;
  }

  /**
   * The request as a route that takes over the connection sees it (the WebSocket upgrade, P7):
   * the same three checks of every request, in the same order, with the same events. `undefined`
   * means the request may go on; otherwise this is the answer to send.
   */
  guard(request: Request): Response | undefined {
    const channel = this.#channelOf(request);
    const extension = this.#guardExtension(request, channel);
    if (extension !== undefined) return extension.refusal;
    const web = this.#options.web;
    // The web interface (files, cookie, sign-in) is the loopback's: no remote channel serves or takes it.
    if (web !== undefined && channel === 'local') {
      // A file of the interface carries no secret: only `Host` is checked (DNS rebinding).
      if (web.isStaticRequest(request)) return this.#checkHost(request, channel);
      // The sign-in is let in by the code in its body; the origin must still be one that may call.
      if (web.isSignIn(request)) {
        return this.#checkHost(request, channel) ?? this.#checkOrigin(request, channel);
      }
    }
    return (
      this.#checkHost(request, channel) ??
      this.#checkOrigin(request, channel) ??
      this.#checkCredential(request, channel)
    );
  }

  /**
   * How a request came in (Phase 12, P18a): `local` for the loopback listener, `vpn` for the TLS listener,
   * `proxy` for the loopback behind a reverse proxy. Worked out once. Without `api.remote` it is always `local`.
   */
  #channelOf(request: Request): Channel {
    const remote = this.#options.remote;
    if (remote === undefined) return 'local';
    let channel = this.#channels.get(request);
    if (channel === undefined) {
      channel = remote.channelOf(
        request,
        VPN_REQUESTS.has(request) ? 'vpn' : PROXY_REQUESTS.has(request) ? 'proxy' : undefined,
      );
      this.#channels.set(request, channel);
    }
    return channel;
  }

  /**
   * Turns `GET /metrics` on (Phase 8, P7, N218): `render` gives the body of a scrape in the
   * Prometheus text format. The route is not part of the contract (`API_ROUTE_LIST`): it answers in
   * text, not JSON, and goes through the same guard as every route (loopback, Host, Origin, token).
   * `undefined` turns it off again. With no renderer the path is a 404, like any other.
   */
  setMetrics(render: (() => Promise<string>) | undefined): void {
    this.#metrics = render;
  }

  /**
   * Turns `POST /v1/schedules/fire` on (Phase 9b, P6; the route `ot run` and the wake-up trigger of
   * the operating system call). [proposta] Like `/metrics`, it is not part of the contract
   * (`API_ROUTE_LIST`) until P10 moves it there: it goes through the same guard (loopback, Host,
   * Origin, token) and waits for the reconciliation of the start-up like any command. The body is
   * `{}` or `{ "task": "<schedule id>" }`; the answer is `{ "fired": <n> }`. With no handler, and
   * for a task the handler does not know (it returns `undefined`), the answer is a 404.
   */
  setScheduleFire(handler: ScheduleFireHandler | undefined): void {
    this.#scheduleFire = handler;
  }

  /**
   * The answer for a WebSocket upgrade whose ticket the route refused (missing, used, expired or of
   * another scenario, P7): 401, and the same record as any other refusal (`api.client_rejected` with
   * reason `ticket`). The ticket is never in the record.
   */
  rejectTicket(request: Request): Response {
    return this.#reject('ticket', 401, 'unauthorized', 'A valid chat ticket is required', request);
  }

  /**
   * A chat message the route could not take (not JSON, not in the contract): the same record as
   * any other refusal, reason `message`, and no answer (the route says it on the socket).
   */
  recordMessageRejected(): void {
    this.#record('message', 'POST');
  }

  /**
   * Hook of the rotation: `listener` runs right after the token is swapped, so the streams and
   * sockets opened under the old token (P4, P7) can close themselves. Returns what removes it. A
   * listener that throws is logged and does not stop the others.
   */
  onTokenRotated(listener: Listener): () => void {
    this.#rotationListeners.add(listener);
    return () => {
      this.#rotationListeners.delete(listener);
    };
  }

  /**
   * Swaps the token: a new one is written to `api-token` (atomic, 0600) and the old one stops
   * working at once. Calls are serialized. Resolves after the file is written and the listeners ran.
   */
  rotateToken(): Promise<void> {
    const run = this.#rotating.then(async () => {
      const next = generateApiToken();
      // The file first: when the write fails the old token still works and nothing changed.
      await writePrivateFile(this.#options.tokenFile, `${next}\n`);
      // One synchronous step: from here on the old token fails the check and its epoch is stale.
      this.#token = next;
      this.#epoch += 1;
      this.#options.logger.info('the API token was rotated');
      for (const listener of [...this.#rotationListeners]) {
        try {
          listener();
        } catch (error) {
          this.#options.logger.error({ err: error }, 'a listener of the token rotation failed');
        }
      }
    });
    this.#rotating = run.catch(() => undefined);
    return run;
  }

  /** Stops listening, drops the open connections and removes `api.json`. Idempotent. */
  stop(): Promise<void> {
    this.#stopped ??= (async () => {
      await removeDiscovery(this.#options.discoveryFile).catch((error: unknown) => {
        this.#options.logger.warn({ err: error }, 'api.json could not be removed');
      });
      this.#stopController.abort();
      await this.#closeSockets();
      await Promise.all(
        [this.#http, this.#vpn, this.#proxy].map(
          (server) =>
            new Promise<void>((resolve) => {
              if (server === undefined) {
                resolve();
                return;
              }
              server.close(() => {
                resolve();
              });
              server.closeAllConnections();
            }),
        ),
      );
      await this.#options.remote?.stop();
    })();
    return this.#stopped;
  }

  /**
   * Closes the sockets of the upgraded routes (`closeAllConnections` does not reach them): a close
   * frame to each one, then, after `closeGraceMs`, whatever is still open is ended. A route that
   * listens to `stopSignal` has already started its own close by now.
   */
  async #closeSockets(): Promise<void> {
    const open = [...this.#sockets.clients];
    if (open.length === 0) return;
    const closed = Promise.all(
      open.map(
        (socket) =>
          new Promise<void>((resolve) => {
            if (socket.readyState === 3) resolve();
            else
              socket.once('close', () => {
                resolve();
              });
          }),
      ),
    );
    for (const socket of open) {
      if (socket.readyState === 1) socket.close(1001, 'the daemon is stopping');
    }
    const grace = (this.#options.websocket ?? DEFAULT_WEBSOCKET).closeGraceMs;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, grace);
    });
    await Promise.race([closed, late]);
    clearTimeout(timer);
    for (const socket of this.#sockets.clients) socket.terminate();
  }

  // ---- start-up ----

  async #publish(): Promise<void> {
    const { discoveryFile, daemonId, logger, situations } = this.#options;
    const found = await readDiscovery(discoveryFile);
    if (found.kind === 'stale') {
      logger.info({ pid: found.info.pid }, 'replaced the api.json of a daemon that is gone');
    }
    const info: ApiDiscovery = {
      url: this.url,
      daemonId,
      pid: process.pid,
      apiVersion: API_VERSION,
      ...(this.#options.remote?.proxyPort === undefined
        ? {}
        : { proxyPort: this.#options.remote.proxyPort }),
    };
    await publishDiscovery(discoveryFile, info);
    logger.info({ url: this.url }, 'API listening');
    situations?.record('api.started', {
      url: this.url,
      daemonId,
      tokenMode: this.#options.tokenMode,
    });
  }

  // ---- the guard ----

  /**
   * The guard of a WebSocket upgrade (P7): the same Host and Origin checks, and the credential is
   * the ticket of the query, not the token (a browser cannot set `Authorization` on a socket, and
   * the token never goes in a URL). Here the ticket must only be well formed; whether it is good
   * is for the route, which owns the tickets.
   */
  #guardSocket(request: Request, route: AnyApiRoute): Response | undefined {
    const channel = this.#channelOf(request);
    const extension = this.#guardExtension(request, channel);
    const refused =
      extension === undefined
        ? (this.#checkHost(request, channel) ?? this.#checkOrigin(request, channel))
        : extension.refusal;
    if (refused !== undefined) return refused;
    if (route.query?.safeParse(queryOf(request)).success === true) return undefined;
    return this.rejectTicket(request);
  }

  /**
   * The routes of the browser extension (Phase 12, P17): `undefined` when the request is not one of
   * them, otherwise `refusal` is the answer to send (or `undefined` when the request may go on to
   * the handler, which checks the credential). They are the loopback's: a remote channel never
   * reaches them, and the `Origin` must be an extension's, which a page of the web cannot forge.
   */
  #guardExtension(
    request: Request,
    channel: Channel,
  ): { readonly refusal: Response | undefined } | undefined {
    const hooks = this.#options.extension;
    if (hooks?.isRequest(request) !== true) return undefined;
    if (channel !== 'local') {
      return {
        refusal: this.#reject(
          'origin',
          403,
          'forbidden',
          'The extension routes are the loopback only',
          request,
        ),
      };
    }
    const host = this.#checkHost(request, channel);
    if (host !== undefined) return { refusal: host };
    if (hooks.allows(request)) return { refusal: undefined };
    hooks.refused(request);
    return {
      refusal: this.#reject('origin', 403, 'forbidden', 'The Origin is not allowed', request),
    };
  }

  /**
   * The `Host`: on the loopback `127.0.0.1:<port>` or `localhost:<port>` (DNS rebinding); on a remote
   * channel the one that channel answers to (`RemoteGateway.refusalOf`), and behind a proxy, also HTTPS.
   */
  #checkHost(request: Request, channel: Channel): Response | undefined {
    if (channel !== 'local') {
      const refusal = this.#options.remote?.refusalOf(channel, request);
      if (refusal === undefined) return undefined;
      if (refusal === 'transport') {
        return this.#reject(
          'transport',
          403,
          'forbidden',
          'The request did not come in over HTTPS',
          request,
        );
      }
      return this.#reject('host', 403, 'forbidden', 'The Host header is not allowed', request);
    }
    // Phase 12, P21a: with a port of its own for the proxy, what looks proxied on the main port is not served.
    if (this.#options.remote?.proxyMisrouted(request) === true) {
      return this.#reject(
        'proxy_port',
        403,
        'forbidden',
        'A request that carries the headers of a reverse proxy must come in on the proxy port',
        request,
      );
    }
    const host = request.headers.get('host')?.toLowerCase();
    const port = String(this.port);
    if (host === `127.0.0.1:${port}` || host === `localhost:${port}`) return undefined;
    return this.#reject('host', 403, 'forbidden', 'The Host header is not allowed', request);
  }

  #checkOrigin(request: Request, channel: Channel): Response | undefined {
    const origin = request.headers.get('origin');
    // The page the daemon serves calls from its own origin: it needs no entry in `api.cors.origins`.
    // That page is the loopback's, so a remote channel does not know it.
    const web = channel === 'local' ? this.#options.web : undefined;
    if (origin === null || this.#origins.has(origin) || web?.isOwnOrigin(origin) === true) {
      return undefined;
    }
    if (web !== undefined && (web.isSignIn(request) || web.cookieOf(request) !== undefined)) {
      web.recordRejected('bad_origin');
    }
    return this.#reject('origin', 403, 'forbidden', 'The Origin is not allowed', request);
  }

  /**
   * The credential of a request: the `Authorization` header when there is one (a wrong token never
   * falls back to a cookie), else the session cookie of the web interface, else it is missing. On a
   * remote channel there is no cookie: see `#checkRemoteToken`.
   */
  #checkCredential(request: Request, channel: Channel): Response | undefined {
    if (channel !== 'local') return this.#checkRemoteToken(request);
    const web = this.#options.web;
    if (web !== undefined && !request.headers.has('authorization')) {
      const cookie = web.cookieOf(request);
      if (cookie !== undefined) return this.#checkCookie(request, web, cookie);
    }
    return this.#checkToken(request);
  }

  /**
   * A request that comes with the cookie and no token (Phase 12, P4). `SameSite=Strict` is not enough
   * on the loopback (a page of another port is the same site), so the `Origin` is checked: with one it
   * must be the daemon's own, and a request that changes something must carry it. Then the session
   * must be open.
   */
  #checkCookie(request: Request, web: WebGateway, cookie: string): Response | undefined {
    const origin = request.headers.get('origin');
    const changes = request.method !== 'GET' && request.method !== 'HEAD';
    if (origin === null ? changes : !web.isOwnOrigin(origin)) {
      web.recordRejected('bad_origin');
      return this.#reject('origin', 403, 'forbidden', 'The Origin is not allowed', request);
    }
    const session = web.sessions.signalOf(cookie);
    if (session === undefined) {
      return this.#reject('token', 401, 'unauthorized', 'A valid session is required', request);
    }
    this.#requestSessions.set(request, session);
    this.#requestEpochs.set(request, this.#epoch);
    return undefined;
  }

  #checkToken(request: Request): Response | undefined {
    const match = /^Bearer +(\S+)$/i.exec(request.headers.get('authorization') ?? '');
    if (match !== null && sameToken(match[1], this.#token)) {
      this.#requestEpochs.set(request, this.#epoch);
      return undefined;
    }
    return this.#reject('token', 401, 'unauthorized', 'A valid API token is required', request, {
      'www-authenticate': 'Bearer realm="otheater"',
    });
  }

  /**
   * The credential on a remote channel (Phase 12, P18a): the `Bearer` token of a paired device. Never a
   * cookie. [proposta] The owner token is refused here unless `api.remote_owner_token: accept`: it is the
   * key to everything and should not cross a network, so a person who wants a device uses `ot pair`. The
   * one request that needs no token is the redemption of a pairing code (the code is its credential).
   */
  #checkRemoteToken(request: Request): Response | undefined {
    const remote = this.#options.remote;
    if (remote === undefined) return this.#checkToken(request);
    if (remote.isRedeem(request) || remote.isBeacon(request)) return undefined;
    const match = /^Bearer +(\S+)$/i.exec(request.headers.get('authorization') ?? '');
    const given = match?.[1];
    if (given !== undefined) {
      const device = remote.authenticate(given);
      if (device !== undefined) {
        // Its signal ends when the device is revoked, and `#dispatch` and the streams act on it.
        this.#requestSessions.set(request, device.signal);
        this.#requestDevices.set(request, device.id);
        return undefined;
      }
      if (sameToken(given, this.#token)) {
        if (!remote.ownerTokenAllowed) {
          return this.#reject(
            'transport',
            403,
            'forbidden',
            'The owner token is not accepted on this transport; pair a device with `ot pair`',
            request,
          );
        }
        this.#requestEpochs.set(request, this.#epoch);
        return undefined;
      }
    }
    return this.#reject('token', 401, 'unauthorized', 'A valid API token is required', request, {
      'www-authenticate': 'Bearer realm="otheater"',
    });
  }

  /**
   * The answer for a refused request, and the record of it: a log line and, at most once per
   * window and reason, an `api.client_rejected` event that counts what was held back since the
   * last one. Never the value the client sent.
   */
  #reject(
    reason: ApiRejectionReason,
    status: number,
    code: ApiErrorCode,
    message: string,
    request: Request,
    headers: Record<string, string> = {},
  ): Response {
    this.#record(reason, request.method);
    return Response.json(apiError(code, message), {
      status,
      headers: { 'cache-control': 'no-store', ...headers },
    });
  }

  /** The log line and, at most once per window and reason, the `api.client_rejected` event. */
  #record(reason: ApiRejectionReason, method: string): void {
    const { now, rejectionWindowMs, logger, situations } = this.#options;
    const at = now();
    const state = this.#rejections.get(reason);
    if (state === undefined || at - state.lastAt >= rejectionWindowMs) {
      const suppressed = state?.suppressed ?? 0;
      this.#rejections.set(reason, { lastAt: at, suppressed: 0 });
      logger.warn({ reason, method }, 'an API request was rejected');
      situations?.record('api.client_rejected', { reason, suppressed });
    } else {
      state.suppressed += 1;
      logger.debug({ reason, method }, 'an API request was rejected');
    }
  }

  // ---- the app ----

  static #mount(app: Hono, holder: { server?: ApiServer }, options: ApiServerOptions): void {
    const server = (): ApiServer => {
      if (holder.server === undefined) throw new Error('The API server is not listening yet');
      return holder.server;
    };
    app.use('*', async (c, next) => {
      const self = server();
      const request = c.req.raw;
      const origin = request.headers.get('origin');
      // A preflight carries no token by design: it is answered for an allowed origin only.
      if (request.method === 'OPTIONS' && origin !== null) {
        const channel = self.#channelOf(request);
        const extension = self.#guardExtension(request, channel);
        const refused =
          extension === undefined
            ? (self.#checkHost(request, channel) ?? self.#checkOrigin(request, channel))
            : extension.refusal;
        if (refused !== undefined) return refused;
        return new Response(null, {
          status: 204,
          headers: {
            ...corsHeaders(origin),
            'access-control-allow-methods': CORS_ALLOWED_METHODS,
            'access-control-allow-headers': CORS_ALLOWED_HEADERS,
            'access-control-max-age': '600',
          },
        });
      }
      const upgrade = websocketRouteOf(request);
      const refused =
        upgrade === undefined ? self.guard(request) : self.#guardSocket(request, upgrade);
      if (refused !== undefined) return refused;
      // A file of the web interface: answered here, with its own headers, and no CORS headers.
      if (options.web?.isStaticRequest(request) === true && self.#channelOf(request) === 'local') {
        return options.web.serve(request);
      }
      const declared = Number(request.headers.get('content-length') ?? '0');
      if (declared > options.maxBodyBytes) {
        return failure(
          new ApiFailure('payload_too_large', 'The request body is too large', {
            details: { maxBytes: options.maxBodyBytes },
          }),
        );
      }
      await next();
      // An origin that passed the guard is in the list; one that is not never gets here.
      if (origin !== null) {
        for (const [name, value] of Object.entries(corsHeaders(origin))) {
          c.res.headers.set(name, value);
        }
      }
      return undefined;
    });
    for (const route of API_ROUTE_LIST) {
      app.on(route.method, route.path, (c) => server().#dispatch(c, route.id));
    }
    app.get('/metrics', async (c) => {
      const self = server();
      const refused = self.#refuseDevice(c.req.raw);
      if (refused !== undefined) return refused;
      const render = self.#metrics;
      if (render === undefined) return failure(new ApiFailure('not_found', 'No such route'));
      return new Response(await render(), {
        headers: { 'content-type': PROMETHEUS_CONTENT_TYPE, 'cache-control': 'no-store' },
      });
    });
    app.post(SCHEDULE_FIRE_PATH, async (c) => {
      const self = server();
      const refused = self.#refuseDevice(c.req.raw);
      if (refused !== undefined) return refused;
      const handler = self.#scheduleFire;
      if (handler === undefined) return failure(new ApiFailure('not_found', 'No such route'));
      const body = await readJson(c.req.raw, options.maxBodyBytes, self.maxJsonDepth);
      const task = scheduleFireTaskOf(body);
      await options.gate?.wait();
      const fired = await handler(task);
      if (fired === undefined) return failure(new ApiFailure('not_found', 'No such schedule'));
      return Response.json({ fired }, { headers: { 'cache-control': 'no-store' } });
    });
    app.notFound(() => failure(new ApiFailure('not_found', 'No such route')));
    app.onError((error) => {
      if (!(error instanceof ApiFailure) && apiErrorCodeOf(error) === 'internal') {
        options.logger.error({ err: error }, 'an API request failed');
      }
      return failure(error);
    });
  }

  /**
   * `/metrics` and `POST /v1/schedules/fire` are outside the contract, so they have no scope: [proposta]
   * they are the owner's, and a paired device is refused on both (P21a). `ot run` and a scrape run on
   * the loopback with the owner token, which this does not touch.
   */
  #refuseDevice(request: Request): Response | undefined {
    if (!this.#requestDevices.has(request)) return undefined;
    this.#record('scope', request.method);
    return failure(new ApiFailure('forbidden', 'This route is for the owner token'));
  }

  async #dispatch(c: Context, id: string): Promise<Response> {
    const entry = this.handlers.get(id);
    // [proposta] A route with no handler is not mounted: the same 404 as a path that does not exist.
    if (entry === undefined) return failure(new ApiFailure('not_found', 'No such route'));
    const { route } = entry;
    const request = c.req.raw;
    // Phase 12, P21a [proposta]: a paired device reaches the scopes `api.remote_device_scope` gives it
    // (`use` by default); the routes of scope `owner` are never its own.
    if (
      this.#requestDevices.has(request) &&
      this.#options.remote?.allowsDevice(route.scope) !== true
    ) {
      this.#record('scope', request.method);
      throw new ApiFailure(
        'forbidden',
        route.scope === 'owner'
          ? 'This route is for the owner token'
          : 'The token of this device does not reach this route',
        { details: { scope: route.scope } },
      );
    }
    const params = parsePart(route.params, c.req.param(), 'path');
    const query = parsePart(route.query, queryOf(request), 'query');
    const headers = parsePart(route.headers, headersOf(request), 'header');
    const body =
      route.body === undefined
        ? undefined
        : parsePart(
            route.body,
            await readJson(request, this.#options.maxBodyBytes, this.maxJsonDepth),
            'body',
          );
    // A command acts on the state, so it waits for the reconciliation of the start-up (5.21).
    if (entry.command) await this.#options.gate?.wait();
    // The token was checked once, at the guard, against the token of that moment. Reading the body and
    // the gate took time: when the token was rotated meanwhile this request belongs to the old one and
    // stops here, before the handler can act (or open a stream or a socket) on its behalf.
    const tokenEpoch = this.#requestEpochs.get(request);
    if (tokenEpoch !== undefined && tokenEpoch !== this.#epoch) {
      this.#record('token', request.method);
      throw new ApiFailure('unauthorized', 'The API token was rotated', {
        headers: { 'cache-control': 'no-store', 'www-authenticate': 'Bearer realm="otheater"' },
      });
    }
    // The same for the web session of a request with the cookie: one that ended while the body was
    // read (a logout, the expiry, a replacement) does not carry the request through either.
    const sessionSignal = this.#requestSessions.get(request);
    if (sessionSignal?.aborted === true) {
      this.#record('token', request.method);
      throw new ApiFailure('unauthorized', this.#sessionEndedMessage(request), {
        headers: { 'cache-control': 'no-store' },
      });
    }
    const signal = AbortSignal.any([request.signal, this.#stopController.signal]);
    // The route that upgrades the connection takes this to open the socket (P7).
    const upgrade =
      route.kind === 'websocket'
        ? {
            upgrade: (events: WSEvents<WebSocket>) =>
              upgradeWebSocket(c, events as unknown as WSEvents<WebSocketLike>, {
                onError: (error: unknown) => {
                  this.#options.logger.warn({ err: error, route: route.id }, 'a socket failed');
                },
              }) as Promise<Response>,
          }
        : {};
    const result = await entry.handler({
      params,
      query,
      headers,
      body,
      request,
      signal,
      ...(tokenEpoch === undefined ? {} : { tokenEpoch }),
      ...(sessionSignal === undefined ? {} : { sessionSignal }),
      ...upgrade,
    });
    return this.#answer(entry, result);
  }

  /** What a request says when what it was let in with ended: a revoked device, or a web session. */
  #sessionEndedMessage(request: Request): string {
    return this.#requestDevices.has(request) ? 'The device was revoked' : 'The web session ended';
  }

  #answer(entry: HandlerEntry, result: unknown): Response {
    if (result instanceof Response) return result;
    if (entry.route.kind !== 'json') {
      throw new Error(
        `The route ${entry.route.id} is a stream and its handler must return a Response`,
      );
    }
    // The contract is the schema of the route: an answer that does not fit it is a bug of the handler.
    const checked = entry.route.response.safeParse(result);
    if (!checked.success) {
      throw new Error(
        `The answer of ${entry.route.id} does not fit its schema: ${checked.error.message}`,
      );
    }
    return Response.json(result);
  }
}

/** The route of a WebSocket upgrade request, if it is one. */
function websocketRouteOf(request: Request): AnyApiRoute | undefined {
  if (request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    return undefined;
  }
  const { pathname } = new URL(request.url);
  return WEBSOCKET_ROUTES.find((candidate) => candidate.pattern.test(pathname))?.route;
}

function corsHeaders(origin: string): Record<string, string> {
  return { 'access-control-allow-origin': origin, vary: 'Origin' };
}

/**
 * The error answer for any thrown value. A message of an unexpected failure never leaves the daemon,
 * and no message or detail carries an absolute path (the log has the whole text).
 */
function failure(error: unknown): Response {
  if (error instanceof ApiFailure) {
    return Response.json(
      apiError(error.code, redactPaths(error.message), redactDetails(error.details)),
      {
        status: apiErrorStatus(error.code),
        ...(error.headers === undefined ? {} : { headers: error.headers }),
      },
    );
  }
  const code = apiErrorCodeOf(error);
  const message =
    code !== 'internal' && isOTheaterError(error)
      ? error.message
      : 'The daemon failed this request';
  return Response.json(apiError(code, redactPaths(message)), { status: apiErrorStatus(code) });
}

function parsePart(schema: ZodType | undefined, value: unknown, where: string): never {
  if (schema === undefined) return undefined as never;
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data as never;
  throw new ApiFailure('invalid_input', `The ${where} of the request is not valid`, {
    details: invalidInputDetails(parsed.error),
  });
}

/** `?a=1&a=2&b=3` as `{ a: ['1', '2'], b: '3' }`: a key that comes once is a string, a repeated one a list. */
function queryOf(request: Request): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of new URL(request.url).searchParams) {
    const previous = out[key];
    if (previous === undefined) out[key] = value;
    else out[key] = Array.isArray(previous) ? [...previous, value] : [previous, value];
  }
  return out;
}

function headersOf(request: Request): Record<string, string> {
  return Object.fromEntries(request.headers.entries());
}

/**
 * Reads the body as JSON, never more than `max` bytes and never nested deeper than `maxDepth`
 * (`api.max_json_depth`): a deeper body is `400 invalid_input` with `details.reason`, not a parser
 * that overflows the stack into a 500.
 */
async function readJson(request: Request, max: number, maxDepth: number): Promise<unknown> {
  const tooLarge = (): ApiFailure =>
    new ApiFailure('payload_too_large', 'The request body is too large', {
      details: { maxBytes: max },
    });
  if (request.body === null) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  if (size === 0) return undefined;
  const text = Buffer.concat(chunks).toString('utf8');
  if (jsonDepthExceeds(text, maxDepth)) {
    throw new ApiFailure('invalid_input', 'The body of the request is nested too deep', {
      details: { reason: 'json_too_deep', maxDepth },
    });
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiFailure('invalid_input', 'The body of the request is not valid JSON');
  }
}
