// SPDX-License-Identifier: MPL-2.0
// Step `validate`: checks that `report.html` is safe to send, with no model. Whatever it finds, it
// prints `{valid, problems, reason}`: the edges decide (`valid` goes on, anything else ends the run).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { answer, main, runDir, webLink } from './lib.mjs';

const MAX_BYTES = 200_000;

/** What must never be in a report: active content, and anything that loads from outside. */
const FORBIDDEN = [
  [/<\s*script/i, 'a script element'],
  [/<\s*(iframe|object|embed|form|link|base|meta\s+http-equiv)/i, 'an element that loads or posts'],
  [/\son[a-z]+\s*=/i, 'an event attribute'],
  [/javascript\s*:/i, 'a javascript: address'],
  [/@import|url\s*\(/i, 'a style that loads from outside'],
];

function problemsOf(html) {
  const problems = [];
  if (Buffer.byteLength(html) > MAX_BYTES) problems.push('the report is too big');
  if (!/^<!doctype html>/i.test(html)) problems.push('it is not an HTML document');
  for (const [pattern, text] of FORBIDDEN) if (pattern.test(html)) problems.push(text);
  const links = [...html.matchAll(/\shref="([^"]*)"/gi)].map((found) => found[1]);
  if (links.length === 0) problems.push('it has no link');
  for (const link of links) {
    // The attribute holds escaped text; `&amp;` is the `&` of the address.
    if (webLink(link.replaceAll('&amp;', '&')) === null) problems.push('a link is not http(s)');
  }
  return [...new Set(problems)];
}

await main(async () => {
  const html = await readFile(join(runDir(), 'report.html'), 'utf8');
  const problems = problemsOf(html);
  answer({ valid: problems.length === 0, problems: problems.length, reason: problems.join('; ') });
});
