// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- a plain script: its data comes from JSON at run time, with no types to check against */
// The fake notification plugin of the acceptance of Phase 10b (P6b; docs/31): an MCP server over stdio
// with one tool, `notify`, that writes what it was asked to a file and answers `ok`. It has no
// dependency (no SDK, no network): newline-delimited JSON-RPC, the part of MCP that the daemon uses
// (`initialize`, `tools/list`, `tools/call`). Started by the daemon, never by hand.
//
//   node fake-notify-server.mjs <log file>
//
// The log file gets one JSON line per call (`{at, arguments}`). The acceptance driver reads it: a line
// there is the proof that the notification of the daemon reached a plugin with nobody logged on.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const logPath = process.argv[2];
if (logPath === undefined) {
  process.stderr.write('usage: fake-notify-server.mjs <log file>\n');
  process.exit(2);
}

const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

function handle(request) {
  const { id, method, params } = request;
  if (id === undefined) return; // a notification (`notifications/initialized`): no answer
  if (method === 'initialize') {
    send({
      id,
      result: {
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'otheater-fake-notify', version: '1.0.0' },
      },
    });
  } else if (method === 'tools/list') {
    send({
      id,
      result: {
        tools: [
          {
            name: 'notify',
            description: 'Records the notification in a file and answers ok.',
            inputSchema: { type: 'object', additionalProperties: true },
          },
        ],
      },
    });
  } else if (method === 'tools/call' && params?.name === 'notify') {
    appendFileSync(
      logPath,
      `${JSON.stringify({ at: Date.now(), arguments: params.arguments ?? {} })}\n`,
    );
    send({ id, result: { content: [{ type: 'text', text: 'ok' }] } });
  } else if (method === 'ping') {
    send({ id, result: {} });
  } else {
    send({ id, error: { code: -32601, message: `method not found: ${String(method)}` } });
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (line.trim() === '') return;
  try {
    handle(JSON.parse(line));
  } catch {
    // a line that is not JSON is ignored: nothing here may bring the server down
  }
});
