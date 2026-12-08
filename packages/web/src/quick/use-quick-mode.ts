// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '@otheater/client';
import { useEffect, useState } from 'react';
import { DEFAULT_QUICK_CHAT_MODE, readQuickChatMode, type QuickChatMode } from './quick-config.js';

export interface QuickMode {
  readonly mode: QuickChatMode;
  /** `false` until the daemon answered (or failed to): a send waits for the real mode. */
  readonly loaded: boolean;
}

/**
 * `app.quick_chat.target` of the daemon, read when the screen opens and again each time the window
 * gets the focus (the app hides the window and shows it again, and the person may have changed the
 * key in between). Without a daemon, or when the read fails, the default (`new_chat`).
 */
export function useQuickMode(client: ApiClient | undefined): QuickMode {
  const [state, setState] = useState<QuickMode>({
    mode: DEFAULT_QUICK_CHAT_MODE,
    loaded: client === undefined,
  });
  useEffect(() => {
    if (client === undefined) {
      setState({ mode: DEFAULT_QUICK_CHAT_MODE, loaded: true });
      return undefined;
    }
    let current = true;
    const read = (): void => {
      readQuickChatMode(client).then(
        (mode) => {
          if (current) setState({ mode, loaded: true });
        },
        () => {
          // The mode that was in force stays (the default at first): the screen works with it.
          if (current) setState((now) => ({ ...now, loaded: true }));
        },
      );
    };
    read();
    window.addEventListener('focus', read);
    return () => {
      current = false;
      window.removeEventListener('focus', read);
    };
  }, [client]);
  return state;
}
