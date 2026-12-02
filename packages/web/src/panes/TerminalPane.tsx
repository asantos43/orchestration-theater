// SPDX-License-Identifier: MPL-2.0
import { useApiClient } from '../api-context.js';
import { ApiTerminal } from '../terminal/ApiTerminal.js';
import { SampleTerminal } from '../terminal/SampleTerminal.js';

/**
 * The "Terminal" tab (P13b of docs/32): the shell sessions of the scenario. In the `sample` data
 * mode it is the "1. Terminal" screen of the mockup with its example shell; in the `api` mode it
 * opens `WS /v1/scenarios/{id}/terminal` and draws the sessions with xterm.js.
 */
export function TerminalPane() {
  const client = useApiClient();
  return client === undefined ? <SampleTerminal /> : <ApiTerminal client={client} />;
}
