// SPDX-License-Identifier: MPL-2.0
import type { ApiClient, DictationSettings } from '@otheater/client';
import {
  API_ROUTES,
  WEB_DICTATION_ON_STOP_MODES,
  WEB_DICTATION_PARTIAL_MODES,
} from '@otheater/protocol';
import { useEffect, useRef } from 'react';
import { flattenConfig } from '../files/viewer-config.js';

/*
 * The two keys of the dictation in the page (P14 of docs/32, [proposta]): `web.dictation.partial`
 * (`show` draws the partial text in the bar, `hide` only says "listening") and `web.dictation.on_stop`
 * (`insert` puts the text in the box, `send` sends it, `discard` drops it), read from `GET /v1/config`.
 */

export const DEFAULT_DICTATION_SETTINGS: DictationSettings = { partial: 'show', onStop: 'insert' };

function pick<Mode extends string>(modes: readonly Mode[], value: unknown, fallback: Mode): Mode {
  return modes.find((mode) => mode === value) ?? fallback;
}

/** The keys from the flat configuration (`{ 'web.dictation.on_stop': 'send' }`); an unknown value is the default. */
export function dictationSettingsFrom(flat: Readonly<Record<string, unknown>>): DictationSettings {
  const defaults = DEFAULT_DICTATION_SETTINGS;
  return {
    partial: pick(WEB_DICTATION_PARTIAL_MODES, flat['web.dictation.partial'], defaults.partial),
    onStop: pick(WEB_DICTATION_ON_STOP_MODES, flat['web.dictation.on_stop'], defaults.onStop),
  };
}

/**
 * The settings of the dictation, as a ref the controller reads when it needs them (a change takes
 * effect on the next dictation, with no new render). The defaults until the daemon answers, and when
 * it fails.
 */
export function useDictationSettings(client: ApiClient | undefined): {
  current: DictationSettings;
} {
  const settings = useRef<DictationSettings>(DEFAULT_DICTATION_SETTINGS);
  useEffect(() => {
    if (client === undefined) {
      settings.current = DEFAULT_DICTATION_SETTINGS;
      return undefined;
    }
    let current = true;
    client.call(API_ROUTES.getConfig, {}).then(
      (answer) => {
        if (current) settings.current = dictationSettingsFrom(flattenConfig(answer.config));
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [client]);
  return settings;
}
