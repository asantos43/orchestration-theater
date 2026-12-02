// SPDX-License-Identifier: MPL-2.0
import { LayoutStore, LocalLayoutPersistence } from '@otheater/client';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { App } from './App.js';
import { LayoutStoreContext, TabRegistryContext } from './context.js';
import { createWebI18n, detectBrowserLocale } from './i18n.js';
import { createStorageLayoutFile } from './storage.js';
import { createDefaultTabRegistry } from './tabs.js';
import './styles/mockup.css';

async function start(): Promise<void> {
  const container = document.getElementById('root');
  if (container === null) throw new Error('The page has no #root element');

  // [proposta] Until the daemon serves the app (P4), the layout lives in the browser storage
  // (`ui.layout.store: local`). A problem goes to the console; the protocol event for it comes
  // with the API client (P4 and P5).
  const store = new LayoutStore({
    interface: 'web',
    persistence: new LocalLayoutPersistence(createStorageLayoutFile(), 'web'),
    onProblem: (problem) => {
      console.warn('layout problem', problem);
    },
  });
  await store.load();
  window.addEventListener('pagehide', () => {
    void store.flush();
  });

  const i18n = await createWebI18n(detectBrowserLocale());
  document.documentElement.lang = i18n.language;
  const registry = createDefaultTabRegistry();

  createRoot(container).render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        <LayoutStoreContext.Provider value={store}>
          <TabRegistryContext.Provider value={registry}>
            <App />
          </TabRegistryContext.Provider>
        </LayoutStoreContext.Provider>
      </I18nextProvider>
    </StrictMode>,
  );
}

void start();
