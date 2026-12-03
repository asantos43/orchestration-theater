// SPDX-License-Identifier: MPL-2.0
import {
  buildCard,
  CARD_OTHER_ID,
  clip,
  wrapText,
  type CardAnswer,
  type CardModel,
  type CardOption,
  type CardStep,
  type CardTexts,
  type OptionText,
  type ShellTexts,
  type StepPick,
} from '@otheater/client';
import { TOKEN } from '../layout/theme.js';

/**
 * The decision card (P12 of docs/18): a pending decision of the Producer (`ask` frame) as a list to
 * walk with the arrows or a number, to mark with Space on a multiple choice and to answer with
 * Enter. The model of the card (`buildCard`, which reads the `input` of the ask) is shared with the
 * web and lives in `@otheater/client`; this file keeps what is the TUI's: `cardKey` is the reducer
 * of one key press and `cardLines` draws it.
 */

export { buildCard };
export type {
  CardAnswer,
  CardModel,
  CardOption,
  CardStep,
  CardTexts,
  OptionText,
  ShellTexts,
  StepPick,
};

const OTHER = CARD_OTHER_ID;

// ---- The state of the card ---------------------------------------------------------------------

export interface CardState {
  readonly step: number;
  readonly cursor: number;
  /** The ids marked on a multiple choice. */
  readonly marked: readonly string[];
  /** The Producer is typing the text of the pending choice. */
  readonly typing: boolean;
  /** The ids chosen while the text is typed. */
  readonly pending: readonly string[];
  readonly text: string;
  readonly picks: readonly StepPick[];
}

export function createCardState(model: CardModel): CardState {
  return enterStep(model, [], 0);
}

function enterStep(model: CardModel, picks: readonly StepPick[], step: number): CardState {
  const free = model.stepAt(step, picks)?.freeText === true;
  return {
    step,
    cursor: 0,
    marked: [],
    typing: free,
    pending: free ? [OTHER] : [],
    text: '',
    picks,
  };
}

/** What a key press of the card is. */
export type CardKey =
  | { readonly kind: 'up' | 'down' | 'space' | 'enter' | 'esc' | 'backspace' }
  | { readonly kind: 'text'; readonly text: string };

/**
 * How the card reads a key press from the keymap (P26 of docs/18, N203): the action of the registry
 * a combination triggers among the contexts `decision` and `textBox`, so `ui.keymap.overrides`
 * reaches the card. `TuiKeymap.match` is one; tests give their own.
 */
export interface CardKeymap {
  /** The action of the context `decision` the combination triggers (`decision.up`, `decision.answer`...). */
  readonly decision: (combo: string) => string | undefined;
  /** The action of the context `textBox` the combination triggers (`input.backspace`). */
  readonly textBox: (combo: string) => string | undefined;
}

const CARD_ACTIONS: Readonly<Record<string, CardKey>> = {
  'decision.up': { kind: 'up' },
  'decision.down': { kind: 'down' },
  'decision.mark': { kind: 'space' },
  'decision.answer': { kind: 'enter' },
  'decision.aside': { kind: 'esc' },
};

/**
 * The key of the card a raw key press is, or `undefined` for what the card ignores. What the person
 * types is text before it is a key (a key bound to a letter does not take the letter away from the
 * typing line); outside the typing line a key bound to a letter acts, and a digit picks an option.
 */
export function cardKeyOf(
  event: { readonly combo: string | undefined; readonly data: string },
  keys: CardKeymap,
  typing: boolean,
): CardKey | undefined {
  // eslint-disable-next-line no-control-regex -- what is not printable is not text
  const printable = event.data !== '' && !/[\x00-\x1f\x7f]/u.test(event.data);
  if (typing && printable) return { kind: 'text', text: event.data };
  if (event.combo !== undefined) {
    const action = keys.decision(event.combo);
    const key = action === undefined ? undefined : CARD_ACTIONS[action];
    if (key !== undefined) return key;
    if (keys.textBox(event.combo) === 'input.backspace') return { kind: 'backspace' };
  }
  return printable ? { kind: 'text', text: event.data } : undefined;
}

export interface CardStepResult {
  readonly state: CardState;
  /** The decision is answered: send this. */
  readonly done?: CardAnswer | undefined;
  /** The Producer set the card aside (Esc), to write in the box. */
  readonly aside?: boolean | undefined;
}

function optionNeedsText(step: CardStep, ids: readonly string[]): OptionText {
  let need: OptionText = 'none';
  for (const id of ids) {
    const option = step.options.find((candidate) => candidate.id === id);
    if (option?.text === 'required') return 'required';
    if (option?.text === 'optional') need = 'optional';
  }
  return need;
}

function commit(
  model: CardModel,
  state: CardState,
  ids: readonly string[],
  text: string,
): CardStepResult {
  const picks = [...state.picks.slice(0, state.step), { optionIds: ids, text }];
  const done = model.complete(picks);
  if (done !== undefined) return { state: { ...state, picks }, done };
  if (model.stepAt(state.step + 1, picks) === undefined) return { state: { ...state, picks } };
  return { state: enterStep(model, picks, state.step + 1) };
}

/** Chooses `ids` on the current step: asks for the text when an option wants one. */
function choose(
  model: CardModel,
  state: CardState,
  step: CardStep,
  ids: readonly string[],
): CardStepResult {
  const need = optionNeedsText(step, ids);
  if (need === 'none') return commit(model, state, ids, '');
  return { state: { ...state, typing: true, pending: ids, text: '' } };
}

function toggle(marked: readonly string[], id: string): string[] {
  return marked.includes(id) ? marked.filter((item) => item !== id) : [...marked, id];
}

/**
 * What a click on an option does (`ui.chat.decisionClick`, [proposta]): `answer` does what the key
 * of the card does on that option (the same as moving the cursor there and pressing `decision.mark`
 * or `decision.answer`: it answers a simple choice and marks or unmarks a multiple one); `select`
 * only moves the cursor with the first click, and the click on the option under the cursor then does
 * what `answer` does.
 */
export type CardClickMode = 'answer' | 'select';

/**
 * A click on the option `index` of the current step (P14 of docs/19, N34): the cursor goes there and,
 * unless the mode is `select` and the cursor was elsewhere, the option is chosen as the key of the
 * card would (`decision.mark`, which is also `decision.answer` on a simple choice). While the
 * Producer types the text of a choice the list has no cursor, as for the keys, and a click is
 * ignored; so is a click on a row that is not an option.
 */
export function cardClick(
  model: CardModel,
  state: CardState,
  index: number,
  mode: CardClickMode,
): CardStepResult {
  const step = model.stepAt(state.step, state.picks);
  if (step === undefined || state.typing) return { state };
  if (!Number.isInteger(index) || index < 0 || index >= step.options.length) return { state };
  if (mode === 'select' && index !== state.cursor) return { state: { ...state, cursor: index } };
  return cardKey(model, { ...state, cursor: index }, { kind: 'space' });
}

/** One key press of the card. */
export function cardKey(model: CardModel, state: CardState, key: CardKey): CardStepResult {
  const step = model.stepAt(state.step, state.picks);
  if (step === undefined) return { state };
  if (state.typing) {
    switch (key.kind) {
      case 'text':
        return { state: { ...state, text: state.text + key.text } };
      case 'space':
        return { state: { ...state, text: `${state.text} ` } };
      case 'backspace':
        return { state: { ...state, text: Array.from(state.text).slice(0, -1).join('') } };
      case 'esc':
        return step.freeText ? { state, aside: true } : { state: { ...state, typing: false } };
      case 'enter': {
        const required = optionNeedsText(step, state.pending) === 'required';
        if (required && state.text.trim() === '') return { state };
        return commit(model, state, state.pending, state.text.trim());
      }
      default:
        return { state };
    }
  }
  const count = step.options.length;
  const at = (index: number): CardOption | undefined => step.options[index];
  const select = (index: number): CardStepResult => {
    const option = at(index);
    if (option === undefined) return { state };
    if (step.multi) {
      return { state: { ...state, cursor: index, marked: toggle(state.marked, option.id) } };
    }
    return choose(model, { ...state, cursor: index }, step, [option.id]);
  };
  switch (key.kind) {
    case 'up':
      return count === 0
        ? { state }
        : { state: { ...state, cursor: (state.cursor - 1 + count) % count } };
    case 'down':
      return count === 0 ? { state } : { state: { ...state, cursor: (state.cursor + 1) % count } };
    case 'space':
      return select(state.cursor);
    case 'enter': {
      if (!step.multi) return select(state.cursor);
      const under = at(state.cursor);
      const ids = state.marked.length > 0 ? state.marked : under === undefined ? [] : [under.id];
      return ids.length === 0 ? { state } : choose(model, state, step, ids);
    }
    case 'esc':
      return { state, aside: true };
    case 'text': {
      const digit = /^[1-9]$/u.test(key.text) ? Number(key.text) - 1 : -1;
      if (digit < 0 || digit >= count) return { state };
      return select(digit);
    }
    default:
      return { state };
  }
}

/**
 * A key press of a list whose last option is typed (the options of a reply, issue #570, N421): a
 * text key that picks no option starts the typing line of the option `other` with that text, so
 * writing goes on while the list has the keyboard [proposta]; any other key is `cardKey`'s.
 */
export function cardKeyOrOther(model: CardModel, state: CardState, key: CardKey): CardStepResult {
  const step = model.stepAt(state.step, state.picks);
  if (step === undefined || state.typing || key.kind !== 'text') return cardKey(model, state, key);
  const digit = /^[1-9]$/u.test(key.text) ? Number(key.text) : 0;
  if (digit >= 1 && digit <= step.options.length) return cardKey(model, state, key);
  const other = step.options.findIndex((option) => option.id === OTHER);
  if (other < 0) return { state };
  return {
    state: { ...state, cursor: other, typing: true, pending: [OTHER], text: key.text },
  };
}

// ---- Drawing ------------------------------------------------------------------------------------

export interface CardLine {
  readonly text: string;
  readonly bold?: boolean;
  readonly dim?: boolean;
  readonly color?: string;
  readonly inverse?: boolean;
  /** The option of the step this line belongs to (its label and its description), for the mouse. */
  readonly option?: number;
}

export interface CardView {
  /** Label of the line the Producer is typing (`> `), already translated. */
  readonly typingPrompt: string;
  /** `n/m` of the steps, when there is more than one; empty otherwise. */
  readonly progress: string;
}

/**
 * The lines of the card within `width` and at most `rows` rows. The list is windowed around the
 * cursor; the prompt and the typing line always stay.
 */
export function cardLines(
  model: CardModel,
  state: CardState,
  width: number,
  rows: number,
  view: CardView,
): CardLine[] {
  const step = model.stepAt(state.step, state.picks);
  if (step === undefined) return [];
  const head: CardLine[] = [];
  const prompt = view.progress === '' ? step.prompt : `${step.prompt} (${view.progress})`;
  for (const line of wrapText(prompt, width)) head.push({ text: line, bold: true });
  for (const context of step.lines) {
    for (const line of wrapText(context, width)) head.push({ text: line, dim: true });
  }
  const tail: CardLine[] = [];
  if (state.typing) {
    const typed = `${view.typingPrompt}${state.text}`;
    const shown = wrapText(`${typed}█`, width);
    for (const line of shown.slice(-2)) tail.push({ text: line, color: TOKEN.info });
  }
  const options: CardLine[][] = step.options.map((option, index) => {
    const here = !state.typing && index === state.cursor;
    const mark = step.multi ? (state.marked.includes(option.id) ? '[x] ' : '[ ] ') : '';
    const lead = `${here ? '›' : ' '} ${String(index + 1)}. ${mark}`;
    const label = clip(`${lead}${option.label}`, width);
    const out: CardLine[] = [{ text: label, option: index, ...(here ? { inverse: true } : {}) }];
    if (option.description !== '' && here) {
      for (const line of wrapText(option.description, Math.max(1, width - 5))) {
        out.push({ text: `     ${line}`, dim: true, option: index });
      }
    }
    return out;
  });
  const room = Math.max(1, rows - head.length - tail.length);
  // Window the options around the cursor, keeping its own lines whole.
  const flat = options.flat();
  if (flat.length <= room) return [...head, ...flat, ...tail].slice(0, Math.max(1, rows));
  let start = 0;
  for (let index = 0; index < state.cursor; index += 1) start += options[index]?.length ?? 0;
  const own = options[state.cursor]?.length ?? 1;
  const top = Math.max(0, Math.min(start + own - room, flat.length - room));
  const window = flat.slice(top, top + room);
  return [...head, ...window, ...tail].slice(0, Math.max(1, rows));
}
