// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { buildCard, type CardTexts } from './card.js';
import {
  directorCommandOf,
  directorFooter,
  directorPickerModel,
  directorViewOf,
} from './director.js';
import { entryTextOf, type EntryTranslate } from './entry-text.js';
import type { ChatEntry } from './model.js';
import { bannerOf, hintOf } from './notices.js';

/** A translation that shows the key and the options, to see which words were asked for. */
const t: EntryTranslate = (key, options) =>
  options === undefined || Object.keys(options).length === 0
    ? key
    : `${key} ${JSON.stringify(options)}`;

describe('hintOf (the notice of a new version)', () => {
  it('says nothing when updates are off or no version was seen', () => {
    expect(hintOf(undefined)).toBeUndefined();
    expect(hintOf({ mode: 'off', effectiveMode: 'off', found: '1.2.0', ready: null })).toBe(
      undefined,
    );
    expect(hintOf({ mode: 'notify', effectiveMode: 'notify', found: null, ready: null })).toBe(
      undefined,
    );
  });

  it('prefers the ready version and offers to apply it only in the mode notify', () => {
    expect(
      hintOf({ mode: 'notify', effectiveMode: 'notify', found: '1.3.0', ready: '1.2.0' }),
    ).toEqual({ version: '1.2.0', ready: true, apply: true });
    expect(hintOf({ mode: 'auto', effectiveMode: 'auto', found: '1.3.0', ready: null })).toEqual({
      version: '1.3.0',
      ready: false,
      apply: false,
    });
  });
});

describe('bannerOf (the notice of the protection missing)', () => {
  it('has no banner with layer 3, with the mode off or without a status', () => {
    expect(bannerOf(undefined, 'on')).toBeUndefined();
    expect(bannerOf({ layer3: true, unenforced: 'warn' } as never, 'on')).toBeUndefined();
    expect(bannerOf({ layer3: false, unenforced: 'warn' } as never, 'off')).toBeUndefined();
  });

  it('says refuse for refuse and reduced for the rest', () => {
    expect(bannerOf({ layer3: false, unenforced: 'refuse' } as never, 'on')?.kind).toBe('refuse');
    expect(bannerOf({ layer3: false, unenforced: 'allow' } as never, 'on')?.kind).toBe('reduced');
  });
});

describe('the Director picker (N242)', () => {
  const view = directorViewOf({
    director: {
      session: 'open',
      inTurn: false,
      pending: true,
      current: { executor: 'claude', model: 'sonnet', effort: 'high' },
      override: { executor: 'claude' },
      executors: [
        { id: 'claude', validity: 'valid', current: true, isDefault: false },
        { id: 'codex', validity: 'invalid', invalidReason: 'no login', quota: 'low' },
      ],
      models: [{ id: 'sonnet' }, { id: 'opus' }],
      efforts: ['low', 'high'],
    },
  });

  it('reads the view and ignores what is not a view', () => {
    expect(directorViewOf({})).toBeUndefined();
    expect(directorViewOf({ director: { session: 'what' } })).toBeUndefined();
    expect(view?.overridden).toBe(true);
    expect(view?.executors.map((item) => item.id)).toEqual(['claude', 'codex']);
    expect(view?.models).toEqual(['sonnet', 'opus']);
  });

  it('draws the footer with the scoped keys', () => {
    if (view === undefined) throw new Error('no view');
    const footer = directorFooter(view, 'Ctrl+D', t);
    expect(footer).toContain('directorFooter.line');
    expect(footer).toContain('directorFooter.source.override');
  });

  it('names the command of each option of the picker', () => {
    expect(directorCommandOf('default')).toBe('/director default');
    expect(directorCommandOf('executor:codex')).toBe('/director codex');
    expect(directorCommandOf('model:opus')).toBe('/model opus');
    expect(directorCommandOf('effort:low')).toBe('/effort low');
    expect(directorCommandOf('model:')).toBeUndefined();
    expect(directorCommandOf('other:x')).toBeUndefined();
    if (view === undefined) throw new Error('no view');
    const card = directorPickerModel(view, t);
    const step = card.stepAt(0, []);
    expect(step?.options.map((option) => option.id)).toEqual([
      'executor:claude',
      'executor:codex',
      'model:sonnet',
      'model:opus',
      'effort:low',
      'effort:high',
      'default',
    ]);
  });
});

describe('the decision card model', () => {
  const texts: CardTexts = {
    title: 'Decision',
    other: 'Other',
    keepPrompt: 'Which ones?',
    option: (id) => `opt:${id}`,
    idea: (id, text) => `${id}: ${text}`,
    leftOut: (id) => id,
    need: (need) => need,
    shell: () => ({
      prompt: 'p',
      lines: [],
      send: 'Send',
      sendDescription: '',
      keep: 'Keep',
      keepDescription: '',
    }),
  };

  it('builds the questions of a producer_question and answers with the labels', () => {
    const card = buildCard(
      {
        decisionId: 'd1',
        kind: 'producer_question',
        playId: null,
        input: { questions: [{ question: 'Which?', options: [{ label: 'A' }, { label: 'B' }] }] },
      },
      texts,
    );
    const step = card.stepAt(0, []);
    expect(step?.options.map((option) => option.label)).toEqual(['A', 'B', 'Other']);
    expect(card.complete([])).toBeUndefined();
    expect(card.complete([{ optionIds: ['1'], text: '' }])).toEqual({
      answer: { answers: ['B'] },
      summary: 'B',
    });
  });

  it('builds the menu of a decision with options and puts the text in the right field', () => {
    const card = buildCard(
      {
        decisionId: 'd2',
        kind: 'menu',
        playId: 'p1',
        input: { options: ['continue', 'redefine_need'], reason: 'why' },
      },
      texts,
    );
    expect(card.stepAt(0, [])?.lines).toEqual(['why']);
    expect(card.complete([{ optionIds: ['redefine_need'], text: ' new ' }])?.answer).toEqual({
      option: 'redefine_need',
      need: 'new',
    });
  });
});

describe('entryTextOf', () => {
  const entry = (body: ChatEntry['body'], extra: Partial<ChatEntry> = {}): ChatEntry => ({
    id: 'e1',
    who: 'director',
    at: new Date(2026, 11, 2, 9, 5).getTime(),
    body,
    ...extra,
  });

  it('gives the time, the text and marks a queued or partial entry', () => {
    expect(entryTextOf(t, entry({ kind: 'text', text: 'hi' }))).toMatchObject({
      at: '09:05',
      text: 'hi',
    });
    expect(
      entryTextOf(t, entry({ kind: 'text', text: 'hi' }, { queued: true, partial: true })).text,
    ).toBe('hi queued …');
  });

  it('draws a ! command as a block with a header and notes', () => {
    const shown = entryTextOf(
      t,
      entry({
        kind: 'shellStarted',
        command: { commandId: 'c1', command: 'ls', place: 'here' },
      } as never),
    );
    expect(shown.terminal?.header).toBe('! ls');
    expect(shown.terminal?.notes[0]?.tone).toBe('dim');
  });
});
