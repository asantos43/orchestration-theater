// SPDX-License-Identifier: MPL-2.0
import type { JsonValue, PermissionVerdict } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import { ToolFailure } from '../mcp/handlers.js';
import { ToolRefusal } from '../tools/context.js';
import {
  WriteApprovals,
  isApproval,
  type ApprovalRequest,
  type AskApproval,
  type AskBrowserPermission,
  type BrowserPermissionRequest,
} from './approval.js';

describe('isApproval', () => {
  it.each<[JsonValue, boolean]>([
    ['Allow', true],
    ['  allow ', true],
    [{ selected: ['Allow'] }, true],
    [{ answer: 'Allow' }, true],
    [['Allow'], true],
    ['Deny', false],
    ['ok', false],
    ['', false],
    [null, false],
    [42, false],
    [['Allow', 'Deny'], false],
    [{ selected: ['Allow', 'Deny'] }, false],
    [{}, false],
  ])('%j is %s', (answer, expected) => {
    expect(isApproval(answer)).toBe(expected);
  });
});

function request(over: Partial<ApprovalRequest> = {}, said: string[] = []): ApprovalRequest {
  return {
    mode: 'always',
    action: 'click',
    scenarioId: 's1',
    domain: 'example.com',
    url: 'https://example.com/',
    what: 'click ref e1',
    callId: 'c1',
    correlation: {},
    channel: 'prompt',
    emit: (event) => {
      said.push((event.payload as { state: string }).state);
      return Promise.resolve();
    },
    ...over,
  };
}

function manual() {
  const resolvers: ((value: JsonValue) => void)[] = [];
  const ask: AskApproval = () => {
    const answer = new Promise<JsonValue>((resolve) => resolvers.push(resolve));
    return Promise.resolve({ decisionId: `d${String(resolvers.length)}`, answer });
  };
  return {
    ask,
    asked: () => resolvers.length,
    answer: (index: number, value: JsonValue) => resolvers[index]?.(value),
  };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 10));

describe('WriteApprovals', () => {
  it('always: asks for every action, and does not remember', async () => {
    const chat = manual();
    const approvals = new WriteApprovals(chat.ask);
    for (let i = 0; i < 2; i += 1) {
      const pending = approvals.require(request());
      await tick();
      chat.answer(i, 'Allow');
      await pending;
    }
    expect(chat.asked()).toBe(2);
  });

  it('per_domain: remembers a yes per scenario and domain, and forget() clears it', async () => {
    const chat = manual();
    const approvals = new WriteApprovals(chat.ask);
    const first = approvals.require(request({ mode: 'per_domain' }));
    await tick();
    chat.answer(0, 'Allow');
    await first;
    await approvals.require(request({ mode: 'per_domain' }));
    expect(chat.asked()).toBe(1);
    // another domain asks again
    const other = approvals.require(request({ mode: 'per_domain', domain: 'other.test' }));
    await tick();
    expect(chat.asked()).toBe(2);
    chat.answer(1, 'Allow');
    await other;
    approvals.forget('s1');
    const again = approvals.require(request({ mode: 'per_domain' }));
    await tick();
    expect(chat.asked()).toBe(3);
    chat.answer(2, 'Allow');
    await again;
  });

  it('per_domain: a no is not remembered, and a write waiting on the same question shares its answer', async () => {
    const chat = manual();
    const approvals = new WriteApprovals(chat.ask);
    const a = approvals.require(request({ mode: 'per_domain' }));
    const b = approvals.require(request({ mode: 'per_domain', callId: 'c2' }));
    const settled = Promise.allSettled([a, b]);
    await tick();
    expect(chat.asked()).toBe(1);
    chat.answer(0, 'Deny');
    const results = await settled;
    for (const result of results) {
      expect(result.status).toBe('rejected');
      expect((result as PromiseRejectedResult).reason).toBeInstanceOf(ToolRefusal);
    }
    const next = approvals.require(request({ mode: 'per_domain' }));
    await tick();
    expect(chat.asked()).toBe(2);
    chat.answer(1, 'Allow');
    await next;
  });

  it('refuses when nobody can be asked, with no channel or with the channel declining', async () => {
    const said: string[] = [];
    await expect(new WriteApprovals(undefined).require(request({}, said))).rejects.toMatchObject({
      code: 'approval_unavailable',
    });
    const declined = new WriteApprovals(() => Promise.resolve(undefined));
    await expect(declined.require(request())).rejects.toMatchObject({
      code: 'approval_unavailable',
    });
    expect(said).toEqual([]);
  });

  it('a cancelled question is a failure (not a refusal) and the events say it was requested', async () => {
    const said: string[] = [];
    const approvals = new WriteApprovals(() =>
      Promise.resolve({ decisionId: 'd', answer: Promise.reject(new Error('gone')) }),
    );
    const error: unknown = await approvals.require(request({}, said)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ToolFailure);
    expect(error).not.toBeInstanceOf(ToolRefusal);
    expect((error as ToolFailure).code).toBe('approval_cancelled');
    expect(said).toEqual(['requested']);
  });

  it('asks a question that carries the action and the domain', async () => {
    let question = '';
    const approvals = new WriteApprovals((_scenario, input) => {
      question = input.questions[0]?.question ?? '';
      return Promise.resolve({ decisionId: 'd', answer: Promise.resolve('Allow') });
    });
    await approvals.require(request({ what: 'type 14 characters into ref e2' }));
    expect(question).toContain('type 14 characters into ref e2');
    expect(question).toContain('example.com');
  });
});

/** A permission queue the test answers by hand; it keeps what was asked. */
function queue() {
  const resolvers: ((verdict: PermissionVerdict) => void)[] = [];
  const asked: BrowserPermissionRequest[] = [];
  const ask: AskBrowserPermission = (question) => {
    asked.push(question);
    return new Promise<PermissionVerdict>((resolve) => resolvers.push(resolve));
  };
  return {
    ask,
    asked,
    answer: (index: number, verdict: PermissionVerdict) => resolvers[index]?.(verdict),
  };
}

interface Said {
  state: string;
  channel?: string;
}

function recording(said: Said[]): Partial<ApprovalRequest> {
  return {
    emit: (event) => {
      const { state, channel } = event.payload as unknown as Said;
      said.push(channel === undefined ? { state } : { state, channel });
      return Promise.resolve();
    },
  };
}

describe('WriteApprovals on the permission queue (P16 part 2)', () => {
  it('permission: asks the permission queue, with the domain and the action, and a yes goes on', async () => {
    const chat = manual();
    const permissions = queue();
    const approvals = new WriteApprovals(chat.ask);
    approvals.bindPermission(permissions.ask);
    const said: Said[] = [];
    const pending = approvals.require(
      request({ channel: 'permission', what: 'click ref e12', ...recording(said) }),
    );
    await tick();
    expect(chat.asked()).toBe(0);
    expect(permissions.asked).toHaveLength(1);
    expect(permissions.asked[0]).toMatchObject({
      scenarioId: 's1',
      tool: 'browser_click',
      host: 'example.com',
      callId: 'c1',
    });
    expect(permissions.asked[0]?.title).toContain('click ref e12');
    permissions.answer(0, 'granted');
    await pending;
    expect(said).toEqual([
      { state: 'requested', channel: 'permission' },
      { state: 'granted', channel: 'permission' },
    ]);
  });

  it('a denial is a refusal, and a per_domain denial is not remembered', async () => {
    const permissions = queue();
    const approvals = new WriteApprovals(undefined);
    approvals.bindPermission(permissions.ask);
    const first = approvals.require(request({ mode: 'per_domain', channel: 'permission' }));
    await tick();
    permissions.answer(0, 'denied');
    await expect(first).rejects.toMatchObject({ code: 'approval_denied' });
    const second = approvals.require(request({ mode: 'per_domain', channel: 'permission' }));
    await tick();
    expect(permissions.asked).toHaveLength(2);
    permissions.answer(1, 'granted');
    await second;
  });

  it('per_domain: a yes holds for the domain, for the scenario, until forget()', async () => {
    const permissions = queue();
    const approvals = new WriteApprovals(undefined);
    approvals.bindPermission(permissions.ask);
    const first = approvals.require(request({ mode: 'per_domain', channel: 'permission' }));
    await tick();
    permissions.answer(0, 'granted');
    await first;
    const said: Said[] = [];
    await approvals.require(
      request({ mode: 'per_domain', channel: 'permission', ...recording(said) }),
    );
    expect(permissions.asked).toHaveLength(1);
    expect(said).toEqual([{ state: 'granted' }]);
    approvals.forget('s1');
    const again = approvals.require(request({ mode: 'per_domain', channel: 'permission' }));
    await tick();
    expect(permissions.asked).toHaveLength(2);
    permissions.answer(1, 'granted');
    await again;
  });

  it('always: asks every time, even after a yes', async () => {
    const permissions = queue();
    const approvals = new WriteApprovals(undefined);
    approvals.bindPermission(permissions.ask);
    for (let i = 0; i < 2; i += 1) {
      const pending = approvals.require(request({ mode: 'always', channel: 'permission' }));
      await tick();
      permissions.answer(i, 'granted');
      await pending;
    }
    expect(permissions.asked).toHaveLength(2);
  });

  it('an expired question is a refusal that says so (approval_expired), not remembered', async () => {
    const permissions = queue();
    const approvals = new WriteApprovals(undefined);
    approvals.bindPermission(permissions.ask);
    const said: Said[] = [];
    const pending = approvals.require(
      request({ mode: 'per_domain', channel: 'permission', ...recording(said) }),
    );
    await tick();
    permissions.answer(0, 'expired');
    const error: unknown = await pending.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ToolRefusal);
    expect((error as ToolRefusal).code).toBe('approval_expired');
    expect(said.map((entry) => entry.state)).toEqual(['requested', 'denied']);
    const next = approvals.require(request({ mode: 'per_domain', channel: 'permission' }));
    await tick();
    expect(permissions.asked).toHaveLength(2);
    permissions.answer(1, 'granted');
    await next;
  });

  it('a cancelled question is a failure, not a refusal', async () => {
    const permissions = queue();
    const approvals = new WriteApprovals(undefined);
    approvals.bindPermission(permissions.ask);
    const pending = approvals.require(request({ channel: 'permission' }));
    await tick();
    permissions.answer(0, 'cancelled');
    const error: unknown = await pending.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ToolFailure);
    expect(error).not.toBeInstanceOf(ToolRefusal);
    expect((error as ToolFailure).code).toBe('approval_cancelled');
  });

  it('writes waiting on one domain share the one question', async () => {
    const permissions = queue();
    const approvals = new WriteApprovals(undefined);
    approvals.bindPermission(permissions.ask);
    const a = approvals.require(request({ mode: 'per_domain', channel: 'permission' }));
    const b = approvals.require(
      request({ mode: 'per_domain', channel: 'permission', callId: 'c2' }),
    );
    await tick();
    expect(permissions.asked).toHaveLength(1);
    permissions.answer(0, 'granted');
    await Promise.all([a, b]);
  });

  it('permission with the queue off (nothing answers) is approval_unavailable, never the prompt', async () => {
    const chat = manual();
    const approvals = new WriteApprovals(chat.ask);
    approvals.bindPermission(() => undefined);
    await expect(approvals.require(request({ channel: 'permission' }))).rejects.toMatchObject({
      code: 'approval_unavailable',
    });
    const unbound = new WriteApprovals(chat.ask);
    await expect(unbound.require(request({ channel: 'permission' }))).rejects.toMatchObject({
      code: 'approval_unavailable',
    });
    expect(chat.asked()).toBe(0);
  });

  it('auto uses the permission queue when it is on, and the chat prompt when it is off', async () => {
    const chat = manual();
    const permissions = queue();
    const approvals = new WriteApprovals(chat.ask);
    approvals.bindPermission(permissions.ask);
    const viaQueue = approvals.require(request({ channel: 'auto' }));
    await tick();
    expect(permissions.asked).toHaveLength(1);
    expect(chat.asked()).toBe(0);
    permissions.answer(0, 'granted');
    await viaQueue;

    approvals.bindPermission(() => undefined);
    const viaChat = approvals.require(request({ channel: 'auto' }));
    await tick();
    expect(chat.asked()).toBe(1);
    chat.answer(0, 'Allow');
    await viaChat;
  });

  it('prompt never touches the permission queue, and its events carry no channel', async () => {
    const chat = manual();
    const permissions = queue();
    const approvals = new WriteApprovals(chat.ask);
    approvals.bindPermission(permissions.ask);
    const said: Said[] = [];
    const pending = approvals.require(request({ channel: 'prompt', ...recording(said) }));
    await tick();
    chat.answer(0, 'Allow');
    await pending;
    expect(permissions.asked).toHaveLength(0);
    expect(said).toEqual([{ state: 'requested' }, { state: 'granted' }]);
  });
});
