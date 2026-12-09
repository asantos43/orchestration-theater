// SPDX-License-Identifier: MPL-2.0
'use strict';

/*
 * The hook of the e2e of the desktop app (Phase 13, P9): a module that Electron loads in the main
 * process BEFORE the app (`electron -r e2e/main-hook.cjs <app>`; the e2e passes it in `args`). It
 * changes nothing the app does, except in the run with `OT_E2E_NO_TRAY=1` (see the end of this
 * header block): each wrapper calls the real function first and only keeps a note of the call in
 * `globalThis.__otE2e`, for `electronApp.evaluate` to read.
 *
 * Why it exists. Playwright sends keys to a window, never to the operating system, so it cannot
 * press the GLOBAL shortcut of the quick chat (`globalShortcut`, grabbed by the system) and it
 * cannot click the tray icon or the native menu bar, which the system draws. The app registers the
 * shortcut with `globalShortcut.register(accelerator, callback)` and builds the tray menu and the
 * application menu with `Menu.buildFromTemplate`. The hook keeps those very callbacks and menus, so
 * the e2e runs the code the system would have run: the callback of the shortcut, the `click` of an
 * item of the tray menu or of the application menu. What it does not prove is the system side: that
 * the key reaches Electron, and that the tray icon is drawn (the notes in `desktop.ts` say which
 * system does what).
 *
 * Plain CommonJS and no dependency: it is not part of the build of the package and never ships.
 */

const electron = require('electron');

const state = {
  /** `{ accelerator, ok, callback }` of every `globalShortcut.register` call, in order. */
  shortcuts: [],
  /** Every menu `Menu.buildFromTemplate` built (the menus of the app, and the one-item menus that test an accelerator). */
  menus: [],
  /** What went wrong while the hook was installing itself (read by the e2e to explain a failure). */
  errors: [],
};
globalThis.__otE2e = state;

try {
  const { globalShortcut } = electron;
  const register = globalShortcut.register.bind(globalShortcut);
  globalShortcut.register = (accelerator, callback) => {
    const ok = register(accelerator, callback);
    state.shortcuts.push({ accelerator, ok, callback });
    return ok;
  };
} catch (error) {
  state.errors.push(`globalShortcut: ${error instanceof Error ? error.message : String(error)}`);
}

try {
  const { Menu } = electron;
  const build = Menu.buildFromTemplate.bind(Menu);
  Menu.buildFromTemplate = (template) => {
    const menu = build(template);
    state.menus.push(menu);
    return menu;
  };
} catch (error) {
  state.errors.push(`Menu: ${error instanceof Error ? error.message : String(error)}`);
}

/*
 * The system with no tray (P9c). Only when `OT_E2E_NO_TRAY=1` (the e2e sets it for one run, never
 * the user): the three runners of the CI have a tray, so the branch of the app that finds none
 * (`desktop.tray_unavailable`, a close that quits) never ran. The app builds the tray inside a
 * `try` (`ElectronShell.createTray`): `new Tray(icon)`, then `setToolTip` and `setContextMenu`, and
 * a throw anywhere in there is "the system could not make a tray". `Tray` is a getter of the
 * `electron` module that cannot be redefined, so the hook makes the first call after the
 * constructor throw (the constructor itself is the one that throws on a system with no
 * notification area) and destroys the icon that was just made. The code of the app that reacts, the
 * `catch`, the event and the close that quits, is the real one. `state.trayFailures` counts the
 * throws, for the e2e to prove that the hook did engage.
 */
state.trayFailures = 0;
if (process.env.OT_E2E_NO_TRAY === '1') {
  try {
    electron.Tray.prototype.setToolTip = function setToolTip() {
      state.trayFailures += 1;
      if (!this.isDestroyed()) this.destroy();
      throw new Error('e2e: the system has no tray');
    };
  } catch (error) {
    state.errors.push(`Tray: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Every item of a menu and of its submenus, with the path of the labels that leads to it. */
state.flatten = (menu, path = []) => {
  const found = [];
  if (menu === null || menu === undefined) return found;
  for (const item of menu.items) {
    const here = [...path, item.label];
    found.push({ path: here, label: item.label, type: item.type, item });
    if (item.submenu) found.push(...state.flatten(item.submenu, here));
  }
  return found;
};

/**
 * The menu of the tray: the latest menu with at least three items and no submenu among them. The
 * application menu has submenus in every top-level item, and the menus that only test an accelerator
 * have one item.
 */
state.trayMenu = () => {
  for (let index = state.menus.length - 1; index >= 0; index -= 1) {
    const menu = state.menus[index];
    if (menu.items.length >= 3 && menu.items.every((item) => !item.submenu)) return menu;
  }
  return undefined;
};
