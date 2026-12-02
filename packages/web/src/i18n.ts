// SPDX-License-Identifier: MPL-2.0
import i18next, { type i18n as I18nInstance, type Resource } from 'i18next';

/** The languages of the catalogs (`locales/<lang>/web.json`), the same as the TUI's. */
export const LOCALES = ['en', 'pt-BR'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

/** The namespace of the web catalog (`locales/<lang>/web.json`). */
export const WEB_NAMESPACE = 'web';
/** The words of the file viewers (`locales/<lang>/fileviewers.json`), given to `@otheater/file-viewers` as labels. */
export const VIEWERS_NAMESPACE = 'fileviewers';

/**
 * [proposta] The namespace of the TUI catalog (`locales/<lang>/tui.json`). The models of the client
 * (agenda, bundles, plugins, settings...) ask their texts by the keys of that catalog; the web loads
 * it beside its own so a panel draws the same texts as the TUI, with no copy and no key collision.
 */
export const TUI_NAMESPACE = 'tui';

/** `pt`, `pt-BR`, `pt_PT`... become `pt-BR`; anything else is `en` (architecture 5.22). */
export function localeFromTag(tag: string | undefined): Locale {
  if (tag === undefined) return DEFAULT_LOCALE;
  return /^pt([-_.@]|$)/i.test(tag.trim()) ? 'pt-BR' : DEFAULT_LOCALE;
}

/** The language the browser reports, the first of `navigator.languages` that is one of ours. */
export function detectBrowserLocale(
  languages: readonly string[] = typeof navigator === 'undefined' ? [] : navigator.languages,
): Locale {
  for (const tag of languages) {
    if (/^pt([-_.@]|$)/i.test(tag.trim())) return 'pt-BR';
    if (/^en([-_.@]|$)/i.test(tag.trim())) return 'en';
  }
  return DEFAULT_LOCALE;
}

type Catalog = Record<string, unknown>;

/**
 * The catalogs are the repository's `locales/` folder, outside this package, so Vite reads them
 * (`import.meta.glob`, eager) and they are part of the bundle: the app needs no request for them.
 */
const files = import.meta.glob<Catalog>('../../../locales/*/web.json', {
  eager: true,
  import: 'default',
});

const tuiFiles = import.meta.glob<Catalog>('../../../locales/*/tui.json', {
  eager: true,
  import: 'default',
});

const viewerFiles = import.meta.glob<Catalog>('../../../locales/*/fileviewers.json', {
  eager: true,
  import: 'default',
});

export function webResources(): Resource {
  const resources: Resource = {};
  for (const [path, catalog] of Object.entries(files)) {
    const language = /\/locales\/([^/]+)\/web\.json$/.exec(path)?.[1];
    if (language === undefined) continue;
    resources[language] = { [WEB_NAMESPACE]: catalog };
  }
  for (const [path, catalog] of Object.entries(tuiFiles)) {
    const language = /\/locales\/([^/]+)\/tui\.json$/.exec(path)?.[1];
    if (language === undefined) continue;
    resources[language] = { ...resources[language], [TUI_NAMESPACE]: catalog };
  }
  for (const [path, catalog] of Object.entries(viewerFiles)) {
    const language = /\/locales\/([^/]+)\/fileviewers\.json$/.exec(path)?.[1];
    if (language === undefined) continue;
    resources[language] = { ...resources[language], [VIEWERS_NAMESPACE]: catalog };
  }
  return resources;
}

/** An i18next instance of the web, one per app (a test makes its own). */
export async function createWebI18n(locale: Locale = DEFAULT_LOCALE): Promise<I18nInstance> {
  const instance = i18next.createInstance();
  await instance.init({
    lng: locale,
    fallbackLng: DEFAULT_LOCALE,
    supportedLngs: [...LOCALES],
    ns: [WEB_NAMESPACE, TUI_NAMESPACE, VIEWERS_NAMESPACE],
    defaultNS: WEB_NAMESPACE,
    resources: webResources(),
    interpolation: { escapeValue: false },
    react: { useSuspense: false },
    returnNull: false,
    initAsync: false,
  });
  return instance;
}
