// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '@otheater/client';
import { createContext, useContext } from 'react';
import { createXtermView, type CreateTerminalView } from './xterm-view.js';

/**
 * How the Terminal tab makes its socket and its screen. The page leaves it empty (the `WebSocket` of
 * the browser, xterm.js); a test gives a fake `WebSocket`, fast retries and a fake screen.
 */
export interface TerminalRuntime {
  readonly socket?: Parameters<ApiClient['terminal']>[1] | undefined;
  readonly createView?: CreateTerminalView | undefined;
}

export const TerminalRuntimeContext = createContext<TerminalRuntime>({});

export function useTerminalRuntime(): {
  readonly socket: TerminalRuntime['socket'];
  readonly createView: CreateTerminalView;
} {
  const runtime = useContext(TerminalRuntimeContext);
  return { socket: runtime.socket, createView: runtime.createView ?? createXtermView };
}
