// SPDX-License-Identifier: MPL-2.0
import {
  DEFAULT_UI_SETTINGS,
  parseUiSettings,
  type ApiClient,
  type InputSettings,
  type SecurityBannerMode,
  type UiChatSettings,
} from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';
import { useEffect, useState } from 'react';

/** What the chat reads of `ui` of the daemon's configuration (the same keys the TUI reads). */
export interface ChatSettings {
  readonly chat: UiChatSettings;
  readonly input: InputSettings;
  readonly securityBanner: SecurityBannerMode;
}

const DEFAULTS: ChatSettings = {
  chat: DEFAULT_UI_SETTINGS.chat,
  input: DEFAULT_UI_SETTINGS.input,
  securityBanner: DEFAULT_UI_SETTINGS.security.banner,
};

/**
 * `ui.chat`, `ui.input` and `ui.security.banner`, read once from `GET /v1/config`. Until it answers
 * (or when it fails) the defaults of the client hold, so the chat works with an old daemon too.
 */
export function useChatSettings(client: ApiClient | undefined): ChatSettings {
  const [settings, setSettings] = useState<ChatSettings>(DEFAULTS);
  useEffect(() => {
    if (client === undefined) return undefined;
    let live = true;
    client.call(API_ROUTES.getConfig).then(
      (view) => {
        if (!live) return;
        const ui = parseUiSettings(view.config.ui);
        setSettings({ chat: ui.chat, input: ui.input, securityBanner: ui.security.banner });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [client]);
  return settings;
}
