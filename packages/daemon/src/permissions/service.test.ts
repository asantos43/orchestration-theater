// SPDX-License-Identifier: MPL-2.0
import { NotFound, type PermissionRequest, type Store } from '@otheater/core';
import { FakeClock } from '@otheater/core/testing';
import { describe, expect, it } from 'vitest';
import { createSilentLogger } from '../logger.js';
import type { PermissionsConfig } from './permissions-config.js';
import { AsyncPermissionService } from './service.js';

interface Written {
  readonly type: string;
  readonly scenarioId?: string;
  readonly playId?: string;
  readonly attemptId?: string;
  readonly payload: Record<string, unknown>;
}

function request(overrides: Partial<PermissionRequest> = {}): PermissionRequest {
  return {
    toolCallId: 'call-1',
    toolKind: 'edit',
    toolName: 'Write',
    title: 'Write a.txt',
    locations: ['a.txt'],
    options: [],
    ...overrides,
  };
}

function setup(config: Partial<PermissionsConfig> = {}) {
  const clock = new FakeClock();
  const written: Written[] = [];
  const store = {
    events: {
      append: (event: Written): Promise<void> => {
        written.push(event);
        return Promise.resolve();
      },
    },
  } as unknown as Pick<Store, 'events'>;
  let next = 0;
  const service = new AsyncPermissionService({
    store,
    clock,
    logger: createSilentLogger(),
    config: { async: 'on', deadline: 30_000, ...config },
    newId: () => `q${String((next += 1))}`,
  });
  const types = (): string[] => written.map((event) => event.type);
  return { clock, service, written, types };
}

const scope = (overrides: Record<string, unknown> = {}) => ({
  scenarioId: 's1',
  source: 'attempt' as const,
  sessionId: () => 'sess-1',
  correlation: { playId: 'play-1', attemptId: 'att-1' },
  ...overrides,
});

describe('AsyncPermissionService', () => {
  it('gives no asker with permissions.async off', () => {
    const { service } = setup({ async: 'off' });
    expect(service.enabled()).toBe(false);
    expect(service.askerFor(scope())).toBeUndefined();
    expect(service.list('s1')).toEqual({ enabled: false, permissions: [] });
  });

  it('tells permission.requested, lists the question and tells permission.granted on the answer', async () => {
    const { service, written, types, clock } = setup();
    const ask = service.askerFor(scope());
    expect(ask).toBeDefined();
    const verdict = ask?.(request());
    await service.flush();
    expect(types()).toEqual(['permission.requested']);
    expect(written[0]).toMatchObject({
      scenarioId: 's1',
      playId: 'play-1',
      attemptId: 'att-1',
      payload: {
        requestId: 'q1',
        source: 'attempt',
        sessionId: 'sess-1',
        tool: 'Write',
        kind: 'edit',
        paths: ['a.txt'],
        pathCount: 1,
      },
    });
    expect(written[0]?.payload.deadlineAt).toEqual(expect.any(String));
    // The title may carry a secret: it is in the list, not in the event.
    expect(JSON.stringify(written[0]?.payload)).not.toContain('Write a.txt');
    const listed = service.list('s1');
    expect(listed.enabled).toBe(true);
    expect(listed.permissions).toHaveLength(1);
    expect(listed.permissions[0]).toMatchObject({
      id: 'q1',
      scenarioId: 's1',
      title: 'Write a.txt',
      tool: 'Write',
    });
    expect(service.list('other').permissions).toEqual([]);
    await clock.advance(2_000);
    expect(service.answer('q1', 'allow')).toEqual({ verdict: 'granted', waitedMs: 2_000 });
    await expect(verdict).resolves.toBe('granted');
    await service.flush();
    expect(types()).toEqual(['permission.requested', 'permission.granted']);
    expect(written[1]?.payload).toMatchObject({ requestId: 'q1', by: 'producer', waitedMs: 2_000 });
    expect(service.list('s1').permissions).toEqual([]);
  });

  it('tells permission.denied on a rejection and refuses a second answer with NotFound', async () => {
    const { service, written, types } = setup();
    const verdict = service.askerFor(scope())?.(request());
    expect(service.answer('q1', 'reject').verdict).toBe('denied');
    await expect(verdict).resolves.toBe('denied');
    await service.flush();
    expect(types()).toEqual(['permission.requested', 'permission.denied']);
    expect(written[1]?.payload).toMatchObject({ by: 'producer' });
    expect(() => service.answer('q1', 'allow')).toThrow(NotFound);
    expect(() => service.answer('nope', 'allow')).toThrow(NotFound);
  });

  it('tells permission.expired when the deadline passes', async () => {
    const { service, written, types, clock } = setup({ deadline: 5_000 });
    const verdict = service.askerFor(scope())?.(request());
    await clock.advance(5_000);
    await expect(verdict).resolves.toBe('expired');
    await service.flush();
    expect(types()).toEqual(['permission.requested', 'permission.expired']);
    expect(written[1]?.payload).toMatchObject({ requestId: 'q1', waitedMs: 5_000 });
  });

  it('waits with no deadline when permissions.deadline is off', async () => {
    const { service, written, clock } = setup({ deadline: null });
    const verdict = service.askerFor(scope())?.(request());
    await service.flush();
    expect(written[0]?.payload).toMatchObject({ deadlineAt: null });
    await clock.advance(24 * 3_600_000);
    expect(service.list('s1').permissions).toHaveLength(1);
    service.answer('q1', 'allow');
    await expect(verdict).resolves.toBe('granted');
  });

  it('closes what waits as denied by session_ended when the signal aborts', async () => {
    const { service, written, types } = setup();
    const controller = new AbortController();
    const verdict = service.askerFor(scope({ signal: controller.signal }))?.(request());
    controller.abort();
    await expect(verdict).resolves.toBe('cancelled');
    await service.flush();
    expect(types()).toEqual(['permission.requested', 'permission.denied']);
    expect(written[1]?.payload).toMatchObject({ by: 'session_ended' });
  });

  it('reads the session id at each question', async () => {
    const { service, written } = setup();
    let id = 'before';
    const ask = service.askerFor(scope({ sessionId: () => id }));
    void ask?.(request());
    id = 'after';
    void ask?.(request());
    await service.flush();
    expect(written.map((event) => event.payload.sessionId)).toEqual(['before', 'after']);
  });

  it('askBrowser: no question with permissions.async off', () => {
    const { service } = setup({ async: 'off' });
    expect(
      service.askBrowser({
        scenarioId: 's1',
        tool: 'browser_click',
        title: 'Allow the agent to click',
        host: 'example.com',
        callId: 'c1',
        correlation: {},
      }),
    ).toBeUndefined();
  });

  it('askBrowser: the question of the browser is listed with its host and told with no title', async () => {
    const { service, written, types } = setup();
    const verdict = service.askBrowser({
      scenarioId: 's1',
      tool: 'browser_click',
      title:
        'Allow the agent to click ref e12 on example.com? Page: https://example.com/secret-path',
      host: 'example.com',
      callId: 'c1',
      correlation: { playId: 'play-1', attemptId: 'att-1' },
    });
    expect(verdict).toBeDefined();
    await service.flush();
    expect(types()).toEqual(['permission.requested']);
    expect(written[0]).toMatchObject({
      scenarioId: 's1',
      playId: 'play-1',
      attemptId: 'att-1',
      payload: {
        source: 'attempt',
        sessionId: 'browser:c1',
        tool: 'browser_click',
        kind: 'browser',
        host: 'example.com',
        pathCount: 0,
      },
    });
    expect(JSON.stringify(written[0]?.payload)).not.toContain('secret-path');
    const listed = service.list('s1').permissions;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ tool: 'browser_click', host: 'example.com' });
    expect(listed[0]?.title).toContain('click ref e12');
    service.answer('q1', 'allow');
    await expect(verdict).resolves.toBe('granted');
  });

  it('askBrowser: a call with no attempt is a direct one', async () => {
    const { service, written } = setup();
    void service.askBrowser({
      scenarioId: 's1',
      tool: 'browser_fill',
      title: 'Allow',
      host: '',
      callId: 'c2',
      correlation: {},
    });
    await service.flush();
    expect(written[0]?.payload).toMatchObject({ source: 'direct', sessionId: 'browser:c2' });
    expect(written[0]?.payload).not.toHaveProperty('host');
  });
});
