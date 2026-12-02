// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '@otheater/client';
import {
  createIndicationRegistry,
  type Indication,
  type IndicationRegistry,
} from '@otheater/client';
import { createContext, useContext, useSyncExternalStore } from 'react';

/**
 * How the sockets of the chat are made. The page leaves it empty (the `WebSocket` of the browser, the
 * cookie of the session); a test gives a fake `WebSocket` and fast retries (the same as the TUI's
 * `ChatPanelConfig.socket`).
 */
export interface ChatRuntime {
  readonly socket?: Parameters<ApiClient['chat']>[1] | undefined;
}

export const ChatRuntimeContext = createContext<ChatRuntime>({});

export function useChatRuntime(): ChatRuntime {
  return useContext(ChatRuntimeContext);
}

/**
 * The registry of indications of the page (P1c, P7 of docs/32): the panels of the next steps
 * (`terminal_snippet`, `code_snippet`, `web_element`) call `add` on it and the chat shows them in the
 * tray above the text box. One per page; a test gives its own.
 */
const pageRegistry = createIndicationRegistry();

export const IndicationsContext = createContext<IndicationRegistry>(pageRegistry);

export function useIndicationRegistry(): IndicationRegistry {
  return useContext(IndicationsContext);
}

/** The indications waiting in the tray, live. */
export function useIndications(): readonly Indication[] {
  const registry = useIndicationRegistry();
  return useSyncExternalStore(registry.subscribe, registry.list, registry.list);
}
