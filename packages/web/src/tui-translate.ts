// SPDX-License-Identifier: MPL-2.0
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { TUI_NAMESPACE } from './i18n.js';

/** What the models of the client take to say a text: a key of the TUI catalog and its values. */
export type TuiTranslate = (key: string, options?: Record<string, unknown>) => string;

/**
 * [proposta] The translator of the TUI catalog (`tui` namespace), the one the models of the client
 * (`agenda`, `bundles`, `plugins`, `direct`, `settings`) write their texts for. The keys are passed
 * as variables, so the catalog test of the web (which reads `web` only) does not look for them.
 */
export function useTuiTranslate(): TuiTranslate {
  // `t` changes with the language, so a change of language renders the panels again.
  const { t } = useTranslation();
  return useCallback<TuiTranslate>(
    (key, options) => t(key, { ...options, ns: TUI_NAMESPACE }),
    [t],
  );
}
