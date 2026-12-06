// SPDX-License-Identifier: MPL-2.0
import type { ChatWait } from '@otheater/protocol';
import type { ChatMessage } from '../layout/chat.js';
import { roleName } from '../role-name.js';
import {
  clockOf,
  entryTextOf,
  shellBlock as clientShellBlock,
  waitReason as clientWaitReason,
  type ChatEntry,
  type EntryBody,
  type EntryTextOptions,
} from '@otheater/client';

/**
 * From the entries of the chat state to the messages the layout draws. The words are made by
 * `entryTextOf` of `@otheater/client` (the web chat reads the same function); this file only scopes
 * the translation to the block `layout.chat.entry` of the catalog `tui`. The daemon's own texts (the
 * answer of a command, an error) are shown as it sent them, which are already in the language of
 * the Producer.
 */

export type Translate = (key: string, options?: Record<string, unknown>) => string;

const ROOT = 'layout.chat.entry';

function scoped(t: Translate): Translate {
  return (key, options) => t(`${ROOT}.${key}`, options);
}

export { clockOf };

/** The reasons a wait names, as the words the catalog has (`quota`, `budget`...), or the raw reason. */
export function waitReason(t: Translate, wait: Pick<ChatWait, 'on'>): string {
  return clientWaitReason(scoped(t), wait);
}

/** A `!` command as the block the layout draws: the command, the output, how it ended. */
export function shellBlock(
  t: Translate,
  body: Extract<EntryBody, { kind: 'shellStarted' | 'shellFinished' }>,
): NonNullable<ChatMessage['terminal']> {
  return clientShellBlock(scoped(t), body);
}

/** The entry as the message the layout draws: the time, the text, and the `!` block when it is one. */
export function messageOf(
  t: Translate,
  entry: ChatEntry,
  options: EntryTextOptions = {},
): ChatMessage {
  return entryTextOf(scoped(t), entry, { roleName: (id) => roleName(t, id), ...options });
}

/**
 * The messages of the chat; `options` are `ui.chat.tools`, `ui.chat.turnFooter`, `ui.chat.diff` and
 * `ui.chat.highlight` (#570).
 */
export function messagesOf(
  t: Translate,
  entries: readonly ChatEntry[],
  options: EntryTextOptions = {},
): ChatMessage[] {
  return entries.map((entry) => messageOf(t, entry, options));
}
