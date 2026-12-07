// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import type { OtCommand } from '../core/ot-resolver.js';
import { createOtRunner, createOtRunnerSync } from './ot-spawn.js';

/** An `ot` that is a small Node script: the real runners start a real process, with no shell. */
function script(code: string): OtCommand {
  return { command: process.execPath, prefix: ['-e', code, '--'], source: 'env' };
}

const ECHO = 'console.log(JSON.stringify(process.argv.slice(1))); console.error("warn");';
const missing: OtCommand = { command: '/nonexistent/otheater-test/ot', prefix: [], source: 'env' };

describe('createOtRunner', () => {
  it('passes the prefix and the arguments, and gives stdout and stderr', async () => {
    const run = await createOtRunner(script(ECHO), process.env)(['web', '--json']);
    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual(['web', '--json']);
    expect(run.stderr.trim()).toBe('warn');
    expect(run.spawnError).toBeUndefined();
  });

  it('gives the exit code of a process that ran and failed, with what it printed', async () => {
    const run = await createOtRunner(script('console.log("{}"); process.exit(3)'), process.env)([]);
    expect(run.exitCode).toBe(3);
    expect(run.stdout.trim()).toBe('{}');
    expect(run.spawnError).toBeUndefined();
  });

  it('has no exit code, and says why, when the program does not exist; it never rejects', async () => {
    const run = await createOtRunner(missing, process.env)(['web']);
    expect(run.exitCode).toBeUndefined();
    expect(run.spawnError).toMatch(/ENOENT/);
  });

  it('kills a process that outlives the deadline and has no exit code for it', async () => {
    const run = await createOtRunner(script('setTimeout(() => undefined, 30000)'), process.env)(
      [],
      {
        timeoutMs: 200,
      },
    );
    expect(run.exitCode).toBeUndefined();
    expect(run.spawnError).toBeDefined();
  });

  it('removes ELECTRON_RUN_AS_NODE and keeps the rest of the environment', async () => {
    const code =
      'console.log(JSON.stringify({ run: process.env.ELECTRON_RUN_AS_NODE ?? null, keep: process.env.OT_TEST_KEEP ?? null }))';
    const run = await createOtRunner(script(code), {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      OT_TEST_KEEP: 'yes',
    })([]);
    expect(JSON.parse(run.stdout)).toEqual({ run: null, keep: 'yes' });
  });
});

describe('createOtRunnerSync', () => {
  it('runs to the end and gives stdout', () => {
    const run = createOtRunnerSync(script(ECHO), process.env)(['config', 'get']);
    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual(['config', 'get']);
  });

  it('gives the exit code of a process that failed', () => {
    const run = createOtRunnerSync(
      script('console.error("bad"); process.exit(4)'),
      process.env,
    )([]);
    expect(run.exitCode).toBe(4);
    expect(run.stderr.trim()).toBe('bad');
  });

  it('has no exit code when the program does not exist', () => {
    const run = createOtRunnerSync(missing, process.env)([]);
    expect(run.exitCode).toBeUndefined();
    expect(run.spawnError).toMatch(/ENOENT/);
  });

  it('removes ELECTRON_RUN_AS_NODE', () => {
    const run = createOtRunnerSync(
      script('console.log(JSON.stringify(process.env.ELECTRON_RUN_AS_NODE ?? null))'),
      { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    )([]);
    expect(JSON.parse(run.stdout)).toBeNull();
  });
});
