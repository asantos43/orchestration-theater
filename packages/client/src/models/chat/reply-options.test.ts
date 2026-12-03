// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { CARD_OTHER_ID } from './card.js';
import { createChatState, reduceChat, type ChatState } from './model.js';
import {
  numberedListAtEnd,
  replyOptionsModel,
  replyOptionsOf,
  replyOptionText,
} from './reply-options.js';

const LIST = 'Posso seguir de três jeitos:\n\n1. Abrir a peça\n2. Consultar um Ator\n3. Parar aqui';

function reply(state: ChatState, text: string, replyId: number, final = true): ChatState {
  return reduceChat(state, {
    type: 'frame',
    at: 1,
    frame: { type: 'director_reply', eventId: replyId * 10, replyId, text, final },
  });
}

describe('numberedListAtEnd (#570, N421)', () => {
  it('reads the list a reply ends with', () => {
    expect(numberedListAtEnd(LIST)).toEqual([
      { number: 1, label: 'Abrir a peça', description: '' },
      { number: 2, label: 'Consultar um Ator', description: '' },
      { number: 3, label: 'Parar aqui', description: '' },
    ]);
  });

  it('splits the bold label, or the label before a dash, from its description', () => {
    const text =
      '1. **Abrir a peça** — começa agora\n2) Consultar — pergunta a um Ator\n3. `Parar`';
    expect(numberedListAtEnd(text)).toEqual([
      { number: 1, label: 'Abrir a peça', description: 'começa agora' },
      { number: 2, label: 'Consultar', description: 'pergunta a um Ator' },
      { number: 3, label: 'Parar', description: '' },
    ]);
  });

  it('joins an indented line to its item and allows blank lines and one closing question', () => {
    const text = '1. Abrir\n   a peça\n\n2. Parar\n\nQual prefere?';
    expect(numberedListAtEnd(text)?.map((option) => option.label)).toEqual([
      'Abrir a peça',
      'Parar',
    ]);
  });

  it('is not a choice in the middle of the text, out of order, alone or too long', () => {
    expect(numberedListAtEnd('1. Um\n2. Dois\n\nE depois disso eu sigo.')).toBeUndefined();
    expect(numberedListAtEnd('1. Um\n3. Três')).toBeUndefined();
    expect(numberedListAtEnd('2. Dois\n3. Três')).toBeUndefined();
    expect(numberedListAtEnd('1. Só um')).toBeUndefined();
    const ten = Array.from({ length: 10 }, (_, at) => `${String(at + 1)}. Item`).join('\n');
    expect(numberedListAtEnd(ten)).toBeUndefined();
    expect(numberedListAtEnd('Sem lista.')).toBeUndefined();
  });

  it('takes the last list when the text has two', () => {
    const text = '1. Velho\n2. Velho\n\nAgora:\n\n1. Novo\n2. Outro novo';
    expect(numberedListAtEnd(text)?.map((option) => option.label)).toEqual(['Novo', 'Outro novo']);
  });
});

describe('replyOptionsOf (#570, N421)', () => {
  it('offers the list of the last reply until the Producer writes again', () => {
    const state = reply(createChatState(), LIST, 1);
    const options = replyOptionsOf(state);
    expect(options?.options).toHaveLength(3);
    expect(options?.entryId).toBe(state.entries.at(-1)?.id);
    const sent = reduceChat(state, {
      type: 'sent',
      text: '2. Consultar um Ator',
      at: 2,
      queued: false,
    });
    expect(replyOptionsOf(sent)).toBeUndefined();
  });

  it('only the last reply counts', () => {
    const state = reply(reply(createChatState(), LIST, 1), 'Feito.', 2);
    expect(replyOptionsOf(state)).toBeUndefined();
  });

  it('waits for the whole reply, and steps aside for a turn or a decision card', () => {
    expect(replyOptionsOf(reply(createChatState(), LIST, 1, false))).toBeUndefined();
    const done = reply(createChatState(), LIST, 1);
    const busy = reduceChat(done, {
      type: 'frame',
      at: 2,
      frame: { type: 'busy', eventId: 30, busy: true },
    });
    expect(replyOptionsOf(busy)).toBeUndefined();
    const asked = reduceChat(done, {
      type: 'frame',
      at: 2,
      frame: {
        type: 'ask',
        eventId: 30,
        decisionId: 'd1',
        kind: 'producer_question',
        playId: null,
        input: {},
      },
    });
    expect(replyOptionsOf(asked)).toBeUndefined();
  });
});

describe('replyOptionsModel (#570, N421)', () => {
  const list = { entryId: 'e1', options: numberedListAtEnd(LIST) ?? [] };

  it('is a card of one step whose answer is the message to send', () => {
    const model = replyOptionsModel(list, { title: 'Escolha', other: 'Outra resposta' });
    const step = model.stepAt(0, []);
    expect(step?.options.map((option) => option.label)).toEqual([
      'Abrir a peça',
      'Consultar um Ator',
      'Parar aqui',
      'Outra resposta',
    ]);
    expect(model.complete([{ optionIds: ['2'], text: '' }])?.summary).toBe('2. Consultar um Ator');
    expect(model.complete([{ optionIds: [CARD_OTHER_ID], text: ' outra coisa ' }])?.summary).toBe(
      'outra coisa',
    );
    expect(model.complete([{ optionIds: [CARD_OTHER_ID], text: '' }])).toBeUndefined();
  });

  it('has no typed option without its words', () => {
    const model = replyOptionsModel(list, { title: 'Escolha' });
    expect(model.stepAt(0, [])?.options.map((option) => option.id)).toEqual(['1', '2', '3']);
  });

  it('sends the number and the label', () => {
    expect(replyOptionText({ number: 2, label: 'Abrir a peça', description: 'x' })).toBe(
      '2. Abrir a peça',
    );
  });
});
