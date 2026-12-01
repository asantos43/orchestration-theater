// SPDX-License-Identifier: MPL-2.0
import type { LayoutStore } from '@otheater/client';
import type { LayoutPreferences } from '@otheater/protocol';
import { createContext, useContext, useSyncExternalStore } from 'react';
import type { SettingsSub } from './defaults.js';
import type { TabRegistry } from './registry.js';

export const LayoutStoreContext = createContext<LayoutStore | undefined>(undefined);

/** The layout store of the app (`interface: 'web'`). */
export function useLayoutStore(): LayoutStore {
  const store = useContext(LayoutStoreContext);
  if (store === undefined) throw new Error('useLayoutStore needs a LayoutStoreContext provider');
  return store;
}

/** The preferences of the person, kept in step with the store. */
export function useLayout(): LayoutPreferences {
  const store = useLayoutStore();
  return useSyncExternalStore(
    store.state.subscribe,
    () => store.state.getState().layout,
    () => store.state.getState().layout,
  );
}

/** What the parts of the shell ask of each other (the mockup's `[data-open]` and `[data-sub]`). */
export interface ShellActions {
  /** Opens a tab (if it is closed), makes it the active one and shows the work panel. */
  openTab(id: string, sub?: SettingsSub): void;
  /** The page of the settings tab that shows. */
  readonly settingsSub: SettingsSub;
  setSettingsSub(sub: SettingsSub): void;
}

export const ShellContext = createContext<ShellActions | undefined>(undefined);

export function useShell(): ShellActions {
  const shell = useContext(ShellContext);
  if (shell === undefined) throw new Error('useShell needs a ShellContext provider');
  return shell;
}

/** The tabs the work panel can open: the point where the panes register (P7 and later add theirs). */
export const TabRegistryContext = createContext<TabRegistry | undefined>(undefined);

export function useTabRegistry(): TabRegistry {
  const registry = useContext(TabRegistryContext);
  if (registry === undefined) throw new Error('useTabRegistry needs a TabRegistryContext provider');
  return registry;
}
