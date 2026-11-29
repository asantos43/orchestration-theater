// SPDX-License-Identifier: MPL-2.0
import { createContext, useContext, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { editionNameIn, type TuiEdition } from '../edition.js';

/**
 * The edition in use (P12), or `undefined` for the stock OTheater, which is also what a test of a
 * component without a provider gets.
 */
const EditionContext = createContext<TuiEdition | undefined>(undefined);

export function EditionProvider(props: {
  readonly edition: TuiEdition | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return <EditionContext.Provider value={props.edition}>{props.children}</EditionContext.Provider>;
}

export function useEdition(): TuiEdition | undefined {
  return useContext(EditionContext);
}

/** The title of the product: `OTheater`, or the name of the edition in the language of the screen. */
export function useProductTitle(): string {
  const { t, i18n } = useTranslation();
  const edition = useEdition();
  return edition === undefined
    ? t('app.title')
    : t('app.title_edition', { name: editionNameIn(edition, i18n.language) });
}
