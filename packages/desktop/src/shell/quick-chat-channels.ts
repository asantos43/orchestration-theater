// SPDX-License-Identifier: MPL-2.0

/**
 * The channels `ipcRenderer.send` uses between the page of the quick chat (through the preload) and
 * the main process (Phase 13, P6c; [proposta]). Kept in a file with no import, so the preload, which
 * is bundled on its own, and the shell share the names and nothing else.
 */
export const QUICK_CHAT_CHANNELS = {
  sent: 'otheater:quick-chat:sent',
  close: 'otheater:quick-chat:close',
  draft: 'otheater:quick-chat:draft',
  height: 'otheater:quick-chat:height',
} as const;

export type QuickChatChannel = (typeof QUICK_CHAT_CHANNELS)[keyof typeof QUICK_CHAT_CHANNELS];
