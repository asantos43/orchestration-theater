// SPDX-License-Identifier: MPL-2.0
import { readStored, writeStored, type KeyValueStorage } from '../storage.js';

/*
 * The last scenario used (Phase 13, P6c): what `app.quick_chat.target: last_scenario` sends to.
 * [proposta] The web had no such memory (the selection of the side bar lives only in memory), so
 * it is a key of the browser storage, written when the person picks a scenario in the side bar and
 * when the quick chat delivers a message. The app window and the quick chat window are pages of the
 * same origin, so they share it. It is an id, never a text.
 */

const KEY = 'quick.last_scenario';

export function readLastScenario(storage?: KeyValueStorage): string | undefined {
  const value = readStored(KEY, storage);
  return value === undefined || value === '' ? undefined : value;
}

export function rememberLastScenario(id: string, storage?: KeyValueStorage): void {
  if (id !== '') writeStored(KEY, id, storage);
}
