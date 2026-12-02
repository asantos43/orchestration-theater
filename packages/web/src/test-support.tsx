// SPDX-License-Identifier: MPL-2.0
import { LayoutStore, LocalLayoutPersistence } from '@otheater/client';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { App } from './App.js';
import { LayoutStoreContext, TabRegistryContext } from './context.js';
import { createWebI18n, type Locale } from './i18n.js';
import { createStorageLayoutFile, type KeyValueStorage } from './storage.js';
import { createDefaultTabRegistry } from './tabs.js';

/** A storage that lives in memory: a test never touches the storage of the browser. */
export function memoryStorage(): KeyValueStorage {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}

export interface MountedApp {
  readonly container: HTMLElement;
  readonly store: LayoutStore;
  readonly storage: KeyValueStorage;
  unmount(): void;
}

/** Renders the whole app as `main.tsx` does, over a layout kept in memory. */
export async function mountApp(
  options: { readonly locale?: Locale; readonly storage?: KeyValueStorage } = {},
): Promise<MountedApp> {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const storage = options.storage ?? memoryStorage();
  const store = new LayoutStore({
    interface: 'web',
    persistence: new LocalLayoutPersistence(createStorageLayoutFile(storage), 'web'),
    writeDelayMs: 0,
  });
  await store.load();
  const i18n = await createWebI18n(options.locale ?? 'pt-BR');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(
      <StrictMode>
        <I18nextProvider i18n={i18n}>
          <LayoutStoreContext.Provider value={store}>
            <TabRegistryContext.Provider value={createDefaultTabRegistry()}>
              <App />
            </TabRegistryContext.Provider>
          </LayoutStoreContext.Provider>
        </I18nextProvider>
      </StrictMode>,
    );
  });
  return {
    container,
    store,
    storage,
    unmount() {
      act(() => {
        root.unmount();
      });
      container.remove();
      store.close();
    },
  };
}

/** A click that React sees, inside `act`. */
export function click(element: Element): void {
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

export function keydown(init: KeyboardEventInit): void {
  act(() => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
    );
  });
}

export function query(root: ParentNode, selector: string): HTMLElement {
  const found = root.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`No element matches "${selector}"`);
  return found;
}
