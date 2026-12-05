// SPDX-License-Identifier: MPL-2.0
import { AgendaPane } from './panes/AgendaPane.js';
import { BundlesPane } from './panes/BundlesPane.js';
import { BrowserPane } from './panes/BrowserPane.js';
import { ChangesPane } from './panes/ChangesPane.js';
import { DaemonsPane } from './panes/DaemonsPane.js';
import { DirectPane } from './panes/DirectPane.js';
import { OrdersPane } from './panes/OrdersPane.js';
import { FilesPane } from './panes/FilesPane.js';
import { OverviewPane } from './panes/OverviewPane.js';
import { PluginsPane } from './panes/PluginsPane.js';
import { SettingsPane } from './panes/SettingsPane.js';
import { ShortcutsPane } from './panes/ShortcutsPane.js';
import { TerminalPane } from './panes/TerminalPane.js';
import { TrajectoriesPane } from './panes/TrajectoriesPane.js';
import { UsagePane } from './panes/UsagePane.js';
import { WorkflowsPane } from './panes/workflows/WorkflowsPane.js';
import { TabRegistry } from './registry.js';

/**
 * The tabs of the mockup, in the order of its menu. In P2 their panes are example bodies; P7 and
 * P9 replace them with the real ones by registering a definition with the same id.
 */
export function createDefaultTabRegistry(): TabRegistry {
  return new TabRegistry([
    { id: 'overview', labelKey: 'tabs.overview', Pane: OverviewPane },
    { id: 'trajectories', labelKey: 'tabs.trajectories', Pane: TrajectoriesPane },
    { id: 'usage', labelKey: 'tabs.usage', Pane: UsagePane },
    { id: 'terminal', labelKey: 'tabs.terminal', Pane: TerminalPane },
    { id: 'browser', labelKey: 'tabs.browser', Pane: BrowserPane },
    { id: 'agenda', labelKey: 'tabs.agenda', Pane: AgendaPane },
    { id: 'orders', labelKey: 'tabs.orders', Pane: OrdersPane },
    { id: 'workflows', labelKey: 'tabs.workflows', Pane: WorkflowsPane },
    { id: 'bundles', labelKey: 'tabs.bundles', Pane: BundlesPane },
    { id: 'direct', labelKey: 'tabs.direct', Pane: DirectPane },
    { id: 'changes', labelKey: 'tabs.changes', Pane: ChangesPane },
    { id: 'files', labelKey: 'tabs.files', Pane: FilesPane },
    { id: 'daemons', labelKey: 'tabs.daemons', Pane: DaemonsPane },
    { id: 'shortcuts', labelKey: 'tabs.shortcuts', Pane: ShortcutsPane },
    { id: 'settings', labelKey: 'tabs.settings', Pane: SettingsPane },
    { id: 'plugins', labelKey: 'tabs.plugins', Pane: PluginsPane },
  ]);
}
