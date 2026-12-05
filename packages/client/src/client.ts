// SPDX-License-Identifier: MPL-2.0
import {
  API_ROUTES,
  ApiErrorSchema,
  invalidInputDetails,
  isSupportedApiVersion,
  routePath,
  type AnyApiRoute,
  type ApiStatus,
  type CreateOrderBody,
  type DaemonId,
  type DirectPromoteBody,
  type OpenDirectBody,
  type ExtendOrderBody,
  type OrderValidity,
  type RouteBody,
  type RouteParams,
  type RouteQuery,
  type RouteResponse,
  type SaveFileBody,
  type ScenarioRef,
} from '@otheater/protocol';
import type { z } from 'zod';
import {
  ApiInputError,
  ApiNetworkError,
  ApiProtocolError,
  ApiRequestError,
  ApiVersionError,
  DaemonIdMismatchError,
  type ApiErrorContext,
} from './errors.js';
import { ChatSocket, type ChatSocketOptions, type WebSocketConstructor } from './chat-socket.js';
import { EventStream, type EventStreamOptions } from './event-stream.js';
import { networkDetail, parseJsonText, retryAfterSeconds, type FetchLike } from './http.js';
import { BrowserSocket, type BrowserSocketOptions } from './browser-socket.js';
import { TerminalSocket, type TerminalSocketOptions } from './terminal-socket.js';

/**
 * Typed REST client of one daemon (plan docs/17 P9). It is generic over the route registry of
 * `@otheater/protocol`: `client.call(route, { params, query, body, headers })` takes the types of
 * the route's schemas, sends `Authorization: Bearer`, and returns the answer parsed by the
 * route's `response` schema. It runs on `fetch` only, so it works in Node 24 and in a browser.
 */

export type { FetchLike } from './http.js';

/** Per-call deadline when nothing else says. [proposta] 30 s. */
export const DEFAULT_TIMEOUT_MS = 30_000;

export interface ApiClientOptions {
  /** Base URL of the daemon (`http://127.0.0.1:<port>`); a path prefix is kept (reverse proxy). */
  readonly url: string;
  /**
   * The API token. Sent as `Authorization: Bearer`, never logged and never put in an error.
   * Without it the client is in cookie mode (the web interface, P2b of docs/32): it sends no
   * `Authorization` and asks `fetch` for `credentials: 'same-origin'`, so the browser attaches the
   * session cookie (`ot_session`) the daemon set at `POST /v1/web/session`. [proposta]
   */
  readonly token?: string | undefined;
  /**
   * The id the list expects at this address (N168). It goes into every error, and
   * {@link ApiClient.connect} checks the daemon against it.
   */
  readonly daemonId?: DaemonId | undefined;
  readonly fetch?: FetchLike | undefined;
  /**
   * The socket class of `chat`, `terminal` and `browser` when a call does not give its own. Default: the
   * `WebSocket` of the runtime. Where `fetch` is pinned to a certificate (Phase 12, P18a), this is the
   * place of the same pin for the sockets (`pinnedWebSocket`, P21c, A6; N439). [proposta]
   */
  readonly webSocket?: WebSocketConstructor | undefined;
  /** Deadline of one call in milliseconds; `0` means none. Default {@link DEFAULT_TIMEOUT_MS}. */
  readonly timeoutMs?: number | undefined;
}

/** What every call accepts besides the parts of its route. */
export interface CallControl {
  /** Aborts the call: it fails with an `ApiNetworkError` of reason `aborted`. */
  readonly signal?: AbortSignal | undefined;
  /** Overrides the client's deadline for this call; `0` means none. */
  readonly timeoutMs?: number | undefined;
}

/** What the commands of a play or an attempt accept besides the usual call control (N176). */
export interface CommandControl extends CallControl {
  /** Sent as `Idempotency-Key`: a repeat of the command with it does not repeat the effect. */
  readonly idempotencyKey?: string | undefined;
}

function commandHeaders(control: CommandControl): {
  readonly headers?: { readonly 'idempotency-key': string };
} {
  return control.idempotencyKey === undefined
    ? {}
    : { headers: { 'idempotency-key': control.idempotencyKey } };
}

function callControlOf(control: CommandControl): CallControl {
  return {
    ...(control.signal === undefined ? {} : { signal: control.signal }),
    ...(control.timeoutMs === undefined ? {} : { timeoutMs: control.timeoutMs }),
  };
}

/** An object with no keys: it is assignable to a type exactly when all its keys are optional. */
type Empty = Record<string, never>;

/** The request headers of a route as its schema types them (lower-case keys). */
export type RouteHeaders<R extends AnyApiRoute> = R['headers'] extends z.ZodType
  ? z.input<R['headers']>
  : undefined;

type ParamsPart<R extends AnyApiRoute> = R['params'] extends z.ZodType
  ? { readonly params: RouteParams<R> }
  : { readonly params?: undefined };

type QueryPart<R extends AnyApiRoute> = R['query'] extends z.ZodType
  ? Empty extends RouteQuery<R>
    ? { readonly query?: RouteQuery<R> }
    : { readonly query: RouteQuery<R> }
  : { readonly query?: undefined };

type BodyPart<R extends AnyApiRoute> = R['body'] extends z.ZodType
  ? { readonly body: RouteBody<R> }
  : { readonly body?: undefined };

type HeadersPart<R extends AnyApiRoute> = R['headers'] extends z.ZodType
  ? Empty extends RouteHeaders<R>
    ? { readonly headers?: RouteHeaders<R> }
    : { readonly headers: RouteHeaders<R> }
  : { readonly headers?: undefined };

/** The options of a call to route `R`: each part the route has is typed by its schema. */
export type CallOptions<R extends AnyApiRoute> = CallControl &
  ParamsPart<R> &
  QueryPart<R> &
  BodyPart<R> &
  HeadersPart<R>;

/** The options argument is required exactly when the route has a required part. */
export type CallArgs<R extends AnyApiRoute> =
  Empty extends CallOptions<R> ? [options?: CallOptions<R>] : [options: CallOptions<R>];

/** The same options, as the code that sends them sees them. */
interface RuntimeCallOptions extends CallControl {
  readonly params?: Readonly<Record<string, string | number>> | undefined;
  readonly query?: Readonly<Record<string, unknown>> | undefined;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

export class ApiClient {
  /** Base URL with no trailing slash. */
  readonly url: string;
  /** The daemon the client was told it talks to, when the list knew it. */
  readonly daemonId: DaemonId | undefined;
  /** How the client signs in: `bearer` (it has a token) or `cookie` (the browser's session cookie). */
  readonly auth: 'bearer' | 'cookie';
  readonly #token: string | undefined;
  readonly #fetch: FetchLike;
  readonly #webSocket: WebSocketConstructor | undefined;
  readonly #timeoutMs: number;

  constructor(options: ApiClientOptions) {
    this.url = options.url.replace(/\/+$/, '');
    this.#token = options.token;
    this.auth = options.token === undefined ? 'cookie' : 'bearer';
    this.daemonId = options.daemonId;
    this.#fetch = options.fetch ?? ((url, init) => globalThis.fetch(url, init));
    this.#webSocket = options.webSocket;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /**
   * Calls a `json` route. Resolves with the answer parsed by the route's `response` schema, or
   * rejects with an {@link ApiRequestError} (an error answer of the API), an
   * {@link ApiProtocolError} (an answer outside the contract), an {@link ApiNetworkError} (no
   * answer) or an {@link ApiInputError} (the input does not fit the route; nothing was sent).
   * `sse` and `websocket` routes are not calls: they have their own clients (P10).
   */
  async call<R extends AnyApiRoute>(route: R, ...args: CallArgs<R>): Promise<RouteResponse<R>> {
    const options = (args[0] ?? {}) as RuntimeCallOptions;
    if (route.kind !== 'json') {
      throw new TypeError(
        `Route ${route.id} is a ${route.kind} route: it does not go through call()`,
      );
    }
    const context: ApiErrorContext = { daemonId: this.daemonId, routeId: route.id };
    const request = this.#prepare(route, options, context);
    const { response, text } = await this.#send(route, request, options, context);
    return this.#interpret(route, response, text, context) as RouteResponse<R>;
  }

  /** `GET /v1/status`. */
  status(options: CallControl = {}): Promise<ApiStatus> {
    return this.call(API_ROUTES.getStatus, options);
  }

  /**
   * `POST /v1/folders/inspect` (N332): what a folder is (`missing`, `empty`, `files`, `repo`,
   * `inside_repo`), its repository, and the `projects.init.mode` in force. It changes nothing.
   */
  inspectFolder(
    path: string,
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.inspectFolder>> {
    return this.call(API_ROUTES.inspectFolder, { body: { path }, ...options });
  }

  /** `GET /v1/scenario-templates` (Phase 11c, P8): the templates the enabled bundles brought. */
  listScenarioTemplates(
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.listScenarioTemplates>> {
    return this.call(API_ROUTES.listScenarioTemplates, options);
  }

  /**
   * `POST /v1/scenarios` with a `template` (Phase 11c, P8): opens a scenario from a template of a
   * bundle (`<bundle>/<id>`). `fields` are the values of what the template asks for; the rest of
   * the body is what `openScenario` takes. Pass an `idempotencyKey` to make a retry safe.
   */
  openScenarioFromTemplate(
    template: string,
    body: Omit<RouteBody<typeof API_ROUTES.openScenario>, 'template'> = {},
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.openScenario>> {
    return this.call(API_ROUTES.openScenario, {
      body: { ...body, template },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  // ---- pause, resume and cancel (Phase 7, P2, N176) ----

  /** `POST /v1/plays/:playId/pause`: the play opens nothing new; `mode` overrides `pause.mode`. */
  pausePlay(
    playId: string,
    options: CommandControl & {
      readonly mode?: 'drain' | 'interrupt' | undefined;
      readonly reason?: string | undefined;
    } = {},
  ): Promise<RouteResponse<typeof API_ROUTES.pausePlay>> {
    const { mode, reason, ...control } = options;
    const body = {
      ...(mode === undefined ? {} : { mode }),
      ...(reason === undefined ? {} : { reason }),
    };
    return this.call(API_ROUTES.pausePlay, {
      params: { playId },
      body: Object.keys(body).length === 0 ? undefined : body,
      ...commandHeaders(control),
      ...callControlOf(control),
    });
  }

  /** `POST /v1/plays/:playId/resume`. */
  resumePlay(
    playId: string,
    options: CommandControl & { readonly reason?: string | undefined } = {},
  ): Promise<RouteResponse<typeof API_ROUTES.resumePlay>> {
    const { reason, ...control } = options;
    return this.call(API_ROUTES.resumePlay, {
      params: { playId },
      body: reason === undefined ? undefined : { reason },
      ...commandHeaders(control),
      ...callControlOf(control),
    });
  }

  /** `POST /v1/attempts/:attemptId/pause`: an Actor in flight stops with its checkpoint saved. */
  pauseAttempt(
    attemptId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.pauseAttempt>> {
    return this.call(API_ROUTES.pauseAttempt, {
      params: { attemptId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/attempts/:attemptId/resume`: resumes by the policy of the cause `paused`. */
  resumeAttempt(
    attemptId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.resumeAttempt>> {
    return this.call(API_ROUTES.resumeAttempt, {
      params: { attemptId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/attempts/:attemptId/cancel`: ends the Actor as cancelled; the Director judges. */
  cancelAttempt(
    attemptId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.cancelAttempt>> {
    return this.call(API_ROUTES.cancelAttempt, {
      params: { attemptId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  // ---- orders (Phase 7, P15) ----

  /** `POST /v1/orders`: gives an order (an instruction, a rule or a suspension). */
  createOrder(
    body: CreateOrderBody,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.createOrder>> {
    return this.call(API_ROUTES.createOrder, {
      body,
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/orders/:orderId/extend`: changes the validity (`for` counts from the current end). */
  extendOrder(
    orderId: string,
    validity: ExtendOrderBody['validity'],
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.extendOrder>> {
    return this.call(API_ROUTES.extendOrder, {
      params: { orderId },
      body: { validity },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /**
   * `POST /v1/orders/:orderId/suspend`: gives a local suspension that takes a global order out of
   * one scenario. The order itself is not touched.
   */
  suspendOrder(
    orderId: string,
    body: {
      readonly scenarioId: string;
      readonly text?: string | undefined;
      readonly validity?: OrderValidity | undefined;
    },
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.suspendOrder>> {
    return this.call(API_ROUTES.suspendOrder, {
      params: { orderId },
      body: {
        scenarioId: body.scenarioId,
        ...(body.text === undefined ? {} : { text: body.text }),
        ...(body.validity === undefined ? {} : { validity: body.validity }),
      },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/orders/:orderId/revoke`: ends the order for good, with the reason. */
  revokeOrder(
    orderId: string,
    reason: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.revokeOrder>> {
    return this.call(API_ROUTES.revokeOrder, {
      params: { orderId },
      body: { reason },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  // ---- workflows (Phase 11b, P10b) ----

  /** `POST /v1/workflows/validate`: checks a definition; the answer is 200 with the issues when it is not valid. */
  validateWorkflow(
    body: RouteBody<typeof API_ROUTES.validateWorkflow>,
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.validateWorkflow>> {
    return this.call(API_ROUTES.validateWorkflow, { body, ...options });
  }

  /** `POST /v1/workflows/simulate`: walks a definition without running a step. */
  simulateWorkflow(
    body: RouteBody<typeof API_ROUTES.simulateWorkflow>,
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.simulateWorkflow>> {
    return this.call(API_ROUTES.simulateWorkflow, { body, ...options });
  }

  /** `POST /v1/workflows`: validates and saves a version of the library. */
  saveWorkflow(
    body: RouteBody<typeof API_ROUTES.saveWorkflow>,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.saveWorkflow>> {
    return this.call(API_ROUTES.saveWorkflow, {
      body,
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `GET /v1/workflows`: the versions of the library. */
  listWorkflows(
    query: RouteQuery<typeof API_ROUTES.listWorkflows> = {},
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.listWorkflows>> {
    return this.call(API_ROUTES.listWorkflows, { query, ...options });
  }

  /** `GET /v1/workflows/:workflowId/versions/:version`: one version with its definition. */
  getWorkflowVersion(
    workflowId: string,
    version: string,
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.getWorkflowVersion>> {
    return this.call(API_ROUTES.getWorkflowVersion, {
      params: { workflowId, version },
      ...options,
    });
  }

  /** `POST /v1/workflows/:workflowId/versions/:version/activate`. */
  activateWorkflow(
    workflowId: string,
    version: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.activateWorkflow>> {
    return this.call(API_ROUTES.activateWorkflow, {
      params: { workflowId, version },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/workflows/:workflowId/versions/:version/deactivate`. */
  deactivateWorkflow(
    workflowId: string,
    version: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.deactivateWorkflow>> {
    return this.call(API_ROUTES.deactivateWorkflow, {
      params: { workflowId, version },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `GET /v1/workflows/:workflowId/diff`: what changed between two saved versions. */
  diffWorkflow(
    workflowId: string,
    from: string,
    to: string,
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.diffWorkflow>> {
    return this.call(API_ROUTES.diffWorkflow, {
      params: { workflowId },
      query: { from, to },
      ...options,
    });
  }

  /**
   * `POST /v1/bundles/install` (Phase 11c, P5): without `approvedHash` it only previews; with the
   * hash of the preview it installs.
   */
  installBundle(
    body: RouteBody<typeof API_ROUTES.installBundle>,
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.installBundle>> {
    return this.call(API_ROUTES.installBundle, { body, ...options });
  }

  /** `POST /v1/bundles/validate` (Phase 11c, P15): the checks of the installer on a folder, installing nothing. */
  validateBundle(
    body: RouteBody<typeof API_ROUTES.validateBundle>,
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.validateBundle>> {
    return this.call(API_ROUTES.validateBundle, { body, ...options });
  }

  /** `GET /v1/bundles`. */
  listBundles(options: CallControl = {}): Promise<RouteResponse<typeof API_ROUTES.listBundles>> {
    return this.call(API_ROUTES.listBundles, options);
  }

  /** `GET /v1/bundles/:bundleId`. */
  getBundle(
    bundleId: string,
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.getBundle>> {
    return this.call(API_ROUTES.getBundle, { params: { bundleId }, ...options });
  }

  /** `DELETE /v1/bundles/:bundleId`. */
  removeBundle(
    bundleId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.removeBundle>> {
    return this.call(API_ROUTES.removeBundle, {
      params: { bundleId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/bundles/:bundleId/enable`. */
  enableBundle(
    bundleId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.enableBundle>> {
    return this.call(API_ROUTES.enableBundle, {
      params: { bundleId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/bundles/:bundleId/disable`. */
  disableBundle(
    bundleId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.disableBundle>> {
    return this.call(API_ROUTES.disableBundle, {
      params: { bundleId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /**
   * `POST /v1/schedules` (Phase 9b, P10): without `confirm: true` it answers the draft, with the
   * first moment, and writes nothing; with it the schedule is saved.
   */
  createSchedule(
    body: RouteBody<typeof API_ROUTES.createSchedule>,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.createSchedule>> {
    return this.call(API_ROUTES.createSchedule, {
      body,
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `GET /v1/schedules`. */
  listSchedules(
    query: RouteQuery<typeof API_ROUTES.listSchedules> = {},
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.listSchedules>> {
    return this.call(API_ROUTES.listSchedules, { query, ...options });
  }

  /** `GET /v1/schedules/:scheduleId`. */
  getSchedule(
    scheduleId: string,
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.getSchedule>> {
    return this.call(API_ROUTES.getSchedule, { params: { scheduleId }, ...options });
  }

  /** `PATCH /v1/schedules/:scheduleId`: the trigger, the time zone or the rules. */
  updateSchedule(
    scheduleId: string,
    body: RouteBody<typeof API_ROUTES.updateSchedule>,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.updateSchedule>> {
    return this.call(API_ROUTES.updateSchedule, {
      params: { scheduleId },
      body,
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/schedules/:scheduleId/pause`. */
  pauseSchedule(
    scheduleId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.pauseSchedule>> {
    return this.call(API_ROUTES.pauseSchedule, {
      params: { scheduleId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/schedules/:scheduleId/resume`. */
  resumeSchedule(
    scheduleId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.resumeSchedule>> {
    return this.call(API_ROUTES.resumeSchedule, {
      params: { scheduleId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `DELETE /v1/schedules/:scheduleId`. */
  deleteSchedule(
    scheduleId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.deleteSchedule>> {
    return this.call(API_ROUTES.deleteSchedule, {
      params: { scheduleId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/schedules/:scheduleId/run`: fires the schedule now, whatever its next moment. */
  runSchedule(
    scheduleId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.runSchedule>> {
    return this.call(API_ROUTES.runSchedule, {
      params: { scheduleId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `GET /v1/schedules/:scheduleId/runs`: the history of the moments of one schedule, the newest first. */
  listScheduleRuns(
    scheduleId: string,
    query: RouteQuery<typeof API_ROUTES.listScheduleRuns> = {},
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.listScheduleRuns>> {
    return this.call(API_ROUTES.listScheduleRuns, {
      params: { scheduleId },
      query,
      ...options,
    });
  }

  /** `GET /v1/workflow-bindings`. */
  listWorkflowBindings(
    query: RouteQuery<typeof API_ROUTES.listWorkflowBindings> = {},
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.listWorkflowBindings>> {
    return this.call(API_ROUTES.listWorkflowBindings, { query, ...options });
  }

  /** `POST /v1/workflow-bindings`: binds a scenario to a workflow; without `triggers` it takes the definition's. */
  bindWorkflow(
    body: RouteBody<typeof API_ROUTES.bindWorkflow>,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.bindWorkflow>> {
    return this.call(API_ROUTES.bindWorkflow, {
      body,
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/workflow-bindings/:bindingId/pause`. */
  pauseWorkflowBinding(
    bindingId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.pauseWorkflowBinding>> {
    return this.call(API_ROUTES.pauseWorkflowBinding, {
      params: { bindingId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/workflow-bindings/:bindingId/resume`. */
  resumeWorkflowBinding(
    bindingId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.resumeWorkflowBinding>> {
    return this.call(API_ROUTES.resumeWorkflowBinding, {
      params: { bindingId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/workflow-bindings/:bindingId/stop`. */
  stopWorkflowBinding(
    bindingId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.stopWorkflowBinding>> {
    return this.call(API_ROUTES.stopWorkflowBinding, {
      params: { bindingId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `GET /v1/workflow-runs`: the runs of workflows, with the version each is in and was born in. */
  listWorkflowRuns(
    query: RouteQuery<typeof API_ROUTES.listWorkflowRuns> = {},
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.listWorkflowRuns>> {
    return this.call(API_ROUTES.listWorkflowRuns, { query, ...options });
  }

  /**
   * The handshake: asks `GET /v1/status` and checks what comes back. A different `daemonId` from
   * the one the client was told is a {@link DaemonIdMismatchError} (N168), and an API version
   * this build does not speak is an {@link ApiVersionError}. Resolves with the status.
   */
  async connect(options: CallControl = {}): Promise<ApiStatus> {
    const status = await this.status(options);
    if (this.daemonId !== undefined && status.daemonId !== this.daemonId) {
      throw new DaemonIdMismatchError(
        { expected: this.daemonId, actual: status.daemonId },
        new URL(this.url).origin,
      );
    }
    if (!isSupportedApiVersion(status.apiVersion)) {
      throw new ApiVersionError(status.apiVersion, { daemonId: this.daemonId });
    }
    return status;
  }

  /**
   * The event stream of this daemon (`GET /v1/events`), with the filters, cursor and backoff of
   * `options`. It is not started: add the listeners, then call `start()`. The token stays in the
   * client and goes only in `Authorization`; without a token the stream is in cookie mode. [proposta]
   */
  events(options: EventStreamOptions = {}): EventStream {
    return new EventStream(
      { url: this.url, token: this.#token, daemonId: this.daemonId, fetch: this.#fetch },
      options,
    );
  }

  /**
   * The chat socket of a scenario of this daemon. It is not started: add the listeners, then call
   * `start()`. Each connection gets its ticket by `POST /v1/chat-tickets` with this client's token (or its cookie).
   * `webSocket` replaces the runtime's `WebSocket` (tests, or a runtime that has none). [proposta]
   */
  chat(
    scenarioId: string,
    options: ChatSocketOptions & { readonly webSocket?: WebSocketConstructor | undefined } = {},
  ): ChatSocket {
    const { webSocket, ...rest } = options;
    return new ChatSocket(
      {
        url: this.url,
        daemonId: this.daemonId,
        webSocket: webSocket ?? this.#webSocket,
        createTicket: (id, signal) =>
          this.call(API_ROUTES.createChatTicket, { body: { scenarioId: id }, signal }),
      },
      scenarioId,
      rest,
    );
  }

  /**
   * The terminal socket of a scenario of this daemon (Phase 12, P13b). It is not started: add the
   * listeners, then call `start()`. Each connection gets its ticket by `POST /v1/terminal-tickets`
   * with this client's token (or its cookie), as the chat does. `webSocket` replaces the runtime's
   * `WebSocket` (tests, or a runtime that has none). [proposta]
   */
  terminal(
    scenarioId: string,
    options: TerminalSocketOptions & { readonly webSocket?: WebSocketConstructor | undefined } = {},
  ): TerminalSocket {
    const { webSocket, ...rest } = options;
    return new TerminalSocket(
      {
        url: this.url,
        daemonId: this.daemonId,
        webSocket: webSocket ?? this.#webSocket,
        createTicket: (id, signal) =>
          this.call(API_ROUTES.createTerminalTicket, { body: { scenarioId: id }, signal }),
      },
      scenarioId,
      rest,
    );
  }

  /**
   * The browser screen socket of a scenario of this daemon (Phase 12, P16): the frames of the page
   * the agent works in, and the control of it. It is not started: add the listeners, then call
   * `start()` and `send({ type: 'watch' })`. Each connection gets its ticket by
   * `POST /v1/browser-tickets` with this client's token (or its cookie), as the chat does.
   * `webSocket` replaces the runtime's `WebSocket` (tests, or a runtime that has none). [proposta]
   */
  browser(
    scenarioId: string,
    options: BrowserSocketOptions & { readonly webSocket?: WebSocketConstructor | undefined } = {},
  ): BrowserSocket {
    const { webSocket, ...rest } = options;
    return new BrowserSocket(
      {
        url: this.url,
        daemonId: this.daemonId,
        webSocket: webSocket ?? this.#webSocket,
        createTicket: (id, signal) =>
          this.call(API_ROUTES.createBrowserTicket, { body: { scenarioId: id }, signal }),
      },
      scenarioId,
      rest,
    );
  }

  // ---- direct sessions with an Actor (Phase 7, P19) ----

  /** `POST /v1/scenarios/:scenarioId/direct`: opens a session, or asks to confirm `scenario`. */
  openDirectSession(
    scenarioId: string,
    body: OpenDirectBody = {},
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.openDirectSession>> {
    return this.call(API_ROUTES.openDirectSession, {
      params: { scenarioId },
      body,
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `GET /v1/scenarios/:scenarioId/direct`: the open sessions and the last closed ones. */
  listDirectSessions(
    scenarioId: string,
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.listDirectSessions>> {
    return this.call(API_ROUTES.listDirectSessions, { params: { scenarioId }, ...options });
  }

  /** `GET /v1/direct/:sessionId`: the session with what was said and done in it. */
  getDirectSession(
    sessionId: string,
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.getDirectSession>> {
    return this.call(API_ROUTES.getDirectSession, { params: { sessionId }, ...options });
  }

  /** `POST /v1/direct/:sessionId/messages`: a message for the Actor; the turn runs in the background. */
  sendDirectMessage(
    sessionId: string,
    text: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.sendDirectMessage>> {
    return this.call(API_ROUTES.sendDirectMessage, {
      params: { sessionId },
      body: { text },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/direct/:sessionId/commands`: a `/` command of the Executor's client. */
  runDirectCommand(
    sessionId: string,
    text: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.runDirectCommand>> {
    return this.call(API_ROUTES.runDirectCommand, {
      params: { sessionId },
      body: { text },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `GET /v1/scenarios/:scenarioId/permissions`: the permission questions that wait for the Producer (P15, D6). */
  listPermissions(
    scenarioId: string,
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.listPermissions>> {
    return this.call(API_ROUTES.listPermissions, { params: { scenarioId }, ...options });
  }

  /** `POST /v1/permissions/:requestId/answer`: the Producer allows (once) or rejects; the session resumes (P15, D6). */
  answerPermission(
    requestId: string,
    answer: 'allow' | 'reject',
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.answerPermission>> {
    return this.call(API_ROUTES.answerPermission, {
      params: { requestId },
      body: { answer },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/direct/:sessionId/cancel`: stops the turn in flight (the session stays open). */
  cancelDirectTurn(
    sessionId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.cancelDirectTurn>> {
    return this.call(API_ROUTES.cancelDirectTurn, {
      params: { sessionId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/direct/:sessionId/close`: closes the session and settles its work. */
  closeDirectSession(
    sessionId: string,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.closeDirectSession>> {
    return this.call(API_ROUTES.closeDirectSession, {
      params: { sessionId },
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** `POST /v1/direct/:sessionId/promote`: the result becomes a demand (an idea) or a piece (a play). */
  promoteDirectSession(
    sessionId: string,
    body: DirectPromoteBody,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.promoteDirectSession>> {
    return this.call(API_ROUTES.promoteDirectSession, {
      params: { sessionId },
      body,
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  /** The global reference of a scenario of this daemon (N168). Needs the id of the daemon. */
  scenarioRef(scenarioId: string): ScenarioRef {
    if (this.daemonId === undefined) {
      throw new TypeError('This client does not know the id of its daemon: connect first');
    }
    return { daemonId: this.daemonId, scenarioId };
  }

  /**
   * `GET /v1/scenarios/:scenarioId/files` (Phase 12, P12c): one folder of the worktree of a
   * demand, folders first, by cursor.
   */
  listFiles(
    scenarioId: string,
    query: RouteQuery<typeof API_ROUTES.listFiles> = {},
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.listFiles>> {
    return this.call(API_ROUTES.listFiles, { params: { scenarioId }, query, ...options });
  }

  /** `GET /v1/scenarios/:scenarioId/files/content`: one file of the worktree (text or base64). */
  getFileContent(
    scenarioId: string,
    query: RouteQuery<typeof API_ROUTES.getFileContent>,
    options: CallControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.getFileContent>> {
    return this.call(API_ROUTES.getFileContent, { params: { scenarioId }, query, ...options });
  }

  /**
   * `PUT /v1/scenarios/:scenarioId/files/content`: saves one text file. With `expectedVersion` a
   * file that changed on disk is refused (409 `changed_on_disk`); `overwrite` saves anyway.
   */
  putFileContent(
    scenarioId: string,
    body: SaveFileBody,
    options: CommandControl = {},
  ): Promise<RouteResponse<typeof API_ROUTES.putFileContent>> {
    return this.call(API_ROUTES.putFileContent, {
      params: { scenarioId },
      body,
      ...commandHeaders(options),
      ...callControlOf(options),
    });
  }

  #prepare(
    route: AnyApiRoute,
    options: RuntimeCallOptions,
    context: ApiErrorContext,
  ): { url: string; init: RequestInit & { headers: Headers } } {
    const checks = [
      [
        'params',
        route.params,
        route.params === undefined ? options.params : (options.params ?? {}),
      ],
      ['query', route.query, route.query === undefined ? options.query : (options.query ?? {})],
      ['body', route.body, options.body],
    ] as const;
    for (const [part, schema, value] of checks) this.#validate(part, schema, value, context);

    const headers = new Headers();
    const given = Object.fromEntries(
      Object.entries(options.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]),
    );
    this.#validate(
      'headers',
      route.headers,
      route.headers === undefined ? options.headers : given,
      context,
    );
    for (const [name, value] of Object.entries(given)) headers.set(name, value);
    headers.set('accept', 'application/json');
    if (this.#token !== undefined) headers.set('authorization', `Bearer ${this.#token}`);

    const url = new URL(`${this.url}${routePath(route, options.params ?? {})}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      for (const item of Array.isArray(value) ? (value as unknown[]) : [value]) {
        if (item !== undefined) url.searchParams.append(key, queryValue(item));
      }
    }
    const init: RequestInit & { headers: Headers } = {
      method: route.method,
      headers,
      redirect: 'manual',
      // Cookie mode: the session cookie goes to the daemon's own origin only.
      ...(this.#token === undefined ? { credentials: 'same-origin' as const } : {}),
    };
    if (options.body !== undefined) {
      headers.set('content-type', 'application/json');
      init.body = JSON.stringify(options.body);
    }
    return { url: url.toString(), init };
  }

  #validate(
    part: 'params' | 'query' | 'headers' | 'body',
    schema: z.ZodType | undefined,
    value: unknown,
    context: ApiErrorContext,
  ): void {
    if (schema === undefined) {
      if (value !== undefined) {
        throw new ApiInputError(
          { part, issues: [{ path: [], message: `this route takes no ${part}` }] },
          context,
        );
      }
      return;
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new ApiInputError({ part, issues: invalidInputDetails(parsed.error).issues }, context);
    }
  }

  async #send(
    route: AnyApiRoute,
    request: { url: string; init: RequestInit },
    options: RuntimeCallOptions,
    context: ApiErrorContext,
  ): Promise<{ response: Response; text: string }> {
    const origin = new URL(request.url).origin;
    const timeoutMs = options.timeoutMs ?? this.#timeoutMs;
    const timeout = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
    const signals = [options.signal, timeout].filter(
      (signal): signal is AbortSignal => signal !== undefined,
    );
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    try {
      const response = await this.#fetch(request.url, {
        ...request.init,
        ...(signal === undefined ? {} : { signal }),
      });
      return { response, text: await response.text() };
    } catch (cause) {
      const reason =
        options.signal?.aborted === true
          ? 'aborted'
          : timeout?.aborted === true
            ? 'timeout'
            : 'connection';
      throw new ApiNetworkError(
        { reason, origin, ...(reason === 'connection' ? networkDetail(cause) : {}) },
        { ...context, routeId: route.id },
        { cause },
      );
    }
  }

  #interpret(
    route: AnyApiRoute,
    response: Response,
    text: string,
    context: ApiErrorContext,
  ): unknown {
    const status = response.status;
    const body = parseJsonText(text);
    if (response.ok) {
      if (!body.ok) throw new ApiProtocolError({ reason: 'invalid_json', status }, context);
      const parsed = route.response.safeParse(body.value);
      if (!parsed.success) {
        throw new ApiProtocolError(
          { reason: 'invalid_response', status, issues: invalidInputDetails(parsed.error).issues },
          context,
        );
      }
      return parsed.data;
    }
    const error = body.ok ? ApiErrorSchema.safeParse(body.value) : undefined;
    if (error?.success !== true) {
      throw new ApiProtocolError({ reason: 'invalid_error_body', status }, context);
    }
    throw new ApiRequestError(
      {
        status,
        body: error.data.error,
        retryAfterSeconds: retryAfterSeconds(response.headers.get('retry-after')),
      },
      context,
    );
  }
}

/** A query value as text; an array is sent as repeated keys by the caller. */
function queryValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return JSON.stringify(value);
}
