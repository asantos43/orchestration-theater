// SPDX-License-Identifier: MPL-2.0
import type { UiTranslate } from '@otheater/client';
import { useMemo } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

/** The `t` of the screen in the shape the derivations of the client ask for. */
export function useUiTranslate(): UiTranslate {
  const { t } = useTranslation();
  return useMemo(
    (): UiTranslate => (key, params) => (params === undefined ? t(key) : t(key, params)),
    [t],
  );
}

/**
 * The same adapter for a `t` that is not a hook result (the models of the client take a
 * {@link UiTranslate}, not the `TFunction` of i18next) [proposta].
 */
export function uiTranslateOf(t: TFunction): UiTranslate {
  return (key, params) => (params === undefined ? t(key) : t(key, params));
}
