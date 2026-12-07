// SPDX-License-Identifier: MPL-2.0
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DESKTOP_PRESENCE_FILE,
  DesktopPresenceSchema,
  type DesktopPresence,
} from '@otheater/protocol';

/**
 * The presence file of the app (Phase 13, P8b; docs/33): while the window shows the web page of the
 * daemon, the app leaves `desktop-presence.json` in the data folder of the daemon. An update of the
 * daemon (P8) reads it to know that the app is open, which executable opens it again, and to wait
 * for the app to be gone. The content and the name are in `@otheater/protocol` (`desktop-install.ts`).
 *
 * The app does not find the data folder by itself: `ot web --json` says where it is (`dataDir`), so
 * the logic of the paths stays in one place (the daemon).
 *
 * The file goes behind a port ({@link PresenceStore}), so the core and its tests touch no disk.
 */
export interface PresenceStore {
  /** Writes the file whole or not at all (a temporary file, then a rename). */
  write(dataDir: string, presence: DesktopPresence): Promise<void>;
  /** Removes the file, only when the `pid` in it is `pid` (the file of another app, or a newer one, stays). Never throws for a missing file. */
  remove(dataDir: string, pid: number): Promise<void>;
}

/** The presence of this process, as the daemon wants it. `startedAt` is epoch milliseconds. */
export function presenceOf(info: {
  readonly pid: number;
  readonly version: string;
  readonly exe: string;
  readonly startedAt: number;
}): DesktopPresence {
  return {
    v: 1,
    pid: info.pid,
    version: info.version.slice(0, 64),
    exe: info.exe,
    startedAt: Math.max(0, Math.round(info.startedAt)),
  };
}

/** The real store: `<dataDir>/desktop-presence.json`. */
export class FilePresenceStore implements PresenceStore {
  async write(dataDir: string, presence: DesktopPresence): Promise<void> {
    const file = join(dataDir, DESKTOP_PRESENCE_FILE);
    // The pid in the name: two apps (`app.desktop.instance: multi`) never write the same temporary file.
    const temporary = `${file}.${String(presence.pid)}.tmp`;
    await mkdir(dataDir, { recursive: true });
    try {
      await writeFile(temporary, `${JSON.stringify(presence)}\n`, 'utf8');
      await rename(temporary, file);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async remove(dataDir: string, pid: number): Promise<void> {
    const file = join(dataDir, DESKTOP_PRESENCE_FILE);
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    let owner: unknown;
    try {
      owner = JSON.parse(text);
    } catch {
      // A file nobody can read is not the daemon's to trust either; it is not ours to delete.
      return;
    }
    const parsed = DesktopPresenceSchema.safeParse(owner);
    if (!parsed.success || parsed.data.pid !== pid) return;
    await rm(file, { force: true });
  }
}
