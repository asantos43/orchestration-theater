// SPDX-License-Identifier: MPL-2.0
// What the code steps of daily-headlines share: the folder of the run, the arguments, the answer.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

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

/** The argument `index` read as JSON; a text that is not JSON is an error of the step. */
export function jsonArg(index, name) {
  const text = arg(index);
  if (text === undefined) throw new Error(`the argument ${name} is missing`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`the argument ${name} is not JSON`);
  }
}

export async function readRunJson(name) {
  return JSON.parse(await readFile(join(runDir(), name), 'utf8'));
}

/** Writes a file of the run and gives its path. */
export async function writeRunFile(name, text) {
  const path = join(runDir(), name);
  await mkdir(runDir(), { recursive: true });
  await writeFile(path, text);
  return path;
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

/** Text for an HTML element or a quoted attribute: nothing of it can open a tag or close a quote. */
export function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** The link as the URL it is, or null when it is not an http or https address. */
export function webLink(text, base = undefined) {
  try {
    const url = new URL(text, base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
