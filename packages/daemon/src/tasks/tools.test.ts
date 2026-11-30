// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ToolFailure, ToolHandlers, type ToolCall } from '../mcp/handlers.js';
import { taskBaseIdOf } from '../scenarios/service.js';
import { TaskService } from './service.js';
import { DEFAULT_TASK_SETTINGS } from './settings.js';
import { TaskStore } from './store.js';
import { TaskTools } from './tools.js';

let dir: string;
let store: InMemoryStore;
let handlers: ToolHandlers;
let tools: TaskTools;
let service: TaskService;

function call(tool: string, input: unknown, playId: string | undefined): ToolCall {
  return {
    tool: { name: tool } as never,
    input,
    caller: {
      role: 'director',
      attemptId: 'attempt-1',
      sessionId: undefined,
      correlation: playId === undefined ? {} : { playId },
      record: () => Promise.resolve(),
    },
  };
}

async function invoke(tool: string, input: unknown, playId = 'play-chat'): Promise<unknown> {
  const handler = handlers.get(tool);
  if (handler === undefined) throw new Error(`no handler ${tool}`);
  return await handler(call(tool, input, playId === '' ? undefined : playId));
}

async function failure(work: Promise<unknown>): Promise<ToolFailure> {
  try {
    await work;
  } catch (error) {
    if (error instanceof ToolFailure) return error;
    throw error;
  }
  throw new Error('it did not refuse');
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ot-task-tools-'));
  const clock = new FakeClock();
  store = new InMemoryStore({ clock });
  await store.scenarios.create({
    id: 'talk-1',
    kind: 'chat',
    flowId: 'chat',
    name: 'Talk',
    folder: join(dir, 'talk-1'),
    profile: null,
    baseBranch: null,
  });
  await store.plays.create({
    id: 'play-chat',
    scenarioId: 'talk-1',
    need: 'chat',
    flowId: 'chat',
    flowVersion: 1,
    state: 'open',
    snapshot: {},
    counters: {},
    parentPlayId: null,
  });
  handlers = new ToolHandlers();
  tools = new TaskTools(store);
  tools.register(handlers);
  service = new TaskService({
    store,
    files: new TaskStore({ scenariosDir: dir }),
    runtime: undefined,
    settings: () => ({ ...DEFAULT_TASK_SETTINGS, rehearsal: 'off' }),
    validate: () => ({}),
    createTask: async ({ name, originScenarioId }) => {
      const id = taskBaseIdOf(name);
      const scenario = await store.scenarios.create({
        id,
        kind: 'task',
        flowId: 'task.define',
        name,
        folder: join(dir, id),
        profile: null,
        baseBranch: null,
        originScenarioId,
      });
      return { scenario };
    },
    prospectiveId: taskBaseIdOf,
    clock,
    logger: { warn: () => undefined },
    watch: false,
  });
});

afterEach(async () => {
  service.stop();
  await rm(dir, { recursive: true, force: true });
});

describe('the tools promote and run_task', () => {
  it('registers the two handlers', () => {
    expect(handlers.has('promote')).toBe(true);
    expect(handlers.has('run_task')).toBe(true);
  });

  it('answers unavailable until the service is bound', async () => {
    expect((await failure(invoke('promote', { name: 'Weekly' }))).code).toBe('unavailable');
    expect((await failure(invoke('run_task', { taskId: 'task-weekly' }))).code).toBe('unavailable');
  });

  it('promote leaves a draft for the chat of the call and makes no task', async () => {
    tools.bind(service);
    const result = (await invoke('promote', { name: 'Weekly', summary: 'every Monday' })) as {
      draftId: string;
    };
    const drafts = await service.listDrafts('talk-1');
    expect(drafts.map((draft) => draft.draftId)).toEqual([result.draftId]);
    expect(drafts[0]).toMatchObject({ kind: 'promotion', taskId: 'task-weekly' });
    expect(await store.scenarios.get('task-weekly')).toBeUndefined();
  });

  it('promote refuses a project, a call outside a play and an input with an unknown key', async () => {
    tools.bind(service);
    expect((await failure(invoke('promote', { type: 'project', name: 'App' }))).code).toBe(
      'not_supported',
    );
    expect((await failure(invoke('promote', { name: 'W' }, ''))).code).toBe('scenario_required');
    expect((await failure(invoke('promote', { name: 'W', color: 'red' }))).code).toBe(
      'invalid_input',
    );
    expect((await failure(invoke('promote', { name: ' ' }))).code).toBe('invalid_input');
  });

  it('run_task refuses what the service refuses, with its code', async () => {
    tools.bind(service);
    // No engine in this service: the run is unavailable.
    expect((await failure(invoke('run_task', { taskId: 'task-none' }))).code).toBe('unavailable');
    expect((await failure(invoke('run_task', {}))).code).toBe('invalid_input');
  });
});
