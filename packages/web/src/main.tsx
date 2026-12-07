// SPDX-License-Identifier: MPL-2.0
import { LayoutStore, LocalLayoutPersistence } from '@otheater/client';
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { App } from './App.js';
import { ApiContext } from './api-context.js';
import { SessionError } from './components/SessionError.js';
import { LayoutStoreContext, TabRegistryContext } from './context.js';
import { resolveDataMode } from './data-mode.js';
import { createWebI18n, detectBrowserLocale } from './i18n.js';
import { rememberSurface } from './surface.js';
import { startSession, type ApiSession, type SessionFailure } from './session.js';
import { createStorageLayoutFile } from './storage.js';
import { createDefaultTabRegistry } from './tabs.js';
import '@otheater/file-viewers/styles.css';
import './styles/mockup.css';
import '@xyflow/react/dist/base.css';
import './styles/files.css';
import './styles/session.css';
import './styles/chat.css';
import './styles/p8-panes.css';
import './styles/changes.css';
import './styles/palette.css';
import './styles/setup.css';
import '@xterm/xterm/css/xterm.css';
import './styles/terminal.css';
import './styles/browser.css';
import './styles/sample-chat.css';

/** The session of the page in the `api` data mode, or why there is none; nothing in `sample`. */
async function openSession(): Promise<
  { session: ApiSession | undefined } | { failure: SessionFailure }
> {
  const mode = resolveDataMode({
    search: window.location.search,
    env: import.meta.env.VITE_OT_DATA,
    dev: import.meta.env.DEV,
  });
  if (mode === 'sample') return { session: undefined };
  const started = await startSession({ location: window.location, history: window.history });
  return started.ok ? { session: started.session } : { failure: started.failure };
}

async function start(): Promise<void> {
  const container = document.getElementById('root');
  if (container === null) throw new Error('The page has no #root element');

  // [proposta] Until the layout moves to the daemon, it lives in the browser storage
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

  // The surface of the address (`surface=desktop` in the app window) is kept for the session.
  rememberSurface(window.location.search);

  // The code in the address is traded and taken out of it here, before anything is drawn.
  const opened = await openSession();
  let screen: ReactNode;
  if ('failure' in opened) {
    screen = <SessionError failure={opened.failure} />;
  } else {
    const { session } = opened;
    if (session !== undefined) {
      window.addEventListener('pagehide', () => {
        session.stores.close();
      });
    }
    screen = (
      <ApiContext.Provider value={session}>
        <LayoutStoreContext.Provider value={store}>
          <TabRegistryContext.Provider value={registry}>
            <App />
          </TabRegistryContext.Provider>
        </LayoutStoreContext.Provider>
      </ApiContext.Provider>
    );
  }

  createRoot(container).render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>{screen}</I18nextProvider>
    </StrictMode>,
  );
}

void start();
