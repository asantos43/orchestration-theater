// SPDX-License-Identifier: MPL-2.0
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EventEnvelope, ProcessLauncher } from '@otheater/core';
import { InMemoryStore } from '@otheater/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultLauncher } from '../../compose.js';
import { describeWithLauncher } from '../../launcher-fixture.js';
import type { CommandConfiner } from '../../sandbox-wiring.js';
import { realClock } from '../../tools/tools-fixture.js';
import { DEFAULT_WORKFLOW_RUNTIME, type WorkflowRuntimeSettings } from '../runtime-config.js';
import { makeRuntime, makeWorld, publish, SCENARIO } from '../runtime.test-support.js';
import { createCodeStep, type CodeStepDeps } from './code.js';
import { GENERIC_STEP_RUNNERS } from './index.js';
import type { StepContext, StepResult } from './types.js';

/**
 * The `code` step over a real process launcher and a temp folder: the scripts are `node` programs
 * (the interpreter of the tests is the one that runs them), so nothing outside the temp folder is
 * touched. No sandbox is wired here (the step runs "unconfined", which is the mode `allow`); the
 * sandbox case uses a confiner that only records what it was asked.
 */

let root = '';
let project = '';
let workflows = '';
let store: InMemoryStore;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ot-code-step-'));
  project = join(root, 'project');
  workflows = join(root, 'workflows');
  await mkdir(project, { recursive: true });
  await mkdir(join(workflows, 'wf'), { recursive: true });
  store = new InMemoryStore({ clock: realClock });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function settingsOf(extra: Partial<WorkflowRuntimeSettings> = {}): WorkflowRuntimeSettings {
  return {
    ...DEFAULT_WORKFLOW_RUNTIME,
    codeInterpreters: { '.js': [process.execPath], '.rb': ['ruby'] },
    ...extra,
  };
}

/** A launcher that counts the processes it started. */
function countingLauncher(): { launcher: ProcessLauncher | undefined; launches: () => number } {
  const real = defaultLauncher();
  if (real === undefined) return { launcher: undefined, launches: () => 0 };
  let launches = 0;
  return {
    launcher: {
      id: real.id,
      implements: real.implements,
      capabilities: () => real.capabilities(),
      launch: (options) => {
        launches += 1;
        return real.launch(options);
      },
    } satisfies ProcessLauncher,
    launches: () => launches,
  };
}

function depsOf(
  launcher: ProcessLauncher | undefined,
  extra: Partial<CodeStepDeps> = {},
): CodeStepDeps {
  return {
    launcher,
    env: () => ({ PATH: process.env.PATH ?? '' }),
    taskFolder: () => Promise.resolve(project),
    workflowFolder: (id) => join(workflows, id),
    ...extra,
  };
}

function ctxOf(
  params: Record<string, unknown>,
  settings: WorkflowRuntimeSettings,
  extra: Partial<StepContext> = {},
): StepContext {
  return {
    runId: 'run-1',
    workflow: { id: 'wf', version: '1.0.0' },
    scenarioId: SCENARIO,
    node: 'script',
    step: 'code',
    ordinal: 1,
    key: 'run-1:script:1',
    params,
    inputs: {},
    signal: new AbortController().signal,
    resumed: false,
    memo: { get: () => undefined, set: () => Promise.resolve() },
    approvals: 0,
    deps: { store, clock: realClock, settings },
    ...extra,
  };
}

async function events(type: string): Promise<EventEnvelope[]> {
  return (await store.events.readFrom(0, 10_000)).filter((event) => event.type === type);
}

async function script(name: string, body: string, folder = project): Promise<void> {
  await mkdir(join(folder, name, '..'), { recursive: true });
  await writeFile(join(folder, name), body);
}

function failedOf(result: StepResult): { reason: string; detail: string | undefined } {
  if (result.kind !== 'failed') throw new Error(`expected a failure, got ${result.kind}`);
  return { reason: result.reason, detail: result.detail };
}

describeWithLauncher('the code step: running a script', () => {
  it('runs a script of the task folder and puts its text and its declared fields in the output', async () => {
    await script(
      'scripts/report.js',
      [
        'const out = {',
        '  run: process.env.OT_RUN_ID,',
        '  node: process.env.OT_NODE,',
        '  key: process.env.OT_IDEMPOTENCY_KEY,',
        '  arg: process.argv[2],',
        '  count: 3,',
        '};',
        'console.log(JSON.stringify(out));',
      ].join('\n'),
    );
    const { launcher } = countingLauncher();
    const step = createCodeStep(depsOf(launcher));
    const result = await step.run(
      ctxOf(
        {
          script: 'scripts/report.js',
          args: ['hello'],
          output: { run: 'string', node: 'string', key: 'string', arg: 'string', count: 'number' },
        },
        settingsOf(),
      ),
    );
    expect(result).toMatchObject({
      kind: 'done',
      effect: 'executed',
      output: {
        exit_code: 0,
        truncated: false,
        run: 'run-1',
        node: 'script',
        key: 'run-1:script:1',
        arg: 'hello',
        count: 3,
      },
    });
    expect((result as unknown as { output: { stdout: string } }).output.stdout).toContain(
      '"count":3',
    );
    // unconfined with the mode `allow` (the default): the event says so
    expect(await events('workflow.code.unconfined')).toHaveLength(1);
  });

  it('hands an argument that is an object, a list or a number as text (the JSON of the first two)', async () => {
    await script(
      'scripts/args.js',
      'console.log(JSON.stringify({ args: process.argv.slice(2) }));',
    );
    const { launcher } = countingLauncher();
    const step = createCodeStep(depsOf(launcher));
    const result = await step.run(
      ctxOf(
        {
          script: 'scripts/args.js',
          args: [{ a: 1, b: ['x'] }, ['u', 'v'], 7, true, 'plain'],
          output: { args: 'unknown' },
        },
        settingsOf(),
      ),
    );
    expect(result).toMatchObject({
      kind: 'done',
      output: { args: ['{"a":1,"b":["x"]}', '["u","v"]', '7', 'true', 'plain'] },
    });
  });

  it('hands a run of a task its folder in OT_RUN_DIR, and a run of another workflow none', async () => {
    await script(
      'where.js',
      "console.log(JSON.stringify({ dir: process.env.OT_RUN_DIR ?? 'none' }));",
    );
    const { launcher } = countingLauncher();
    const params = { script: 'where.js', output: { dir: 'string' } };
    const withFolder = createCodeStep(
      depsOf(launcher, {
        runFolder: (scenarioId, runId) => `/runs/${scenarioId}/${runId}`,
      }),
    );
    expect(await withFolder.run(ctxOf(params, settingsOf()))).toMatchObject({
      kind: 'done',
      output: { dir: `/runs/${SCENARIO}/run-1` },
    });
    const withoutFolder = createCodeStep(depsOf(launcher, { runFolder: () => undefined }));
    // another visit: the journal does not run a finished one again
    const other = ctxOf(params, settingsOf(), { node: 'other', key: 'run-1:other:1' });
    expect(await withoutFolder.run(other)).toMatchObject({
      kind: 'done',
      output: { dir: 'none' },
    });
  });

  it('takes the last line of the text when the script prints other things before', async () => {
    await script('out.js', "console.log('working...'); console.log(JSON.stringify({ ok: true }));");
    const step = createCodeStep(depsOf(countingLauncher().launcher));
    const result = await step.run(
      ctxOf({ script: 'out.js', output: { ok: 'boolean' } }, settingsOf()),
    );
    expect(result).toMatchObject({ kind: 'done', output: { ok: true } });
  });

  it('runs a script of the workflow folder with from: workflow', async () => {
    await script('tool.js', "console.log('from the workflow');", join(workflows, 'wf'));
    const step = createCodeStep(depsOf(countingLauncher().launcher));
    const result = await step.run(ctxOf({ script: 'tool.js', from: 'workflow' }, settingsOf()));
    expect(result).toMatchObject({ kind: 'done' });
    expect((result as unknown as { output: { stdout: string } }).output.stdout).toContain(
      'from the workflow',
    );
    // the same name is not found in the task folder
    const other = await step.run(ctxOf({ script: 'tool.js' }, settingsOf()));
    expect(failedOf(other).reason).toBe('code_missing_refused');
  });

  it('fails with code_exit_nonzero, with the exit code and the end of stderr, on exit other than 0', async () => {
    await script('fail.js', "console.error('boom happened'); process.exit(3);");
    const step = createCodeStep(depsOf(countingLauncher().launcher));
    const failed = failedOf(await step.run(ctxOf({ script: 'fail.js' }, settingsOf())));
    expect(failed.reason).toBe('code_exit_nonzero');
    expect(failed.detail).toContain('exited with 3');
    expect(failed.detail).toContain('boom happened');
  });

  it('fails with code_timeout and ends the process when the script runs too long', async () => {
    const marker = join(root, 'started');
    await script(
      'slow.js',
      `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '1'); setTimeout(() => {}, 60000);`,
    );
    const step = createCodeStep(depsOf(countingLauncher().launcher));
    const started = Date.now();
    const failed = failedOf(
      await step.run(ctxOf({ script: 'slow.js', timeout: '1s' }, settingsOf())),
    );
    expect(failed.reason).toBe('code_timeout');
    expect(existsSync(marker)).toBe(true);
    expect(Date.now() - started).toBeLessThan(30_000);
  });

  it('uses workflows.runtime.code.timeout when the node has none', async () => {
    await script('slow.js', 'setTimeout(() => {}, 60000);');
    const step = createCodeStep(depsOf(countingLauncher().launcher));
    const failed = failedOf(
      await step.run(ctxOf({ script: 'slow.js' }, settingsOf({ codeTimeoutMs: 800 }))),
    );
    expect(failed.reason).toBe('code_timeout');
  });

  it('answers cancelled, and stops the process, when the run is cancelled in the middle of the script', async () => {
    const marker = join(root, 'started');
    await script(
      'wait.js',
      `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '1'); setTimeout(() => {}, 60000);`,
    );
    const abort = new AbortController();
    const step = createCodeStep(depsOf(countingLauncher().launcher));
    const running = step.run(ctxOf({ script: 'wait.js' }, settingsOf(), { signal: abort.signal }));
    await vi.waitFor(() => {
      expect(existsSync(marker)).toBe(true);
    });
    abort.abort();
    expect(await running).toMatchObject({ kind: 'cancelled' });
  });

  it('fails with code_invalid_output when the declared fields are not what the script printed', async () => {
    const step = createCodeStep(depsOf(countingLauncher().launcher));
    await script('text.js', "console.log('just words');");
    expect(
      failedOf(await step.run(ctxOf({ script: 'text.js', output: { n: 'number' } }, settingsOf())))
        .reason,
    ).toBe('code_invalid_output');
    await script('wrong.js', "console.log(JSON.stringify({ n: 'many' }));");
    expect(
      failedOf(await step.run(ctxOf({ script: 'wrong.js', output: { n: 'number' } }, settingsOf())))
        .reason,
    ).toBe('code_invalid_output');
  });

  it('keeps the text cut at the limit, and refuses to read fields from a cut text', async () => {
    await script('big.js', "process.stdout.write('x'.repeat(5000));");
    const step = createCodeStep(depsOf(countingLauncher().launcher));
    const plain = await step.run(
      ctxOf({ script: 'big.js' }, settingsOf({ codeOutputMaxBytes: 200 })),
    );
    expect(plain).toMatchObject({ kind: 'done', output: { truncated: true } });
    const fields = failedOf(
      await step.run(
        ctxOf(
          { script: 'big.js', output: { n: 'number' } },
          settingsOf({ codeOutputMaxBytes: 200 }),
          { key: 'run-1:script:2', ordinal: 2 },
        ),
      ),
    );
    expect(fields.reason).toBe('code_invalid_output');
    expect(fields.detail).toContain('cut');
  });
});

describe('the code step: what it refuses before it runs anything', () => {
  it('refuses a path with .. or an absolute path, writes the event and starts no process', async () => {
    await script('ok.js', 'console.log(1);');
    await writeFile(join(root, 'outside.js'), 'console.log("outside");');
    const { launcher, launches } = countingLauncher();
    const step = createCodeStep(depsOf(launcher ?? ({} as ProcessLauncher)));
    for (const bad of ['../outside.js', 'scripts/../../outside.js', join(root, 'outside.js')]) {
      const failed = failedOf(await step.run(ctxOf({ script: bad }, settingsOf())));
      expect(failed.reason).toBe('code_path_refused');
    }
    expect(launches()).toBe(0);
    const refused = await events('workflow.code.refused');
    expect(refused).toHaveLength(3);
    expect(refused[0]?.payload).toMatchObject({ runId: 'run-1', node: 'script', reason: 'path' });
  });

  it('refuses a script that is not there, and a path that is a folder', async () => {
    await mkdir(join(project, 'dir.js'), { recursive: true });
    const step = createCodeStep(depsOf(countingLauncher().launcher ?? ({} as ProcessLauncher)));
    expect(failedOf(await step.run(ctxOf({ script: 'nothing.js' }, settingsOf()))).reason).toBe(
      'code_missing_refused',
    );
    expect(failedOf(await step.run(ctxOf({ script: 'dir.js' }, settingsOf()))).reason).toBe(
      'code_missing_refused',
    );
    expect((await events('workflow.code.refused')).map((event) => event.payload.reason)).toEqual([
      'missing',
      'missing',
    ]);
  });

  it('refuses a link that leaves the folder', async () => {
    await writeFile(join(root, 'secret.js'), "console.log('secret');");
    try {
      await symlink(join(root, 'secret.js'), join(project, 'link.js'));
    } catch {
      return; // no symbolic links here (Windows without the privilege): nothing to check
    }
    const { launcher, launches } = countingLauncher();
    const step = createCodeStep(depsOf(launcher ?? ({} as ProcessLauncher)));
    expect(failedOf(await step.run(ctxOf({ script: 'link.js' }, settingsOf()))).reason).toBe(
      'code_path_refused',
    );
    expect(launches()).toBe(0);
  });

  it('refuses an extension that has no interpreter in the settings', async () => {
    await script('run.sh', 'echo hi');
    const step = createCodeStep(depsOf(countingLauncher().launcher ?? ({} as ProcessLauncher)));
    expect(failedOf(await step.run(ctxOf({ script: 'run.sh' }, settingsOf()))).reason).toBe(
      'code_interpreter_refused',
    );
    expect(failedOf(await step.run(ctxOf({ script: 'noext' }, settingsOf()))).reason).toBe(
      'code_interpreter_refused',
    );
  });

  it('fails with a refusal event on a platform with no launcher', async () => {
    const step = createCodeStep(depsOf(undefined));
    expect(failedOf(await step.run(ctxOf({ script: 'a.js' }, settingsOf()))).reason).toBe(
      'code_no_launcher_refused',
    );
    expect((await events('workflow.code.refused'))[0]?.payload.reason).toBe('no_launcher');
  });

  it('with no sandbox and code.unconfined: refuse, does not run and says why', async () => {
    await script('ok.js', 'console.log(1);');
    const { launcher, launches } = countingLauncher();
    const step = createCodeStep(depsOf(launcher ?? ({} as ProcessLauncher)));
    const failed = failedOf(
      await step.run(ctxOf({ script: 'ok.js' }, settingsOf({ codeUnconfined: 'refuse' }))),
    );
    expect(failed.reason).toBe('code_unconfined_refused');
    expect(launches()).toBe(0);
    expect((await events('workflow.code.refused'))[0]?.payload.reason).toBe('unconfined');
  });

  it('fails with code_project_missing when the scenario has no folder', async () => {
    const step = createCodeStep(
      depsOf(countingLauncher().launcher ?? ({} as ProcessLauncher), {
        taskFolder: () => Promise.reject(new Error('no such scenario')),
      }),
    );
    expect(failedOf(await step.run(ctxOf({ script: 'a.js' }, settingsOf()))).reason).toBe(
      'code_project_missing',
    );
  });

  it('refuses from: workflow when the id of the workflow is not a plain folder name', async () => {
    const step = createCodeStep(depsOf(countingLauncher().launcher ?? ({} as ProcessLauncher)));
    const failed = failedOf(
      await step.run(
        ctxOf({ script: 'a.js', from: 'workflow' }, settingsOf(), {
          workflow: { id: '../x', version: '1.0.0' },
        }),
      ),
    );
    expect(failed.reason).toBe('code_path_refused');
  });
});

describeWithLauncher('the code step: the sandbox', () => {
  it('launches through the confiner with the project folder, and writes no unconfined event', async () => {
    await script('ok.js', 'console.log(1);');
    const asked: string[] = [];
    const confine: CommandConfiner = (launch, worktree) => {
      asked.push(worktree);
      return Promise.resolve(launch);
    };
    const step = createCodeStep(depsOf(countingLauncher().launcher, { confine }));
    const result = await step.run(
      ctxOf({ script: 'ok.js' }, settingsOf({ codeUnconfined: 'refuse' })),
    );
    expect(result).toMatchObject({ kind: 'done', output: { exit_code: 0 } });
    expect(asked).toEqual([project]);
    expect(await events('workflow.code.unconfined')).toHaveLength(0);
  });

  it('does NOT run the script when the sandbox cannot wrap it', async () => {
    const marker = join(root, 'ran');
    await script('ok.js', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '1');`);
    const confine: CommandConfiner = () => Promise.reject(new Error('the sandbox is gone'));
    const { launcher, launches } = countingLauncher();
    const step = createCodeStep(depsOf(launcher, { confine }));
    const failed = failedOf(await step.run(ctxOf({ script: 'ok.js' }, settingsOf())));
    expect(failed.reason).toBe('code_unavailable');
    expect(failed.detail).toContain('sandbox is gone');
    expect(launches()).toBe(0);
    expect(existsSync(marker)).toBe(false);
  });
});

describeWithLauncher('the code step: idempotency', () => {
  const counter = (): string => join(root, 'count.txt');

  async function countingScript(): Promise<void> {
    await script(
      'once.js',
      [
        "const fs = require('node:fs');",
        `fs.appendFileSync(${JSON.stringify(counter())}, process.env.OT_IDEMPOTENCY_KEY + '\\n');`,
        'console.log(JSON.stringify({ key: process.env.OT_IDEMPOTENCY_KEY }));',
      ].join('\n'),
    );
  }

  const lines = (): string[] =>
    existsSync(counter())
      ? readFileSync(counter(), 'utf8')
          .split('\n')
          .filter((line) => line !== '')
      : [];

  it('a visit that finished is replayed, never run again, when the step runs again with its key', async () => {
    await countingScript();
    const step = createCodeStep(depsOf(countingLauncher().launcher));
    const params = { script: 'once.js', output: { key: 'string' } };
    const first = await step.run(ctxOf(params, settingsOf()));
    expect(first).toMatchObject({
      kind: 'done',
      effect: 'executed',
      output: { key: 'run-1:script:1' },
    });
    const again = await step.run(ctxOf(params, settingsOf(), { resumed: true }));
    expect(again).toMatchObject({
      kind: 'done',
      effect: 'replayed',
      output: { key: 'run-1:script:1' },
    });
    expect(lines()).toEqual(['run-1:script:1']);
  });

  it('a script left open by a restart runs again with a new key when on_resume is rerun', async () => {
    await countingScript();
    // the record the daemon left when it stopped in the middle of the script
    await store.sideEffects.intend({
      idempotencyKey: 'run-1:script:1',
      type: 'workflow.code',
      target: 'once.js',
      params: { run: 'run-1', node: 'script', script: 'once.js', from: 'task', args: [] },
    });
    const step = createCodeStep(depsOf(countingLauncher().launcher));
    const result = await step.run(
      ctxOf(
        { script: 'once.js', output: { key: 'string' } },
        settingsOf({ codeOnResume: 'rerun' }),
        {
          resumed: true,
        },
      ),
    );
    expect(result).toMatchObject({ kind: 'done', effect: 'executed' });
    expect(lines()).toEqual(['run-1:script:1~2']);
    expect((await store.sideEffects.get('run-1:script:1'))?.state).toBe('not_done');
  });

  it('with on_resume fail it does not run the script again and fails with effect_ambiguous', async () => {
    await countingScript();
    await store.sideEffects.intend({
      idempotencyKey: 'run-1:script:1',
      type: 'workflow.code',
      target: 'once.js',
      params: { run: 'run-1', node: 'script', script: 'once.js', from: 'task', args: [] },
    });
    const step = createCodeStep(depsOf(countingLauncher().launcher));
    const failed = failedOf(
      await step.run(
        ctxOf({ script: 'once.js' }, settingsOf({ codeOnResume: 'fail' }), { resumed: true }),
      ),
    );
    expect(failed.reason).toBe('effect_ambiguous');
    expect(lines()).toEqual([]);
  });

  it('a script that failed is not replayed: the next visit of the same step takes a new key', async () => {
    await script(
      'flaky.js',
      [
        "const fs = require('node:fs');",
        `const f = ${JSON.stringify(counter())};`,
        "fs.appendFileSync(f, process.env.OT_IDEMPOTENCY_KEY + '\\n');",
        'process.exit(fs.readFileSync(f, "utf8").split("\\n").filter(Boolean).length === 1 ? 1 : 0);',
      ].join('\n'),
    );
    const step = createCodeStep(depsOf(countingLauncher().launcher));
    const params = { script: 'flaky.js' };
    expect(failedOf(await step.run(ctxOf(params, settingsOf()))).reason).toBe('code_exit_nonzero');
    expect(await step.run(ctxOf(params, settingsOf()))).toMatchObject({ kind: 'done' });
    expect(lines()).toEqual(['run-1:script:1', 'run-1:script:1~2']);
  });
});

describeWithLauncher('the code step inside the workflow runtime', () => {
  it('validates the params, runs the script and hands its fields to the next node', async () => {
    await script('make.js', "console.log(JSON.stringify({ id: 'doc-7' }));");
    const world = makeWorld();
    const { launcher } = countingLauncher();
    const runtime = makeRuntime(world, {
      steps: [...GENERIC_STEP_RUNNERS, createCodeStep(depsOf(launcher))],
      settings: settingsOf(),
      clock: realClock,
    });
    const definition = {
      id: 'code-flow',
      version: '1.0.0',
      engine: '>=1 <2',
      nodes: {
        make: { step: 'code', params: { script: 'make.js', output: { id: 'string' } } },
        save: {
          step: 'call_tool',
          params: { tool: 'demo__write', args: { id: '${nodes.make.id}' } },
        },
      },
      edges: ['make -> save', 'save -> done'],
    };
    publish(world, definition);
    try {
      const started = await runtime.start({
        runId: 'run-1',
        scenarioId: SCENARIO,
        definition,
        inputs: {},
      });
      expect(started.ok).toBe(true);
      await runtime.idle();
      expect(world.tools.world).toEqual(['doc-7']);
      expect((await world.store.plays.get('run-1'))?.state).toBe('done');
    } finally {
      await runtime.stop();
    }
  });

  it('refuses at start a definition whose script path has ..', async () => {
    const world = makeWorld();
    const runtime = makeRuntime(world, {
      steps: [...GENERIC_STEP_RUNNERS, createCodeStep(depsOf(undefined))],
      settings: settingsOf(),
    });
    const definition = {
      id: 'bad-code',
      version: '1.0.0',
      engine: '>=1 <2',
      nodes: { make: { step: 'code', params: { script: '../x.js' } } },
      edges: ['make -> done'],
    };
    publish(world, definition);
    try {
      const started = await runtime.start({
        runId: 'run-1',
        scenarioId: SCENARIO,
        definition,
        inputs: {},
      });
      expect(started.ok).toBe(false);
    } finally {
      await runtime.stop();
    }
  });
});
