// SPDX-License-Identifier: MPL-2.0
import type { OpenScenarioResult, WebSetupGitInitMode } from '@otheater/protocol';
import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import '../styles/setup.css';
import type { WizardApi } from './api.js';
import { EMPTY_PROJECT_DRAFT, projectReady, type ProjectDraft } from './project.js';
import { ProjectStep } from './ProjectStep.js';
import { useCreateProject } from './use-create-project.js';
import { useDialogFocus } from './dialog-focus.js';

export interface NewProjectDialogProps {
  readonly api: WizardApi;
  readonly mode: WebSetupGitInitMode;
  readonly suggestions: readonly string[];
  readonly onCreated: (result: OpenScenarioResult) => void;
  readonly onClose: () => void;
}

/**
 * The dialog of the sidebar `+` and of `scenarios.new` (mockup `#demo=novo-projeto`): the project
 * step alone, with no account or preset to go through. [proposta] The mockup opens the whole
 * assistant at the project step; a person who set everything up already only wants the folder.
 */
export function NewProjectDialog(props: NewProjectDialogProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<ProjectDraft>(EMPTY_PROJECT_DRAFT);
  const creation = useCreateProject(props.api, props.mode);
  const ready = projectReady(draft, props.mode);
  const form = useRef<HTMLFormElement>(null);
  useDialogFocus(form);

  const submit = () => {
    if (!ready || creation.busy) return;
    creation.create(draft).then(
      (result) => {
        if (result !== undefined) props.onCreated(result);
      },
      () => undefined,
    );
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      props.onClose();
    }
  };

  return (
    <div
      className="ovl on"
      id="project-ovl"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
      onKeyDown={onKeyDown}
    >
      <form
        ref={form}
        tabIndex={-1}
        className="dlg wiz"
        role="dialog"
        aria-modal="true"
        aria-label={t('setup.project.title')}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="dlg-h">
          <h2>{t('setup.project.title')}</h2>
          <button
            className="ib"
            type="button"
            title={t('setup.close')}
            aria-label={t('setup.close')}
            onClick={props.onClose}
          >
            ×
          </button>
        </div>
        <div className="dlg-b">
          <ProjectStep
            api={props.api}
            mode={props.mode}
            draft={draft}
            onDraft={(next) => {
              creation.clear();
              setDraft(next);
            }}
            suggestions={props.suggestions}
          />
          {creation.failure === undefined ? null : (
            <div className="note err" role="alert">
              <span>{creation.failure}</span>
            </div>
          )}
        </div>
        <div className="dlg-f">
          <span className="faint">{ready ? '' : t('setup.gate.project')}</span>
          <span className="sp"></span>
          <button className="btn" type="button" onClick={props.onClose}>
            {t('work.cancel')}
          </button>
          <button
            className="btn pri"
            type="submit"
            id="project-go"
            disabled={!ready || creation.busy}
          >
            {t('setup.project.go')}
          </button>
        </div>
      </form>
    </div>
  );
}
