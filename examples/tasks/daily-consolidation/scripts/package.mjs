// SPDX-License-Identifier: MPL-2.0
// Step `package`: the artifact of the task, `consolidated.zip`, with the spreadsheet and a note of
// what is in it, with no model. Argument 1: the number of rows. Argument 2: the total.
import { readFile } from 'node:fs/promises';
import { answer, arg, main, runPath, writeRunFile } from './lib.mjs';
import { writeZip } from './zip.mjs';

await main(async () => {
  const sheet = await readFile(runPath('consolidated.csv'));
  const note = `rows: ${arg(1, '?')}\r\ntotal: ${arg(2, '?')}\r\n`;
  const zip = writeZip([
    { name: 'consolidated.csv', data: sheet },
    { name: 'summary.txt', data: Buffer.from(note) },
  ]);
  const path = await writeRunFile('consolidated.zip', zip);
  answer({ path, bytes: zip.length, entries: 2 });
});
