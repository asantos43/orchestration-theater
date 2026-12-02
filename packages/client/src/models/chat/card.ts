// SPDX-License-Identifier: MPL-2.0
import type { PendingAsk } from './model.js';
import { SHELL_KEEP_LABEL, SHELL_SEND_LABEL, type ShellAsk } from './shell.js';

/**
 * The decision card (P12 of docs/18): a pending decision of the Producer (`ask` frame) as a list to
 * walk with the arrows or a number, to mark with Space on a multiple choice and to answer with
 * Enter. This file is pure and shared by the interfaces: `buildCard` reads the `input` of the ask (the
 * same shapes the CLI chat reads, `chat-command.ts`). The TUI adds the reducer of the keys and the
 * drawing (`tui/src/chat/card.ts`), the web draws the card as a form.
 */

/** What an option asks the Producer to type after choosing it. */
export type OptionText = 'none' | 'required' | 'optional';

export interface CardOption {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly text: OptionText;
}

export interface CardStep {
  readonly prompt: string;
  /** Context lines under the prompt (the reason, the ideas...). */
  readonly lines: readonly string[];
  readonly options: readonly CardOption[];
  readonly multi: boolean;
  /** No list: the answer is typed. */
  readonly freeText: boolean;
}

export interface StepPick {
  readonly optionIds: readonly string[];
  readonly text: string;
}

export interface CardAnswer {
  readonly answer: Record<string, unknown>;
  /** What the conversation shows as the Producer's own line. */
  readonly summary: string;
}

/** The words the card needs from the catalog; the ones that depend on the ask are made by the caller. */
export interface CardTexts {
  readonly title: string;
  readonly other: string;
  readonly keepPrompt: string;
  readonly option: (id: string) => string;
  readonly idea: (id: string, text: string) => string;
  readonly leftOut: (id: string, reason: string, question: string) => string;
  readonly need: (need: string) => string;
  /** The words of the question of `chat.shell_command.context: ask` (P18), for the command it is about. */
  readonly shell: (ask: ShellAsk) => ShellTexts;
}

/** What the card of a `!` command shows in place of the English question of the daemon. */
export interface ShellTexts {
  readonly prompt: string;
  /** Context lines under the prompt (how the command ended). */
  readonly lines: readonly string[];
  readonly send: string;
  readonly sendDescription: string;
  readonly keep: string;
  readonly keepDescription: string;
}

export interface CardModel {
  readonly decisionId: string;
  readonly shape: 'questions' | 'menu' | 'ideas';
  /** How many steps the card has when the choices do not add any (the questions of the ask). */
  readonly total: number;
  /** The step `index` given the picks of the steps before it, or `undefined` past the last. */
  readonly stepAt: (index: number, picks: readonly StepPick[]) => CardStep | undefined;
  /** The answer once the picks are enough; `undefined` while another step is needed. */
  readonly complete: (picks: readonly StepPick[]) => CardAnswer | undefined;
}

/** The id of the option that opens the text box ("other") on a question with a list. */
export const CARD_OTHER_ID = 'other';
const OTHER = CARD_OTHER_ID;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function recordsOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

interface Question {
  readonly question: string;
  readonly options: readonly { label: string; description: string }[];
  readonly multi: boolean;
}

function questionsOf(input: Readonly<Record<string, unknown>>): Question[] {
  return recordsOf(input.questions).flatMap((item) =>
    typeof item.question === 'string'
      ? [
          {
            question: item.question,
            options: recordsOf(item.options).map((option) => ({
              label: textOf(option.label),
              description: textOf(option.description),
            })),
            multi: item.multi_select === true,
          },
        ]
      : [],
  );
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((option): option is string => typeof option === 'string')
    : [];
}

function questionModel(ask: PendingAsk, texts: CardTexts): CardModel {
  const questions = questionsOf(ask.input);
  // A question the daemon sent with no field `questions` still gets a free-text answer.
  const list: Question[] =
    questions.length > 0 ? questions : [{ question: texts.title, options: [], multi: false }];
  const stepOf = (index: number): CardStep | undefined => {
    const question = list[index];
    if (question === undefined) return undefined;
    const options: CardOption[] = question.options.map((option, at) => ({
      id: String(at),
      label: option.label,
      description: option.description,
      text: 'none',
    }));
    if (options.length > 0) {
      options.push({ id: OTHER, label: texts.other, description: '', text: 'required' });
    }
    return {
      prompt: question.question,
      lines: [],
      options,
      multi: question.multi,
      freeText: options.length === 0,
    };
  };
  const answerOf = (pick: StepPick, question: Question): string => {
    const parts = pick.optionIds.map((id) =>
      id === OTHER ? pick.text : (question.options[Number(id)]?.label ?? ''),
    );
    return parts.filter((part) => part !== '').join(', ');
  };
  return {
    decisionId: ask.decisionId,
    shape: 'questions',
    total: list.length,
    stepAt: (index) => stepOf(index),
    complete: (picks) => {
      if (picks.length < list.length) return undefined;
      const answers = list.map((question, at) => {
        const pick = picks[at];
        return pick === undefined ? '' : answerOf(pick, question);
      });
      return { answer: { answers }, summary: answers.join(' / ') };
    },
  };
}

/**
 * The question of `context: ask` (P18): the daemon asks it in English with the two labels `Send` and
 * `Keep`, which are also what it reads back, so the card shows the words of the catalog and answers
 * with the labels.
 */
function shellModel(ask: PendingAsk, shell: ShellAsk, texts: CardTexts): CardModel {
  const words = texts.shell(shell);
  const step: CardStep = {
    prompt: words.prompt,
    lines: words.lines,
    options: [
      { id: '0', label: words.send, description: words.sendDescription, text: 'none' },
      { id: '1', label: words.keep, description: words.keepDescription, text: 'none' },
    ],
    multi: false,
    freeText: false,
  };
  const labels = [SHELL_SEND_LABEL, SHELL_KEEP_LABEL];
  return {
    decisionId: ask.decisionId,
    shape: 'questions',
    total: 1,
    stepAt: (index) => (index === 0 ? step : undefined),
    complete: (picks) => {
      const id = picks[0]?.optionIds[0];
      const label = id === undefined ? undefined : labels[Number(id)];
      if (label === undefined) return undefined;
      return {
        answer: { answers: [label] },
        summary: id === '0' ? words.send : words.keep,
      };
    },
  };
}

function menuModel(ask: PendingAsk, texts: CardTexts): CardModel {
  const options = stringsOf(ask.input.options).map((id): CardOption => ({
    id,
    label: texts.option(id),
    description: '',
    text: id === 'redefine_need' ? 'required' : 'none',
  }));
  const reason = textOf(ask.input.reason);
  const step: CardStep = {
    prompt: texts.title,
    lines: reason === '' ? [] : [reason],
    options,
    multi: false,
    freeText: false,
  };
  return {
    decisionId: ask.decisionId,
    shape: 'menu',
    total: 1,
    stepAt: (index) => (index === 0 ? step : undefined),
    complete: (picks) => {
      const pick = picks[0];
      const id = pick?.optionIds[0];
      if (pick === undefined || id === undefined) return undefined;
      const text = pick.text.trim();
      return {
        answer: {
          option: id,
          ...(text === '' ? {} : id === 'redefine_need' ? { need: text } : { reason: text }),
        },
        summary: text === '' ? texts.option(id) : `${texts.option(id)}: ${text}`,
      };
    },
  };
}

function ideasModel(ask: PendingAsk, texts: CardTexts): CardModel {
  const ideas = recordsOf(ask.input.ideas);
  const lines = [
    textOf(ask.input.rationale),
    ...(textOf(ask.input.need) === '' ? [] : [texts.need(textOf(ask.input.need))]),
    ...ideas.map((item) => texts.idea(textOf(item.id), textOf(item.text))),
    ...recordsOf(ask.input.leftOut).map((item) =>
      texts.leftOut(textOf(item.ideaId), textOf(item.reason), textOf(item.question)),
    ),
  ].filter((line) => line !== '');
  const first: CardStep = {
    prompt: texts.title,
    lines,
    options: [
      { id: 'approve', label: texts.option('approve'), description: '', text: 'none' },
      { id: 'refuse', label: texts.option('refuse'), description: '', text: 'optional' },
      { id: 'edit', label: texts.option('edit'), description: '', text: 'required' },
      ...(ideas.length > 1
        ? [{ id: 'keep', label: texts.option('keep'), description: '', text: 'none' as const }]
        : []),
    ],
    multi: false,
    freeText: false,
  };
  const second: CardStep = {
    prompt: texts.keepPrompt,
    lines: [],
    options: ideas.map((item) => ({
      id: textOf(item.id),
      label: texts.idea(textOf(item.id), textOf(item.text)),
      description: '',
      text: 'none',
    })),
    multi: true,
    freeText: false,
  };
  return {
    decisionId: ask.decisionId,
    shape: 'ideas',
    total: 1,
    stepAt: (index, picks) => {
      if (index === 0) return first;
      return index === 1 && picks[0]?.optionIds[0] === 'keep' ? second : undefined;
    },
    complete: (picks) => {
      const choice = picks[0]?.optionIds[0];
      if (choice === undefined) return undefined;
      const text = (picks[0]?.text ?? '').trim();
      if (choice === 'approve') {
        return { answer: { option: 'approve' }, summary: texts.option('approve') };
      }
      if (choice === 'refuse') {
        return {
          answer: { option: 'refuse', ...(text === '' ? {} : { reason: text }) },
          summary: text === '' ? texts.option('refuse') : `${texts.option('refuse')}: ${text}`,
        };
      }
      if (choice === 'edit') {
        return {
          answer: { option: 'edit', need: text },
          summary: `${texts.option('edit')}: ${text}`,
        };
      }
      const kept = picks[1];
      if (kept === undefined) return undefined;
      return {
        answer: { option: 'edit', ideaIds: [...kept.optionIds] },
        summary: `${texts.option('keep')}: ${kept.optionIds.join(', ')}`,
      };
    },
  };
}

/** The card of one pending decision. */
export function buildCard(ask: PendingAsk, texts: CardTexts): CardModel {
  if (ask.kind === 'producer_question') {
    return ask.shell === undefined ? questionModel(ask, texts) : shellModel(ask, ask.shell, texts);
  }
  if (ask.kind === 'ideas.group') return ideasModel(ask, texts);
  return menuModel(ask, texts);
}
