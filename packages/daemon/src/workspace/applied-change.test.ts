// SPDX-License-Identifier: MPL-2.0
import type { AppliedChangeDeclaration, JsonValue } from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { describe, expect, it } from 'vitest';
import type { AskApproval } from '../browser/approval.js';
import {
  DEFAULT_PLUGIN_PERMISSIONS,
  type PluginPermissionSettings,
} from '../plugins/permissions.js';
import { RecordingSituations } from '../telemetry/wait-events-fixture.js';
import type { ToolCaller, ToolCallResult, ToolRef } from '../workflows/steps/types.js';
import {
  AppliedChangeService,
  externalIdOf,
  type AppliedChangeSettings,
} from './applied-change.js';
import type { PluginEffectRegistry } from './plugin-effects.js';

const SCENARIO = 'scn_1';
const DAY = 86_400_000;

const APPLY: ToolRef = {
  plugin: 'blog',
  tool: 'publish',
  effects: 'external_write',
  delivery: 'apply',
};
const UNDO: ToolRef = {
  plugin: 'blog',
  tool: 'unpublish',
  effects: 'external_write',
  delivery: 'undo',
};
const READ: ToolRef = { plugin: 'blog', tool: 'list_posts', effects: 'read' };

const DECLARATION: AppliedChangeDeclaration = {
  plugin: 'blog',
  applyTool: 'publish',
  undoTool: 'unpublish',
  target: 'site/main',
  args: { title: 'Hello', api_key: 'sk-this-must-not-be-kept-0123456789' },
};

/** A fake local plugin: the "blog" is a map of posts; the calls never leave the process. */
class FakeBlog implements ToolCaller {
  readonly posts = new Map<string, string>();
  readonly calls: { name: string; args: Record<string, unknown> }[] = [];
  failApply = false;
  #next = 1;
  readonly #refs: Record<string, ToolRef>;

  constructor(refs: readonly ToolRef[]) {
    this.#refs = Object.fromEntries(refs.map((ref) => [`${ref.plugin}__${ref.tool}`, ref]));
  }

  find(_project: string, name: string): ToolRef | undefined {
    return this.#refs[name];
  }

  call(_project: string, ref: ToolRef, args: Record<string, unknown>): Promise<ToolCallResult> {
    this.calls.push({ name: ref.tool, args });
    if (ref.tool === 'publish') {
      if (this.failApply)
        return Promise.resolve({ ok: false, result: { error: 'boom' }, code: 'plugin_failed' });
      const id = `post-${String(this.#next++)}`;
      this.posts.set(id, typeof args.title === 'string' ? args.title : '');
      return Promise.resolve({ ok: true, result: { id, url: `https://blog.invalid/${id}` } });
    }
    if (ref.tool === 'unpublish') {
      const id = typeof args.external_id === 'string' ? args.external_id : '';
      if (!this.posts.delete(id))
        return Promise.resolve({ ok: false, result: { error: 'no post' } });
      return Promise.resolve({ ok: true, result: { removed: id } });
    }
    return Promise.resolve({ ok: false, result: null, code: 'tool_unavailable' });
  }
}

interface Rig {
  readonly service: AppliedChangeService;
  readonly blog: FakeBlog;
  readonly store: InMemoryStore;
  readonly clock: FakeClock;
  readonly situations: RecordingSituations;
  readonly questions: string[];
  settings: AppliedChangeSettings;
  permissions: PluginPermissionSettings;
  answer: JsonValue;
}

function rig(
  options: {
    refs?: readonly ToolRef[];
    settings?: Partial<AppliedChangeSettings>;
    noAsk?: boolean;
    pluginEffects?: PluginEffectRegistry;
  } = {},
): Rig {
  const clock = new FakeClock();
  const store = new InMemoryStore({ clock });
  const blog = new FakeBlog(options.refs ?? [APPLY, UNDO, READ]);
  const situations = new RecordingSituations();
  const questions: string[] = [];
  const state: Rig = {
    blog,
    store,
    clock,
    situations,
    questions,
    settings: {
      approval: 'always',
      undo: 'offer',
      receiptRetentionMs: 90 * DAY,
      callTimeoutMs: null,
      ...options.settings,
    },
    permissions: DEFAULT_PLUGIN_PERMISSIONS,
    answer: 'Allow',
    service: undefined as unknown as AppliedChangeService,
  };
  const ask: AskApproval = (_scenario, input) => {
    questions.push(input.questions[0]?.question ?? '');
    return Promise.resolve({
      decisionId: `d${String(questions.length)}`,
      answer: Promise.resolve(state.answer),
    });
  };
  const service = new AppliedChangeService({
    sideEffects: store.sideEffects,
    tools: blog,
    clock,
    situations,
    ...(options.noAsk === true ? {} : { ask }),
    ...(options.pluginEffects === undefined ? {} : { pluginEffects: options.pluginEffects }),
    settings: () => state.settings,
    permissions: () => state.permissions,
    newId: (() => {
      let n = 0;
      return () => `r${String((n += 1))}`;
    })(),
  });
  return Object.assign(state, { service });
}

const signal = new AbortController().signal;

describe('the delivery applied_change (P9, D4)', () => {
  it('delivers only after the Producer approves, and keeps a receipt without secrets', async () => {
    const r = rig();
    const outcome = await r.service.apply({
      scenarioId: SCENARIO,
      playId: 'p1',
      declaration: DECLARATION,
      signal,
    });
    expect(outcome.kind).toBe('applied');
    if (outcome.kind !== 'applied') return;

    expect(r.questions).toHaveLength(1);
    expect(r.blog.calls.map((call) => call.name)).toEqual(['publish']);
    expect(r.blog.posts.size).toBe(1);

    const { receipt } = outcome;
    expect(receipt).toMatchObject({
      scenarioId: SCENARIO,
      playId: 'p1',
      plugin: 'blog',
      tool: 'publish',
      target: 'site/main',
      externalId: 'post-1',
      undoTool: 'unpublish',
      undoneAt: null,
      undoable: true,
    });
    expect(receipt.response).toEqual({ id: 'post-1', url: 'https://blog.invalid/post-1' });
    // The call got the real argument; the receipt and the journal never saw the key.
    expect(r.blog.calls[0]?.args.api_key).toBe('sk-this-must-not-be-kept-0123456789');
    expect(JSON.stringify(receipt)).not.toContain('sk-this-must-not');
    const record = await r.store.sideEffects.get(receipt.id);
    expect(JSON.stringify(record)).not.toContain('sk-this-must-not');
    expect(record).toMatchObject({ state: 'done', type: 'blog.publish', target: 'site/main' });
    expect(record?.params).toMatchObject({ kind: 'applied_change', scenario: SCENARIO });

    expect(r.situations.types).toEqual(['delivery.applied']);
    expect(r.situations.told[0]?.payload).toMatchObject({
      scenarioId: SCENARIO,
      plugin: 'blog',
      tool: 'publish',
      target: 'site/main',
      receiptId: receipt.id,
      externalId: 'post-1',
      approval: 'asked',
      origin: 'executed',
      undoOffered: true,
    });
    expect(await r.service.list(SCENARIO)).toHaveLength(1);
    expect(await r.service.list('other')).toHaveLength(0);
  });

  it.each(['Deny', 'something else', null] as const)(
    'does not call the tool when the Producer answers %s',
    async (answer) => {
      const r = rig();
      r.answer = answer;
      const outcome = await r.service.apply({
        scenarioId: SCENARIO,
        declaration: DECLARATION,
        signal,
      });
      expect(outcome).toMatchObject({ kind: 'failed', reason: 'denied' });
      expect(r.blog.calls).toHaveLength(0);
      expect(r.situations.types).toEqual(['delivery.apply_failed']);
      expect(await r.service.list(SCENARIO)).toHaveLength(0);
    },
  );

  it('does not call the tool when nobody can be asked', async () => {
    const r = rig({ noAsk: true });
    const outcome = await r.service.apply({
      scenarioId: SCENARIO,
      declaration: DECLARATION,
      signal,
    });
    expect(outcome).toMatchObject({ kind: 'failed', reason: 'denied' });
    expect(r.blog.calls).toHaveLength(0);
  });

  it('refuses a tool that is not external_write, without asking or calling', async () => {
    const r = rig();
    const outcome = await r.service.apply({
      scenarioId: SCENARIO,
      declaration: { ...DECLARATION, applyTool: 'list_posts' },
      signal,
    });
    expect(outcome).toMatchObject({ kind: 'failed', reason: 'not_external_write' });
    expect(r.questions).toHaveLength(0);
    expect(r.blog.calls).toHaveLength(0);
    expect(r.situations.types).toEqual(['delivery.apply_failed']);

    // A tool marked as the undo one is no apply tool either.
    const again = await r.service.apply({
      scenarioId: SCENARIO,
      declaration: { ...DECLARATION, applyTool: 'unpublish' },
      signal,
    });
    expect(again).toMatchObject({ kind: 'failed', reason: 'not_external_write' });
    expect(r.blog.calls).toHaveLength(0);
  });

  it('refuses what is not declared, not active, or blocked by plugins.permissions.external_write', async () => {
    const r = rig();
    expect(
      await r.service.apply({ scenarioId: SCENARIO, declaration: undefined, signal }),
    ).toMatchObject({
      kind: 'failed',
      reason: 'not_declared',
    });
    expect(
      await r.service.apply({
        scenarioId: SCENARIO,
        declaration: { ...DECLARATION, applyTool: 'missing' },
        signal,
      }),
    ).toMatchObject({ kind: 'failed', reason: 'tool_unavailable' });
    expect(
      await r.service.apply({
        scenarioId: SCENARIO,
        declaration: { ...DECLARATION, plugin: 'other' },
        signal,
      }),
    ).toMatchObject({ kind: 'failed', reason: 'tool_unavailable' });

    r.permissions = { ...DEFAULT_PLUGIN_PERMISSIONS, externalWrite: 'deny' };
    expect(
      await r.service.apply({ scenarioId: SCENARIO, declaration: DECLARATION, signal }),
    ).toMatchObject({
      kind: 'failed',
      reason: 'denied',
    });
    expect(r.questions).toHaveLength(0);
    expect(r.blog.calls).toHaveLength(0);
  });

  it('records a tool error as a failure and keeps no receipt', async () => {
    const r = rig();
    r.blog.failApply = true;
    const outcome = await r.service.apply({
      scenarioId: SCENARIO,
      playId: 'p1',
      declaration: DECLARATION,
      signal,
    });
    expect(outcome).toMatchObject({ kind: 'failed', reason: 'tool_error' });
    expect(r.situations.types).toEqual(['delivery.apply_failed']);
    expect(await r.service.list(SCENARIO)).toHaveLength(0);
  });

  it('asks every time with approval: always, and once per target with first_per_target', async () => {
    const always = rig();
    await always.service.apply({
      scenarioId: SCENARIO,
      playId: 'p1',
      declaration: DECLARATION,
      signal,
    });
    await always.service.apply({
      scenarioId: SCENARIO,
      playId: 'p2',
      declaration: DECLARATION,
      signal,
    });
    expect(always.questions).toHaveLength(2);

    const first = rig({ settings: { approval: 'first_per_target' } });
    await first.service.apply({
      scenarioId: SCENARIO,
      playId: 'p1',
      declaration: DECLARATION,
      signal,
    });
    await first.service.apply({
      scenarioId: SCENARIO,
      playId: 'p2',
      declaration: DECLARATION,
      signal,
    });
    expect(first.questions).toHaveLength(1);
    expect(first.situations.told.map((entry) => entry.payload.approval)).toEqual([
      'asked',
      'remembered',
    ]);
    await first.service.apply({
      scenarioId: SCENARIO,
      playId: 'p3',
      declaration: { ...DECLARATION, target: 'site/other' },
      signal,
    });
    expect(first.questions).toHaveLength(2);
    expect(first.blog.posts.size).toBe(3);
  });

  it('does not call the tool twice for the same play (the journal replays it)', async () => {
    const r = rig();
    const one = await r.service.apply({
      scenarioId: SCENARIO,
      playId: 'p1',
      declaration: DECLARATION,
      signal,
    });
    const two = await r.service.apply({
      scenarioId: SCENARIO,
      playId: 'p1',
      declaration: DECLARATION,
      signal,
    });
    expect(one.kind).toBe('applied');
    expect(two.kind).toBe('applied');
    expect(r.blog.calls.filter((call) => call.name === 'publish')).toHaveLength(1);
    expect(r.situations.told[1]?.payload.origin).toBe('replayed');
  });

  it('takes a change back with the undo tool, after the Producer approves', async () => {
    const r = rig();
    const applied = await r.service.apply({
      scenarioId: SCENARIO,
      declaration: DECLARATION,
      signal,
    });
    if (applied.kind !== 'applied') throw new Error('not applied');
    const id = applied.receipt.id;

    const undone = await r.service.undo(SCENARIO, id, signal);
    expect(undone.kind).toBe('undone');
    if (undone.kind !== 'undone') return;
    expect(r.questions).toHaveLength(2);
    expect(r.blog.posts.size).toBe(0);
    expect(r.blog.calls.at(-1)).toEqual({
      name: 'unpublish',
      args: { target: 'site/main', external_id: 'post-1' },
    });
    expect(undone.receipt.undoneAt).not.toBeNull();
    expect(undone.receipt.undoable).toBe(false);
    expect(r.situations.types).toEqual(['delivery.applied', 'delivery.undone']);
    expect(r.situations.told[1]?.payload).toMatchObject({
      scenarioId: SCENARIO,
      receiptId: id,
      plugin: 'blog',
      tool: 'unpublish',
      externalId: 'post-1',
    });

    // The state is in the journal: the listing sees it, and a second undo is refused.
    const [listed] = await r.service.list(SCENARIO);
    expect(listed?.undoneAt).not.toBeNull();
    expect(listed?.undoable).toBe(false);
    expect(await r.service.undo(SCENARIO, id, signal)).toMatchObject({
      kind: 'failed',
      reason: 'already_undone',
    });
  });

  it('does not undo without the approval, with undo: off, with no undo tool, or for another scenario', async () => {
    const r = rig();
    const applied = await r.service.apply({
      scenarioId: SCENARIO,
      declaration: DECLARATION,
      signal,
    });
    if (applied.kind !== 'applied') throw new Error('not applied');
    const id = applied.receipt.id;

    r.answer = 'Deny';
    expect(await r.service.undo(SCENARIO, id, signal)).toMatchObject({
      kind: 'failed',
      reason: 'denied',
    });
    expect(r.blog.posts.size).toBe(1);
    r.answer = 'Allow';

    expect(await r.service.undo('other', id, signal)).toMatchObject({
      kind: 'failed',
      reason: 'no_receipt',
    });
    expect(await r.service.undo(SCENARIO, 'nope', signal)).toMatchObject({
      kind: 'failed',
      reason: 'no_receipt',
    });

    r.settings = { ...r.settings, undo: 'off' };
    expect(await r.service.undo(SCENARIO, id, signal)).toMatchObject({
      kind: 'failed',
      reason: 'not_offered',
    });
    expect((await r.service.list(SCENARIO))[0]?.undoable).toBe(false);
    expect(r.blog.posts.size).toBe(1);

    const bare = rig();
    const noUndo = await bare.service.apply({
      scenarioId: SCENARIO,
      declaration: { plugin: 'blog', applyTool: 'publish', target: 'site/main', args: {} },
      signal,
    });
    if (noUndo.kind !== 'applied') throw new Error('not applied');
    expect(noUndo.receipt.undoable).toBe(false);
    expect(await bare.service.undo(SCENARIO, noUndo.receipt.id, signal)).toMatchObject({
      kind: 'failed',
      reason: 'not_offered',
    });
  });

  it('keeps the receipt retention: older receipts are neither listed nor undone', async () => {
    const r = rig({ settings: { receiptRetentionMs: 30 * DAY } });
    const applied = await r.service.apply({
      scenarioId: SCENARIO,
      declaration: DECLARATION,
      signal,
    });
    if (applied.kind !== 'applied') throw new Error('not applied');
    await r.clock.advance(29 * DAY);
    expect(await r.service.list(SCENARIO)).toHaveLength(1);
    await r.clock.advance(2 * DAY);
    expect(await r.service.list(SCENARIO)).toHaveLength(0);
    expect(await r.service.receipt(SCENARIO, applied.receipt.id)).toBeUndefined();
    expect(await r.service.undo(SCENARIO, applied.receipt.id, signal)).toMatchObject({
      kind: 'failed',
      reason: 'no_receipt',
    });
    // The record is still in the journal: only the read applies the retention.
    expect((await r.store.sideEffects.get(applied.receipt.id))?.state).toBe('done');
  });

  it('reports a failed undo and leaves the receipt undoable', async () => {
    const r = rig();
    const applied = await r.service.apply({
      scenarioId: SCENARIO,
      declaration: DECLARATION,
      signal,
    });
    if (applied.kind !== 'applied') throw new Error('not applied');
    r.blog.posts.clear();
    expect(await r.service.undo(SCENARIO, applied.receipt.id, signal)).toMatchObject({
      kind: 'failed',
      reason: 'tool_error',
    });
    expect(r.situations.types).toEqual(['delivery.applied', 'delivery.undo_failed']);
    expect((await r.service.list(SCENARIO))[0]).toMatchObject({ undoneAt: null, undoable: true });
  });
});

describe('externalIdOf', () => {
  it('reads the identifier the response names', () => {
    expect(externalIdOf({ external_id: 'a' })).toBe('a');
    expect(externalIdOf({ id: 7 })).toBe('7');
    expect(externalIdOf({ url: 'https://x.invalid/1' })).toBe('https://x.invalid/1');
    expect(externalIdOf({ id: '' })).toBeUndefined();
    expect(externalIdOf('text')).toBeUndefined();
    expect(externalIdOf(null)).toBeUndefined();
    expect(externalIdOf([1])).toBeUndefined();
  });

  it('reads it from a text that holds a JSON object, as a plugin of the SDK answers (P16b)', () => {
    expect(externalIdOf('{"external_id":"page-1","slug":"a"}')).toBe('page-1');
    expect(externalIdOf('{"nothing":1}')).toBeUndefined();
    expect(externalIdOf('[1]')).toBeUndefined();
    expect(externalIdOf('{broken')).toBeUndefined();
  });
});
