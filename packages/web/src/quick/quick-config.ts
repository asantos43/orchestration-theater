// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';

/*
 * `app.quick_chat.target` (Phase 13, P6c, N459): where the quick chat sends a message when the
 * person does not pick. Read as tolerantly as `app.deep_link`: a missing or unknown value is the
 * default, `new_chat`.
 */

export type QuickChatMode = 'new_chat' | 'last_scenario' | 'ask';

export const QUICK_CHAT_MODES: readonly QuickChatMode[] = ['new_chat', 'last_scenario', 'ask'];

export const DEFAULT_QUICK_CHAT_MODE: QuickChatMode = 'new_chat';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The mode in the configuration the daemon gave (`GET /v1/config`), or the default. */
export function quickChatModeFromConfig(config: Readonly<Record<string, unknown>>): QuickChatMode {
  const app = config.app;
  const quick = isRecord(app) ? app.quick_chat : undefined;
  const target = isRecord(quick) ? quick.target : undefined;
  return QUICK_CHAT_MODES.find((mode) => mode === target) ?? DEFAULT_QUICK_CHAT_MODE;
}

/** Reads the mode from the daemon. A failure is the caller's to handle (the default stays). */
export async function readQuickChatMode(client: ApiClient): Promise<QuickChatMode> {
  const answer = await client.call(API_ROUTES.getConfig, {});
  return quickChatModeFromConfig(answer.config);
}
