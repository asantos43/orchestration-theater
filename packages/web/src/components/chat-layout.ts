// SPDX-License-Identifier: MPL-2.0

/**
 * The arrangement of the chat in the shell (`LAYOUTS` of the mockup): the normal one, the split
 * screen (two scenarios side by side, the work panel hidden) and the chat on the right of the work
 * panel. The value is also the class of `.app`, except for `normal`.
 */
export type ChatLayout = 'normal' | 'split' | 'chat-right';

/** The order the layout button goes through, as the mockup's `layBtn` click does. */
export const CHAT_LAYOUTS: readonly ChatLayout[] = ['normal', 'split', 'chat-right'];

/** The layout a click on the button leads to. */
export function nextChatLayout(layout: ChatLayout): ChatLayout {
  const index = CHAT_LAYOUTS.indexOf(layout);
  return CHAT_LAYOUTS[(index + 1) % CHAT_LAYOUTS.length] ?? 'normal';
}

/** The key of the catalog (`chat.layout.names.<key>`) of a layout. */
export function chatLayoutName(layout: ChatLayout): string {
  return layout === 'chat-right' ? 'chatRight' : layout;
}
