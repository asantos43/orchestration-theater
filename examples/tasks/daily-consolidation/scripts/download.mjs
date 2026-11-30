// SPDX-License-Identifier: MPL-2.0
// Step `download`: fetches the daily archive, with no model. Argument 1: an http(s) address.
// Writes `download.zip` in the folder of the run.
import { answer, arg, main, webLink, writeRunFile } from './lib.mjs';

const MAX_BYTES = 20_000_000;
const TIMEOUT_MS = 30_000;

await main(async () => {
  const address = webLink(arg(1, ''));
  if (address === null) throw new Error('the address is not an http or https one');
  // `error`: a redirect is not followed, so the address cannot send the script somewhere else.
  const response = await fetch(address, {
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`the server answered ${String(response.status)}`);
  const chunks = [];
  let size = 0;
  const reader = response.body?.getReader();
  for (;;) {
    const next = await reader?.read();
    if (next === undefined || next.done) break;
    size += next.value.byteLength;
    if (size > MAX_BYTES) {
      await reader?.cancel();
      throw new Error('the archive is bigger than the limit');
    }
    chunks.push(next.value);
  }
  const data = Buffer.concat(chunks);
  if (data.length < 22 || data.toString('latin1', 0, 2) !== 'PK') {
    throw new Error('what came is not a zip archive');
  }
  const path = await writeRunFile('download.zip', data);
  answer({ path, bytes: data.length });
});
