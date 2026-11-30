// SPDX-License-Identifier: MPL-2.0
// What the code steps of daily-consolidation share: the folder of the run, the arguments, the answer.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';

/** The folder of this run (`runs/<n>/`): where every file of the task goes. */
export function runDir() {
  const dir = process.env.OT_RUN_DIR;
  if (dir === undefined || dir === '') {
    throw new Error('OT_RUN_DIR is not set: this script is a step of a task run');
  }
  return dir;
}

/** The argument `index` (1 is the first after the script), or `fallback` when there is none. */
export function arg(index, fallback = undefined) {
  const value = process.argv[index + 1];
  return value === undefined ? fallback : value;
}

/** The path of a file of the run; a name that leaves the folder of the run is an error. */
export function runPath(name) {
  const root = resolve(runDir());
  const path = resolve(root, name);
  if (path !== root && !path.startsWith(root + sep)) {
    throw new Error(`${name} is outside the folder of the run`);
  }
  return path;
}

/** Writes a file of the run (its folders are made) and gives its path. */
export async function writeRunFile(name, data) {
  const path = runPath(name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
  return path;
}

/** The name of a file of the run, relative to it and with `/`: what goes in a report. */
export function runName(path) {
  return relative(runDir(), path).split(sep).join('/');
}

/** The one JSON object the step prints on stdout: the fields its `output` declares. */
export function answer(fields) {
  process.stdout.write(`${JSON.stringify(fields)}\n`);
}

/** Runs the body of a script: an error ends it with a message on stderr and a code other than 0. */
export async function main(body) {
  try {
    await body();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

/** The link as the URL it is, or null when it is not an http or https address. */
export function webLink(text) {
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
