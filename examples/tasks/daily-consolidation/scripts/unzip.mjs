// SPDX-License-Identifier: MPL-2.0
// Step `unzip`: unpacks `download.zip` into `unzipped/`, with no model. An entry with a name that
// would leave the folder, an encrypted one or an archive that is too big is an error of the step.
import { readFile } from 'node:fs/promises';
import { answer, main, runPath, writeRunFile } from './lib.mjs';
import { readZip } from './zip.mjs';

await main(async () => {
  const entries = readZip(await readFile(runPath('download.zip')));
  if (entries.length === 0) throw new Error('the archive is empty');
  let bytes = 0;
  for (const entry of entries) {
    await writeRunFile(`unzipped/${entry.name}`, entry.data);
    bytes += entry.data.length;
  }
  answer({ files: entries.length, bytes });
});
