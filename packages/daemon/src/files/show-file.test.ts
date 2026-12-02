// SPDX-License-Identifier: MPL-2.0
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { NewEvent } from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import type { ShowFileMode } from '@otheater/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AskApproval } from '../browser/approval.js';
import { ToolFailure, ToolHandlers, type ToolCall } from '../mcp/handlers.js';
import { buildDaemonRegistries } from '../registries.js';
import { makeTempDataDir } from '../test-helpers.js';
import { WorktreeFiles } from './service.js';
import { hiddenShowFileTools, registerShowFileTool, showFileHandler } from './show-file.js';

/**
 * `show_file` (Phase 12, P12b): the Actor offers a file of its worktree to the Producer. The handler
 * only emits `files.shown`; the panel that opens the file is P12c. Fake store, real temp worktree.
 */

const registries = buildDaemonRegistries();

let tmp: Awaited<ReturnType<typeof makeTempDataDir>>;
let store: InMemoryStore;
let worktree: string;
let events: NewEvent[];
let mode: ShowFileMode;
let questions: string[];
let answer: string;

beforeEach(async () => {
  tmp = await makeTempDataDir();
  worktree = join(tmp.dir, 'wt');
  await mkdir(join(worktree, 'src'), { recursive: true });
  await mkdir(join(worktree, '.git'), { recursive: true });
  await writeFile(join(worktree, 'src', 'a.ts'), 'export const a = 1;\n');
  await writeFile(join(worktree, '.git', 'config'), 'x');
  await writeFile(join(tmp.dir, 'outside.txt'), 'outside');
  await symlink(join(tmp.dir, 'outside.txt'), join(worktree, 'link.txt'));
  store = new InMemoryStore({ clock: new FakeClock(1_000) });
  await store.scenarios.create({
    id: 's1',
    kind: 'project',
    flowId: 'play.default',
    name: 's1',
    folder: tmp.dir,
    baseBranch: 'main',
  });
  await store.plays.create({
    id: 'p1',
    scenarioId: 's1',
    need: 'need',
    flowId: 'play.default',
    flowVersion: 1,
    state: 'EXECUTING',
    counters: {},
  });
  events = [];
  mode = 'auto';
  questions = [];
  answer = 'Allow';
});

afterEach(async () => {
  await tmp.dispose();
});

const ask: AskApproval = (_scenarioId, input) => {
  questions.push(input.questions[0]?.question ?? '');
  return Promise.resolve({ decisionId: 'd1', answer: Promise.resolve(answer) });
};

function handler(options: { withAsk?: boolean } = {}) {
  const files = new WorktreeFiles({
    store,
    settings: () => ({ edit: 'idle_only', maxSize: 1024, hidden: ['.git'] }),
  });
  return showFileHandler({
    store,
    files,
    mode: () => mode,
    ...(options.withAsk === false ? {} : { ask }),
  });
}

function callOf(
  input: unknown,
  { playId = 'p1', withWorktree = true }: { playId?: string | null; withWorktree?: boolean } = {},
): ToolCall {
  const tool = registries.tools.get('show_file');
  if (tool === undefined) throw new Error('no tool show_file');
  return {
    tool,
    input,
    caller: {
      role: 'actor',
      attemptId: 'a1',
      sessionId: undefined,
      correlation: playId === null ? {} : { playId, demandId: 'd1', attemptId: 'a1' },
      ...(withWorktree ? { worktree } : {}),
      record: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    },
  };
}

const shown = (): NewEvent[] => events.filter((event) => event.type === 'files.shown');

describe('show_file', () => {
  it('is a tool of the Actor and of no one else', () => {
    const tool = registries.tools.get('show_file');
    expect(tool?.roles).toEqual(['actor']);
  });

  it('auto: emits files.shown with the path and the line, never the content', async () => {
    const result = await handler()(callOf({ path: './src/a.ts', line: 3 }));
    expect(result).toMatchObject({ shown: true, path: 'src/a.ts' });
    expect(shown()).toHaveLength(1);
    expect(shown()[0]?.payload).toMatchObject({
      scenarioId: 's1',
      playId: 'p1',
      demandId: 'd1',
      path: 'src/a.ts',
      line: 3,
      mode: 'auto',
      outcome: 'shown',
    });
    expect(JSON.stringify(events)).not.toContain('export const a');
    expect(questions).toHaveLength(0);
  });

  it('ask: asks the Producer, and a yes shows the file', async () => {
    mode = 'ask';
    const result = await handler()(callOf({ path: 'src/a.ts' }));
    expect(result).toMatchObject({ shown: true });
    expect(questions).toHaveLength(1);
    expect(questions[0]).toContain('src/a.ts');
    expect(shown()[0]?.payload).toMatchObject({ mode: 'ask', outcome: 'shown' });
  });

  it('ask: a no is an answer (shown false), with outcome denied', async () => {
    mode = 'ask';
    answer = 'Deny';
    const result = await handler()(callOf({ path: 'src/a.ts' }));
    expect(result).toMatchObject({ shown: false, path: 'src/a.ts' });
    expect(shown()[0]?.payload).toMatchObject({ mode: 'ask', outcome: 'denied' });
  });

  it('ask: with no way to ask, it is a no', async () => {
    mode = 'ask';
    const result = await handler({ withAsk: false })(callOf({ path: 'src/a.ts' }));
    expect(result).toMatchObject({ shown: false });
    expect(shown()[0]?.payload).toMatchObject({ outcome: 'denied' });
  });

  it('off: refuses, with outcome disabled', async () => {
    mode = 'off';
    const result = await handler()(callOf({ path: 'src/a.ts' }));
    expect(result).toBeInstanceOf(ToolFailure);
    expect((result as ToolFailure).code).toBe('show_file_off');
    expect(shown()[0]?.payload).toMatchObject({ mode: 'off', outcome: 'disabled' });
  });

  it('refuses a path that leaves the worktree, a hidden one and a missing one', async () => {
    const cases: [string, string][] = [
      ['../outside.txt', 'path_escapes'],
      ['link.txt', 'path_escapes'],
      ['/etc/passwd', 'path_escapes'],
      ['.git/config', 'hidden'],
      ['src/none.ts', 'not_found'],
      ['src', 'not_found'],
    ];
    for (const [path, code] of cases) {
      const result = await handler()(callOf({ path }));
      expect(result, path).toBeInstanceOf(ToolFailure);
      expect((result as ToolFailure).code, path).toBe(code);
      expect((result as ToolFailure).message).not.toContain(tmp.dir);
    }
    expect(shown()).toHaveLength(0);
  });

  it('refuses a session that is not tied to a demand, and one with no worktree', async () => {
    const free = await handler()(callOf({ path: 'src/a.ts' }, { playId: null }));
    expect((free as ToolFailure).code).toBe('no_demand');
    const bare = await handler()(callOf({ path: 'src/a.ts' }, { withWorktree: false }));
    expect((bare as ToolFailure).code).toBe('no_worktree');
  });

  it('finds the worktree in the registry of attempts when the grant has none', async () => {
    await store.attempts.put({
      attemptId: 'a1',
      playId: 'p1',
      demandId: 'd1',
      attempt: 1,
      client: 'fake',
      profile: 'one',
      state: 'executing',
      cause: null,
      sessionId: 'session-1',
      worktree,
      branch: 'attempt/d1',
      lastCheckpoint: null,
      lastCheckpointAt: null,
      lastEventAt: null,
      resumes: 0,
      freeResumes: 0,
    });
    const result = await handler()(callOf({ path: 'src/a.ts' }, { withWorktree: false }));
    expect(result).toMatchObject({ shown: true, path: 'src/a.ts' });
  });
});

describe('the mode of the tool', () => {
  it('hides show_file only when the mode is off', () => {
    expect(hiddenShowFileTools('off')).toEqual(['show_file']);
    expect(hiddenShowFileTools('auto')).toEqual([]);
    expect(hiddenShowFileTools('ask')).toEqual([]);
  });

  it('registers once and skips a name already taken', () => {
    const handlers = new ToolHandlers();
    const files = new WorktreeFiles({
      store,
      settings: () => ({ edit: 'always', maxSize: 10, hidden: [] }),
    });
    const deps = { store, files, mode: () => mode };
    registerShowFileTool(handlers, deps);
    expect(handlers.has('show_file')).toBe(true);
    expect(() => registerShowFileTool(handlers, deps)).not.toThrow();
  });
});
