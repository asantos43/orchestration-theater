// SPDX-License-Identifier: MPL-2.0

/**
 * The part of the `chrome.*` API the extension uses (Phase 12, P17 part a), declared by hand so no
 * `@types/chrome` is needed. [proposta] It is the narrow surface of the extension, not the whole API:
 * a call outside it does not type-check, which keeps the permissions of `manifest.json` honest. The
 * shape follows the Manifest V3 API (promises, no callbacks) as the Chrome documentation describes
 * it [S: the author's knowledge of developer.chrome.com, not re-read in this step; N: not exercised in
 * a real browser, see docs/32].
 */

interface ChromeEvent<Listener extends (...args: never[]) => unknown> {
  addListener(listener: Listener): void;
  removeListener(listener: Listener): void;
}

interface ChromeTab {
  readonly id?: number;
  readonly windowId?: number;
  readonly groupId?: number;
  readonly url?: string;
  readonly pendingUrl?: string;
  readonly title?: string;
  readonly active?: boolean;
}

interface ChromeDebuggee {
  readonly tabId?: number;
}

interface ChromeApi {
  readonly runtime: {
    /** Set by the browser while a call fails; the promise API rejects with it instead. */
    readonly lastError?: { readonly message?: string };
    getManifest(): { readonly version: string };
    sendMessage(message: unknown): Promise<unknown>;
    readonly onMessage: ChromeEvent<
      (
        message: unknown,
        sender: unknown,
        sendResponse: (response?: unknown) => void,
      ) => boolean | undefined
    >;
    readonly onStartup: ChromeEvent<() => void>;
    readonly onInstalled: ChromeEvent<() => void>;
  };
  readonly storage: {
    readonly local: {
      get(keys: string | readonly string[]): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | readonly string[]): Promise<void>;
    };
  };
  readonly tabs: {
    create(properties: { url?: string; active?: boolean }): Promise<ChromeTab>;
    get(tabId: number): Promise<ChromeTab>;
    query(info: { active?: boolean; currentWindow?: boolean }): Promise<ChromeTab[]>;
    remove(tabId: number): Promise<void>;
    group(options: { tabIds: number | number[]; groupId?: number }): Promise<number>;
    readonly onRemoved: ChromeEvent<(tabId: number) => void>;
    readonly onActivated: ChromeEvent<(info: { tabId: number }) => void>;
  };
  readonly tabGroups: {
    update(
      groupId: number,
      properties: { title?: string; color?: 'blue' | 'grey'; collapsed?: boolean },
    ): Promise<unknown>;
  };
  readonly debugger: {
    attach(target: ChromeDebuggee, requiredVersion: string): Promise<void>;
    detach(target: ChromeDebuggee): Promise<void>;
    sendCommand(target: ChromeDebuggee, method: string, params?: object): Promise<unknown>;
    readonly onEvent: ChromeEvent<
      (source: ChromeDebuggee, method: string, params?: Record<string, unknown>) => void
    >;
    readonly onDetach: ChromeEvent<(source: ChromeDebuggee, reason: string) => void>;
  };
  readonly commands: {
    readonly onCommand: ChromeEvent<(command: string) => void>;
  };
  readonly alarms: {
    create(name: string, info: { periodInMinutes: number }): Promise<void>;
    readonly onAlarm: ChromeEvent<(alarm: { name: string }) => void>;
  };
  readonly action: {
    setBadgeText(details: { text: string }): Promise<void>;
  };
}

declare const chrome: ChromeApi;
