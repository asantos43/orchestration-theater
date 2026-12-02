// SPDX-License-Identifier: MPL-2.0
import {
  ChatSession,
  createChatState,
  type ApiClient,
  type ChatSocketLike,
  type ChatState,
} from '@otheater/client';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useChatRuntime } from './chat-context.js';
import type { ChatSettings } from './use-chat-settings.js';

const NO_STATE: ChatState = createChatState();
const NO_SUBSCRIBE = (): (() => void) => () => undefined;

/**
 * The chat session of the scenario on screen (P7 of docs/32): one `ChatSession` per scenario, kept
 * while the page lives, so going to another scenario and coming back resumes the conversation from
 * its cursor (`resumeFrom`) and what happened meanwhile arrives once. The socket is the
 * `ChatSocket` of the client in cookie mode (P2b); a test gives its own `WebSocket` through
 * `ChatRuntimeContext`. With no scenario or no client there is no session and the state is empty.
 */
export function useChatSession(
  client: ApiClient | undefined,
  scenarioId: string | undefined,
  settings: ChatSettings,
): { readonly session: ChatSession | undefined; readonly state: ChatState } {
  const runtime = useChatRuntime();
  const sessions = useRef(new Map<string, ChatSession>());
  const owner = useRef<ApiClient | undefined>(undefined);
  // The options the sessions read when they open a socket; a ref, so a later render reaches them.
  const socketOptions = useRef(runtime.socket);
  socketOptions.current = runtime.socket;
  const history = useRef(settings.chat.history);
  history.current = settings.chat.history;
  const queue = settings.chat.queue;

  const session = useMemo((): ChatSession | undefined => {
    if (client === undefined || scenarioId === undefined) return undefined;
    if (owner.current !== client) {
      for (const old of sessions.current.values()) old.dispose();
      sessions.current.clear();
      owner.current = client;
    }
    const known = sessions.current.get(scenarioId);
    if (known !== undefined) return known;
    const made = new ChatSession({
      open: (resumeFrom): ChatSocketLike =>
        client.chat(scenarioId, {
          ...socketOptions.current,
          ...(resumeFrom === undefined ? { history: history.current } : { resumeFrom }),
        }),
      now: () => Date.now(),
      queue,
    });
    sessions.current.set(scenarioId, made);
    return made;
    // `queue` is set on the session below; it is not a reason to make another one.
  }, [client, scenarioId]);

  useEffect(() => {
    session?.setQueueMode(queue);
  }, [session, queue]);

  useEffect(() => {
    if (session === undefined) return undefined;
    session.connect();
    return () => {
      session.disconnect();
    };
  }, [session]);

  const subscribe = useCallback(
    (listener: () => void) => session?.subscribe(listener) ?? NO_SUBSCRIBE(),
    [session],
  );
  const state = useSyncExternalStore(subscribe, () => session?.state ?? NO_STATE);
  return { session, state };
}
