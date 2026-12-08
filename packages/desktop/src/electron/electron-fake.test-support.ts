// SPDX-License-Identifier: MPL-2.0
import { EventEmitter } from 'node:events';

/**
 * A stand-in for the `electron` module (Phase 13, P5): the names `electron-shell.ts` imports, with
 * just enough behaviour and a `fake` object the tests use to steer it and to read what the shell
 * did. `electron-shell.test.ts` installs it with `vi.mock('electron', ...)`, so no Electron binary
 * is ever loaded.
 */

export interface FakeEvent {
  prevented: boolean;
  preventDefault(): void;
}

export function fakeEvent(
  extra: Record<string, unknown> = {},
): FakeEvent & Record<string, unknown> {
  const event = {
    prevented: false,
    preventDefault() {
      event.prevented = true;
    },
    ...extra,
  };
  return event;
}

export interface InputEvent {
  readonly type: string;
  readonly keyCode: string;
  readonly modifiers: readonly string[];
}

class FakeWebContents extends EventEmitter {
  /** Like Electron's, a number that is the same for the life of the contents and differs between windows. */
  readonly id = ++fake.nextContentsId;
  /** The main frame; its `url` is the address the page loaded. */
  readonly mainFrame: { url: string } = { url: '' };
  zoomFactor = 1;
  windowOpenHandler: ((details: { url: string }) => { action: string }) | undefined;
  inputs: InputEvent[] = [];
  scripts: string[] = [];
  permissionRequest:
    | ((
        contents: unknown,
        permission: string,
        callback: (allowed: boolean) => void,
        details: { requestingUrl: string },
      ) => void)
    | undefined;
  permissionCheck: ((contents: unknown, permission: string, origin: string) => boolean) | undefined;
  readonly session = {
    setPermissionRequestHandler: (handler: FakeWebContents['permissionRequest']): void => {
      this.permissionRequest = handler;
    },
    setPermissionCheckHandler: (handler: FakeWebContents['permissionCheck']): void => {
      this.permissionCheck = handler;
    },
    cookies: {
      get: (filter: { url: string; name: string }): Promise<{ value: string }[]> =>
        Promise.resolve(
          fake.cookies.filter((cookie) => cookie.url === filter.url && cookie.name === filter.name),
        ),
    },
  };
  getZoomFactor(): number {
    return this.zoomFactor;
  }
  setZoomFactor(factor: number): void {
    this.zoomFactor = factor;
  }
  setWindowOpenHandler(handler: FakeWebContents['windowOpenHandler']): void {
    this.windowOpenHandler = handler;
  }
  sendInputEvent(event: InputEvent): void {
    this.inputs.push(event);
  }
  executeJavaScript(code: string): Promise<unknown> {
    this.scripts.push(code);
    return fake.scriptError === undefined
      ? Promise.resolve(undefined)
      : Promise.reject(fake.scriptError);
  }
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export class BrowserWindow extends EventEmitter {
  readonly webContents = new FakeWebContents();
  destroyed = false;
  minimized = false;
  visible = false;
  calls: string[] = [];
  loaded: string[] = [];
  bounds: Bounds;
  /** What `setResizable` was called with, in order. */
  resizable: boolean[] = [];
  constructor(readonly options: Record<string, unknown>) {
    super();
    this.bounds = {
      x: 0,
      y: 0,
      width: Number(options.width ?? 800),
      height: Number(options.height ?? 600),
    };
    fake.windows.push(this);
  }
  loadURL(url: string): Promise<void> {
    if (fake.loadError !== undefined) return Promise.reject(fake.loadError);
    this.loaded.push(url);
    this.webContents.mainFrame.url = url;
    return Promise.resolve();
  }
  getBounds(): Bounds {
    return { ...this.bounds };
  }
  setBounds(bounds: Partial<Bounds>): void {
    this.calls.push('setBounds');
    this.bounds = { ...this.bounds, ...bounds };
  }
  setResizable(value: boolean): void {
    this.resizable.push(value);
  }
  isDestroyed(): boolean {
    return this.destroyed;
  }
  isMinimized(): boolean {
    return this.minimized;
  }
  restore(): void {
    this.calls.push('restore');
    this.minimized = false;
  }
  show(): void {
    this.calls.push('show');
    this.visible = true;
  }
  hide(): void {
    this.calls.push('hide');
    this.visible = false;
  }
  isVisible(): boolean {
    return this.visible;
  }
  focus(): void {
    this.calls.push('focus');
  }
  destroy(): void {
    this.calls.push('destroy');
    this.destroyed = true;
    this.emit('closed');
  }
}

export interface Template {
  readonly label?: string;
  readonly role?: string;
  readonly type?: string;
  readonly accelerator?: string;
  readonly registerAccelerator?: boolean;
  readonly click?: () => void;
  readonly submenu?: readonly Template[];
}

export const Menu = {
  buildFromTemplate(template: readonly Template[]): { template: readonly Template[] } {
    for (const item of template) {
      if (item.accelerator?.includes('BAD') === true) {
        throw new Error(
          `Error processing argument at index 0, conversion failure from ${item.accelerator}`,
        );
      }
    }
    return { template };
  },
  setApplicationMenu(menu: { template: readonly Template[] } | null): void {
    fake.applicationMenu = menu?.template;
  },
};

export class Tray extends EventEmitter {
  destroyed = false;
  tooltip = '';
  menu: readonly Template[] | undefined;
  constructor(readonly image: unknown) {
    super();
    if (fake.trayFails) throw new Error('no tray');
    fake.trays.push(this);
  }
  setToolTip(text: string): void {
    this.tooltip = text;
  }
  setContextMenu(menu: { template: readonly Template[] }): void {
    this.menu = menu.template;
  }
  isDestroyed(): boolean {
    return this.destroyed;
  }
  destroy(): void {
    this.destroyed = true;
  }
}

export const nativeImage = {
  createFromPath: (path: string): { path: string } => ({ path }),
};

export const dialog = {
  showMessageBox(options: Record<string, unknown>): Promise<{ response: number }> {
    fake.dialogs.push(options);
    if (fake.dialogHangs) {
      // A dialog nobody answers: it ends when the signal of the shell aborts it, as Electron does.
      const signal = options.signal as AbortSignal | undefined;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      });
    }
    return Promise.resolve({ response: fake.dialogResponse });
  },
};

export class Notification extends EventEmitter {
  static isSupported(): boolean {
    return fake.notificationsSupported;
  }
  constructor(readonly options: Record<string, unknown>) {
    super();
    if (fake.notificationThrows) throw new Error('no notification service');
  }
  show(): void {
    fake.notifications.push(this.options);
    fake.noticeObjects.push(this);
  }
}

/** The channels of `ipcRenderer.send`: the shell listens with `on`; a test sends with `sendIpc`. */
export type IpcListener = (event: Record<string, unknown>, ...args: unknown[]) => void;

export const ipcMain = {
  on(channel: string, listener: IpcListener): void {
    const set = fake.ipcListeners.get(channel) ?? new Set<IpcListener>();
    set.add(listener);
    fake.ipcListeners.set(channel, set);
  },
  removeListener(channel: string, listener: IpcListener): void {
    fake.ipcListeners.get(channel)?.delete(listener);
  },
};

/** What `electron.screen` answers: the monitors in `fake.displays` and the pointer in `fake.cursor`. */
export const screen = {
  getCursorScreenPoint(): { x: number; y: number } {
    return fake.cursor;
  },
  getDisplayNearestPoint(point: { x: number; y: number }): { workArea: Bounds } {
    const inside = fake.displays.find(
      (display) =>
        point.x >= display.workArea.x &&
        point.x < display.workArea.x + display.workArea.width &&
        point.y >= display.workArea.y &&
        point.y < display.workArea.y + display.workArea.height,
    );
    const display = inside ?? fake.displays[0];
    if (display === undefined) throw new Error('no display');
    return display;
  },
};

/**
 * Sends a message on a channel as the page of `contents` would: the listeners of the shell get an
 * event whose `sender` is `contents` and whose `senderFrame` is its main frame. Pass `from` to
 * answer as another sender or another frame.
 */
export function sendIpc(
  channel: string,
  contents: { id: number; mainFrame: { url: string } },
  payload?: unknown,
  from: { sender?: { id: number }; senderFrame?: unknown } = {},
): void {
  const event = {
    sender: from.sender ?? contents,
    senderFrame: 'senderFrame' in from ? from.senderFrame : contents.mainFrame,
  };
  for (const listener of [...(fake.ipcListeners.get(channel) ?? [])]) {
    if (payload === undefined) listener(event);
    else listener(event, payload);
  }
}

export const globalShortcut = {
  register(combo: string, onPress: () => void): boolean {
    if (fake.shortcutThrows) throw new Error('invalid accelerator');
    if (fake.shortcutAccepts) fake.shortcuts.set(combo, onPress);
    return fake.shortcutAccepts;
  },
  unregisterAll(): void {
    fake.shortcuts.clear();
    fake.unregisteredAll += 1;
  },
};

export const shell = {
  openExternal(url: string): Promise<void> {
    fake.external.push(url);
    return fake.externalFails ? Promise.reject(new Error('no browser')) : Promise.resolve();
  },
};

class FakeApp extends EventEmitter {
  readonly name = 'OTheater';
  isReady(): boolean {
    return fake.ready;
  }
  whenReady(): Promise<void> {
    return Promise.resolve();
  }
  getLocale(): string {
    return fake.locale;
  }
  requestSingleInstanceLock(): boolean {
    fake.lockRequests += 1;
    return fake.lock;
  }
  exit(code: number): void {
    fake.exits.push(code);
  }
  quit(): void {
    fake.quits += 1;
  }
  disableHardwareAcceleration(): void {
    fake.gpuDisabled += 1;
  }
}

export const app = new FakeApp();

/** What the tests steer and read. */
export const fake = {
  ready: true,
  locale: 'pt-BR',
  lock: true,
  lockRequests: 0,
  exits: [] as number[],
  quits: 0,
  gpuDisabled: 0,
  windows: [] as BrowserWindow[],
  trays: [] as Tray[],
  trayFails: false,
  loadError: undefined as Error | undefined,
  cookies: [] as { url: string; name: string; value: string }[],
  applicationMenu: undefined as readonly Template[] | undefined,
  dialogs: [] as Record<string, unknown>[],
  dialogResponse: 0,
  dialogHangs: false,
  shortcuts: new Map<string, () => void>(),
  shortcutAccepts: true,
  shortcutThrows: false,
  unregisteredAll: 0,
  external: [] as string[],
  externalFails: false,
  scriptError: undefined as Error | undefined,
  notificationsSupported: true,
  notificationThrows: false,
  notifications: [] as Record<string, unknown>[],
  /** The notices shown, as objects: a test emits `click` and `close` on them. */
  noticeObjects: [] as Notification[],
  nextContentsId: 0,
  ipcListeners: new Map<string, Set<IpcListener>>(),
  /** The monitors (the area the windows may use) and the pointer. */
  displays: [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }] as { workArea: Bounds }[],
  cursor: { x: 10, y: 10 },
};

/** Back to a clean start: the state, and every listener the shell put on `app`. */
export function resetFake(): void {
  app.removeAllListeners();
  fake.ready = true;
  fake.locale = 'pt-BR';
  fake.lock = true;
  fake.lockRequests = 0;
  fake.exits = [];
  fake.quits = 0;
  fake.gpuDisabled = 0;
  fake.windows = [];
  fake.trays = [];
  fake.trayFails = false;
  fake.loadError = undefined;
  fake.cookies = [];
  fake.applicationMenu = undefined;
  fake.dialogs = [];
  fake.dialogResponse = 0;
  fake.dialogHangs = false;
  fake.shortcuts = new Map();
  fake.shortcutAccepts = true;
  fake.shortcutThrows = false;
  fake.unregisteredAll = 0;
  fake.external = [];
  fake.externalFails = false;
  fake.scriptError = undefined;
  fake.notificationsSupported = true;
  fake.notificationThrows = false;
  fake.notifications = [];
  fake.noticeObjects = [];
  fake.nextContentsId = 0;
  fake.ipcListeners = new Map();
  fake.displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }];
  fake.cursor = { x: 10, y: 10 };
}
