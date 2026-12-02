// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';
import {
  DEFAULT_SETTINGS,
  settingsFromConfig,
  type PartialLabels,
  type PdfConfig,
  type ResolvedConfig,
  type ViewerSettings,
} from '@otheater/file-viewers';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../api-context.js';
import { VIEWERS_NAMESPACE } from '../i18n.js';

/*
 * What the viewers of the Files tab need from the host (P12c of docs/32): the settings
 * (`app.files.*`, read from `GET /v1/config`), the words (the `fileviewers` catalog) and the worker
 * of pdf.js (a file of the bundle, so `script-src 'self'` of the CSP of P4 allows it).
 */

/**
 * [proposta] pdf.js with the worker of the bundle and nothing else: the directory of the cmaps, the
 * standard fonts and the wasm decoders (`PdfConfig.assetsBase`) is not served yet, so a PDF with a
 * CJK or an old font may draw wrong, and the JPEG 2000 decoder needs `'wasm-unsafe-eval'` in the CSP,
 * which is not granted. Both are listed in the report of P12c.
 */
export const PDF_CONFIG: PdfConfig = { workerSrc };

type Json = Readonly<Record<string, unknown>>;

/** `{ app: { files: { wrap: 'on' } } }` as `{ 'app.files.wrap': 'on' }`, down to the leaves (an array is a leaf). */
export function flattenConfig(config: Json, prefix = ''): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      Object.assign(flat, flattenConfig(value as Json, path));
    } else {
      flat[path] = value;
    }
  }
  return flat;
}

/** The settings of the viewers from the body of `GET /v1/config` (its `config`). */
export function viewerSettingsFromConfig(config: Json): ResolvedConfig {
  return settingsFromConfig(flattenConfig(config));
}

const loaded = new WeakMap<ApiClient, Promise<ResolvedConfig>>();

/** Reads the configuration once per client; a failure is not kept, the next mount tries again. */
function readSettings(client: ApiClient): Promise<ResolvedConfig> {
  const known = loaded.get(client);
  if (known !== undefined) return known;
  const read = client.call(API_ROUTES.getConfig, {}).then((answer) => {
    return viewerSettingsFromConfig(answer.config);
  });
  loaded.set(client, read);
  read.catch(() => {
    if (loaded.get(client) === read) loaded.delete(client);
  });
  return read;
}

/**
 * The `app.files.*` settings. In the `sample` data mode, while the daemon has not answered and when
 * it fails, the defaults; a key with an unknown mode is the default too.
 */
export function useViewerSettings(): ViewerSettings {
  const client = useApiClient();
  const [settings, setSettings] = useState<ViewerSettings>(DEFAULT_SETTINGS);
  useEffect(() => {
    if (client === undefined) return undefined;
    let current = true;
    readSettings(client).then(
      (resolved) => {
        if (current) setSettings(resolved.settings);
      },
      () => {
        // The defaults stay: the viewer works with them.
      },
    );
    return () => {
      current = false;
    };
  }, [client]);
  return settings;
}

/** The words of the viewers in the language of the page (`locales/<lang>/fileviewers.json`). */
export function useViewerLabels(): PartialLabels {
  const { i18n } = useTranslation(VIEWERS_NAMESPACE);
  const language = i18n.resolvedLanguage ?? i18n.language;
  return useMemo(() => {
    const bundle = i18n.getResourceBundle(language, VIEWERS_NAMESPACE) as PartialLabels | undefined;
    return bundle ?? {};
  }, [i18n, language]);
}
