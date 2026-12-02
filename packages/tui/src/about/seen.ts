// SPDX-License-Identifier: MPL-2.0
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { resolveDataDir, writePrivateFileAtomic } from '@otheater/client/node';

/**
 * The "already seen" of the splash of the first run (`ui.about.splash: first_run`, N404). It is state
 * of the TUI and not configuration, so it lives apart from the config, in a small file of the data
 * folder (`<data>/tui/about-seen.json`) [N: the owner has not chosen where it lives]. A store that
 * cannot be read says "not seen"; one that cannot be written loses the mark and the splash shows
 * again on the next start, which is the safe side.
 */
export interface AboutSeenStore {
  /** Whether the splash was already shown. Never rejects. */
  seen(): Promise<boolean>;
  /** Marks it as shown. Never rejects. */
  mark(): Promise<void>;
}

/** Kept only while the TUI runs (the tests, and `ui.input.history.store: memory` has no sibling for this). */
export class MemoryAboutSeenStore implements AboutSeenStore {
  #seen: boolean;

  constructor(seen = false) {
    this.#seen = seen;
  }

  seen(): Promise<boolean> {
    return Promise.resolve(this.#seen);
  }

  mark(): Promise<void> {
    this.#seen = true;
    return Promise.resolve();
  }
}

/** The file of the mark, in the data folder of OTheater (`<data>/tui/about-seen.json`). */
export function aboutSeenFile(dataDir: string): string {
  return join(dataDir, 'tui', 'about-seen.json');
}

export class FileAboutSeenStore implements AboutSeenStore {
  readonly #path: string;

  constructor(path: string) {
    this.#path = path;
  }

  async seen(): Promise<boolean> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.#path, 'utf8'));
      return (parsed as { seen?: unknown } | null)?.seen === true;
    } catch {
      return false;
    }
  }

  async mark(): Promise<void> {
    try {
      await writePrivateFileAtomic(this.#path, `${JSON.stringify({ version: 1, seen: true })}\n`);
    } catch {
      // The mark is lost: the splash shows again next time.
    }
  }
}

/** The store the real TUI uses: the file in the data folder (`--data-dir`, else the default of the system). */
export function defaultAboutSeen(dataDir: string | undefined): AboutSeenStore {
  const folder = resolveDataDir({
    explicit: dataDir,
    env: process.env,
    platform: process.platform,
    homedir: homedir(),
  });
  return new FileAboutSeenStore(aboutSeenFile(folder));
}
