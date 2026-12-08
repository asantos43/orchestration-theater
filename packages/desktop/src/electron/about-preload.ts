// SPDX-License-Identifier: MPL-2.0
import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopAboutBridge } from '@otheater/protocol';
import { ABOUT_CHANNELS } from '../shell/about-channels.js';

/**
 * The preload of the windows of the About screen (the small window and the splash), and only of
 * them (Phase 13, P12; [proposta]). It puts the bridge in the page as `window.otheaterDesktop.about`:
 * one function, `close`, over `ipcRenderer.send` on a channel of its own. The page gets no
 * `ipcRenderer`, no `require` and no way to name another channel; the main process checks who sent
 * the message. Bundled to CommonJS by `scripts/package.mjs` (and `scripts/dev.mjs`): a sandboxed
 * preload cannot be an ES module.
 */
const about: DesktopAboutBridge = {
  close() {
    ipcRenderer.send(ABOUT_CHANNELS.close);
  },
};

contextBridge.exposeInMainWorld('otheaterDesktop', { about });
