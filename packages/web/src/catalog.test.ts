// SPDX-License-Identifier: MPL-2.0
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { webResources, WEB_NAMESPACE } from './i18n.js';

interface Tree {
  readonly [key: string]: string | Tree;
}

function catalog(language: string): Tree {
  const resource = webResources()[language];
  const tree = resource?.[WEB_NAMESPACE];
  if (tree === undefined) throw new Error(`No web catalog for ${language}`);
  return tree as Tree;
}

/** The dotted path and the text of every leaf. */
function leaves(tree: Tree, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string'
      ? [[`${prefix}${key}`, value] as [string, string]]
      : leaves(value, `${prefix}${key}.`),
  );
}

function variables(text: string): string[] {
  return [...text.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((match) => match[1] ?? '').sort();
}

describe('the web catalog', () => {
  const en = leaves(catalog('en'));
  const pt = leaves(catalog('pt-BR'));

  it('has the same keys in English and in Portuguese', () => {
    expect(en.map(([key]) => key)).toEqual(pt.map(([key]) => key));
    expect(en.length).toBeGreaterThan(200);
  });

  it('has no empty text', () => {
    for (const [key, text] of [...en, ...pt]) expect(text.trim(), key).not.toBe('');
  });

  it('uses the same {{variables}} in both languages', () => {
    const portuguese = new Map(pt);
    for (const [key, text] of en) {
      expect(variables(portuguese.get(key) ?? ''), key).toEqual(variables(text));
    }
  });

  it('has every key the sources ask for with a plain string', () => {
    // A key with plural forms (`x_one`, `x_other`, as i18next reads them) is asked for as `x`.
    const known = new Set(
      en.flatMap(([key]) => [key, key.replace(/_(zero|one|two|few|many|other)$/, '')]),
    );
    const root = join(import.meta.dirname);
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) files.push(path);
      }
    };
    walk(root);
    const missing: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/\bt\('([A-Za-z][\w.-]*)'/g)) {
        const key = match[1] ?? '';
        if (!known.has(key)) missing.push(`${file}: ${key}`);
      }
      for (const match of text.matchAll(/labelKey: '([\w.-]+)'/g)) {
        const key = match[1] ?? '';
        if (!known.has(key)) missing.push(`${file}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
