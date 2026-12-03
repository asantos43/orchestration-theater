// SPDX-License-Identifier: MPL-2.0
import {
  DEFAULT_UI_SETTINGS,
  parseUiSettings,
  type ApiClient,
  type DiffView,
} from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';
import { useEffect, useState } from 'react';

/**
 * The view the Changes tab opens with: `ui.tuiLayout.diffView` of the daemon's configuration, read
 * once from `GET /v1/config`. [proposta] The TUI's key is reused (P11 of docs/32 leaves the web's own
 * key as a question to the owner); until the daemon answers, or when it fails, the default holds.
 */
export function useDefaultDiffView(client: ApiClient): DiffView {
  const [view, setView] = useState<DiffView>(DEFAULT_UI_SETTINGS.tuiLayout.diffView);
  useEffect(() => {
    let live = true;
    client.call(API_ROUTES.getConfig).then(
      (answer) => {
        if (live) setView(parseUiSettings(answer.config.ui).tuiLayout.diffView);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [client]);
  return view;
}
