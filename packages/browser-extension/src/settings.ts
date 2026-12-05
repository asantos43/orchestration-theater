// SPDX-License-Identifier: MPL-2.0

/**
 * What the extension keeps in `chrome.storage.local` (Phase 12, P17 part a). [proposta] The storage
 * of an extension is private to it (no page reads it) and never leaves the browser profile: it holds
 * the address of the daemon, the device token that pairing gave, whether the Producer stopped the
 * agent, and the tabs of the scenarios (so a service worker that the browser put to sleep and woke
 * again finds its tabs). It is `local`, not `sync`: the token must not travel to the Producer's other
 * devices.
 */
export interface Credentials {
  /** `http://127.0.0.1:7777`. */
  readonly address: string;
  readonly deviceId: string;
  readonly token: string;
  /**
   * P21b (N439): the daemon's id and the key of its challenge, from the pairing. Without them (an
   * extension paired before P21b) the link skips the challenge, and a daemon that asks for it
   * (`browser.extension.verify_daemon: challenge`) refuses the ticket until it is paired again.
   */
  readonly daemonId?: string;
  readonly key?: string;
}

export interface SavedTab {
  readonly tabId: number;
  readonly owned: boolean;
  readonly guard: boolean;
}

const KEYS = {
  credentials: 'otheater.credentials',
  stopped: 'otheater.stopped',
  tabs: 'otheater.tabs',
  shared: 'otheater.shared',
} as const;

function isCredentials(value: unknown): value is Credentials {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.address === 'string' &&
    typeof v.deviceId === 'string' &&
    typeof v.token === 'string' &&
    (v.daemonId === undefined || typeof v.daemonId === 'string') &&
    (v.key === undefined || typeof v.key === 'string')
  );
}

function isSavedTab(value: unknown): value is SavedTab {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.tabId === 'number' && typeof v.owned === 'boolean' && typeof v.guard === 'boolean'
  );
}

export class Settings {
  readonly #storage: ChromeApi['storage']['local'];

  constructor(storage: ChromeApi['storage']['local']) {
    this.#storage = storage;
  }

  async credentials(): Promise<Credentials | undefined> {
    const value = (await this.#storage.get(KEYS.credentials))[KEYS.credentials];
    return isCredentials(value) ? value : undefined;
  }

  async saveCredentials(credentials: Credentials): Promise<void> {
    await this.#storage.set({ [KEYS.credentials]: credentials });
  }

  async clearCredentials(): Promise<void> {
    await this.#storage.remove(KEYS.credentials);
  }

  async stopped(): Promise<boolean> {
    return (await this.#storage.get(KEYS.stopped))[KEYS.stopped] === true;
  }

  async saveStopped(stopped: boolean): Promise<void> {
    await this.#storage.set({ [KEYS.stopped]: stopped });
  }

  async tabs(): Promise<Record<string, SavedTab>> {
    const value = (await this.#storage.get(KEYS.tabs))[KEYS.tabs];
    const out: Record<string, SavedTab> = {};
    if (typeof value !== 'object' || value === null) return out;
    for (const [scenarioId, tab] of Object.entries(value)) {
      if (isSavedTab(tab)) out[scenarioId] = tab;
    }
    return out;
  }

  async saveTabs(tabs: Readonly<Record<string, SavedTab>>): Promise<void> {
    await this.#storage.set({ [KEYS.tabs]: tabs });
  }

  /** The tabs the Producer shared with the agent (`browser.tabs: any`). */
  async shared(): Promise<number[]> {
    const value = (await this.#storage.get(KEYS.shared))[KEYS.shared];
    return Array.isArray(value) ? value.filter((id): id is number => typeof id === 'number') : [];
  }

  async saveShared(ids: readonly number[]): Promise<void> {
    await this.#storage.set({ [KEYS.shared]: [...ids] });
  }
}
