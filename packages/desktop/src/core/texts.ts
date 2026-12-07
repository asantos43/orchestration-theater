// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The texts of the app itself (the dialog of the missing daemon, the tray, the errors): the
 * catalog `locales/<language>/desktop.json` (Phase 13, P5). The menu bar has its own, `tui.json`
 * (the registry of the keys), read by the client. [proposta] A catalog of its own, so a text of
 * the app is never mixed with a text of the terminal.
 */

export const DESKTOP_LANGUAGES = ['en', 'pt-BR'] as const;
export type DesktopLanguage = (typeof DESKTOP_LANGUAGES)[number];

export interface DesktopCatalog {
  readonly [key: string]: string | DesktopCatalog;
}
export type DesktopTexts = Readonly<Record<DesktopLanguage, DesktopCatalog>>;

/** Translates a key (`noService.title`) and fills `{{name}}` with the params; the key itself when it is missing. */
export type DesktopTranslate = (
  key: string,
  params?: Readonly<Record<string, string | number>>,
) => string;

function lookup(catalog: DesktopCatalog, key: string): string | undefined {
  let node: string | DesktopCatalog | undefined = catalog;
  for (const part of key.split('.')) {
    if (typeof node !== 'object') return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

export function translatorFor(texts: DesktopTexts, language: DesktopLanguage): DesktopTranslate {
  return (key, params = {}) => {
    const text = lookup(texts[language], key) ?? lookup(texts.en, key) ?? key;
    return text.replace(/\{\{(\w+)\}\}/g, (whole, name: string) => {
      const value = params[name];
      return value === undefined ? whole : String(value);
    });
  };
}

function isCatalog(value: unknown): value is DesktopCatalog {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return Object.values(value).every((leaf) => typeof leaf === 'string' || isCatalog(leaf));
}

/** Reads `<localesDir>/<language>/desktop.json` of every language; a missing or malformed one is an error. */
export async function loadDesktopTexts(localesDir: string): Promise<DesktopTexts> {
  const entries = await Promise.all(
    DESKTOP_LANGUAGES.map(async (language) => {
      const file = join(localesDir, language, 'desktop.json');
      let parsed: unknown;
      try {
        parsed = JSON.parse(await readFile(file, 'utf8')) as unknown;
      } catch (error) {
        throw new Error(`Cannot read the catalog ${file}: ${(error as Error).message}`, {
          cause: error,
        });
      }
      if (!isCatalog(parsed)) throw new Error(`The catalog ${file} is not a tree of texts`);
      return [language, parsed] as const;
    }),
  );
  return Object.fromEntries(entries) as unknown as DesktopTexts;
}
