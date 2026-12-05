// SPDX-License-Identifier: MPL-2.0
import {
  API_ROUTES,
  PageQuerySchema,
  IdempotencyHeadersSchema,
  apiError,
  defaultLayout,
  defineRoute,
  pageOf,
} from '@otheater/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiClient } from './client.js';
import {
  ApiInputError,
  ApiNetworkError,
  ApiProtocolError,
  ApiRequestError,
  ApiVersionError,
  DaemonIdMismatchError,
  needsInitOf,
} from './errors.js';
import { order } from './stores/fixtures.test-support.js';
import { startTestDaemon, type TestDaemon } from './test-daemon.test-support.js';

const open: TestDaemon[] = [];
async function daemon(options?: Parameters<typeof startTestDaemon>[0]): Promise<TestDaemon> {
  const started = await startTestDaemon(options);
  open.push(started);
  return started;
}
afterEach(async () => {
  for (const started of open.splice(0)) await started.close();
});

function clientOf(started: TestDaemon, extra: { timeoutMs?: number } = {}): ApiClient {
  return new ApiClient({
    url: started.url,
    token: started.token,
    daemonId: started.daemonId,
    ...extra,
  });
}

/** A route with a query, a list answer and a command header: none of the first routes has them yet. */
const listThings = defineRoute({
  id: 'listThings',
  scope: 'use',
  method: 'GET',
  path: '/v1/things/:kind',
  summary: 'test route',
  params: z.strictObject({ kind: z.string() }),
  query: PageQuerySchema.extend({ tag: z.array(z.string()).optional() }),
  response: pageOf(z.strictObject({ id: z.string() })),
});
const createThing = defineRoute({
  id: 'createThing',
  scope: 'use',
  method: 'POST',
  path: '/v1/things',
  summary: 'test route',
  headers: IdempotencyHeadersSchema,
  body: z.strictObject({ name: z.string().min(1) }),
  response: z.strictObject({ id: z.string() }),
  errors: ['conflict'],
});

describe('typed calls', () => {
  it('status() sends the bearer token and returns the parsed status', async () => {
    const started = await daemon();
    const status = await clientOf(started).status();
    expect(status.daemonId).toBe(started.daemonId);
    expect(status.state).toBe('running');
    const [request] = started.requests;
    expect(request?.method).toBe('GET');
    expect(request?.target).toBe('/v1/status');
    expect(request?.headers.authorization).toBe(`Bearer ${started.token}`);
    expect(request?.headers.accept).toBe('application/json');
  });

  it('fills the path parameters and sends the JSON body', async () => {
    const started = await daemon();
    const client = clientOf(started);
    const layout = { ...defaultLayout('tui'), chatWidth: 77 };
    const saved = await client.call(API_ROUTES.putLayout, {
      params: { interface: 'tui' },
      body: layout,
    });
    expect(saved).toEqual(layout);
    expect(await client.call(API_ROUTES.getLayout, { params: { interface: 'tui' } })).toEqual(
      layout,
    );
    expect(await client.call(API_ROUTES.getLayout, { params: { interface: 'web' } })).toEqual(
      defaultLayout('web'),
    );
    const put = started.requests.find((request) => request.method === 'PUT');
    expect(put?.headers['content-type']).toBe('application/json');
    expect(JSON.parse(put?.body ?? '')).toEqual(layout);
  });

  it('serializes the query (lists as repeated keys) and the extra headers', async () => {
    const started = await daemon({
      handler: (request) =>
        request.target.startsWith('/v1/things')
          ? {
              json:
                request.method === 'GET'
                  ? { items: [{ id: 'a' }], nextCursor: null }
                  : { id: 'n1' },
            }
          : undefined,
    });
    const client = clientOf(started);
    const page = await client.call(listThings, {
      params: { kind: 'a b/c' },
      query: { limit: 5, tag: ['x', 'y'], after: 'cur' },
    });
    expect(page.items).toEqual([{ id: 'a' }]);
    const created = await client.call(createThing, {
      body: { name: 'n' },
      headers: { 'Idempotency-Key': 'k-1' },
    });
    expect(created).toEqual({ id: 'n1' });
    const [get, post] = started.requests;
    expect(get?.target).toBe('/v1/things/a%20b%2Fc?limit=5&tag=x&tag=y&after=cur');
    expect(post?.headers['idempotency-key']).toBe('k-1');
  });

  it('keeps a path prefix of the base URL and ignores a trailing slash', async () => {
    const seen: string[] = [];
    const client = new ApiClient({
      url: 'https://example.test/prefix//',
      token: 't',
      fetch: (url) => {
        seen.push(url);
        return Promise.resolve(new Response('{}', { status: 500 }));
      },
    });
    await client.status().catch(() => undefined);
    expect(seen).toEqual(['https://example.test/prefix/v1/status']);
  });

  it('types the options by the route (checked by the compiler, not at run time)', () => {
    const client = new ApiClient({ url: 'http://127.0.0.1:1', token: 't' });
    const never = (): void => {
      // @ts-expect-error getLayout needs its path parameters
      void client.call(API_ROUTES.getLayout);
      // @ts-expect-error the interface is 'tui' or 'web'
      void client.call(API_ROUTES.getLayout, { params: { interface: 'phone' } });
      // @ts-expect-error putLayout needs a body
      void client.call(API_ROUTES.putLayout, { params: { interface: 'tui' } });
      // @ts-expect-error getStatus takes no body
      void client.call(API_ROUTES.getStatus, { body: {} });
      void client.call(API_ROUTES.getStatus);
      void client.call(API_ROUTES.getStatus, { timeoutMs: 5 });
      // @ts-expect-error a command with a required body
      void client.call(createThing);
    };
    expect(typeof never).toBe('function');
  });

  it('refuses a stream route and an input outside the schema without sending anything', async () => {
    const started = await daemon();
    const client = clientOf(started);
    await expect(
      (client as unknown as { call(route: unknown): Promise<unknown> }).call(
        API_ROUTES.streamEvents,
      ),
    ).rejects.toThrow(TypeError);
    await expect(
      client.call(API_ROUTES.putLayout, {
        params: { interface: 'tui' },
        body: { ...defaultLayout('tui'), chatWidth: 0 },
      }),
    ).rejects.toMatchObject({ name: 'ApiInputError', part: 'body' });
    await expect(
      client.call(API_ROUTES.getLayout, { params: { interface: 'phone' as never } }),
    ).rejects.toBeInstanceOf(ApiInputError);
    await expect(client.call(API_ROUTES.getStatus, { body: 1 } as never)).rejects.toMatchObject({
      part: 'body',
    });
    expect(started.requests).toEqual([]);
  });

  it('scenarioRef needs the id of the daemon and returns the global reference', async () => {
    const started = await daemon();
    expect(clientOf(started).scenarioRef('S1')).toEqual({
      daemonId: started.daemonId,
      scenarioId: 'S1',
    });
    expect(() => new ApiClient({ url: started.url, token: 't' }).scenarioRef('S1')).toThrow(
      TypeError,
    );
  });
});

describe('pause, resume and cancel (N176)', () => {
  const play = {
    id: 'play-1',
    scenarioId: 's1',
    need: 'Do it',
    flowId: 'software',
    flowVersion: 1,
    state: 'EXECUTING',
    counters: {},
    parentPlayId: null,
    createdAt: 1,
    updatedAt: 2,
    finishedAt: null,
    paused: true,
  };
  const attempt = {
    attemptId: 'play-1/alpha/1',
    playId: 'play-1',
    demandId: 'alpha',
    attempt: 1,
    client: 'fake',
    profile: 'one',
    state: 'awaiting_resume',
    cause: 'paused',
    sessionId: 'session-1',
    branch: 'attempt/alpha',
    lastCheckpoint: null,
    lastCheckpointAt: null,
    lastEventAt: null,
    resumes: 0,
    freeResumes: 0,
    createdAt: 1,
    updatedAt: 2,
  };

  it('pauses and resumes a play, with the mode, the reason and the key as the daemon reads them', async () => {
    const started = await daemon({
      handler: (request) =>
        request.target.startsWith('/v1/plays/') ? { json: { play } } : undefined,
    });
    const client = clientOf(started);
    expect((await client.pausePlay('play-1')).play.id).toBe('play-1');
    await client.pausePlay('play-1', {
      mode: 'interrupt',
      reason: 'lunch',
      idempotencyKey: 'k-1',
    });
    await client.resumePlay('play-1', { reason: 'back' });
    const [bare, named, resume] = started.requests;
    expect(bare?.method).toBe('POST');
    expect(bare?.target).toBe('/v1/plays/play-1/pause');
    expect(bare?.body ?? '').toBe('');
    expect(JSON.parse(named?.body ?? '')).toEqual({ mode: 'interrupt', reason: 'lunch' });
    expect(named?.headers['idempotency-key']).toBe('k-1');
    expect(resume?.target).toBe('/v1/plays/play-1/resume');
    expect(JSON.parse(resume?.body ?? '')).toEqual({ reason: 'back' });
  });

  it('pauses, resumes and cancels an Actor, with the id of the attempt percent-encoded', async () => {
    const started = await daemon({
      handler: (request) =>
        request.target.startsWith('/v1/attempts/') ? { json: { attempt } } : undefined,
    });
    const client = clientOf(started);
    const encoded = encodeURIComponent(attempt.attemptId);
    expect((await client.pauseAttempt(attempt.attemptId)).attempt.cause).toBe('paused');
    await client.resumeAttempt(attempt.attemptId, { idempotencyKey: 'k-2' });
    await client.cancelAttempt(attempt.attemptId);
    expect(started.requests.map((request) => request.target)).toEqual([
      `/v1/attempts/${encoded}/pause`,
      `/v1/attempts/${encoded}/resume`,
      `/v1/attempts/${encoded}/cancel`,
    ]);
    expect(started.requests[1]?.headers['idempotency-key']).toBe('k-2');
  });
  it('opens, drives, promotes and closes a direct session, with the ids percent-encoded', async () => {
    const session = {
      id: 'direct-1',
      scenarioId: 'scn-1',
      executor: 'fake/one',
      profile: 'fake/one',
      client: 'fake',
      model: null,
      workspace: 'worktree',
      branch: 'direct/direct-1',
      state: 'idle',
      turns: 0,
      openedAt: 1,
      lastActivityAt: 1,
      closedAt: null,
      commands: [],
    };
    const answers: Record<string, unknown> = {
      'POST /v1/scenarios/scn-1/direct': {
        status: 'opened',
        workspace: 'worktree',
        session: { ...session, items: [] },
      },
      'GET /v1/scenarios/scn-1/direct': { sessions: [session] },
      'GET /v1/direct/direct-1': { ...session, items: [] },
      'POST /v1/direct/direct-1/messages': { turn: 1 },
      'POST /v1/direct/direct-1/commands': { turn: 2 },
      'POST /v1/direct/direct-1/cancel': { cancelled: false },
      'POST /v1/direct/direct-1/promote': { target: 'demand', ref: 'idea-1' },
      'POST /v1/direct/direct-1/close': { work: 'none', branch: null },
    };
    const started = await daemon({
      handler: (request) => {
        const answer = answers[`${request.method} ${request.target.split('?')[0] ?? ''}`];
        return answer === undefined ? undefined : { json: answer };
      },
    });
    const client = clientOf(started);
    const opened = await client.openDirectSession(
      'scn-1',
      { executor: 'fake/one' },
      { idempotencyKey: 'k-3' },
    );
    expect(opened.status).toBe('opened');
    expect((await client.listDirectSessions('scn-1')).sessions).toHaveLength(1);
    expect((await client.getDirectSession('direct-1')).items).toEqual([]);
    expect((await client.sendDirectMessage('direct-1', 'hello')).turn).toBe(1);
    expect((await client.runDirectCommand('direct-1', '/fake:fake-command x')).turn).toBe(2);
    expect((await client.cancelDirectTurn('direct-1')).cancelled).toBe(false);
    expect((await client.promoteDirectSession('direct-1', { target: 'demand' })).ref).toBe(
      'idea-1',
    );
    expect((await client.closeDirectSession('direct-1')).work).toBe('none');
    const [open, , , message, command, , promote] = started.requests;
    expect(JSON.parse(open?.body ?? '')).toEqual({ executor: 'fake/one' });
    expect(open?.headers['idempotency-key']).toBe('k-3');
    expect(JSON.parse(message?.body ?? '')).toEqual({ text: 'hello' });
    expect(JSON.parse(command?.body ?? '')).toEqual({ text: '/fake:fake-command x' });
    expect(JSON.parse(promote?.body ?? '')).toEqual({ target: 'demand' });
  });
});

describe('folders and init (N332)', () => {
  it('inspectFolder posts the path and returns the typed answer', async () => {
    const answer = {
      path: '/work/app',
      state: 'files',
      git: null,
      initMode: 'ask',
      emptyMode: 'software',
    };
    const started = await daemon({
      handler: (request) =>
        request.target === '/v1/folders/inspect' ? { json: answer } : undefined,
    });
    expect(await clientOf(started).inspectFolder('/work/app')).toEqual(answer);
    const [request] = started.requests;
    expect(request?.method).toBe('POST');
    expect(JSON.parse(request?.body ?? '')).toEqual({ path: '/work/app' });
  });

  it('lists the scenario templates of the bundles (P8)', async () => {
    const items = [
      {
        name: 'docs/site',
        bundleId: 'docs',
        title: 'Docs site',
        description: null,
        base: 'project',
        workflow: null,
        roles: [],
        delivery: 'pr',
        profile: null,
        fields: [{ id: 'name', label: 'Name', required: true, default: null, into: 'name' }],
        creatable: true,
      },
    ];
    const started = await daemon({
      handler: (request) =>
        request.target === '/v1/scenario-templates' ? { json: { items } } : undefined,
    });
    expect(await clientOf(started).listScenarioTemplates()).toEqual({ items });
    expect(started.requests[0]?.method).toBe('GET');
  });

  it('opens a scenario from a template with its fields and the idempotency key (P8)', async () => {
    const started = await daemon({
      handler: () => ({ status: 400, json: apiError('invalid_input', 'No such template') }),
    });
    await clientOf(started)
      .openScenarioFromTemplate(
        'docs/site',
        { repo: '/work/app', fields: { title: 'Hi' } },
        { idempotencyKey: 'k1' },
      )
      .catch((caught: unknown) => caught);
    const [request] = started.requests;
    expect(request?.method).toBe('POST');
    expect(request?.target).toBe('/v1/scenarios');
    expect(JSON.parse(request?.body ?? '')).toEqual({
      repo: '/work/app',
      fields: { title: 'Hi' },
      template: 'docs/site',
    });
    expect(request?.headers['idempotency-key']).toBe('k1');
  });

  it('sends init in the open and reads the needs_init details of a refusal', async () => {
    const started = await daemon({
      handler: () => ({
        status: 400,
        json: apiError('invalid_input', 'Choose', {
          reason: 'needs_init',
          choices: ['commit_all', 'empty_commit'],
        }),
      }),
    });
    const client = clientOf(started);
    const error = await client
      .call(API_ROUTES.openScenario, { body: { repo: '/work/app', init: 'commit_all' } })
      .catch((caught: unknown) => caught);
    expect(JSON.parse(started.requests[0]?.body ?? '')).toEqual({
      repo: '/work/app',
      init: 'commit_all',
    });
    // A daemon that does not say which folder it is (the first N332 steps) means one with files.
    expect(needsInitOf(error)).toEqual({
      reason: 'needs_init',
      choices: ['commit_all', 'empty_commit'],
      state: 'files',
    });
    expect(needsInitOf(new Error('x'))).toBeUndefined();
  });

  it('needsInitOf reads the choices and the state of an empty or missing folder', async () => {
    for (const state of ['empty', 'missing'] as const) {
      const started = await daemon({
        handler: () => ({
          status: 400,
          json: apiError('invalid_input', 'Choose', {
            reason: 'needs_init',
            choices: ['new_project', 'empty_repo'],
            state,
          }),
        }),
      });
      const error = await clientOf(started)
        .call(API_ROUTES.openScenario, { body: { repo: '/work/app' } })
        .catch((caught: unknown) => caught);
      expect(needsInitOf(error)).toEqual({
        reason: 'needs_init',
        choices: ['new_project', 'empty_repo'],
        state,
      });
    }
  });

  it('needsInitOf ignores an invalid_input of another kind', async () => {
    const started = await daemon({
      handler: () => ({ status: 400, json: apiError('invalid_input', 'No', { issues: [] }) }),
    });
    const error = await clientOf(started)
      .inspectFolder('/work/app')
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(needsInitOf(error)).toBeUndefined();
  });
});

describe('orders (P15)', () => {
  it('gives, extends, suspends and revokes an order, with the body and the key as the daemon reads them', async () => {
    const started = await daemon({
      handler: (request) =>
        request.target.startsWith('/v1/orders') ? { json: { order: order('O1') } } : undefined,
    });
    const client = clientOf(started);
    await client.createOrder(
      { text: 'Be brief.', scope: 'global', validity: { for: '3d' } },
      { idempotencyKey: 'k-1' },
    );
    await client.extendOrder('O1', { for: '1d' });
    await client.suspendOrder('O1', { scenarioId: 's1' });
    await client.suspendOrder('O1', {
      scenarioId: 's1',
      text: 'Not here.',
      validity: { for: '2h' },
    });
    await client.revokeOrder('O1', 'not needed');
    const sent = started.requests.map((request) => [
      request.method,
      request.target,
      JSON.parse(request.body) as unknown,
    ]);
    expect(sent).toEqual([
      ['POST', '/v1/orders', { text: 'Be brief.', scope: 'global', validity: { for: '3d' } }],
      ['POST', '/v1/orders/O1/extend', { validity: { for: '1d' } }],
      ['POST', '/v1/orders/O1/suspend', { scenarioId: 's1' }],
      [
        'POST',
        '/v1/orders/O1/suspend',
        { scenarioId: 's1', text: 'Not here.', validity: { for: '2h' } },
      ],
      ['POST', '/v1/orders/O1/revoke', { reason: 'not needed' }],
    ]);
    expect(started.requests[0]?.headers['idempotency-key']).toBe('k-1');
  });
});

describe('workflows (P10b)', () => {
  it('sends each call to its route with the params, the query, the body and the key as the daemon reads them', async () => {
    // The daemon answers 404 to all of them: what matters here is what was sent.
    const started = await daemon({
      handler: () => ({ status: 404, json: apiError('not_found', 'nothing here') }),
    });
    const client = clientOf(started);
    const run = async (call: Promise<unknown>): Promise<void> => {
      const error = await call.catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ApiRequestError);
    };
    const document = { yaml: 'id: x' };
    await run(client.validateWorkflow(document));
    await run(client.simulateWorkflow({ ...document, fail: ['review'] }));
    await run(client.saveWorkflow({ ...document, activate: true }, { idempotencyKey: 'k-1' }));
    await run(client.listWorkflows({ workflowId: 'play', state: 'active' }));
    await run(client.getWorkflowVersion('play', '1.0.0'));
    await run(client.activateWorkflow('play', '1.0.0'));
    await run(client.deactivateWorkflow('play', '1.0.0'));
    await run(client.diffWorkflow('play', '1.0.0', '1.1.0'));
    await run(client.listWorkflowBindings({ scenarioId: 'S1' }));
    await run(client.bindWorkflow({ scenarioId: 'S1', workflowId: 'play', triggers: [] }));
    await run(client.pauseWorkflowBinding('WB1'));
    await run(client.resumeWorkflowBinding('WB1'));
    await run(client.stopWorkflowBinding('WB1'));
    await run(client.listWorkflowRuns({ status: 'open' }));
    const sent = started.requests.map((request) => `${request.method} ${request.target}`);
    expect(sent).toEqual([
      'POST /v1/workflows/validate',
      'POST /v1/workflows/simulate',
      'POST /v1/workflows',
      'GET /v1/workflows?workflowId=play&state=active',
      'GET /v1/workflows/play/versions/1.0.0',
      'POST /v1/workflows/play/versions/1.0.0/activate',
      'POST /v1/workflows/play/versions/1.0.0/deactivate',
      'GET /v1/workflows/play/diff?from=1.0.0&to=1.1.0',
      'GET /v1/workflow-bindings?scenarioId=S1',
      'POST /v1/workflow-bindings',
      'POST /v1/workflow-bindings/WB1/pause',
      'POST /v1/workflow-bindings/WB1/resume',
      'POST /v1/workflow-bindings/WB1/stop',
      'GET /v1/workflow-runs?status=open',
    ]);
    expect(JSON.parse(started.requests[2]?.body ?? '{}')).toEqual({ ...document, activate: true });
    expect(started.requests[2]?.headers['idempotency-key']).toBe('k-1');
  });
});

describe('bundles (Phase 11c, P5)', () => {
  it('sends each call to its route with the params, the body and the key', async () => {
    const started = await daemon({
      handler: () => ({ status: 404, json: apiError('not_found', 'nothing here') }),
    });
    const client = clientOf(started);
    const run = async (call: Promise<unknown>): Promise<void> => {
      const error = await call.catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ApiRequestError);
    };
    await run(client.installBundle({ origin: './kit' }));
    await run(client.listBundles());
    await run(client.getBundle('kit'));
    await run(client.removeBundle('kit', { idempotencyKey: 'k-2' }));
    await run(client.enableBundle('kit'));
    await run(client.disableBundle('kit'));
    const sent = started.requests.map((request) => `${request.method} ${request.target}`);
    expect(sent).toEqual([
      'POST /v1/bundles/install',
      'GET /v1/bundles',
      'GET /v1/bundles/kit',
      'DELETE /v1/bundles/kit',
      'POST /v1/bundles/kit/enable',
      'POST /v1/bundles/kit/disable',
    ]);
    expect(JSON.parse(started.requests[0]?.body ?? '{}')).toEqual({ origin: './kit' });
    expect(started.requests[3]?.headers['idempotency-key']).toBe('k-2');
  });
});

describe('schedules (Phase 9b, P10)', () => {
  it('sends each call to its route with the params, the body and the key', async () => {
    const started = await daemon({
      handler: () => ({ status: 404, json: apiError('not_found', 'nothing here') }),
    });
    const client = clientOf(started);
    const run = async (call: Promise<unknown>): Promise<void> => {
      const error = await call.catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ApiRequestError);
    };
    const trigger = { kind: 'cron', expression: '0 9 * * 1' } as const;
    await run(
      client.createSchedule(
        { target: 'review', trigger, timezone: 'America/Sao_Paulo', confirm: true },
        { idempotencyKey: 'k-3' },
      ),
    );
    await run(client.listSchedules({ state: 'active' }));
    await run(client.getSchedule('SCH1'));
    await run(client.updateSchedule('SCH1', { timezone: 'UTC' }));
    await run(client.pauseSchedule('SCH1'));
    await run(client.resumeSchedule('SCH1'));
    await run(client.runSchedule('SCH1'));
    await run(client.deleteSchedule('SCH1'));
    await run(client.listScheduleRuns('SCH1', { state: 'failed', limit: 5 }));
    const sent = started.requests.map((request) => `${request.method} ${request.target}`);
    expect(sent).toEqual([
      'POST /v1/schedules',
      'GET /v1/schedules?state=active',
      'GET /v1/schedules/SCH1',
      'PATCH /v1/schedules/SCH1',
      'POST /v1/schedules/SCH1/pause',
      'POST /v1/schedules/SCH1/resume',
      'POST /v1/schedules/SCH1/run',
      'DELETE /v1/schedules/SCH1',
      'GET /v1/schedules/SCH1/runs?state=failed&limit=5',
    ]);
    expect(JSON.parse(started.requests[0]?.body ?? '{}')).toMatchObject({
      target: 'review',
      confirm: true,
    });
    expect(started.requests[0]?.headers['idempotency-key']).toBe('k-3');
  });
});

describe('errors', () => {
  it('an error answer of the API is an ApiRequestError with code, status and details', async () => {
    const started = await daemon({
      handler: () => ({
        status: 503,
        headers: { 'retry-after': '3' },
        json: apiError('recovering', 'Still starting', { step: 'reconcile' }),
      }),
    });
    const error = await clientOf(started)
      .status()
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({
      code: 'recovering',
      status: 503,
      details: { step: 'reconcile' },
      retryAfterSeconds: 3,
      daemonId: started.daemonId,
      routeId: 'getStatus',
    });
  });

  it('a wrong token is an unauthorized ApiRequestError, and the token is in no message', async () => {
    const started = await daemon();
    const client = new ApiClient({ url: started.url, token: 'wrong-secret-token' });
    const error = (await client.status().catch((caught: unknown) => caught)) as ApiRequestError;
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error.code).toBe('unauthorized');
    expect(error.status).toBe(401);
    expect(`${error.message} ${JSON.stringify(error)} ${error.stack ?? ''}`).not.toContain(
      'wrong-secret-token',
    );
  });

  it('a 404 from the daemon keeps its code', async () => {
    const started = await daemon();
    const error = await clientOf(started)
      .call(API_ROUTES.getLayout, { params: { interface: 'tui' } })
      .then(
        () => undefined,
        (caught: unknown) => caught,
      );
    expect(error).toBeUndefined();
    started.respondWith(() => ({ status: 404, json: apiError('not_found', 'No such thing') }));
    await expect(clientOf(started).status()).rejects.toMatchObject({
      name: 'ApiRequestError',
      code: 'not_found',
      status: 404,
    });
  });

  it.each([
    ['a body that is not JSON', { text: '{"daemonId": ' }, 'invalid_json', 200],
    ['an empty success body', { text: '' }, 'invalid_response', 200],
    ['a success body outside the schema', { json: { pid: 'x' } }, 'invalid_response', 200],
    [
      'an HTML error page',
      { status: 502, text: '<html>Bad gateway</html>' },
      'invalid_error_body',
      502,
    ],
    [
      'an error body of another shape',
      { status: 500, json: { oops: true } },
      'invalid_error_body',
      500,
    ],
    [
      'an unknown error code',
      { status: 400, json: { error: { code: 'made_up', message: 'x' } } },
      'invalid_error_body',
      400,
    ],
    [
      'a redirect',
      { status: 302, headers: { location: 'http://elsewhere.test/' }, text: '' },
      'invalid_error_body',
      302,
    ],
  ] as const)(
    '%s is an ApiProtocolError, never a loose exception',
    async (_name, reply, reason, status) => {
      const started = await daemon({ handler: () => reply });
      const error = await clientOf(started)
        .status()
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ApiProtocolError);
      expect(error).toMatchObject({ reason, status, daemonId: started.daemonId });
    },
  );

  it('lists which fields of a bad success answer do not fit', async () => {
    const started = await daemon({
      handler: () => ({
        json: { pid: 1, startedAt: 0, version: 'v', dataDir: '/d', state: 'nope' },
      }),
    });
    const error = (await clientOf(started)
      .status()
      .catch((caught: unknown) => caught)) as ApiProtocolError;
    expect(error.issues.map((issue) => issue.path[0])).toEqual(
      expect.arrayContaining(['state', 'daemonId', 'apiVersion']),
    );
  });

  it('a daemon that is not there is an ApiNetworkError of reason connection', async () => {
    const started = await daemon();
    const client = clientOf(started);
    await started.close();
    open.splice(open.indexOf(started), 1);
    const error = await client.status().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiNetworkError);
    expect(error).toMatchObject({ reason: 'connection', daemonId: started.daemonId });
  });

  it('a daemon that does not answer in time is a timeout, per client and per call', async () => {
    const started = await daemon({ handler: () => ({ hang: true }) });
    const started0 = Date.now();
    await expect(clientOf(started, { timeoutMs: 60 }).status()).rejects.toMatchObject({
      name: 'ApiNetworkError',
      reason: 'timeout',
    });
    expect(Date.now() - started0).toBeLessThan(2000);
    await expect(clientOf(started).status({ timeoutMs: 60 })).rejects.toMatchObject({
      reason: 'timeout',
    });
  });

  it('a body that stalls after the headers also times out', async () => {
    const started = await daemon();
    const client = new ApiClient({
      url: started.url,
      token: started.token,
      timeoutMs: 60,
      fetch: (_url, init) =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              start(controller) {
                init.signal?.addEventListener('abort', () => {
                  controller.error(init.signal?.reason);
                });
              },
            }),
            { status: 200 },
          ),
        ),
    });
    await expect(client.status()).rejects.toMatchObject({ reason: 'timeout' });
  });

  it('the caller can abort a call, before or during it', async () => {
    const started = await daemon({ handler: () => ({ hang: true }) });
    const client = clientOf(started);
    const controller = new AbortController();
    const pending = client.status({ signal: controller.signal });
    setTimeout(() => {
      controller.abort();
    }, 30);
    await expect(pending).rejects.toMatchObject({ name: 'ApiNetworkError', reason: 'aborted' });
    await expect(client.status({ signal: AbortSignal.abort() })).rejects.toMatchObject({
      reason: 'aborted',
    });
  });

  it('a timeout of 0 means no deadline', async () => {
    const started = await daemon({
      handler: () => ({ delayMs: 80, json: apiError('internal', 'x'), status: 500 }),
    });
    await expect(clientOf(started, { timeoutMs: 0 }).status()).rejects.toMatchObject({
      code: 'internal',
    });
  });
});

describe('connect()', () => {
  it('returns the status when the daemon is the one expected', async () => {
    const started = await daemon();
    expect((await clientOf(started).connect()).daemonId).toBe(started.daemonId);
  });

  it('a different daemon id is a DaemonIdMismatchError', async () => {
    const started = await daemon();
    const other = '11111111-1111-4111-8111-111111111111';
    const error = await new ApiClient({
      url: started.url,
      token: started.token,
      daemonId: other,
    })
      .connect()
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DaemonIdMismatchError);
    expect(error).toMatchObject({ expected: other, actual: started.daemonId, daemonId: other });
  });

  it('an API version this build does not speak is an ApiVersionError', async () => {
    const started = await daemon({ apiVersion: 99 });
    await expect(clientOf(started).connect()).rejects.toBeInstanceOf(ApiVersionError);
  });

  it('with no expected id it checks only the version', async () => {
    const started = await daemon();
    const status = await new ApiClient({ url: started.url, token: started.token }).connect();
    expect(status.daemonId).toBe(started.daemonId);
  });
});

describe('the files of the worktree (Phase 12, P12c)', () => {
  const target = {
    playId: 'play-1',
    demandId: 'dem-1',
    attemptId: 'att-1',
    branch: 'otheater/dem-1',
    active: false,
    editMode: 'idle_only',
    editable: true,
    readOnlyReason: null,
  };

  it('lists a folder with the query, reads a file and saves it with the version of the read', async () => {
    const started = await daemon({
      handler: (request) => {
        const route = `${request.method} ${request.target.split('?')[0] ?? ''}`;
        if (route === 'GET /v1/scenarios/scn-1/files') {
          return {
            json: {
              target,
              path: 'src',
              items: [
                {
                  name: 'a.ts',
                  path: 'src/a.ts',
                  kind: 'file',
                  size: 3,
                  mime: 'text/typescript',
                  binary: false,
                  modifiedAt: 1,
                },
              ],
              nextCursor: 'a.ts',
            },
          };
        }
        if (route === 'GET /v1/scenarios/scn-1/files/content') {
          return {
            json: {
              target,
              path: 'src/a.ts',
              name: 'a.ts',
              mime: 'text/typescript',
              size: 3,
              kind: 'text',
              binary: false,
              encoding: 'utf8',
              content: 'abc',
              truncated: false,
              version: 'v1',
              editable: true,
              readOnlyReason: null,
            },
          };
        }
        if (route === 'PUT /v1/scenarios/scn-1/files/content') {
          return {
            json: { target, path: 'src/a.ts', size: 4, version: 'v2', overwritten: false },
          };
        }
        return undefined;
      },
    });
    const client = clientOf(started);
    const list = await client.listFiles('scn-1', { path: 'src', after: 'x', limit: 20 });
    expect(list.items.map((item) => item.name)).toEqual(['a.ts']);
    expect(list.nextCursor).toBe('a.ts');
    const file = await client.getFileContent('scn-1', { path: 'src/a.ts' });
    expect(file.content).toBe('abc');
    const saved = await client.putFileContent(
      'scn-1',
      { path: 'src/a.ts', content: 'abcd', expectedVersion: file.version },
      { idempotencyKey: 'k-9' },
    );
    expect(saved.version).toBe('v2');
    const [listRequest, contentRequest, saveRequest] = started.requests;
    const params = new URL(listRequest?.target ?? '', 'http://x').searchParams;
    expect(params.get('path')).toBe('src');
    expect(params.get('after')).toBe('x');
    expect(params.get('limit')).toBe('20');
    expect(contentRequest?.target).toContain('path=src%2Fa.ts');
    expect(saveRequest?.method).toBe('PUT');
    expect(saveRequest?.headers['idempotency-key']).toBe('k-9');
    expect(JSON.parse(saveRequest?.body ?? '')).toEqual({
      path: 'src/a.ts',
      content: 'abcd',
      expectedVersion: 'v1',
    });
  });

  it('a refused save is an ApiRequestError that keeps the reason of the conflict', async () => {
    const started = await daemon({
      handler: (request) =>
        request.method === 'PUT'
          ? {
              status: 409,
              json: apiError('conflict', 'The file changed on disk', {
                reason: 'changed_on_disk',
              }),
            }
          : undefined,
    });
    const failure = await clientOf(started)
      .putFileContent('scn-1', { path: 'a.ts', content: 'x', expectedVersion: 'v1' })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiRequestError);
    expect((failure as ApiRequestError).details).toEqual({ reason: 'changed_on_disk' });
  });
});
