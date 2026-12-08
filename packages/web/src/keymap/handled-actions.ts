// SPDX-License-Identifier: MPL-2.0

/*
 * The actions of the registry (`DEFAULT_UI_REGISTRY`) the web answers (P10 of docs/32). The palette,
 * the help and the shortcuts tab list only these: an action with no handler on the page would be a
 * key that does nothing. What is not here is left out on purpose and listed in the report of P10:
 * `tabs.open.directives` (the web has the Orders tab, `tabs.openOrders`), `tabs.open.workflows` (no
 * tab until P15b) and the actions of the chat, which belong to the chat's own keys.
 */

/** The tab each "go to the tab" action opens (the ids of the registry of tabs of the web). */
export const TAB_OF_ACTION: Readonly<Record<string, string>> = {
  'tabs.open.overview': 'overview',
  'tabs.open.trajectories': 'trajectories',
  'tabs.open.usage': 'usage',
  'tabs.open.direct': 'direct',
  'tabs.open.settings': 'settings',
  'tabs.open.plugins': 'plugins',
  'tabs.open.bundles': 'bundles',
  'tabs.open.agenda': 'agenda',
  'tabs.openOrders': 'orders',
  'tabs.openFiles': 'files',
};

export const HANDLED_ACTIONS: ReadonlySet<string> = new Set([
  ...Object.keys(TAB_OF_ACTION),
  'layout.toggleSidebar',
  'layout.togglePanel',
  'layout.closePanel',
  'layout.focusNext',
  'layout.focusPrev',
  'tabs.add',
  'tabs.close',
  'palette.open',
  'help.show',
  // The screen "Sobre o OTheater" (Phase 13, P12): an overlay of the page. [proposta]
  'help.about',
  'scenarios.next',
  'scenarios.prev',
  'scenarios.go1',
  'scenarios.go2',
  'scenarios.go3',
  'scenarios.go4',
  'scenarios.go5',
  'scenarios.go6',
  'scenarios.go7',
  'scenarios.go8',
  'scenarios.go9',
  'scenarios.new',
  'scenarios.reopen',
  'scenarios.rename',
  'scenarios.archive',
  'scenarios.copyLink',
  'navigation.search',
  'navigation.back',
  'navigation.forward',
  // The dictation of the composer (P14): the keymap raises an event, the composer answers it.
  'chat.dictate',
]);

/** Keys that must not fire while the person types in a box: they are the caret's own (`Alt+Left` moves by word). */
export const SKIPPED_IN_TEXT: ReadonlySet<string> = new Set([
  'navigation.back',
  'navigation.forward',
]);
