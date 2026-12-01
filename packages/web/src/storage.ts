// SPDX-License-Identifier: MPL-2.0
import type { LayoutFileStore } from '@otheater/client';
import { webDefaultLayout } from './defaults.js';

/*
 * What the browser keeps for the web app, with no daemon yet (P2). The storage of a browser can be
 * missing or throw (a private window, blocked site data), so every access is in a try/catch and
 * the app works without it.
 */

const PREFIX = 'otheater.web.';

/** The subset of `Storage` the app uses; a test passes its own. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function browserStorage(): KeyValueStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function readStored(
  key: string,
  storage: KeyValueStorage | undefined = browserStorage(),
): string | undefined {
  try {
    return storage?.getItem(PREFIX + key) ?? undefined;
  } catch {
    return undefined;
  }
}

export function writeStored(
  key: string,
  value: string,
  storage: KeyValueStorage | undefined = browserStorage(),
): void {
  try {
    storage?.setItem(PREFIX + key, value);
  } catch {
    // The preference is lost, nothing else: the app keeps working.
  }
}

export function removeStored(
  key: string,
  storage: KeyValueStorage | undefined = browserStorage(),
): void {
  try {
    storage?.removeItem(PREFIX + key);
  } catch {
    // Same as writeStored.
  }
}

/** The key of the layout record in the browser storage. */
export const LAYOUT_KEY = 'layout';
/** Where an unusable layout record is kept, so what the person had is not lost. */
export const LAYOUT_ASIDE_KEY = 'layout.aside';

/**
 * [proposta] The "file" of the layout in `local` mode, for a browser: a key of the storage. While
 * nothing was saved it answers with the mockup's layout (three open tabs, one collapsed card), so
 * the first screen is the mockup's and not the bare `defaultLayout('web')`.
 */
export function createStorageLayoutFile(
  storage: KeyValueStorage | undefined = browserStorage(),
): LayoutFileStore {
  return {
    read() {
      return Promise.resolve(readStored(LAYOUT_KEY, storage) ?? JSON.stringify(webDefaultLayout()));
    },
    write(text) {
      writeStored(LAYOUT_KEY, text, storage);
      return Promise.resolve();
    },
    setAside() {
      const text = readStored(LAYOUT_KEY, storage);
      if (text === undefined) return Promise.resolve(false);
      writeStored(LAYOUT_ASIDE_KEY, text, storage);
      removeStored(LAYOUT_KEY, storage);
      return Promise.resolve(true);
    },
  };
}
