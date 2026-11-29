// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '@otheater/client';
import type {
  ApiInstalledBundle,
  ApiPlugin,
  ApiPluginDetail,
  InstallBundleResult,
} from '@otheater/protocol';
import { randomUUID } from 'node:crypto';
import { apiOf as pluginsApiOf } from '../tabs/plugins/api.js';

/**
 * What the tab Bundles asks of the daemon (P14 of Phase 11c): the six routes of `/v1/bundles` (P5)
 * and the plugin routes that turn what a bundle brings on or off in a project (P6). A thin, typed
 * face over the client, so a test can put a fake in its place and the screen never sees the
 * client. [proposta] Every command carries its own `Idempotency-Key`: a retry of the client does
 * not repeat the effect, and two presses of a key are two commands. Installing without an
 * approved hash is a preview, which writes nothing.
 */
export interface BundlesApi {
  /** Every installed bundle. */
  list(): Promise<readonly ApiInstalledBundle[]>;
  /** Reads and checks the origin; nothing is saved. */
  preview(origin: string): Promise<InstallBundleResult>;
  /** Installs (or updates) what `preview` showed, when its hash is still `approvedHash`. */
  install(origin: string, approvedHash: string): Promise<InstallBundleResult>;
  /** Removes the bundle; the daemon refuses (409) while something of it is on. */
  remove(bundleId: string): Promise<string>;
  /** Puts everything the bundle brought in use (all projects). */
  turnOn(bundleId: string): Promise<ApiInstalledBundle>;
  /** Takes everything the bundle brought out of use (all projects); it stays installed. */
  turnOff(bundleId: string): Promise<ApiInstalledBundle>;
  /** The plugins installed, with their state in each project (a bundle's plugins are among them). */
  plugins(): Promise<readonly ApiPlugin[]>;
  /** The manifest and the text of what a plugin asks for, in the language given. */
  pluginDetail(pluginId: string, language: string | undefined): Promise<ApiPluginDetail>;
  /** Turns one plugin of a bundle on in a project, approving the manifest that was shown. */
  enableInProject(pluginId: string, project: string, manifestHash: string): Promise<void>;
  /** Turns one plugin of a bundle off in a project. */
  disableInProject(pluginId: string, project: string): Promise<void>;
}

function key(): { readonly idempotencyKey: string } {
  return { idempotencyKey: randomUUID() };
}

/** The bundles API over the typed client of the daemon. */
export function apiOf(client: ApiClient): BundlesApi {
  const plugins = pluginsApiOf(client);
  return {
    list: async () => (await client.listBundles()).items,
    preview: (origin) => client.installBundle({ origin }),
    install: (origin, approvedHash) => client.installBundle({ origin, approvedHash }),
    remove: async (bundleId) => (await client.removeBundle(bundleId, key())).removed,
    turnOn: async (bundleId) => (await client.enableBundle(bundleId, key())).bundle,
    turnOff: async (bundleId) => (await client.disableBundle(bundleId, key())).bundle,
    plugins: () => plugins.list(),
    pluginDetail: (pluginId, language) => plugins.detail(pluginId, language),
    enableInProject: async (pluginId, project, manifestHash) => {
      await plugins.enable(pluginId, project, manifestHash);
    },
    disableInProject: async (pluginId, project) => {
      await plugins.disable(pluginId, project);
    },
  };
}
