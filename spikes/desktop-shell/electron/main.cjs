// SPDX-License-Identifier: MPL-2.0
// Spike descartavel (Fase 13, P1): a casca minima em Electron. Faz o mesmo que a casca do Tauri
// (spikes/desktop-shell/tauri): abre a URL do daemon (pelo proxy do driver), registra o atalho global
// Ctrl+Alt+K, aceleradores de menu, bandeja, e fica na bandeja ao fechar a janela. Conta ao driver
// (OT_SPIKE_CTRL) o que acontece e recebe dele os comandos hide, show, close, rect e quit.
'use strict';
const { app, BrowserWindow, Menu, Tray, globalShortcut, nativeImage, nativeTheme } = require('electron');
const path = require('node:path');

const URL_ = process.env.OT_SPIKE_URL;
const CTRL = process.env.OT_SPIKE_CTRL;
const PHASE = process.env.OT_SPIKE_PHASE || 'keys';
const W = Number(process.env.OT_SPIKE_W || 1024);
const H = Number(process.env.OT_SPIKE_H || 700);

// Same pixels as the Playwright baseline: no device scale, no subpixel text, light theme.
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('disable-lcd-text');
if (process.platform === 'linux') app.commandLine.appendSwitch('no-sandbox');
nativeTheme.themeSource = 'light';

let win;
let tray;
let quitting = false;

async function report(event) {
  if (!CTRL) return;
  try {
    await fetch(`${CTRL}/event`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: 'shell', shell: 'electron', t: Date.now(), ...event }),
    });
  } catch {
    // The driver is gone: nothing to tell.
  }
}

function buildMenu() {
  const item = (id, label, accelerator) => ({
    label,
    accelerator,
    click: () => void report({ ev: 'menu', id }),
  });
  return Menu.buildFromTemplate([
    {
      label: 'Spike',
      submenu: [
        item('ctrl+n', 'New', 'Ctrl+N'),
        item('ctrl+w', 'Close tab', 'Ctrl+W'),
        item('ctrl+t', 'Tab', 'Ctrl+T'),
        item('ctrl+tab', 'Next tab', 'Ctrl+Tab'),
        { type: 'separator' },
        { label: 'Quit', click: () => quit() },
      ],
    },
  ]);
}

function quit() {
  quitting = true;
  void report({ ev: 'quit' }).finally(() => app.quit());
}

function rect() {
  const b = win.getContentBounds();
  return { x: b.x, y: b.y, w: b.width, h: b.height, scale: 1 };
}

async function execute(command, arg) {
  if (!win) return;
  if (command === 'hide') {
    win.hide();
    await report({ ev: 'hidden', visible: win.isVisible() });
  } else if (command === 'show') {
    win.show();
    win.focus();
    await report({ ev: 'shown', visible: win.isVisible() });
  } else if (command === 'close') {
    win.close();
  } else if (command === 'rect') {
    await report({ ev: 'rect', ...rect() });
  } else if (command === 'navigate' && arg) {
    await win.loadURL(arg);
  } else if (command === 'quit') {
    quit();
  }
}

async function pollCommands() {
  let last = 0;
  for (;;) {
    if (quitting || !CTRL) return;
    try {
      const reply = await fetch(`${CTRL}/cmd?after=${last}`);
      const text = (await reply.text()).trim();
      if (text !== '') {
        const [n, command, ...rest] = text.split(' ');
        last = Number(n);
        await execute(command, rest.join(' '));
      }
    } catch {
      await new Promise((done) => setTimeout(done, 500));
    }
  }
}

function createWindow() {
  const fidelity = PHASE === 'fidelity';
  win = new BrowserWindow({
    width: W,
    height: H,
    useContentSize: true,
    x: fidelity ? 0 : undefined,
    y: fidelity ? 0 : undefined,
    frame: !fidelity,
    alwaysOnTop: fidelity,
    show: true,
    backgroundColor: '#ffffff',
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  if (fidelity) win.setMenu(null);
  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
    void report({ ev: 'closed-to-tray', visible: win.isVisible() });
  });
  win.webContents.on('did-finish-load', () => void report({ ev: 'ready', ...rect() }));
  win.webContents.on('did-fail-load', (_e, code, description) =>
    void report({ ev: 'load-failed', code, description }),
  );
  void win.loadURL(URL_);
}

function createTray() {
  try {
    const icon = nativeImage.createFromPath(path.join(__dirname, 'icon.png'));
    tray = new Tray(icon);
    tray.setToolTip('OTheater spike');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Show', click: () => win.show() },
        { label: 'Quit', click: () => quit() },
      ]),
    );
    tray.on('click', () => win.show());
    void report({ ev: 'tray', status: 'created' });
  } catch (error) {
    void report({ ev: 'tray', status: 'error', error: String(error) });
  }
}

app.on('window-all-closed', () => {
  // Stays alive in the tray.
});

app.whenReady().then(async () => {
  if (!URL_) {
    console.error('OT_SPIKE_URL is required');
    app.exit(2);
    return;
  }
  if (PHASE === 'keys') Menu.setApplicationMenu(buildMenu());
  createWindow();
  createTray();
  if (PHASE === 'keys') {
    let ok = false;
    try {
      ok = globalShortcut.register('Ctrl+Alt+K', () => {
        void report({ ev: 'global', id: 'ctrl+alt+k', visible: win.isVisible() });
      });
    } catch (error) {
      await report({ ev: 'registered', id: 'ctrl+alt+k', ok: false, error: String(error) });
    }
    await report({ ev: 'registered', id: 'ctrl+alt+k', ok: ok && globalShortcut.isRegistered('Ctrl+Alt+K') });
  }
  await report({
    ev: 'started',
    pid: process.pid,
    version: process.versions.electron,
    chrome: process.versions.chrome,
    platform: process.platform,
    sessionType: process.env.XDG_SESSION_TYPE || '',
  });
  void pollCommands();
});

app.on('will-quit', () => globalShortcut.unregisterAll());
