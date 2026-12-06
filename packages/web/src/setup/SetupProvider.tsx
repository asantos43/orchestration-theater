// SPDX-License-Identifier: MPL-2.0
import type { OpenScenarioResult } from '@otheater/protocol';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient, useDaemonStores, useStoreState } from '../api-context.js';
import { useShell } from '../context.js';
import { useSelectedScenario } from '../selected-scenario.js';
import { NewProjectDialog } from './NewProjectDialog.js';
import { SAMPLE_FOLDERS, sampleWizardApi, wizardApiOf } from './api.js';
import { DEFAULT_SETUP_WEB_CONFIG, useSetupConfig } from './config.js';
import { folderSuggestions } from './project.js';
import { SetupWizard } from './SetupWizard.js';

/*
 * The setup assistant and the new project of the web (P9b of docs/32): the two dialogs, the way to
 * open them (the `+` of the side bar, the key `scenarios.new`, the palette) and, with
 * `web.setup.first_run: auto`, the opening of the assistant when the daemon says a first run is needed.
 */

export interface SetupUi {
  /** Opens the new-project dialog (the folder, the name, git). */
  readonly openProject: () => void;
  /** Opens the setup assistant (accounts, project, preset). */
  readonly openWizard: () => void;
  /** Whether a dialog of this part is open: the keys of the page wait while it is. */
  readonly open: boolean;
}

const SetupContext = createContext<SetupUi | undefined>(undefined);

/** The setup dialogs, or `undefined` outside the provider (a part drawn alone, in a test). */
export function useOptionalSetupUi(): SetupUi | undefined {
  return useContext(SetupContext);
}

type Dialog = 'project' | 'wizard' | undefined;

const NOTICE_MS = 4000;

export function SetupProvider(props: { readonly children: ReactNode }) {
  const { t } = useTranslation();
  const client = useApiClient();
  const stores = useDaemonStores();
  const scenarios = useStoreState(stores?.scenarios);
  const shell = useShell();
  const { select } = useSelectedScenario();
  const read = useSetupConfig(client);
  const config = read ?? DEFAULT_SETUP_WEB_CONFIG;
  const configLoaded = read !== undefined;
  const [dialog, setDialog] = useState<Dialog>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);

  const api = useMemo(
    () => (client === undefined ? sampleWizardApi() : wizardApiOf(client)),
    [client],
  );
  const suggestions = useMemo(
    () =>
      client === undefined
        ? [...SAMPLE_FOLDERS]
        : folderSuggestions(Object.values(scenarios?.byId ?? {})),
    [client, scenarios],
  );

  // With `web.setup.first_run: auto` the assistant opens once per page, when the daemon says a first
  // run is needed. A daemon that does not answer (an old one) leaves the page as it is.
  const asked = useRef(false);
  useEffect(() => {
    if (client === undefined || !configLoaded || asked.current) return;
    asked.current = true;
    if (config.firstRun !== 'auto') return;
    api.setup.overview().then(
      (overview) => {
        if (overview.firstRunNeeded) setDialog((current) => current ?? 'wizard');
      },
      () => undefined,
    );
  }, [client, configLoaded, config.firstRun, api]);

  useEffect(() => {
    if (notice === undefined) return undefined;
    const timer = window.setTimeout(() => {
      setNotice(undefined);
    }, NOTICE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [notice]);

  const created = useCallback(
    (result: OpenScenarioResult) => {
      setDialog(undefined);
      setNotice(t('setup.created', { name: result.scenario.name }));
      if (stores === undefined) return;
      // The event of the new scenario may come after the answer: read the list again, then select it.
      stores.resync().then(
        () => {
          select(result.scenario.id);
        },
        () => {
          select(result.scenario.id);
        },
      );
    },
    [stores, select, t],
  );
  /** The assistant is over: with a project it is opened and selected; without one (skipped) only the notice. */
  const finished = useCallback(
    (result: OpenScenarioResult | undefined) => {
      if (result !== undefined) {
        created(result);
        return;
      }
      setDialog(undefined);
      setNotice(t('setup.doneNoProject'));
    },
    [created, t],
  );
  const close = useCallback(() => {
    setDialog(undefined);
  }, []);

  const ui = useMemo<SetupUi>(
    () => ({
      openProject: () => {
        setDialog('project');
      },
      openWizard: () => {
        setDialog('wizard');
      },
      open: dialog !== undefined,
    }),
    [dialog],
  );

  return (
    <SetupContext.Provider value={ui}>
      {props.children}
      {dialog === 'project' ? (
        <NewProjectDialog
          api={api}
          mode={config.gitInit}
          suggestions={suggestions}
          onCreated={created}
          onClose={close}
        />
      ) : null}
      {dialog === 'wizard' ? (
        <SetupWizard
          api={api}
          mode={config.gitInit}
          projectMode={config.project}
          suggestions={suggestions}
          onDone={finished}
          onClose={close}
          onOpenSettings={() => {
            shell.openTab('settings', 'subscriptions');
          }}
        />
      ) : null}
      {notice === undefined ? null : (
        <div className="keys-note" role="status">
          {notice}
        </div>
      )}
    </SetupContext.Provider>
  );
}
