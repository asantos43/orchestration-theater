// SPDX-License-Identifier: MPL-2.0
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { InvalidInput } from '@otheater/core';
import { compareVersions, relativePathProblem } from '@otheater/workflows';
import {
  TaskRunRecordSchema,
  type TaskRunArtifact,
  type TaskRunCompaction,
  type TaskRunRecord,
} from './records.js';

/** An id of a task is the name of a folder: `task-` and a slug. */
const TASK_ID_PATTERN = /^task-[a-z0-9][a-z0-9-]*$/;
/** A version is the name of a file: the characters of a semver, no separator. */
const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+-]*$/;

export interface TaskStoreOptions {
  /** `<data>/scenarios`: every task is a folder inside it. */
  readonly scenariosDir: string;
}

function checkTask(taskId: string): void {
  if (!TASK_ID_PATTERN.test(taskId) || taskId.length > 128) {
    throw new InvalidInput(`"${taskId}" is not the id of a task`);
  }
}

function checkVersion(version: string): void {
  if (!VERSION_PATTERN.test(version) || version.length > 64) {
    throw new InvalidInput(`"${version}" is not a version`);
  }
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
}

/** Writes a file whole or not at all: a temporary file beside it, then a rename. */
async function writeAtomic(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID().slice(0, 8)}.tmp`;
  await writeFile(temporary, text, 'utf8');
  try {
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown;
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

/**
 * The files of the tasks (Phase 9b, P8; architecture 5.20): the versions of a definition and the
 * folder of each run. [proposta] No table of the store (the port 0.10.0 notes `task_definitions`
 * and `task_runs` for later): the task is a folder the Producer can open, copy and read. See
 * `records.ts` for the layout. Every id, version and path that comes from outside is checked
 * before it is a path, so nothing leaves the folder of the task.
 */
export class TaskStore {
  readonly #root: string;

  constructor(options: TaskStoreOptions) {
    this.#root = options.scenariosDir;
  }

  /** The folder of a task: `<scenarios>/<id>`. */
  folderOf(taskId: string): string {
    checkTask(taskId);
    return join(this.#root, taskId);
  }

  // ---- definitions ----

  #versionFile(taskId: string, version: string): string {
    checkVersion(version);
    return join(this.folderOf(taskId), 'definition', 'versions', `${version}.json`);
  }

  /** The saved versions, the oldest first. */
  async versions(taskId: string): Promise<string[]> {
    let names: string[];
    try {
      names = await readdir(join(this.folderOf(taskId), 'definition', 'versions'));
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
    return names
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -'.json'.length))
      .filter((version) => VERSION_PATTERN.test(version))
      .sort(compareVersions);
  }

  async readVersion(taskId: string, version: string): Promise<unknown> {
    return await readJson(this.#versionFile(taskId, version));
  }

  /** The newest version and its definition; none when the task has never had one. */
  async latest(taskId: string): Promise<{ version: string; definition: unknown } | undefined> {
    const versions = await this.versions(taskId);
    const version = versions.at(-1);
    if (version === undefined) return undefined;
    const definition = await this.readVersion(taskId, version);
    return definition === undefined ? undefined : { version, definition };
  }

  async saveVersion(taskId: string, version: string, definition: unknown): Promise<void> {
    await writeAtomic(
      this.#versionFile(taskId, version),
      `${JSON.stringify(definition, null, 2)}\n`,
    );
  }

  async removeVersions(taskId: string, versions: readonly string[]): Promise<void> {
    for (const version of versions) await rm(this.#versionFile(taskId, version), { force: true });
  }

  // ---- runs ----

  #runsDir(taskId: string): string {
    return join(this.folderOf(taskId), 'runs');
  }

  /** The folder of run `n`. */
  runFolder(taskId: string, n: number): string {
    if (!Number.isInteger(n) || n < 1) throw new InvalidInput(`"${String(n)}" is not a run number`);
    return join(this.#runsDir(taskId), String(n));
  }

  /**
   * Gives the next run number and makes its folder. A number is never given twice, not even after
   * its folder was deleted (`runs/.last` keeps the highest), and two callers never get the same
   * folder (the folder is made without `recursive`, so the second one fails and takes the next).
   */
  async allocateRun(taskId: string): Promise<number> {
    const runs = this.#runsDir(taskId);
    await mkdir(runs, { recursive: true });
    const last = await this.#lastNumber(taskId);
    for (let n = last + 1; n < last + 1000; n += 1) {
      try {
        await mkdir(join(runs, String(n)));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw error;
      }
      await writeAtomic(join(runs, '.last'), String(n));
      return n;
    }
    throw new InvalidInput('No free run number');
  }

  /** The highest number ever given: the counter or, when it is behind, the folders. */
  async #lastNumber(taskId: string): Promise<number> {
    const runs = this.#runsDir(taskId);
    let counter = 0;
    try {
      const parsed = Number.parseInt((await readFile(join(runs, '.last'), 'utf8')).trim(), 10);
      if (Number.isInteger(parsed) && parsed > 0) counter = parsed;
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    const folders = await this.#runNumbers(taskId);
    return Math.max(counter, folders.at(-1) ?? 0);
  }

  async #runNumbers(taskId: string): Promise<number[]> {
    let names: string[];
    try {
      names = await readdir(this.#runsDir(taskId));
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
    return names
      .filter((name) => /^[1-9][0-9]*$/.test(name))
      .map(Number)
      .sort((a, b) => a - b);
  }

  async writeRun(record: TaskRunRecord): Promise<void> {
    const checked = TaskRunRecordSchema.parse(record);
    await writeAtomic(
      join(this.runFolder(checked.taskId, checked.n), 'run.json'),
      `${JSON.stringify(checked, null, 2)}\n`,
    );
  }

  /** The record of run `n`; none when the folder or the record is not there, or is not a record. */
  async readRun(taskId: string, n: number): Promise<TaskRunRecord | undefined> {
    const found = await readJson(join(this.runFolder(taskId, n), 'run.json')).catch(
      () => undefined,
    );
    const parsed = TaskRunRecordSchema.safeParse(found);
    return parsed.success ? parsed.data : undefined;
  }

  /** The records of the runs, the oldest first. */
  async listRuns(taskId: string): Promise<TaskRunRecord[]> {
    const records: TaskRunRecord[] = [];
    for (const n of await this.#runNumbers(taskId)) {
      const record = await this.readRun(taskId, n);
      if (record !== undefined) records.push(record);
    }
    return records;
  }

  /** The artifact of a run as it is on disk (size and hash); none when there is no such file. */
  async artifactOf(taskId: string, n: number, path: string): Promise<TaskRunArtifact | undefined> {
    if (relativePathProblem(path) !== null) return undefined;
    const folder = this.runFolder(taskId, n);
    const file = join(folder, path);
    try {
      const info = await lstat(file);
      if (!info.isFile()) return undefined;
      // A folder of the path that is a link must not take the file out of the run.
      const inside = await realpath(file);
      const base = await realpath(folder);
      if (!inside.startsWith(base.endsWith(sep) ? base : `${base}${sep}`)) return undefined;
      const bytes = await readFile(file);
      return {
        path: path.split(sep).join('/'),
        size: info.size,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      };
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  /**
   * Throws away what the retention says of an old run and returns what is left of it: `delete`
   * removes the whole folder; `record_only` keeps `run.json`; `artifact_and_record` keeps `run.json`
   * and the artifact. The caller writes the new record (`compacted`) for the last two.
   */
  async compactRun(
    record: TaskRunRecord,
    mode: 'artifact_and_record' | 'record_only' | 'delete',
  ): Promise<TaskRunCompaction | 'deleted'> {
    const folder = this.runFolder(record.taskId, record.n);
    if (mode === 'delete') {
      await rm(folder, { recursive: true, force: true });
      return 'deleted';
    }
    const keep = new Set<string>(['run.json']);
    if (mode === 'artifact_and_record' && record.artifact !== null) keep.add(record.artifact.path);
    await pruneTree(folder, '', keep);
    return mode;
  }
}

/** Removes every file of `dir` that is not in `keep` (paths relative to the root, with `/`). */
async function pruneTree(dir: string, relative: string, keep: ReadonlySet<string>): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const rel = relative === '' ? entry.name : `${relative}/${entry.name}`;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const holdsKept = [...keep].some((kept) => kept.startsWith(`${rel}/`));
      if (holdsKept) await pruneTree(full, rel, keep);
      else await rm(full, { recursive: true, force: true });
    } else if (!keep.has(rel)) {
      await rm(full, { force: true });
    }
  }
}
