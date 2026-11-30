// SPDX-License-Identifier: MPL-2.0
// Step `fetch`: reads the sources (RSS, Atom or HTML pages) at the same time, with no model.
// Argument 1: a JSON list of http(s) addresses. Writes `raw.json` in the folder of the run.
import { answer, jsonArg, main, webLink, writeRunFile } from './lib.mjs';

const MAX_SOURCES = 20;
const MAX_BYTES = 1_000_000;
const TIMEOUT_MS = 10_000;

/** The text of the answer, at most MAX_BYTES of it. */
async function readLimited(response) {
  const reader = response.body?.getReader();
  if (reader === undefined) return '';
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error('the answer is bigger than the limit');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchOne(source) {
  const address = webLink(source);
  if (address === null) return { source, ok: false, error: 'not an http or https address' };
  try {
    // `error`: a redirect is not followed, so a source cannot send the script somewhere else.
    const response = await fetch(address, {
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return { source, ok: false, error: `status ${String(response.status)}` };
    return { source, ok: true, body: await readLimited(response) };
  } catch (error) {
    return { source, ok: false, error: error instanceof Error ? error.message : 'failed' };
  }
}

await main(async () => {
  const sources = jsonArg(1, 'sources');
  if (!Array.isArray(sources) || sources.length === 0 || sources.length > MAX_SOURCES) {
    throw new Error(`sources is a list of 1 to ${String(MAX_SOURCES)} addresses`);
  }
  const results = await Promise.all(sources.map((source) => fetchOne(String(source))));
  const fetched = results.filter((result) => result.ok).length;
  await writeRunFile('raw.json', JSON.stringify(results));
  // A source that does not answer is a hole in the report; no source at all is a failed step.
  if (fetched === 0) throw new Error('no source answered');
  answer({ fetched, failed: results.length - fetched });
});
