// SPDX-License-Identifier: MPL-2.0
// Step `extract`: reads the CSV files of `unzipped/` (header `date,item,amount`) into one list of
// rows, with no model. A file or a row that does not fit the format is counted in `unrecognized`,
// and the edge of the definition decides: the run goes on only with 0 of them. Writes `rows.json`.
import { readdir, readFile } from 'node:fs/promises';
import { answer, main, runName, runPath, writeRunFile } from './lib.mjs';

const HEADER = ['date', 'item', 'amount'];
const AMOUNT = /^-?\d+(\.\d{1,2})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A date that exists on the calendar (2026-13-01 and 2026-02-30 do not). */
function realDate(text) {
  if (!DATE.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(text);
}

/** The rows of a CSV text (RFC 4180: quotes, doubled quotes, line breaks inside quotes). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let at = 0; at < source.length; at += 1) {
    const char = source.charAt(at);
    if (quoted) {
      if (char === '"' && source.charAt(at + 1) === '"') {
        cell += '"';
        at += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source.charAt(at + 1) === '\n') at += 1;
      row.push(cell);
      cell = '';
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
    } else cell += char;
  }
  row.push(cell);
  if (row.some((value) => value !== '')) rows.push(row);
  return rows;
}

async function csvFiles(folder) {
  const found = [];
  for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.csv')) {
      found.push(`${entry.parentPath}/${entry.name}`);
    }
  }
  return found.sort();
}

await main(async () => {
  const files = await csvFiles(runPath('unzipped'));
  if (files.length === 0) throw new Error('the archive has no CSV file');
  const rows = [];
  let unrecognized = 0;
  for (const file of files) {
    const [header, ...body] = parseCsv(await readFile(file, 'utf8'));
    if (
      header === undefined ||
      header.map((name) => name.trim().toLowerCase()).join() !== HEADER.join()
    ) {
      unrecognized += 1;
      continue;
    }
    const source = runName(file).replace(/^unzipped\//, '');
    for (const cells of body) {
      const [date, item, amount] = cells;
      if (
        cells.length !== HEADER.length ||
        !realDate(date ?? '') ||
        !AMOUNT.test(amount?.trim() ?? '')
      ) {
        unrecognized += 1;
        continue;
      }
      rows.push({ source, date, item: item ?? '', amount: amount.trim() });
    }
  }
  await writeRunFile('rows.json', JSON.stringify(rows));
  answer({ files: files.length, rows: rows.length, unrecognized });
});
