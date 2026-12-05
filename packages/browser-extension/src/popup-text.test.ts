// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import type { LinkState } from './link.js';
import { languageOf, wordsFor } from './popup-text.js';

const STATES: LinkState[] = [
  'unpaired',
  'connecting',
  'connected',
  'waiting',
  'revoked',
  'unverified',
];

describe('languageOf', () => {
  it('is Brazilian Portuguese for any Portuguese and English otherwise', () => {
    expect(languageOf('pt-BR')).toBe('pt-BR');
    expect(languageOf('pt')).toBe('pt-BR');
    expect(languageOf('PT-pt')).toBe('pt-BR');
    expect(languageOf('en-US')).toBe('en');
    expect(languageOf('es')).toBe('en');
    expect(languageOf('')).toBe('en');
  });
});

describe('wordsFor', () => {
  it('names the stop button "Parar" in Portuguese and "Stop" in English', () => {
    expect(wordsFor('pt-BR').stop).toBe('Parar');
    expect(wordsFor('pt-BR').resume).toBe('Retomar');
    expect(wordsFor('en').stop).toBe('Stop');
    expect(wordsFor('en').resume).toBe('Resume');
  });

  it('has a word for every state of the link and every label, in both languages', () => {
    for (const language of ['en', 'pt-BR'] as const) {
      const words = wordsFor(language);
      for (const state of STATES) expect(words.state[state], `${language} ${state}`).not.toBe('');
      for (const [key, value] of Object.entries(words)) {
        if (typeof value === 'string') expect(value, `${language} ${key}`).not.toBe('');
      }
    }
  });

  it('keeps the two languages apart (nothing is left untranslated)', () => {
    const en = wordsFor('en');
    const pt = wordsFor('pt-BR');
    for (const key of [
      'address',
      'code',
      'pair',
      'stop',
      'resume',
      'unpair',
      'share',
      'indicate',
    ] as const) {
      expect(pt[key], key).not.toBe(en[key]);
    }
  });

  it('tells where to get the pairing code, in both languages', () => {
    expect(wordsFor('en').codeHint).toContain('ot extension pair-code');
    expect(wordsFor('pt-BR').codeHint).toContain('ot extension pair-code');
  });
});
