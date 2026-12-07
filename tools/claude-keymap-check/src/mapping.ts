// SPDX-License-Identifier: MPL-2.0

/**
 * Which actions of the app are which entries of the registry of OTheater (the table of
 * architecture 5.13, N39). It is data: the names are the short names of the actions that table
 * already uses, and the ids are those the app gives its actions, as the extractors name them
 * (`source:id`). A `*` at the start of an id stands for any beginning (`registry:*overview_toggle`),
 * because some ids of the app carry a code name that changes between versions.
 *
 * `entry` is the id of the registry of OTheater, or `null` when OTheater has no such action: the
 * action is then listed as without an equivalent, and the sources are only checked against each
 * other (a divergence inside the app, such as the model menu).
 */
export interface ActionRow {
  /** The short name of the action of the app. */
  readonly claude: string;
  readonly ids: readonly string[];
  readonly entry: string | null;
}

export const ACTION_ROWS: readonly ActionRow[] = [
  {
    claude: 'Command palette',
    ids: ['registry:command_palette', 'defaults:command_palette', 'menu:command palette'],
    entry: 'palette.open',
  },
  {
    claude: 'Search',
    ids: ['registry:search_palette', 'defaults:search_palette'],
    entry: 'navigation.search',
  },
  {
    claude: 'Keyboard shortcuts and help',
    ids: [
      'registry:shortcuts_modal',
      'defaults:shortcuts_modal',
      'menu:keyboard shortcuts',
      'menu:help',
    ],
    entry: 'help.show',
  },
  {
    claude: 'Settings',
    ids: ['registry:settings', 'defaults:settings', 'menu:settings'],
    entry: 'tabs.open.settings',
  },
  {
    claude: 'Sidebar',
    ids: ['defaults:toggle_sidebar', 'menu:sidebar'],
    entry: 'layout.toggleSidebar',
  },
  {
    claude: 'Toggle side panel',
    ids: ['registry:*feather_toggle', 'defaults:*feather_toggle'],
    entry: 'layout.togglePanel',
  },
  {
    claude: 'Close pane',
    ids: ['commands:closePane', 'registry:close_side_pane', 'defaults:close_side_pane'],
    entry: 'layout.closePanel',
  },
  { claude: 'Focus next region', ids: ['registry:focus_next_region'], entry: 'layout.focusNext' },
  {
    claude: 'Focus previous region',
    ids: ['registry:focus_previous_region'],
    entry: 'layout.focusPrev',
  },
  {
    claude: 'Files',
    ids: ['registry:toggle_files_pane', 'defaults:toggle_files_pane', 'menu:files'],
    entry: 'tabs.openFiles',
  },
  {
    claude: 'Overview',
    ids: ['registry:*overview_toggle'],
    entry: 'tabs.open.overview',
  },
  {
    claude: 'New session',
    ids: ['registry:new_conversation', 'defaults:new_session', 'menu:new session'],
    entry: 'scenarios.new',
  },
  {
    claude: 'Reopen closed session',
    ids: ['commands:reopenClosed', 'defaults:reopenClosed', 'menu:reopen closed session'],
    entry: 'scenarios.reopen',
  },
  { claude: 'Next session', ids: ['defaults:next_session'], entry: 'scenarios.next' },
  { claude: 'Previous session', ids: ['defaults:previous_session'], entry: 'scenarios.prev' },
  {
    claude: 'Rename session',
    ids: ['registry:rename_code_session'],
    entry: 'scenarios.rename',
  },
  {
    claude: 'Archive session',
    ids: ['registry:archive_code_session_chord'],
    entry: 'scenarios.archive',
  },
  {
    claude: 'Copy link',
    ids: ['registry:copy_code_session_link'],
    entry: 'scenarios.copyLink',
  },
  { claude: 'Back', ids: ['defaults:back'], entry: 'navigation.back' },
  { claude: 'Forward', ids: ['defaults:forward'], entry: 'navigation.forward' },
  { claude: 'Dictation', ids: ['registry:toggle_dictation'], entry: 'chat.dictate' },
  // Actions OTheater has no entry for yet: only the sources are compared with each other.
  {
    claude: 'Model selector',
    ids: ['registry:model_selector', 'commands:openModelMenu'],
    entry: null,
  },
  {
    claude: 'Effort',
    ids: ['registry:extended_thinking', 'commands:openEffortMenu'],
    entry: null,
  },
  {
    claude: 'Changes',
    ids: [
      'registry:toggle_diff_pane',
      'defaults:toggle_diff_pane',
      'commands:toggleDiff',
      'menu:changes',
    ],
    entry: null,
  },
  {
    claude: 'Terminal',
    ids: [
      'registry:toggle_terminal_pane',
      'defaults:toggle_terminal_pane',
      'commands:toggleTerminal',
    ],
    entry: null,
  },
  {
    claude: 'Side chat',
    ids: [
      'registry:toggle_side_chat',
      'defaults:toggle_side_chat',
      'commands:toggleSideChat',
      'menu:side chat',
    ],
    entry: null,
  },
  {
    claude: 'Jump to previous prompt',
    ids: ['registry:jump_prev_prompt', 'commands:jumpPrevPrompt'],
    entry: null,
  },
  {
    claude: 'Jump to next prompt',
    ids: ['registry:jump_next_prompt', 'commands:jumpNextPrompt'],
    entry: null,
  },
  { claude: 'Switch organization', ids: ['registry:switch_organization'], entry: null },
];

/** Whether `key` (`source:id`) is one of `ids`. */
export function matchesId(ids: readonly string[], key: string): boolean {
  return ids.some((id) => {
    const star = id.indexOf('*');
    if (star < 0) return id === key;
    const head = id.slice(0, star);
    const tail = id.slice(star + 1);
    return key.length >= head.length + tail.length && key.startsWith(head) && key.endsWith(tail);
  });
}
