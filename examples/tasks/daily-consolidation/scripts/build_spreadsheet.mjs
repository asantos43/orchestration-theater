// SPDX-License-Identifier: MPL-2.0
// Step `build_spreadsheet`: the rows as one spreadsheet, with no model. [proposta] A CSV (UTF-8 with
// a mark, opens in any spreadsheet), not an xlsx: an xlsx needs a package and this task has none.
// Reads `rows.json`, writes `consolidated.csv`, with a TOTAL row at the end.
import { readFile } from 'node:fs/promises';
import { answer, main, runPath, writeRunFile } from './lib.mjs';

/** A cell the spreadsheet could read as a formula gets a quote in front (CSV injection). */
function cell(text) {
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Amounts are summed in cents, so 0.1 + 0.2 is 0.30. */
function cents(amount) {
  return Math.round(Number(amount) * 100);
}

await main(async () => {
  const rows = JSON.parse(await readFile(runPath('rows.json'), 'utf8'));
  if (rows.length === 0) throw new Error('there is no row to put in the spreadsheet');
  rows.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.item.localeCompare(b.item) ||
      a.source.localeCompare(b.source),
  );
  const lines = [['source', 'date', 'item', 'amount']];
  let total = 0;
  for (const row of rows) {
    // An amount is a number, so it is not quoted as text: `-5.00` is not a formula.
    lines.push([row.source, row.date, row.item, row.amount]);
    total += cents(row.amount);
  }
  const totalText = (total / 100).toFixed(2);
  const text = [
    ...lines.map(([source, date, item, amount], index) =>
      [cell(source), cell(date), cell(item), index === 0 ? cell(amount) : amount].join(','),
    ),
    ['', '', 'TOTAL', totalText].join(','),
  ].join('\r\n');
  const path = await writeRunFile('consolidated.csv', `\uFEFF${text}\r\n`);
  answer({ path, rows: rows.length, total: Number(totalText) });
});
