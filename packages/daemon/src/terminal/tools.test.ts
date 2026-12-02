// SPDX-License-Identifier: MPL-2.0
import type { NewEvent } from '@otheater/core';
import type { TerminalToolMode } from '@otheater/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AskApproval } from '../browser/approval.js';
import { describeWithLauncher } from '../launcher-fixture.js';
import { ToolFailure, ToolHandlers, type ToolCall, type ToolHandler } from '../mcp/handlers.js';
import { buildDaemonRegistries } from '../registries.js';
import {
  terminalRig,
  type TerminalRig,
  type TerminalRigOptions,
} from './terminal-fixture.test-support.js';
import {
  hiddenTerminalTools,
  registerTerminalTools,
  terminalListHandler,
  terminalReadHandler,
  terminalRunHandler,
  type TerminalToolsDeps,
} from './tools.js';

/**
 * The terminal tools of the Actors (plan of Phase 12, P13a): `terminal_list`, `terminal_read` and
 * `terminal_run` with `actors.terminal_tools` in each mode, the question to the Producer, the masking
 * of secrets and the events without content. A real `pipe` adapter runs the commands.
 */

const registries = buildDaemonRegistries();

let rig: TerminalRig;
let rigReady = false;
let events: NewEvent[];
let mode: TerminalToolMode;
let questions: string[];
let answer: string;
let signal: AbortSignal | undefined;

async function setup(options?: TerminalRigOptions): Promise<void> {
  rig = await terminalRig(options);
  rigReady = true;
  await rig.store.plays.create({
    id: 'p1',
    scenarioId: 's1',
    need: 'need',
    flowId: 'play.default',
    flowVersion: 1,
    state: 'EXECUTING',
    counters: {},
  });
}

beforeEach(() => {
  events = [];
  mode = 'ask';
  questions = [];
  answer = 'Allow';
  signal = undefined;
});

afterEach(async () => {
  if (!rigReady) return;
  rigReady = false;
  await rig.dispose();
});

const ask: AskApproval = (_scenarioId, input) => {
  questions.push(input.questions[0]?.question ?? '');
  return Promise.resolve({ decisionId: 'd1', answer: Promise.resolve(answer) });
};

function deps(options: { withAsk?: boolean } = {}): TerminalToolsDeps {
  return {
    store: rig.store,
    terminals: rig.service,
    mode: () => mode,
    settings: () => rig.settings,
    ...(options.withAsk === false ? {} : { ask }),
  };
}

function callOf(
  name: string,
  input: unknown,
  { playId = 'p1', withWorktree = true }: { playId?: string | null; withWorktree?: boolean } = {},
): ToolCall {
  const tool = registries.tools.get(name);
  if (tool === undefined) throw new Error(`no tool ${name}`);
  return {
    tool,
    input,
    caller: {
      role: 'actor',
      attemptId: 'a1',
      sessionId: undefined,
      correlation: playId === null ? {} : { playId, demandId: 'd1', attemptId: 'a1' },
      ...(withWorktree ? { worktree: rig.worktree } : {}),
      ...(signal === undefined ? {} : { signal }),
      record: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    },
  };
}

const run = (handler: ToolHandler, call: ToolCall): Promise<unknown> =>
  Promise.resolve(handler(call));
const used = (): Record<string, unknown>[] =>
  events
    .filter((event) => event.type === 'terminal.tool_used')
    .map((event) => event.payload as Record<string, unknown>);

/** Whether `result` is valid for the output schema of the tool. */
function valid(name: string, result: unknown): boolean {
  return registries.tools.get(name)?.output.safeParse(result).success === true;
}

describe('terminal tools: registry', () => {
  it('are tools of the Actor only; terminal_run changes the worktree', () => {
    for (const name of ['terminal_list', 'terminal_read', 'terminal_run']) {
      expect(registries.tools.get(name)?.roles).toEqual(['actor']);
    }
    expect(registries.tools.get('terminal_run')?.effect).toBe('local_write');
    expect(registries.tools.get('terminal_list')?.effect).not.toBe('local_write');
  });

  it('hiddenTerminalTools: off hides all three, read hides terminal_run, ask and auto hide none', () => {
    expect(hiddenTerminalTools('off')).toEqual(['terminal_list', 'terminal_read', 'terminal_run']);
    expect(hiddenTerminalTools('read')).toEqual(['terminal_run']);
    expect(hiddenTerminalTools('ask')).toEqual([]);
    expect(hiddenTerminalTools('auto')).toEqual([]);
  });

  it('registerTerminalTools registers the three handlers and skips a name already taken', async () => {
    await setup();
    const handlers = new ToolHandlers();
    const taken: ToolHandler = () => 'taken';
    handlers.register('terminal_list', taken);
    registerTerminalTools(handlers, deps());
    expect(handlers.has('terminal_list')).toBe(true);
    expect(handlers.has('terminal_read')).toBe(true);
    expect(handlers.has('terminal_run')).toBe(true);
    expect(handlers.get('terminal_list')).toBe(taken);
  });
});

describe('terminal tools: refusals that need no process', () => {
  it('a session that is not tied to a demand gets no_demand, and no event', async () => {
    await setup();
    for (const [name, handler, input] of [
      ['terminal_list', terminalListHandler(deps()), {}],
      ['terminal_read', terminalReadHandler(deps()), { terminalId: 'T1' }],
      ['terminal_run', terminalRunHandler(deps()), { command: 'echo hi' }],
    ] as const) {
      const result = await run(handler, callOf(name, input, { playId: null }));
      expect(result).toBeInstanceOf(ToolFailure);
      expect((result as ToolFailure).code).toBe('no_demand');
    }
    expect(events).toEqual([]);
  });

  it('actors.terminal_tools: off refuses every tool with disabled and terminal.denied tools_off', async () => {
    await setup();
    mode = 'off';
    for (const [name, handler, input] of [
      ['terminal_list', terminalListHandler(deps()), {}],
      ['terminal_read', terminalReadHandler(deps()), { terminalId: 'T1' }],
      ['terminal_run', terminalRunHandler(deps()), { command: 'echo hi' }],
    ] as const) {
      const result = await run(handler, callOf(name, input));
      expect((result as ToolFailure).code).toBe('terminal_tools_off');
    }
    expect(used().map((payload) => payload.outcome)).toEqual(['disabled', 'disabled', 'disabled']);
    expect(rig.situations.of('terminal.denied')).toHaveLength(3);
    expect(rig.situations.of('terminal.denied')[0]).toMatchObject({
      origin: 'actor',
      reason: 'tools_off',
      tool: 'terminal_list',
    });
    expect(rig.adapter?.list()).toEqual([]);
  });

  it('actors.terminal_tools: read lists and reads but terminal_run is disabled', async () => {
    await setup();
    mode = 'read';
    const result = await run(
      terminalRunHandler(deps()),
      callOf('terminal_run', { command: 'echo hi' }),
    );
    expect((result as ToolFailure).code).toBe('terminal_tools_off');
    expect((result as ToolFailure).message).toContain('read');
    expect(questions).toEqual([]);
    const listed = await run(terminalListHandler(deps()), callOf('terminal_list', {}));
    expect(listed).toEqual({ terminals: [] });
  });

  it('a session with no worktree gets no_worktree, with no question and no process', async () => {
    await setup();
    mode = 'auto';
    const result = await run(
      terminalRunHandler(deps()),
      callOf('terminal_run', { command: 'echo hi' }, { withWorktree: false }),
    );
    expect((result as ToolFailure).code).toBe('no_worktree');
    expect(rig.situations.of('terminal.denied')).toMatchObject([
      { origin: 'actor', reason: 'no_worktree', tool: 'terminal_run' },
    ]);
    expect(questions).toEqual([]);
  });

  it('app.terminal: off is terminal_off, and sandbox with no sandbox is terminal_unavailable', async () => {
    await setup({ confine: null });
    mode = 'auto';
    const unavailable = await run(
      terminalRunHandler(deps()),
      callOf('terminal_run', { command: 'echo hi' }),
    );
    expect((unavailable as ToolFailure).code).toBe('terminal_unavailable');
    rig.settings = { ...rig.settings, mode: 'off' };
    const off = await run(
      terminalRunHandler(deps()),
      callOf('terminal_run', { command: 'echo hi' }),
    );
    expect((off as ToolFailure).code).toBe('terminal_off');
    expect(
      rig.situations.of('terminal.denied').map((item) => (item as { reason: string }).reason),
    ).toEqual(['no_sandbox', 'app_terminal_off']);
    expect(used().map((payload) => payload.outcome)).toEqual(['denied', 'denied']);
  });

  it('terminal_read of an unknown terminal is not_found', async () => {
    await setup();
    const result = await run(
      terminalReadHandler(deps()),
      callOf('terminal_read', { terminalId: 'T9' }),
    );
    expect((result as ToolFailure).code).toBe('not_found');
    expect(rig.situations.of('terminal.denied')).toMatchObject([
      { reason: 'not_found', terminalId: 'T9', origin: 'actor' },
    ]);
    expect(used()).toMatchObject([{ tool: 'terminal_read', outcome: 'denied', terminalId: 'T9' }]);
  });
});

describeWithLauncher('terminal tools: with real commands', { timeout: 60_000 }, () => {
  it('ask: asks the Producer with the command, and on Allow runs it and answers the output', async () => {
    await setup();
    const result = await run(
      terminalRunHandler(deps()),
      callOf('terminal_run', { command: 'echo hello-p13a' }),
    );
    expect(questions).toHaveLength(1);
    expect(questions[0]).toContain('echo hello-p13a');
    expect(questions[0]).toContain('in the sandbox');
    expect(result).toMatchObject({
      ran: true,
      state: 'exited',
      exitCode: 0,
      redacted: false,
      truncated: false,
    });
    expect((result as { text: string }).text).toContain('hello-p13a');
    expect(valid('terminal_run', result)).toBe(true);
    expect(rig.situations.of('terminal.opened')).toMatchObject([
      { origin: 'actor', role: 'actor', attemptId: 'a1', place: 'sandbox' },
    ]);
  });

  it('ask: a Deny is an answer, ran: false, with producer_denied and nothing run', async () => {
    await setup();
    answer = 'Deny';
    const result = await run(
      terminalRunHandler(deps()),
      callOf('terminal_run', { command: 'echo never' }),
    );
    expect(result).toMatchObject({ ran: false, text: '', truncated: false, redacted: false });
    expect(valid('terminal_run', result)).toBe(true);
    expect(rig.situations.of('terminal.denied')).toMatchObject([
      { origin: 'actor', reason: 'producer_denied', tool: 'terminal_run' },
    ]);
    expect(used()).toMatchObject([{ tool: 'terminal_run', mode: 'ask', outcome: 'denied' }]);
    expect(rig.adapter?.list()).toEqual([]);
  });

  it('ask: free text or no question channel is a no', async () => {
    await setup();
    answer = 'sure, go ahead';
    const free = await run(
      terminalRunHandler(deps()),
      callOf('terminal_run', { command: 'echo x' }),
    );
    expect(free).toMatchObject({ ran: false });
    const silent = await run(
      terminalRunHandler(deps({ withAsk: false })),
      callOf('terminal_run', { command: 'echo x' }),
    );
    expect(silent).toMatchObject({ ran: false });
    expect(rig.adapter?.list()).toEqual([]);
  });

  it('ask: a call given up before the answer is cancelled and runs nothing', async () => {
    await setup();
    const abort = new AbortController();
    signal = abort.signal;
    const waiting: AskApproval = () =>
      Promise.resolve({ decisionId: 'd1', answer: new Promise<never>(() => undefined) });
    const pending = run(
      terminalRunHandler({ ...deps(), ask: waiting }),
      callOf('terminal_run', { command: 'echo x' }),
    );
    abort.abort();
    const result = await pending;
    expect((result as ToolFailure).code).toBe('cancelled');
    expect(used()).toMatchObject([{ outcome: 'cancelled' }]);
    expect(rig.adapter?.list()).toEqual([]);
  });

  it('auto: runs at once without asking, in the sandbox', async () => {
    await setup();
    mode = 'auto';
    const result = await run(
      terminalRunHandler(deps()),
      callOf('terminal_run', { command: 'echo quick' }),
    );
    expect(questions).toEqual([]);
    expect(result).toMatchObject({ ran: true, exitCode: 0 });
    expect(used()).toMatchObject([
      { tool: 'terminal_run', mode: 'auto', outcome: 'done', exitCode: 0 },
    ]);
  });

  it('auto under app.terminal: host still asks, naming the host', async () => {
    await setup({ mode: 'host', confine: null });
    mode = 'auto';
    const result = await run(
      terminalRunHandler(deps()),
      callOf('terminal_run', { command: 'echo on-host' }),
    );
    expect(questions).toHaveLength(1);
    expect(questions[0]).toContain('on the host');
    expect(result).toMatchObject({ ran: true });
    expect(rig.situations.of('terminal.opened')).toMatchObject([{ place: 'host' }]);
  });

  it('masks a secret in the output and says redacted, in the answer and in the event, without the text', async () => {
    await setup();
    mode = 'auto';
    const result = await run(
      terminalRunHandler(deps()),
      callOf('terminal_run', { command: 'echo API_KEY=supersecretvalue123' }),
    );
    expect(result).toMatchObject({ ran: true, redacted: true });
    expect((result as { text: string }).text).not.toContain('supersecretvalue123');
    const [event] = used();
    expect(event).toMatchObject({ redacted: true, outcome: 'done' });
    expect(JSON.stringify(events)).not.toContain('supersecretvalue123');
    expect(JSON.stringify(rig.situations.recorded)).not.toContain('supersecretvalue123');
    // The text is not in the events, nor is the command line.
    expect(JSON.stringify(events)).not.toContain('echo API_KEY');
    // The shell of the panel keeps the raw text; only what an Actor reads is masked.
    const terminalId = (result as { terminalId: string }).terminalId;
    const read = await run(terminalReadHandler(deps()), callOf('terminal_read', { terminalId }));
    expect(read).toMatchObject({ redacted: true, state: 'exited', exitCode: 0 });
    expect((read as { text: string }).text).not.toContain('supersecretvalue123');
  });

  it('a command that fails says its exit code in the notice', async () => {
    await setup();
    mode = 'auto';
    const result = await run(
      terminalRunHandler(deps()),
      callOf('terminal_run', { command: 'exit 7' }),
    );
    expect(result).toMatchObject({ ran: true, state: 'exited', exitCode: 7 });
    expect((result as { notice: string }).notice).toContain('exit code 7');
    expect(valid('terminal_run', result)).toBe(true);
  });

  it('a command still running at terminal.session.run_wait answers so, and terminal_read gets the rest', async () => {
    await setup({ session: { run_wait: 300 } });
    mode = 'auto';
    const result = await run(
      terminalRunHandler(deps()),
      callOf('terminal_run', {
        command: `node -e "console.log('first'); setTimeout(() => console.log('second'), 1500)"`,
      }),
    );
    expect(result).toMatchObject({ ran: true, state: 'running', exitCode: null });
    expect((result as { notice: string }).notice).toContain('still running');
    const terminalId = (result as { terminalId: string }).terminalId;
    const finished = await rig.service.waitForExit('s1', terminalId, 20_000);
    expect(finished.state).toBe('exited');
    const read = await run(terminalReadHandler(deps()), callOf('terminal_read', { terminalId }));
    expect((read as { text: string }).text).toContain('second');
    expect(valid('terminal_read', read)).toBe(true);
  });

  it('terminal_list shows the terminals of the scenario, the Producer ones and the ones an Actor opened', async () => {
    await setup();
    mode = 'auto';
    const producer = await rig.service.open({
      scenarioId: 's1',
      origin: 'producer',
      label: 'shell',
      argv: [process.execPath, '-e', 'setInterval(() => undefined, 1000);'],
    });
    await run(terminalRunHandler(deps()), callOf('terminal_run', { command: 'echo two' }));
    const result = (await run(terminalListHandler(deps()), callOf('terminal_list', {}))) as {
      terminals: { terminalId: string; origin: string; state: string }[];
    };
    expect(valid('terminal_list', result)).toBe(true);
    expect(result.terminals.map((item) => item.origin)).toEqual(['producer', 'actor']);
    expect(result.terminals[0]).toMatchObject({ terminalId: producer.id, state: 'running' });
    expect(used().at(-1)).toMatchObject({ tool: 'terminal_list', outcome: 'done' });
  });

  it('terminal_read caps the answer at terminal.session.output_max and says it truncated', async () => {
    await setup({ session: { output_max: 16 } });
    mode = 'auto';
    const run1 = (await run(
      terminalRunHandler(deps()),
      callOf('terminal_run', {
        command: `node -e "process.stdout.write('a'.repeat(100) + 'END')"`,
      }),
    )) as { terminalId: string; truncated: boolean; text: string };
    expect(run1.truncated).toBe(true);
    expect(Buffer.byteLength(run1.text)).toBeLessThanOrEqual(16);
    const read = (await run(
      terminalReadHandler(deps()),
      callOf('terminal_read', { terminalId: run1.terminalId, maxBytes: 100_000 }),
    )) as { truncated: boolean; text: string };
    expect(read.truncated).toBe(true);
    expect(read.text.endsWith('END')).toBe(true);
    expect(Buffer.byteLength(read.text)).toBeLessThanOrEqual(16);
  });

  it('over terminal.session.max_sessions it answers too_many_terminals', async () => {
    await setup({ session: { max_sessions: 1 } });
    mode = 'auto';
    await rig.service.open({
      scenarioId: 's1',
      origin: 'producer',
      label: 'shell',
      argv: [process.execPath, '-e', 'setInterval(() => undefined, 1000);'],
    });
    const result = await run(
      terminalRunHandler(deps()),
      callOf('terminal_run', { command: 'echo hi' }),
    );
    expect((result as ToolFailure).code).toBe('too_many_terminals');
    expect(rig.situations.of('terminal.denied')).toMatchObject([{ reason: 'too_many' }]);
  });

  it('a terminal of another scenario is not found by terminal_read', async () => {
    await setup();
    await rig.store.scenarios.create({
      id: 's2',
      kind: 'chat',
      flowId: 'chat',
      name: 's2',
      folder: rig.worktree,
    });
    const other = await rig.service.open({
      scenarioId: 's2',
      origin: 'producer',
      label: 'shell',
      argv: [process.execPath, '-e', 'process.stdout.write("other-scenario")'],
    });
    const result = await run(
      terminalReadHandler(deps()),
      callOf('terminal_read', { terminalId: other.id }),
    );
    expect((result as ToolFailure).code).toBe('not_found');
  });
});
