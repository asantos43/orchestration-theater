// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LABELS, fill, mergeLabels, type PartialLabels } from './labels.js';

const catalog = (lang: string): unknown =>
  JSON.parse(
    readFileSync(new URL(`../../../locales/${lang}/fileviewers.json`, import.meta.url), 'utf8'),
  );

/** `group.key` of every string of a tree, with the `{{slots}}` of it. */
function slots(tree: unknown, prefix = ''): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (typeof tree === 'string') {
    out[prefix] = [...tree.matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g)].map((m) => m[1] ?? '').sort();
    return out;
  }
  for (const [key, value] of Object.entries(tree as Record<string, unknown>)) {
    Object.assign(out, slots(value, prefix === '' ? key : `${prefix}.${key}`));
  }
  return out;
}

describe('the catalogs', () => {
  it('have the English one equal to the defaults of the package', () => {
    expect(catalog('en')).toEqual(DEFAULT_LABELS);
  });

  it('have the same keys and the same {{slots}} in English and in Portuguese', () => {
    expect(slots(catalog('pt-BR'))).toEqual(slots(catalog('en')));
  });
});

describe('mergeLabels', () => {
  it('is the defaults with nothing given', () => {
    expect(mergeLabels(undefined)).toEqual(DEFAULT_LABELS);
    expect(mergeLabels({})).toEqual(DEFAULT_LABELS);
  });

  it('puts what is given over the defaults, in a group and out of one', () => {
    const merged = mergeLabels({ saveAs: 'Guardar', zoom: { in: 'Mais' } });
    expect(merged.saveAs).toBe('Guardar');
    expect(merged.zoom.in).toBe('Mais');
    expect(merged.zoom.out).toBe(DEFAULT_LABELS.zoom.out);
    expect(merged.pdf).toEqual(DEFAULT_LABELS.pdf);
  });

  it('ignores a value that is not a string', () => {
    const given = {
      saveAs: 3,
      zoom: { in: null, out: {} },
      pdf: 'oops',
    } as unknown as PartialLabels;
    expect(mergeLabels(given)).toEqual(DEFAULT_LABELS);
  });
});

describe('fill', () => {
  it('fills the slots', () => {
    expect(fill('{{width}} × {{height}} px', { width: 3, height: '4' })).toBe('3 × 4 px');
    expect(fill('{{ n }}', { n: 1 })).toBe('1');
  });

  it('leaves a slot with no value as it is', () => {
    expect(fill('of {{total}}', {})).toBe('of {{total}}');
  });
});
