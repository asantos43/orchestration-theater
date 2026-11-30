// SPDX-License-Identifier: MPL-2.0
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InvalidInput } from '@otheater/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TaskRunRecord } from './records.js';
import { TaskStore } from './store.js';

const TASK = 'task-weekly';
let dir: string;
let files: TaskStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ot-task-store-'));
  files = new TaskStore({ scenariosDir: dir });
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function record(n: number, extra: Partial<TaskRunRecord> = {}): TaskRunRecord {
  return {
    n,
    runId: `run-${TASK}-${String(n)}`,
    taskId: TASK,
    version: '1.0.0',
    status: 'done',
    inputs: {},
    startedAt: 1,
    finishedAt: 2,
    artifact: null,
    compacted: 'whole',
    ...extra,
  };
}

describe('TaskStore: the versions', () => {
  it('lists the versions by semver, newest last, and finds the latest', async () => {
    expect(await files.versions(TASK)).toEqual([]);
    expect(await files.latest(TASK)).toBeUndefined();
    for (const version of ['1.10.0', '1.2.0', '1.9.0']) {
      await files.saveVersion(TASK, version, { version });
    }
    expect(await files.versions(TASK)).toEqual(['1.2.0', '1.9.0', '1.10.0']);
    expect(await files.latest(TASK)).toEqual({
      version: '1.10.0',
      definition: { version: '1.10.0' },
    });
    await files.removeVersions(TASK, ['1.10.0']);
    expect((await files.latest(TASK))?.version).toBe('1.9.0');
    expect(await files.readVersion(TASK, '9.9.9')).toBeUndefined();
  });

  it('refuses an id or a version that is not a name of a file', async () => {
    expect(() => files.folderOf('../escape')).toThrow(InvalidInput);
    expect(() => files.folderOf('task-')).toThrow(InvalidInput);
    expect(() => files.folderOf('weekly')).toThrow(InvalidInput);
    await expect(files.saveVersion(TASK, '../1', {})).rejects.toBeInstanceOf(InvalidInput);
    await expect(files.readVersion(TASK, 'a/b')).rejects.toBeInstanceOf(InvalidInput);
  });
});

describe('TaskStore: the runs', () => {
  it('gives the numbers in order and never the same twice', async () => {
    expect(await files.allocateRun(TASK)).toBe(1);
    expect(await files.allocateRun(TASK)).toBe(2);
    await rm(files.runFolder(TASK, 2), { recursive: true });
    expect(await files.allocateRun(TASK)).toBe(3);
    const [a, b] = await Promise.all([files.allocateRun(TASK), files.allocateRun(TASK)]);
    expect(new Set([a, b]).size).toBe(2);
    expect(() => files.runFolder(TASK, 0)).toThrow(InvalidInput);
  });

  it('writes the record whole and reads it back; a damaged one is not a record', async () => {
    const n = await files.allocateRun(TASK);
    await files.writeRun(record(n));
    expect(await files.readRun(TASK, n)).toEqual(record(n));
    await writeFile(join(files.runFolder(TASK, n), 'run.json'), '{"n": "x"}');
    expect(await files.readRun(TASK, n)).toBeUndefined();
    await writeFile(join(files.runFolder(TASK, n), 'run.json'), 'not json');
    expect(await files.readRun(TASK, n)).toBeUndefined();
    expect(await files.readRun(TASK, 99)).toBeUndefined();
    await expect(files.writeRun({ ...record(n), status: 'weird' as never })).rejects.toThrow();
  });

  it('lists the records oldest first and skips a folder with no record', async () => {
    await files.writeRun(record(await files.allocateRun(TASK)));
    await files.allocateRun(TASK);
    await files.writeRun(record(await files.allocateRun(TASK)));
    expect((await files.listRuns(TASK)).map((r) => r.n)).toEqual([1, 3]);
  });

  it('finds the artifact on disk with its size and hash, and nothing outside the run', async () => {
    const n = await files.allocateRun(TASK);
    const folder = files.runFolder(TASK, n);
    await mkdir(join(folder, 'out'));
    await writeFile(join(folder, 'out', 'a.md'), 'hello');
    const found = await files.artifactOf(TASK, n, 'out/a.md');
    expect(found).toMatchObject({ path: 'out/a.md', size: 5 });
    expect(found?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await files.artifactOf(TASK, n, 'out')).toBeUndefined();
    expect(await files.artifactOf(TASK, n, 'nope.md')).toBeUndefined();
    expect(await files.artifactOf(TASK, n, '../x')).toBeUndefined();
    expect(await files.artifactOf(TASK, n, '/etc/passwd')).toBeUndefined();
    // A link to a file outside the folder of the run is not its artifact.
    await writeFile(join(dir, 'outside.txt'), 'x');
    await symlink(join(dir, 'outside.txt'), join(folder, 'link.md')).catch(() => undefined);
    expect(await files.artifactOf(TASK, n, 'link.md')).toBeUndefined();
  });

  it('compacts a run: record_only keeps run.json, artifact_and_record keeps the artifact, delete removes it', async () => {
    const make = async (): Promise<TaskRunRecord> => {
      const n = await files.allocateRun(TASK);
      const folder = files.runFolder(TASK, n);
      await mkdir(join(folder, 'tmp'));
      await writeFile(join(folder, 'tmp', 'x'), '1');
      await writeFile(join(folder, 'a.md'), '2');
      const made = record(n, { artifact: { path: 'a.md', size: 1, sha256: 'a'.repeat(64) } });
      await files.writeRun(made);
      return made;
    };
    const one = await make();
    expect(await files.compactRun(one, 'record_only')).toBe('record_only');
    expect((await readdir(files.runFolder(TASK, one.n))).sort()).toEqual(['run.json']);
    const two = await make();
    expect(await files.compactRun(two, 'artifact_and_record')).toBe('artifact_and_record');
    expect((await readdir(files.runFolder(TASK, two.n))).sort()).toEqual(['a.md', 'run.json']);
    const three = await make();
    expect(await files.compactRun(three, 'delete')).toBe('deleted');
    expect(await readdir(join(dir, TASK, 'runs'))).not.toContain(String(three.n));
  });
});
