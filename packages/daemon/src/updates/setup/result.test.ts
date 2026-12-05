// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearSetupFiles,
  markAbandoned,
  readSetupResult,
  SetupResultSchema,
  setupFilesOf,
  writeSetupResult,
  type SetupResult,
} from './result.js';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function data(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ot-setup-result-'));
  dirs.push(dir);
  return dir;
}

const RESULT: SetupResult = {
  v: 1,
  to: '0.6.0',
  from: '0.5.0',
  outcome: 'exited',
  exitCode: 0,
  at: 5,
};

async function exists(file: string): Promise<boolean> {
  return await stat(file).then(
    () => true,
    () => false,
  );
}

describe('the files of the handoff', () => {
  it('are in updates/setup of the data folder', () => {
    const files = setupFilesOf(join('data'));
    expect(files.dir).toBe(join('data', 'updates', 'setup'));
    expect(files.result).toBe(join('data', 'updates', 'setup', 'result.json'));
    expect(files.abandoned).toBe(join('data', 'updates', 'setup', 'abandoned'));
  });
});

describe('SetupResultSchema', () => {
  it('takes what the script writes (nulls included)', () => {
    expect(
      SetupResultSchema.safeParse({
        v: 1,
        to: '0.6.0',
        from: '0.5.0',
        outcome: 'elevated',
        exitCode: null,
        detail: null,
        at: 1,
      }).success,
    ).toBe(true);
    expect(
      SetupResultSchema.safeParse({ v: 1, to: '0.6.0', outcome: 'denied', detail: 'x', at: 1 })
        .success,
    ).toBe(true);
  });

  it('refuses what is not a result', () => {
    const bad: unknown[] = [
      { ...RESULT, v: 2 },
      { ...RESULT, outcome: 'done' },
      { ...RESULT, to: '' },
      { ...RESULT, at: -1 },
      { ...RESULT, exitCode: 1.5 },
      { ...RESULT, extra: true },
      { ...RESULT, detail: 'x'.repeat(513) },
      'text',
      null,
    ];
    for (const value of bad) expect(SetupResultSchema.safeParse(value).success).toBe(false);
  });
});

describe('write and read', () => {
  it('writes the result whole and reads it back', async () => {
    const files = setupFilesOf(await data());
    expect(await readSetupResult(files.result)).toBeUndefined();
    await writeSetupResult(files.result, RESULT);
    expect(await readSetupResult(files.result)).toEqual(RESULT);
    await writeSetupResult(files.result, { ...RESULT, reported: true });
    expect((await readSetupResult(files.result))?.reported).toBe(true);
  });

  it('reads what PowerShell writes with a byte order mark', async () => {
    const files = setupFilesOf(await data());
    await writeSetupResult(files.result, RESULT);
    await writeFile(
      files.result,
      `${String.fromCharCode(0xfeff)}${JSON.stringify(RESULT)}`,
      'utf8',
    );
    expect(await readSetupResult(files.result)).toEqual(RESULT);
  });

  it('treats a damaged, odd or oversize file as none', async () => {
    const files = setupFilesOf(await data());
    await writeSetupResult(files.result, RESULT);
    await writeFile(files.result, '{ nope', 'utf8');
    expect(await readSetupResult(files.result)).toBeUndefined();
    await writeFile(files.result, JSON.stringify({ ...RESULT, outcome: 'who' }), 'utf8');
    expect(await readSetupResult(files.result)).toBeUndefined();
    await writeFile(
      files.result,
      JSON.stringify({ ...RESULT, detail: 'x'.repeat(20_000) }),
      'utf8',
    );
    expect(await readSetupResult(files.result)).toBeUndefined();
  });
});

describe('the abandoned marker and the clean-up', () => {
  it('marks, and clears both files', async () => {
    const files = setupFilesOf(await data());
    await writeSetupResult(files.result, RESULT);
    await markAbandoned(files);
    expect(await exists(files.abandoned)).toBe(true);
    await clearSetupFiles(files);
    expect(await exists(files.result)).toBe(false);
    expect(await exists(files.abandoned)).toBe(false);
    // Clearing nothing is fine.
    await clearSetupFiles(files);
  });
});
