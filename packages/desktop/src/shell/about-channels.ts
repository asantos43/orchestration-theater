// SPDX-License-Identifier: MPL-2.0

/**
 * The channel `ipcRenderer.send` uses between the page of the About screen (through the preload) and
 * the main process (Phase 13, P12; [proposta]). Kept in a file with no import, so the preload, which
 * is bundled on its own, and the shell share the name and nothing else.
 */
export const ABOUT_CHANNELS = {
  close: 'otheater:about:close',
} as const;

export type AboutChannel = (typeof ABOUT_CHANNELS)[keyof typeof ABOUT_CHANNELS];
