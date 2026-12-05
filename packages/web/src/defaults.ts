// SPDX-License-Identifier: MPL-2.0
import { defaultLayout, type LayoutPreferences } from '@otheater/protocol';

/*
 * The numbers and ids of the shell, taken from docs/framework-ideas/mockup/app.html (its script:
 * `DEF`, `MIN`, `WORK_MIN`, the `TABS` map and the tabs open at the start).
 * [proposta] Every value here is a default that becomes a `web.*` configuration key with modes
 * when the daemon serves the app (P4 owns the keys; the registration is not made here).
 */

/** Width of the chat when nothing was saved (the mockup's `DEF`); it is also `defaultLayout('web')`. */
export const CHAT_DEFAULT_WIDTH = 480;
/** The narrowest the chat can be (`MIN`). */
export const CHAT_MIN_WIDTH = 340;
/** The narrowest the work panel can be (`WORK_MIN`). */
export const WORK_MIN_WIDTH = 320;
/** Width of the drag handle between the chat and the work panel, in pixels. */
export const RESIZER_WIDTH = 6;

/** The ids of the tabs of the work panel, in the order of the menu (the mockup's `TABS`). */
export const TAB_IDS = [
  'overview',
  'trajectories',
  'usage',
  'terminal',
  'browser',
  'agenda',
  'orders',
  'workflows',
  'bundles',
  'direct',
  'changes',
  'files',
  'daemons',
  'shortcuts',
  'settings',
  'plugins',
] as const;
export type TabId = (typeof TAB_IDS)[number];

/** The tabs open at the start and after "restore the default tabs" (the mockup opens three). */
export const DEFAULT_OPEN_TABS: readonly TabId[] = ['overview', 'trajectories', 'usage'];

/** The pages of the settings tab (the mockup's `subnav`). */
export const SETTINGS_SUBS = ['subscriptions', 'executors', 'roles', 'limits'] as const;
export type SettingsSub = (typeof SETTINGS_SUBS)[number];

/** The sections and cards that start collapsed (the "quota signal sources" card of the mockup). */
export const DEFAULT_COLLAPSED_SECTIONS: readonly string[] = ['usage.signal-sources'];

/** The layout the web starts with: `defaultLayout('web')` with the mockup's open tabs and cards. */
export function webDefaultLayout(): LayoutPreferences {
  return {
    ...defaultLayout('web'),
    chatWidth: CHAT_DEFAULT_WIDTH,
    openTabs: [...DEFAULT_OPEN_TABS],
    collapsedSections: [...DEFAULT_COLLAPSED_SECTIONS],
  };
}

export const THEME_MODES = ['system', 'light', 'dark'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];
/** [proposta] Without a saved choice the theme follows the system, as the mockup's CSS does. */
export const DEFAULT_THEME_MODE: ThemeMode = 'system';

export function isTabId(value: string): value is TabId {
  return (TAB_IDS as readonly string[]).includes(value);
}

export function isSettingsSub(value: string): value is SettingsSub {
  return (SETTINGS_SUBS as readonly string[]).includes(value);
}
