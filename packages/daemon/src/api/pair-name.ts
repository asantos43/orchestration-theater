// SPDX-License-Identifier: MPL-2.0
import { cleanPairName } from '@otheater/protocol';
import { ApiFailure } from './handlers.js';

/**
 * The name a client sends when it pairs, cleaned (Phase 12, P21c, A9; N439). The device and the
 * extension both call this before they spend the code, so the name that reaches the list, the events
 * (`api.pair.completed`, `browser.extension.paired`) and the log has no escape sequence of a terminal,
 * no control or bidi character and at most 64 units; one with nothing printable left is `invalid_input`
 * and costs no code. The web session has no name, so it has nothing to clean. The cleaning itself is
 * `cleanPairName` of the protocol, the only place that knows what is dangerous in a name.
 */
export function requirePairName(raw: string): string {
  const name = cleanPairName(raw);
  if (name === undefined) {
    throw new ApiFailure('invalid_input', 'The name has no printable character', {
      details: { issues: [{ path: ['name'], message: 'no printable character' }] },
    });
  }
  return name;
}
