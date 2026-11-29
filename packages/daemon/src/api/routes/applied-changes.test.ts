// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- the answers of the API are read as loose JSON */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import type { JsonValue } from '@otheater/core';
import type { DaemonId } from '@otheater/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import type { AskApproval } from '../../browser/approval.js';
import { createSilentLogger } from '../../logger.js';
import { DEFAULT_PLUGIN_PERMISSIONS } from '../../plugins/permissions.js';
import { RecoveryGate } from '../../recovery/gate.js';
import { makeTempDataDir, RecordingSituations } from '../../test-helpers.js';
import { AppliedChangeService } from '../../workspace/applied-change.js';
import type { ToolCaller, ToolCallResult, ToolRef } from '../../workflows/steps/types.js';
import { ApiServer } from '../server.js';
import { registerAppliedChangeCommands, registerAppliedChangeRoutes } from './applied-changes.js';
import { commandRegistrar } from './command.js';
import type { CommandRouteDeps, ReadRouteDeps } from './deps.js';
import { IdempotencyCache } from './idempotency.js';

/**
 * The routes of the changes delivered through a plugin (Phase 11c, P9; P16b): over the real HTTP
 * server and the real `AppliedChangeService`, with a fake plugin that never leaves the process.
 */

const DAEMON_ID = '3f2b8a52-6a9a-4a0e-9c7e-7d3e0f6a1b11' as DaemonId;
const TOKEN = 'b'.repeat(43);
const SECRET_LOOKING = 'sk-this-must-not-reach-the-api-0123456789';

const APPLY: ToolRef = {
  plugin: 'docs',
  tool: 'publish',
  effects: 'external_write',
  delivery: 'apply',
};
const UNDO: ToolRef = {
  plugin: 'docs',
  tool: 'unpublish',
  effects: 'external_write',
  delivery: 'undo',
};
const READ: ToolRef = { plugin: 'docs', tool: 'list', effects: 'read' };

class FakeDocs implements ToolCaller {
  readonly pages = new Map<string, string>();
  readonly #refs = new Map<string, ToolRef>(
    [APPLY, UNDO, READ].map((ref) => [`${ref.plugin}__${ref.tool}`, ref]),
  );
  #next = 1;

  find(_project: string, name: string): ToolRef | undefined {
    return this.#refs.get(name);
  }

  call(_project: string, ref: ToolRef, args: Record<string, unknown>): Promise<ToolCallResult> {
    if (ref.tool === 'publish') {
      const id = `page-${String(this.#next++)}`;
      this.pages.set(id, typeof args.title === 'string' ? args.title : '');
      return Promise.resolve({ ok: true, result: { id } });
    }
    if (ref.tool === 'unpublish') {
      const id = typeof args.external_id === 'string' ? args.external_id : '';
      return Promise.resolve(
        this.pages.delete(id)
          ? { ok: true, result: { removed: id } }
          : { ok: false, result: { error: 'no page' } },
      );
    }
    return Promise.resolve({ ok: false, result: null, code: 'tool_unavailable' });
  }
}

interface Rig {
  readonly docs: FakeDocs;
  readonly questions: string[];
  answer: JsonValue;
  call(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }>;
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function makeRig(options: { withService?: boolean } = {}): Promise<Rig> {
  const tmp = await makeTempDataDir();
  const clock = new FakeClock();
  const store = new InMemoryStore({ clock });
  const docs = new FakeDocs();
  const questions: string[] = [];
  const state = { answer: 'Allow' as JsonValue };
  const ask: AskApproval = (_scenarioId, input) => {
    questions.push(input.questions[0]?.question ?? '');
    return Promise.resolve({
      decisionId: `d${String(questions.length)}`,
      answer: Promise.resolve(state.answer),
    });
  };
  const situations = new RecordingSituations();
  const appliedChanges =
    options.withService === false
      ? undefined
      : new AppliedChangeService({
          sideEffects: store.sideEffects,
          tools: docs,
          clock,
          situations,
          ask,
          settings: () => ({
            approval: 'always',
            undo: 'offer',
            receiptRetentionMs: 90 * 86_400_000,
            callTimeoutMs: null,
          }),
          permissions: () => DEFAULT_PLUGIN_PERMISSIONS,
          newId: randomUUID,
        });
  const gate = new RecoveryGate();
  gate.open();
  const server = await ApiServer.start({
    port: 'auto',
    token: TOKEN,
    tokenMode: 'persistent',
    tokenFile: join(tmp.dir, 'api-token'),
    discoveryFile: join(tmp.dir, 'api.json'),
    daemonId: DAEMON_ID,
    maxBodyBytes: 256 * 1024,
    rejectionWindowMs: 10_000,
    now: () => 1_000_000,
    logger: createSilentLogger(),
    situations,
    gate,
  });
  cleanups.push(async () => {
    await server.stop();
    await tmp.dispose();
  });
  await store.scenarios.create({
    id: 's1',
    kind: 'project',
    flowId: 'play',
    name: 's1',
    folder: tmp.dir,
    baseBranch: 'main',
  });
  registerAppliedChangeRoutes(server.handlers, {
    store,
    appliedChanges,
  } as unknown as ReadRouteDeps);
  registerAppliedChangeCommands(
    commandRegistrar(
      server.handlers,
      new IdempotencyCache({ clock, ttlMs: () => 60_000 }),
      createSilentLogger(),
    ),
    { store, appliedChanges } as unknown as CommandRouteDeps,
  );
  return {
    docs,
    questions,
    get answer() {
      return state.answer;
    },
    set answer(value: JsonValue) {
      state.answer = value;
    },
    async call(method, path, body) {
      const response = await fetch(`${server.url}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${TOKEN}`,
          ...(body === undefined
            ? {}
            : { 'content-type': 'application/json', 'idempotency-key': randomUUID() }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, json: await response.json() };
    },
  };
}

const CHANGE = {
  plugin: 'docs',
  applyTool: 'publish',
  undoTool: 'unpublish',
  target: 'staging',
  args: { title: 'Hello', api_key: SECRET_LOOKING },
};

describe('the routes of the applied changes (P9, P16b)', () => {
  it('apply asks the Producer, calls the tool and answers with the receipt, secrets masked', async () => {
    const rig = await makeRig();
    const applied = await rig.call('POST', '/v1/scenarios/s1/applied-changes', CHANGE);
    expect(applied.status).toBe(200);
    expect(applied.json).toMatchObject({
      outcome: 'applied',
      reason: null,
      receipt: {
        scenarioId: 's1',
        plugin: 'docs',
        tool: 'publish',
        target: 'staging',
        externalId: 'page-1',
        undoTool: 'unpublish',
        undoable: true,
        undoneAt: null,
      },
    });
    expect(rig.questions).toHaveLength(1);
    expect([...rig.docs.pages.keys()]).toEqual(['page-1']);
    expect(JSON.stringify(applied.json)).not.toContain(SECRET_LOOKING);
  });

  it('lists the receipts of the scenario, and the list does not hold a secret', async () => {
    const rig = await makeRig();
    expect((await rig.call('GET', '/v1/scenarios/s1/applied-changes')).json).toEqual({
      receipts: [],
    });
    await rig.call('POST', '/v1/scenarios/s1/applied-changes', CHANGE);
    const listed = await rig.call('GET', '/v1/scenarios/s1/applied-changes');
    expect(listed.status).toBe(200);
    expect(listed.json.receipts).toHaveLength(1);
    expect(listed.json.receipts[0]).toMatchObject({ externalId: 'page-1', target: 'staging' });
    expect(JSON.stringify(listed.json)).not.toContain(SECRET_LOOKING);
  });

  it('answers a refusal of the delivery as an answer (status 200), and the tool is never called', async () => {
    const rig = await makeRig();
    rig.answer = 'Deny';
    const denied = await rig.call('POST', '/v1/scenarios/s1/applied-changes', CHANGE);
    expect(denied.status).toBe(200);
    expect(denied.json).toMatchObject({ outcome: 'failed', reason: 'denied', receipt: null });
    expect(rig.docs.pages.size).toBe(0);

    rig.answer = 'Allow';
    const read = await rig.call('POST', '/v1/scenarios/s1/applied-changes', {
      ...CHANGE,
      applyTool: 'list',
    });
    expect(read.json).toMatchObject({ outcome: 'failed', reason: 'not_external_write' });
    const missing = await rig.call('POST', '/v1/scenarios/s1/applied-changes', {
      ...CHANGE,
      applyTool: 'nothing',
    });
    expect(missing.json).toMatchObject({ outcome: 'failed', reason: 'tool_unavailable' });
    expect(rig.docs.pages.size).toBe(0);
  });

  it('undoes a receipt through the route, which takes the page back and marks the receipt', async () => {
    const rig = await makeRig();
    const applied = await rig.call('POST', '/v1/scenarios/s1/applied-changes', CHANGE);
    const id: string = applied.json.receipt.id;
    const undone = await rig.call(
      'POST',
      `/v1/scenarios/s1/applied-changes/${encodeURIComponent(id)}/undo`,
      {},
    );
    expect(undone.status).toBe(200);
    expect(undone.json).toMatchObject({ outcome: 'undone', receipt: { id, undoable: false } });
    expect(undone.json.receipt.undoneAt).not.toBeNull();
    expect(rig.docs.pages.size).toBe(0);
    // The Producer was asked twice: to apply and to undo.
    expect(rig.questions).toHaveLength(2);

    const again = await rig.call(
      'POST',
      `/v1/scenarios/s1/applied-changes/${encodeURIComponent(id)}/undo`,
      {},
    );
    expect(again.json).toMatchObject({ outcome: 'failed', reason: 'already_undone' });
    const unknown = await rig.call('POST', '/v1/scenarios/s1/applied-changes/nothing/undo', {});
    expect(unknown.json).toMatchObject({ outcome: 'failed', reason: 'no_receipt' });
  });

  it('answers 404 for a scenario that does not exist, on the three routes', async () => {
    const rig = await makeRig();
    expect((await rig.call('GET', '/v1/scenarios/nope/applied-changes')).status).toBe(404);
    expect((await rig.call('POST', '/v1/scenarios/nope/applied-changes', CHANGE)).status).toBe(404);
    expect((await rig.call('POST', '/v1/scenarios/nope/applied-changes/r1/undo', {})).status).toBe(
      404,
    );
  });

  it('answers 503 when the daemon has no delivery through plugins', async () => {
    const rig = await makeRig({ withService: false });
    const listed = await rig.call('GET', '/v1/scenarios/s1/applied-changes');
    expect(listed.status).toBe(503);
    expect(listed.json.error.code).toBe('unavailable');
    expect((await rig.call('POST', '/v1/scenarios/s1/applied-changes', CHANGE)).status).toBe(503);
  });

  it('refuses a body the schema does not accept', async () => {
    const rig = await makeRig();
    const answer = await rig.call('POST', '/v1/scenarios/s1/applied-changes', {
      plugin: 'docs',
      target: 'staging',
    });
    expect(answer.status).toBe(400);
    expect(rig.docs.pages.size).toBe(0);
  });
});
