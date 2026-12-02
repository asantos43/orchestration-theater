// SPDX-License-Identifier: MPL-2.0
import {
  ApiClient,
  DaemonStores,
  LayoutStore,
  LocalLayoutPersistence,
  type FetchLike,
} from '@otheater/client';
import {
  apiError,
  sseMessageOf,
  type ApiDecision,
  type ApiEventEnvelope,
  type ApiFileEntry,
  type ApiFilesTarget,
  type ApiPlay,
  type ApiPlayDetail,
  type ApiProfile,
  type ApiQuotaStatus,
  type ApiScenario,
  type FilesEditMode,
} from '@otheater/protocol';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { App } from './App.js';
import { ApiContext } from './api-context.js';
import { LayoutStoreContext, TabRegistryContext } from './context.js';
import { createWebI18n, type Locale } from './i18n.js';
import { WEB_STORES_OPTIONS, type ApiSession } from './session.js';
import { createStorageLayoutFile, type KeyValueStorage } from './storage.js';
import type { TabRegistry } from './registry.js';
import { createDefaultTabRegistry } from './tabs.js';
import { installDomStubs } from './dom-stubs.test-support.js';

/** A storage that lives in memory: a test never touches the storage of the browser. */
export function memoryStorage(): KeyValueStorage {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}

const T0 = 1_700_000_000_000;
const FAKE_DAEMON_ID = '3f0c9b52-6d5e-4b8e-9d57-0a1b2c3d4e5f';

/** What the fake daemon saw of a request: for the tests of the cookie mode. */
export interface FakeRequest {
  readonly method: string;
  readonly path: string;
  /** The query string, with no `?`. */
  readonly query: string;
  readonly headers: Headers;
  readonly credentials: RequestCredentials | undefined;
}

/** A request as an added route of the {@link FakeDaemon} sees it. */
export interface FakeRouteCall {
  readonly method: string;
  readonly url: URL;
  /** The JSON body, when there is one. */
  readonly body: unknown;
}

/** A scenario of the daemon with the fields a test does not care about filled in. */
export function fakeScenario(id: string, extra: Partial<ApiScenario> = {}): ApiScenario {
  return {
    id,
    kind: 'project',
    flowId: 'default',
    name: `Scenario ${id}`,
    folder: `/work/${id}`,
    profile: 'software',
    baseBranch: 'main',
    originScenarioId: null,
    directorState: 'active',
    state: 'active',
    createdAt: T0,
    updatedAt: T0,
    ...extra,
  };
}

/** An open play (`finishedAt: null`) unless `extra` says otherwise. */
export function fakePlay(id: string, scenarioId: string, extra: Partial<ApiPlay> = {}): ApiPlay {
  return {
    id,
    scenarioId,
    need: 'a need',
    flowId: 'software',
    flowVersion: 1,
    state: 'PLANNING',
    counters: {},
    parentPlayId: null,
    createdAt: T0,
    updatedAt: T0,
    finishedAt: null,
    paused: false,
    ...extra,
  };
}

/** A pending decision of a scenario. */
export function fakeDecision(id: string, scenarioId: string): ApiDecision {
  return {
    id,
    scenarioId,
    playId: null,
    kind: 'script_review',
    input: {},
    answer: null,
    decidedBy: null,
    state: 'pending',
    createdAt: T0,
    updatedAt: T0,
    decidedAt: null,
  };
}

/** A demand of a play, with the fields a test does not care about filled in. */
export function fakeDemand(
  playId: string,
  id: string,
  state: ApiPlayDetail['demands'][number]['state'] = 'pending',
  extra: Partial<ApiPlayDetail['demands'][number]> = {},
): ApiPlayDetail['demands'][number] {
  return {
    playId,
    id,
    title: `Demand ${id}`,
    description: '',
    dependsOn: [],
    contract: { inputs: [], outputs: [] },
    expectedFiles: [],
    complexity: 'low',
    specialty: null,
    timeoutMin: 30,
    acceptanceCriteria: [],
    verify: [],
    verifyWaiver: null,
    state,
    createdAt: T0,
    updatedAt: T0,
    ...extra,
  };
}

/** The quota of an account: ok, with no window, unless `extra` says otherwise. */
export function fakeQuota(profile: string, extra: Partial<ApiQuotaStatus> = {}): ApiQuotaStatus {
  return {
    profile,
    state: 'ok',
    cause: null,
    untilReset: null,
    windows: [],
    observedAt: null,
    nearLimitWindow: null,
    reason: 'ok',
    authorizes: true,
    ...extra,
  };
}

/** An account as `GET /v1/profiles` lists it, with its quota. */
export function fakeProfile(quota: ApiQuotaStatus): ApiProfile {
  const [client = 'codex', name = 'main'] = quota.profile.split('/');
  return {
    profile: {
      id: quota.profile,
      client,
      name,
      kind: 'token_plan',
      provider: 'openai',
      state: 'active',
      dir: `/profiles/${quota.profile}`,
      secretRef: null,
      noticeAcceptedAt: null,
      createdAt: T0,
      updatedAt: T0,
      removedAt: null,
    },
    hasSecret: false,
    executors: { valid: 1, invalid: 0 },
    quota,
  };
}

/** An event of the log (the id says the order; the timestamp is `T0 + id`). */
export function fakeEvent(
  id: number,
  type: string,
  payload: ApiEventEnvelope['payload'],
  where: { scenarioId?: string; playId?: string } = {},
): ApiEventEnvelope {
  return {
    id,
    timestamp: T0 + id,
    type,
    schemaVersion: 1,
    payload,
    ...(where.scenarioId === undefined ? {} : { scenarioId: where.scenarioId }),
    ...(where.playId === undefined ? {} : { playId: where.playId }),
    daemonId: FAKE_DAEMON_ID,
  };
}

/** `scenario.created`, as the daemon writes it to the log. */
export function scenarioCreatedEvent(id: number, scenario: ApiScenario): ApiEventEnvelope {
  return {
    id,
    timestamp: T0 + id,
    type: 'scenario.created',
    schemaVersion: 1,
    payload: {
      scenarioId: scenario.id,
      type: scenario.kind,
      flow: scenario.flowId,
      name: scenario.name,
      folder: scenario.folder,
    },
    scenarioId: scenario.id,
    daemonId: FAKE_DAEMON_ID,
  };
}

/**
 * A stand-in for the daemon behind `fetch`, for the tests of the panels that read the API (P2b of
 * docs/32). It answers what the hub of the client reads (`status`, the lists of scenarios, plays
 * and decisions, the accounts, the detail of a play, empty orders), `POST /v1/web/session` and `GET /v1/events`, and
 * checks the session as the real guard does for a page: with no cookie, a refusal. Nothing real
 * runs: no socket, no network.
 */
export class FakeDaemon {
  scenarios: ApiScenario[] = [];
  plays: ApiPlay[] = [];
  readonly decisions = new Map<string, ApiDecision[]>();
  /** The detail of a play (`GET /v1/plays/:id`), by play id: its demands and stages. */
  readonly details = new Map<string, ApiPlayDetail>();
  /** The accounts `GET /v1/profiles` lists, with their quotas. */
  profiles: ApiProfile[] = [];
  /**
   * What the routes with no model here answer, by exact path (the query is ignored): a body, or a
   * list of events for a trajectory (`{ items, nextCursor }`). A path with no entry answers 404.
   */
  readonly answers = new Map<string, unknown>();
  /** The newest id of the event log: the first frame of a stream. */
  head = 0;
  /** The codes `POST /v1/web/session` takes (each works once). */
  readonly codes = new Set<string>();
  /** Whether the "browser" holds the session cookie. `true` from the start unless a test says. */
  hasSession = true;
  readonly requests: FakeRequest[] = [];
  /**
   * Routes a test adds (the workflows of P15b have `FakeWorkflows`): asked after the session check and
   * before the built-in routes; answers `undefined` for a request that is not its own.
   */
  readonly routes: ((request: FakeRouteCall) => Response | undefined)[] = [];
  /** The text files of the worktree the file routes serve (path relative to the worktree, with `/`). */
  readonly worktree = new Map<string, string>();
  /** An Actor works on the demand (`target.active`). */
  actorActive = false;
  /** `app.files.edit` as the fake daemon runs it. */
  editMode: FilesEditMode = 'idle_only';
  /** The most entries of a page of a folder (a test lowers it to see the cursor work). */
  filesPageSize = 200;
  /** The body of `GET /v1/config` (its `config`). */
  config: Record<string, unknown> = {};
  /** What `PUT /v1/config` took, in order (the body of each call). */
  readonly configEdits: { set?: { path: string[]; value: unknown }[] }[] = [];
  /** What `PATCH /v1/scenarios/:id` changed, in order (the id and the body of each call). */
  readonly updates: { id: string; name?: string; state?: ApiScenario['state'] }[] = [];
  /** What `PUT .../files/content` saved, in order. */
  readonly saved: {
    path: string;
    content: string;
    expectedVersion?: string;
    overwrite?: boolean;
  }[] = [];
  readonly #versions = new Map<string, number>();
  readonly #streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  readonly #encoder = new TextEncoder();

  readonly fetch: FetchLike = (url, init) => {
    const parsed = new URL(url);
    const method = init.method ?? 'GET';
    this.requests.push({
      method,
      path: parsed.pathname,
      query: parsed.search.slice(1),
      headers: new Headers(init.headers),
      credentials: init.credentials,
    });
    return Promise.resolve(this.#answer(method, parsed, init));
  };

  /** Writes events to the open stream, in order. */
  push(...events: ApiEventEnvelope[]): void {
    const frames = events.map((envelope) => {
      const message = sseMessageOf(envelope, FAKE_DAEMON_ID);
      return `id: ${message.id}\nevent: ${message.event}\ndata: ${JSON.stringify(message.data)}\n\n`;
    });
    this.#streams.at(-1)?.enqueue(this.#encoder.encode(frames.join('')));
  }

  /** Closes the open stream from the daemon's side, as the end of a session does. */
  endStreams(): void {
    for (const stream of this.#streams.splice(0)) {
      try {
        stream.close();
      } catch {
        // Already closed.
      }
    }
  }

  /** Changes a file behind the person's back: its version moves on, as a change on disk does. */
  touch(path: string, text: string): void {
    this.worktree.set(path, text);
    this.#versions.set(path, (this.#versions.get(path) ?? 1) + 1);
  }

  #version(path: string): string {
    return `v${String(this.#versions.get(path) ?? 1)}`;
  }

  #target(): ApiFilesTarget {
    const refused = this.editMode === 'idle_only' && this.actorActive;
    const readOnlyReason = this.editMode === 'off' ? 'off' : refused ? 'actor_active' : null;
    return {
      playId: 'P1',
      demandId: 'D1',
      attemptId: 'A1',
      branch: 'ot/demand-1',
      active: this.actorActive,
      editMode: this.editMode,
      editable: readOnlyReason === null,
      readOnlyReason,
    };
  }

  #entries(folder: string): ApiFileEntry[] {
    const prefix = folder === '' ? '' : `${folder}/`;
    const dirs = new Set<string>();
    const files: string[] = [];
    for (const path of this.worktree.keys()) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash === -1) files.push(path);
      else dirs.add(prefix + rest.slice(0, slash));
    }
    const entry = (path: string, kind: 'dir' | 'file'): ApiFileEntry => ({
      name: path.slice(path.lastIndexOf('/') + 1),
      path,
      kind,
      size: kind === 'dir' ? 0 : (this.worktree.get(path) ?? '').length,
      mime: kind === 'dir' ? null : path.endsWith('.md') ? 'text/markdown' : 'text/plain',
      binary: kind === 'dir' ? null : false,
      modifiedAt: T0,
    });
    return [
      ...[...dirs].sort().map((path) => entry(path, 'dir')),
      ...files.sort().map((path) => entry(path, 'file')),
    ];
  }

  #files(method: string, url: URL, init: RequestInit): Response | undefined {
    const route = /^\/v1\/scenarios\/([^/]+)\/files(\/content)?$/.exec(url.pathname);
    if (route === null) return undefined;
    const refusal = (status: number, code: 'conflict' | 'forbidden', why: string): Response =>
      Response.json(apiError(code, why, { reason: why }), { status });
    if (route[2] === undefined) {
      const entries = this.#entries(url.searchParams.get('path') ?? '');
      const start = Number(url.searchParams.get('after') ?? '0');
      const size = Math.min(Number(url.searchParams.get('limit') ?? '200'), this.filesPageSize);
      const next = start + size;
      return Response.json({
        target: this.#target(),
        path: url.searchParams.get('path') ?? '',
        items: entries.slice(start, next),
        nextCursor: next < entries.length ? String(next) : null,
      });
    }
    if (method === 'GET') {
      const path = url.searchParams.get('path') ?? '';
      const text = this.worktree.get(path);
      if (text === undefined) return Response.json(apiError('not_found', 'no'), { status: 404 });
      const target = this.#target();
      return Response.json({
        target,
        path,
        name: path.slice(path.lastIndexOf('/') + 1),
        mime: path.endsWith('.md') ? 'text/markdown' : 'text/plain',
        size: text.length,
        kind: 'text',
        binary: false,
        encoding: 'utf8',
        content: text,
        truncated: false,
        version: this.#version(path),
        editable: target.editable,
        readOnlyReason: target.readOnlyReason,
      });
    }
    const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
      path: string;
      content: string;
      expectedVersion?: string;
      overwrite?: boolean;
    };
    if (this.editMode === 'off') return refusal(403, 'forbidden', 'off');
    if (this.editMode === 'idle_only' && this.actorActive) {
      return refusal(409, 'conflict', 'actor_active');
    }
    const stale =
      body.expectedVersion !== undefined && body.expectedVersion !== this.#version(body.path);
    if (stale && body.overwrite !== true) return refusal(409, 'conflict', 'changed_on_disk');
    this.saved.push(body);
    this.touch(body.path, body.content);
    return Response.json({
      target: this.#target(),
      path: body.path,
      size: body.content.length,
      version: this.#version(body.path),
      overwritten: stale,
    });
  }

  #page(items: readonly unknown[]): Response {
    return Response.json({ items, nextCursor: null });
  }

  #answer(method: string, url: URL, init: RequestInit): Response {
    const path = url.pathname;
    if (method === 'POST' && path === '/v1/web/session') {
      const { code } = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
        code: string;
      };
      if (!this.codes.delete(code)) {
        return Response.json(apiError('unauthorized', 'Unknown, used or expired code'), {
          status: 401,
        });
      }
      this.hasSession = true;
      return Response.json({ created: true, expiresInMs: 3_600_000 });
    }
    if (!this.hasSession) {
      return Response.json(apiError('unauthorized', 'No session'), { status: 401 });
    }
    const call: FakeRouteCall = {
      method,
      url,
      body:
        typeof init.body === 'string' && init.body !== ''
          ? (JSON.parse(init.body) as unknown)
          : undefined,
    };
    for (const route of this.routes) {
      const answer = route(call);
      if (answer !== undefined) return answer;
    }
    if (path === '/v1/status') {
      return Response.json({
        pid: 1,
        startedAt: 0,
        version: '0.0.0-test',
        dataDir: '/tmp/test-daemon',
        state: 'running',
        daemonId: FAKE_DAEMON_ID,
        apiVersion: 1,
      });
    }
    if (path === '/v1/events') return this.#openStream(init.signal ?? undefined);
    if (path === '/v1/config' && method === 'PUT') {
      const edit = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
        set?: { path: string[]; value: unknown }[];
      };
      this.configEdits.push(edit);
      const set = (edit.set ?? []).map((item) => item.path.join('.'));
      return Response.json({ appliesOn: 'restart', set, removed: [], hot: [], restart: set });
    }
    if (path === '/v1/config') return Response.json({ config: this.config, redactedPaths: [] });
    const files = this.#files(method, url, init);
    if (files !== undefined) return files;
    if (path === '/v1/scenarios') return this.#page(this.scenarios);
    const plays = /^\/v1\/scenarios\/([^/]+)\/plays$/.exec(path);
    if (plays !== null) {
      const open = url.searchParams.get('open');
      return this.#page(
        this.plays.filter(
          (play) =>
            play.scenarioId === plays[1] &&
            (open === null || (open === 'true') === (play.finishedAt === null)),
        ),
      );
    }
    const decisions = /^\/v1\/scenarios\/([^/]+)\/decisions$/.exec(path);
    if (decisions !== null) return this.#page(this.decisions.get(decisions[1] ?? '') ?? []);
    const scenario = /^\/v1\/scenarios\/([^/]+)$/.exec(path);
    if (scenario !== null && method === 'PATCH') {
      const found = this.scenarios.find((item) => item.id === scenario[1]);
      if (found === undefined) return Response.json(apiError('not_found', 'no'), { status: 404 });
      const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
        name?: string;
        state?: ApiScenario['state'];
      };
      this.updates.push({ id: found.id, ...body });
      const changed: ApiScenario = {
        ...found,
        ...(body.name === undefined ? {} : { name: body.name }),
        ...(body.state === undefined ? {} : { state: body.state }),
      };
      this.scenarios = this.scenarios.map((item) => (item.id === found.id ? changed : item));
      return Response.json({ scenario: changed });
    }
    if (scenario !== null) {
      const found = this.scenarios.find((item) => item.id === scenario[1]);
      if (found === undefined) return Response.json(apiError('not_found', 'no'), { status: 404 });
      return Response.json({
        scenario: found,
        conventions: null,
        configOverride: {},
        repos: [],
        counts: { openPlays: 0, pendingDecisions: 0, attachments: 0 },
      });
    }
    if (path === '/v1/profiles') return this.#page(this.profiles);
    if (path === '/v1/orders') return this.#page([]);
    const detail = /^\/v1\/plays\/([^/]+)$/.exec(path);
    if (detail !== null) {
      const id = detail[1] ?? '';
      const found = this.details.get(id);
      if (found !== undefined) return Response.json(found);
      // A play with no detail of its own: no stages and no demands yet.
      const play = this.plays.find((item) => item.id === id);
      if (play === undefined) return Response.json(apiError('not_found', 'no'), { status: 404 });
      return Response.json({ play, stages: [], demands: [] } satisfies ApiPlayDetail);
    }
    if (this.answers.has(path)) return Response.json(this.answers.get(path));
    // The Actors of a play the hub reads for the activity store: none, unless `answers` says.
    if (/^\/v1\/plays\/[^/]+\/attempts$/.test(path)) return this.#page([]);
    return Response.json(apiError('not_found', 'no such route'), { status: 404 });
  }

  #openStream(signal: AbortSignal | undefined): Response {
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.#streams.push(controller);
        controller.enqueue(this.#encoder.encode(`retry: 1\nid: ${String(this.head)}\n\n`));
        signal?.addEventListener('abort', () => {
          try {
            controller.close();
          } catch {
            // Already closed or errored.
          }
        });
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }
}

/**
 * The session a page has in the `api` data mode, over a fake `fetch` (and so with no code
 * exchange): the client in cookie mode and the hub already started. Close the hub when done.
 */
export function createTestSession(fetch: FetchLike, url = 'http://127.0.0.1:7777'): ApiSession {
  const client = new ApiClient({ url, fetch, timeoutMs: 0 });
  const stores = new DaemonStores(client, WEB_STORES_OPTIONS);
  stores.start().catch(() => {
    // The failure is in `stores.status`.
  });
  return { client, stores };
}

export interface MountedApp {
  readonly container: HTMLElement;
  readonly store: LayoutStore;
  readonly storage: KeyValueStorage;
  unmount(): void;
}

/**
 * Renders the whole app as `main.tsx` does, over a layout kept in memory. With `session` the app
 * is in the `api` data mode (see {@link createTestSession}); without it, in `sample`.
 */
export async function mountApp(
  options: {
    readonly locale?: Locale;
    readonly storage?: KeyValueStorage;
    readonly session?: ApiSession;
    /** A registry other than the default one (the tests of a pane that needs a prop). */
    readonly registry?: TabRegistry;
  } = {},
): Promise<MountedApp> {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  installDomStubs();
  const storage = options.storage ?? memoryStorage();
  const store = new LayoutStore({
    interface: 'web',
    persistence: new LocalLayoutPersistence(createStorageLayoutFile(storage), 'web'),
    writeDelayMs: 0,
  });
  await store.load();
  const i18n = await createWebI18n(options.locale ?? 'pt-BR');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(
      <StrictMode>
        <I18nextProvider i18n={i18n}>
          <ApiContext.Provider value={options.session}>
            <LayoutStoreContext.Provider value={store}>
              <TabRegistryContext.Provider value={options.registry ?? createDefaultTabRegistry()}>
                <App />
              </TabRegistryContext.Provider>
            </LayoutStoreContext.Provider>
          </ApiContext.Provider>
        </I18nextProvider>
      </StrictMode>,
    );
  });
  return {
    container,
    store,
    storage,
    unmount() {
      act(() => {
        root.unmount();
      });
      options.session?.stores.close();
      container.remove();
      store.close();
    },
  };
}

/** A click that React sees, inside `act`. */
export function click(element: Element): void {
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

export function keydown(init: KeyboardEventInit): void {
  act(() => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
    );
  });
}

export function query(root: ParentNode, selector: string): HTMLElement {
  const found = root.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`No element matches "${selector}"`);
  return found;
}

/** Lets the page and the fake daemon run (inside `act`) until `done()` holds, or fails after `timeoutMs`. */
export async function settle(done: () => boolean, what: string, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    });
  }
}
