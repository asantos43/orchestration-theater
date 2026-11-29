// SPDX-License-Identifier: MPL-2.0
import type { NewEvent } from '@otheater/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureLogger } from '../test-helpers.js';
import { McpTaskBook, type McpTaskSpec } from './tasks.js';
import { bearerToken, GrantBook, type GrantRecord } from './tokens.js';

afterEach(() => {
  vi.useRealTimers();
});

/** Lets the work of a task, and the events it records, run to the next await. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

function setup(settings: { ttl?: number; pollInterval?: number } = {}) {
  const { logger, lines } = captureLogger();
  const grants = new GrantBook(() => 'http://127.0.0.1:0/mcp');
  const events: NewEvent[] = [];
  const grantRecord = (attemptId = 'play-1/d1/1'): { record: GrantRecord; revoke: () => void } => {
    const grant = grants.grant({
      attemptId,
      role: 'actor',
      correlation: { playId: 'play-1', demandId: 'd1', attemptId },
      record: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    });
    const token = bearerToken(grant.server.headers?.Authorization ?? null) ?? '';
    const record = grants.resolve(token);
    if (record === undefined) throw new Error('no grant record');
    return {
      record,
      revoke: () => {
        grant.revoke();
      },
    };
  };
  const book = new McpTaskBook({
    ttl: () => settings.ttl ?? 60_000,
    pollInterval: () => settings.pollInterval ?? 250,
    logger,
  });
  return { book, grantRecord, events, lines };
}

const types = (events: readonly NewEvent[]): string[] => events.map((event) => event.type);

/** A work that ends when the test says so. */
function deferred() {
  let resolve!: (value: { content: { type: 'text'; text: string }[] }) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<{ content: { type: 'text'; text: string }[] }>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}

const spec = (run: McpTaskSpec['run']): McpTaskSpec => ({
  tool: 'ask_director',
  source: 'framework',
  mode: 'task',
  run,
});

describe('McpTaskBook', () => {
  it('starts as working, with the ttl and the poll interval, and ends completed with the result', async () => {
    const { book, grantRecord, events } = setup({ ttl: 90_000, pollInterval: 500 });
    const { record } = grantRecord();
    const work = deferred();
    const view = book.start(
      record,
      spec(() => work.promise),
    );
    expect(view).toMatchObject({ status: 'working', ttlMs: 90_000, pollIntervalMs: 500 });
    expect(book.get(record, view.taskId)?.status).toBe('working');
    work.resolve({ content: [{ type: 'text', text: 'done' }] });
    await settle();
    const snapshot = book.get(record, view.taskId);
    expect(snapshot?.status).toBe('completed');
    expect(snapshot?.result?.content).toEqual([{ type: 'text', text: 'done' }]);
    expect(types(events)).toEqual(['mcp.task.started', 'mcp.task.finished']);
    expect(events[0]?.payload).toMatchObject({
      taskId: view.taskId,
      tool: 'ask_director',
      source: 'framework',
      mode: 'task',
      playId: 'play-1',
      demandId: 'd1',
      attemptId: 'play-1/d1/1',
    });
    expect(events[1]?.payload).toMatchObject({ status: 'completed' });
  });

  it('a result with isError is still completed: the tool answered', async () => {
    const { book, grantRecord } = setup();
    const { record } = grantRecord();
    const view = book.start(
      record,
      spec(() =>
        Promise.resolve({ isError: true, content: [{ type: 'text' as const, text: 'no' }] }),
      ),
    );
    await settle();
    const snapshot = book.get(record, view.taskId);
    expect(snapshot?.status).toBe('completed');
    expect(snapshot?.result?.isError).toBe(true);
  });

  it('a work that throws is failed, with a message that never carries the error', async () => {
    const { book, grantRecord, events, lines } = setup();
    const { record } = grantRecord();
    const view = book.start(
      record,
      spec(() => Promise.reject(new Error('secret path /home/x'))),
    );
    await settle();
    const snapshot = book.get(record, view.taskId);
    expect(snapshot?.status).toBe('failed');
    expect(snapshot?.error?.message).toBe('The tool ask_director failed.');
    expect(JSON.stringify(snapshot)).not.toContain('secret');
    expect(events.at(-1)?.payload).toMatchObject({ status: 'failed' });
    expect(lines.some((line) => line.level === 'warn')).toBe(true);
  });

  it('goes input_required while the Producer is asked, and back to working when it answers', async () => {
    const { book, grantRecord, events } = setup();
    const { record } = grantRecord();
    const work = deferred();
    let release: (() => void) | undefined;
    const view = book.start(
      record,
      spec(async (_signal, hooks) => {
        release = hooks.inputRequired('approval');
        return await work.promise;
      }),
    );
    await settle();
    expect(book.get(record, view.taskId)?.status).toBe('input_required');
    expect(book.get(record, view.taskId)?.inputRequests).toEqual({});
    expect(types(events)).toEqual(['mcp.task.started', 'mcp.task.input_required']);
    expect(events[1]?.payload).toMatchObject({ reason: 'approval', tool: 'ask_director' });
    release?.();
    release?.();
    expect(book.get(record, view.taskId)?.status).toBe('working');
    work.resolve({ content: [] });
    await settle();
    expect(book.get(record, view.taskId)?.status).toBe('completed');
  });

  it('stays input_required until every question is answered, and says it once', async () => {
    const { book, grantRecord, events } = setup();
    const { record } = grantRecord();
    const releases: (() => void)[] = [];
    const work = deferred();
    const view = book.start(
      record,
      spec(async (_signal, hooks) => {
        releases.push(hooks.inputRequired('approval'), hooks.inputRequired('elicitation'));
        return await work.promise;
      }),
    );
    await settle();
    releases[0]?.();
    expect(book.get(record, view.taskId)?.status).toBe('input_required');
    releases[1]?.();
    expect(book.get(record, view.taskId)?.status).toBe('working');
    expect(types(events).filter((type) => type === 'mcp.task.input_required')).toHaveLength(1);
    work.resolve({ content: [] });
    await settle();
  });

  it('cancel aborts the work, ends cancelled and a late result changes nothing', async () => {
    const { book, grantRecord, events } = setup();
    const { record } = grantRecord();
    const work = deferred();
    let signal: AbortSignal | undefined;
    const view = book.start(
      record,
      spec((given) => {
        signal = given;
        return work.promise;
      }),
    );
    expect(book.cancel(record, view.taskId)).toBe(true);
    expect(signal?.aborted).toBe(true);
    expect(book.get(record, view.taskId)?.status).toBe('cancelled');
    work.resolve({ content: [] });
    await settle();
    expect(book.get(record, view.taskId)?.status).toBe('cancelled');
    expect(types(events)).toEqual(['mcp.task.started', 'mcp.task.finished']);
    expect(events[1]?.payload).toMatchObject({ status: 'cancelled' });
  });

  it('a task is only found by the grant that started it', async () => {
    const { book, grantRecord } = setup();
    const mine = grantRecord('play-1/d1/1').record;
    const other = grantRecord('play-1/d2/1').record;
    const work = deferred();
    const view = book.start(
      mine,
      spec(() => work.promise),
    );
    expect(book.get(other, view.taskId)).toBeUndefined();
    expect(book.cancel(other, view.taskId)).toBe(false);
    expect(book.get(mine, view.taskId)?.status).toBe('working');
    expect(book.get(mine, 'no-such-task')).toBeUndefined();
    work.resolve({ content: [] });
    await settle();
  });

  it('revoking the grant cancels its tasks', async () => {
    const { book, grantRecord, events } = setup();
    const { record, revoke } = grantRecord();
    const work = deferred();
    let signal: AbortSignal | undefined;
    const view = book.start(
      record,
      spec((given) => {
        signal = given;
        return work.promise;
      }),
    );
    revoke();
    expect(signal?.aborted).toBe(true);
    expect(book.get(record, view.taskId)?.status).toBe('cancelled');
    expect(events.at(-1)?.payload).toMatchObject({ status: 'cancelled' });
    work.resolve({ content: [] });
    await settle();
  });

  it('a working task that outlives its ttl is aborted, ends failed (expired in the event) and is forgotten', async () => {
    vi.useFakeTimers();
    const { book, grantRecord, events } = setup({ ttl: 1000 });
    const { record } = grantRecord();
    const work = deferred();
    let signal: AbortSignal | undefined;
    const view = book.start(
      record,
      spec((given) => {
        signal = given;
        return work.promise;
      }),
    );
    expect(book.size).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(signal?.aborted).toBe(true);
    expect(events.at(-1)?.payload).toMatchObject({ status: 'expired' });
    expect(book.get(record, view.taskId)).toBeUndefined();
    expect(book.size).toBe(0);
  });

  it('stop() aborts and forgets every task', async () => {
    const { book, grantRecord } = setup();
    const { record } = grantRecord();
    const work = deferred();
    let signal: AbortSignal | undefined;
    book.start(
      record,
      spec((given) => {
        signal = given;
        return work.promise;
      }),
    );
    book.stop();
    expect(signal?.aborted).toBe(true);
    expect(book.size).toBe(0);
    work.resolve({ content: [] });
    await settle();
  });
});
