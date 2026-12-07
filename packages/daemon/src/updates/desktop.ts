// SPDX-License-Identifier: MPL-2.0
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import {
  DESKTOP_PRESENCE_FILE,
  DesktopPresenceSchema,
  type DesktopPresence,
} from '@otheater/protocol';
import { isInside } from './apply/archive.js';
import type { InstallLayout } from './apply/layout.js';

/**
 * The daemon's side of the desktop app in an update (Phase 13, P8; docs/33; [proposta]): is the app
 * open, which file opens it again, and the open itself. The convention that both sides share (the
 * folder `desktop/`, the presence file) is in `@otheater/protocol` (`desktop-install.ts`).
 */

/** An app that is open, as the daemon needs to know it. */
export interface LiveDesktop {
  readonly presence: DesktopPresence;
  /** The file to run to open it again, relative to the folder of the app (`desktop/`). */
  readonly reopen: string;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * The app that is open now, or `undefined`. Three things must hold: the presence file is there and is
 * whole, its pid is alive (a file a crash left does not count), and the executable it names is inside
 * the folder of the app of this installation (an app of another installation is not this one's to quit
 * or to open, and a path that leads out of the folder is never run).
 */
export async function readLiveDesktop(
  dataDir: string,
  layout: InstallLayout,
  alive: (pid: number) => boolean = processAlive,
): Promise<LiveDesktop | undefined> {
  let presence: DesktopPresence;
  try {
    const text = await readFile(join(dataDir, DESKTOP_PRESENCE_FILE), 'utf8');
    presence = DesktopPresenceSchema.parse(JSON.parse(text));
  } catch {
    return undefined;
  }
  if (!alive(presence.pid)) return undefined;
  if (!isInside(layout.desktopDir, presence.exe) || presence.exe === layout.desktopDir) {
    return undefined;
  }
  return { presence, reopen: relative(layout.desktopDir, presence.exe) };
}

export type DesktopLaunchResult =
  { readonly ok: true } | { readonly ok: false; readonly detail: string };

/**
 * Opens the app again: a detached process of `file`, with no console and no link to this one. The
 * variable that makes an Electron binary run as plain Node is taken out of the environment, so the app
 * does not open as a script runner when the daemon itself was started that way.
 */
export function launchDesktopApp(
  file: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<DesktopLaunchResult> {
  return new Promise((resolve) => {
    try {
      const clean: NodeJS.ProcessEnv = { ...env };
      delete clean.ELECTRON_RUN_AS_NODE;
      const child = spawn(file, [], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
        cwd: dirname(file),
        env: clean,
      });
      child.once('error', (error) => {
        resolve({ ok: false, detail: (error as NodeJS.ErrnoException).code ?? error.message });
      });
      child.once('spawn', () => {
        child.unref();
        resolve({ ok: true });
      });
    } catch (error) {
      resolve({ ok: false, detail: error instanceof Error ? error.message : String(error) });
    }
  });
}
