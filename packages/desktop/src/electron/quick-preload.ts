// SPDX-License-Identifier: MPL-2.0
import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopQuickChatBridge } from '@otheater/protocol';
import { QUICK_CHAT_CHANNELS } from '../shell/quick-chat-channels.js';

/**
 * The preload of the window of the quick chat, and only of it (Phase 13, P6c; N459). It puts the
 * bridge in the page as `window.otheaterDesktop.quickChat`, four functions over `ipcRenderer.send`
 * on channels of their own: the page gets no `ipcRenderer`, no `require` and no way to name another
 * channel. What it sends is checked again by the main process, which also checks who sent it.
 * Bundled to CommonJS by `scripts/package.mjs` (and `scripts/dev.mjs`): a sandboxed preload cannot
 * be an ES module.
 */
const quickChat: DesktopQuickChatBridge = {
  sent(info) {
    ipcRenderer.send(QUICK_CHAT_CHANNELS.sent, info);
  },
  close() {
    ipcRenderer.send(QUICK_CHAT_CHANNELS.close);
  },
  draft(hasText) {
    ipcRenderer.send(QUICK_CHAT_CHANNELS.draft, { hasText });
  },
  setHeight(px) {
    ipcRenderer.send(QUICK_CHAT_CHANNELS.height, { px });
  },
};

contextBridge.exposeInMainWorld('otheaterDesktop', { quickChat });
