// SPDX-License-Identifier: MPL-2.0
import { CARD_OTHER_ID, type CardModel, type CardOption, type CardStep } from './card.js';
import type { ChatState } from './model.js';

/**
 * The options of the last reply of the Director (issue #570, part 2, N421): a numbered list at the
 * end of the reply becomes a list the Producer picks from, with the arrows, a number or a click,
 * and the pick goes to the Director as a message of the Producer (`2. Open the play`). Only the
 * last reply has it, until the Producer sends another message; the earlier ones stay as text. The
 * Director is told to ask a choice with `ask_producer` (a card of its own); the list read from the
 * text is the fallback for a reply that writes the options instead. `ui.chat.options` turns it off
 * (`text`). [proposta]
 */

/** One option of the list at the end of a reply. */
export interface ReplyOption {
  /** The number the reply gave it (1, 2, 3...). */
  readonly number: number;
  /** What it is, without the markup of emphasis. */
  readonly label: string;
  /** What follows the label in the line (after a dash, or after the bold part); may be empty. */
  readonly description: string;
}

/** The list of the last reply of the Director, and the entry it belongs to. */
export interface ReplyOptions {
  readonly entryId: string;
  readonly options: readonly ReplyOption[];
}

/** The fewest and the most options a list has to be a choice (one to nine: a digit picks it). */
export const REPLY_OPTIONS_MIN = 2;
export const REPLY_OPTIONS_MAX = 9;
/** The longest line after the list that still lets it be the end of the reply (a question). */
const TRAILING_QUESTION_MAX = 200;

const ITEM = /^ {0,3}(\d{1,2})[.)]\s+(\S.*)$/u;
const CONTINUATION = /^\s{2,}\S/u;
const BOLD_START = /^(\*\*|__)(.+?)\1\s*(.*)$/u;
const DASH = /\s+[—–]\s+/u;
const LEADING_SEPARATOR = /^[\s:—–-]+/u;

function plain(text: string): string {
  return text
    .replace(/(\*\*|__)(.+?)\1/gu, '$2')
    .replace(/`([^`]+)`/gu, '$1')
    .trim();
}

function optionOf(number: number, line: string): ReplyOption {
  const bold = BOLD_START.exec(line);
  if (bold !== null) {
    return {
      number,
      label: plain(bold[2] ?? ''),
      description: plain((bold[3] ?? '').replace(LEADING_SEPARATOR, '')),
    };
  }
  const dash = DASH.exec(line);
  if (dash !== null) {
    return {
      number,
      label: plain(line.slice(0, dash.index)),
      description: plain(line.slice(dash.index + dash[0].length)),
    };
  }
  return { number, label: plain(line), description: '' };
}

/**
 * The numbered list a text ends with, or `undefined` when it ends with none. The list is the last
 * block of items numbered 1, 2, 3... in order (two to nine of them); a line indented under an item
 * goes on with it, blank lines may sit between items, and the text may end with one short question
 * after the list. A list in the middle of the text, or followed by more text, is not a choice.
 */
export function numberedListAtEnd(text: string): readonly ReplyOption[] | undefined {
  const lines = text.split(/\r?\n/u);
  let items: { number: number; line: string }[] = [];
  let after: string[] = [];
  for (const line of lines) {
    const item = ITEM.exec(line);
    if (item !== null) {
      if (after.length > 0) {
        items = [];
        after = [];
      }
      items.push({ number: Number(item[1]), line: item[2] ?? '' });
      continue;
    }
    if (line.trim() === '') continue;
    const last = items.at(-1);
    if (last !== undefined && after.length === 0 && CONTINUATION.test(line)) {
      last.line = `${last.line} ${line.trim()}`;
      continue;
    }
    if (items.length > 0) after.push(line.trim());
  }
  if (items.length < REPLY_OPTIONS_MIN || items.length > REPLY_OPTIONS_MAX) return undefined;
  if (!items.every((item, index) => item.number === index + 1)) return undefined;
  if (after.length > 1) return undefined;
  const question = after[0];
  if (
    question !== undefined &&
    (!question.endsWith('?') || question.length > TRAILING_QUESTION_MAX)
  ) {
    return undefined;
  }
  return items.map((item) => optionOf(item.number, item.line));
}

/**
 * The options of the last reply of the Director, while they are still a choice: the reply is
 * whole, the Producer has sent nothing after it, the Director is not in another turn and no
 * decision card is pending (a card is the Director's own question, and it comes first).
 */
export function replyOptionsOf(state: ChatState): ReplyOptions | undefined {
  if (state.busy || state.asks.length > 0) return undefined;
  for (let index = state.entries.length - 1; index >= 0; index -= 1) {
    const entry = state.entries[index];
    if (entry === undefined) continue;
    if (entry.who === 'you') return undefined;
    if (entry.who !== 'director' || entry.body.kind !== 'text') continue;
    if (entry.partial === true) return undefined;
    const options = numberedListAtEnd(entry.body.text);
    return options === undefined ? undefined : { entryId: entry.id, options };
  }
  return undefined;
}

/** What the chat sends when the Producer picks an option: its number and its label. */
export function replyOptionText(option: ReplyOption): string {
  return `${String(option.number)}. ${option.label}`;
}

/** The words the list needs from the catalog. */
export interface ReplyOptionsTexts {
  readonly title: string;
  /** The option that opens a line to type another answer; absent: no such option. */
  readonly other?: string | undefined;
}

/**
 * The list as a card of one step, for the card engine of the TUI (the keys, the numbers and the
 * clicks of the decision card). The id of an option is its number and its label is the reply's
 * (the card draws the number); `other` is typed. The summary of the answer is the message to send.
 */
export function replyOptionsModel(list: ReplyOptions, texts: ReplyOptionsTexts): CardModel {
  const options: CardOption[] = list.options.map((option) => ({
    id: String(option.number),
    label: option.label,
    description: option.description,
    text: 'none',
  }));
  if (texts.other !== undefined) {
    options.push({ id: CARD_OTHER_ID, label: texts.other, description: '', text: 'required' });
  }
  const step: CardStep = { prompt: texts.title, lines: [], options, multi: false, freeText: false };
  return {
    decisionId: `reply-options:${list.entryId}`,
    shape: 'menu',
    total: 1,
    stepAt: (index) => (index === 0 ? step : undefined),
    complete: (picks) => {
      const pick = picks[0];
      const id = pick?.optionIds[0];
      if (pick === undefined || id === undefined) return undefined;
      if (id === CARD_OTHER_ID) {
        const typed = pick.text.trim();
        return typed === '' ? undefined : { answer: { option: id, text: typed }, summary: typed };
      }
      const option = list.options.find((item) => String(item.number) === id);
      if (option === undefined) return undefined;
      return { answer: { option: id }, summary: replyOptionText(option) };
    },
  };
}
