// SPDX-License-Identifier: MPL-2.0
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';
import { loadUiCatalogs } from '@otheater/client/node';
import { DesktopApp, type DesktopResources } from '../core/app.js';
import type { LogFn } from '../core/events.js';
import { readDesktopSettingsSync } from '../core/ot-process.js';
import { resolveOt } from '../core/ot-resolver.js';
import { FilePresenceStore } from '../core/presence.js';
import { DEFAULT_DESKTOP_SETTINGS } from '../core/settings.js';
import { FileStateStore } from '../core/state-store.js';
import { loadDesktopTexts } from '../core/texts.js';
import { createElectronShell } from './electron-shell.js';
import { createOtRunner, createOtRunnerSync } from './ot-spawn.js';

/**
 * The entry of the Electron app (Phase 13, P5). It wires the pieces and nothing more: it finds
 * `ot`, reads the settings that only work before the ready event, builds the shell and hands both
 * to the core. No `import.meta` here: the file is bundled by `scripts/package.mjs`.
 */

const log: LogFn = (level, message) => {
  const line = `[otheater-desktop] ${message}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.info(line);
};

/** The folder with `<language>/desktop.json` and `<language>/tui.json`: the packaged app, then the workspace. */
function findLocalesDir(env: NodeJS.ProcessEnv): string {
  const appPath = app.getAppPath();
  const candidates = [
    env.OT_DESKTOP_LOCALES,
    join(appPath, 'locales'),
    join(appPath, '..', '..', 'locales'),
  ];
  for (const candidate of candidates) {
    if (
      candidate !== undefined &&
      candidate !== '' &&
      existsSync(join(candidate, 'en', 'desktop.json'))
    ) {
      return candidate;
    }
  }
  return join(appPath, 'locales');
}

/**
 * The preload of the quick chat window (P6c): beside `main.mjs` in the packaged app, in `dist/electron`
 * when the app runs from the workspace (`scripts/dev.mjs` builds it there). `undefined` when neither
 * exists: the window then opens with no bridge and the page cannot send anything.
 */
function findQuickPreload(): string | undefined {
  return findPreload('quick-preload.cjs');
}

/** The preload of the windows of the About screen (P12): found in the same two places as the one of the quick chat. */
function findAboutPreload(): string | undefined {
  return findPreload('about-preload.cjs');
}

function findPreload(file: string): string | undefined {
  const appPath = app.getAppPath();
  const candidates = [join(appPath, file), join(appPath, 'dist', 'electron', file)];
  return candidates.find((candidate) => existsSync(candidate));
}

async function main(): Promise<void> {
  const env = process.env;
  const resolved = resolveOt({
    env,
    platform: process.platform,
    execPath: process.execPath,
    workspaceRoot: env.OT_DESKTOP_WORKSPACE,
    exists: existsSync,
  });
  if (resolved === undefined)
    log('warn', 'no `ot` found beside the app, in the workspace or in the PATH');
  else log('info', `ot found (${resolved.source})`);

  // The few settings that only work before the ready event (the GPU, the single instance).
  const settings =
    resolved === undefined
      ? DEFAULT_DESKTOP_SETTINGS
      : readDesktopSettingsSync(createOtRunnerSync(resolved, env));

  const shell = createElectronShell({
    version: app.getVersion(),
    iconPath: join(app.getAppPath(), 'assets', 'icon.png'),
    quickPreloadPath: findQuickPreload(),
    aboutPreloadPath: findAboutPreload(),
  });
  const localesDir = findLocalesDir(env);
  const desktop = new DesktopApp({
    shell,
    settings,
    ot: resolved === undefined ? undefined : createOtRunner(resolved, env),
    resources: async (): Promise<DesktopResources> => {
      const [texts, catalogs] = await Promise.all([
        loadDesktopTexts(localesDir),
        loadUiCatalogs(localesDir),
      ]);
      return { texts, catalogs };
    },
    state: new FileStateStore(app.getPath('userData')),
    log,
    argv: process.argv,
    presence: new FilePresenceStore(),
    pid: process.pid,
    exe: process.execPath,
  });
  await desktop.run();
}

main().catch((error: unknown) => {
  log('error', `the app could not start: ${(error as Error).message}`);
  app.exit(1);
});
