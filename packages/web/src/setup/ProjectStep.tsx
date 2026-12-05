// SPDX-License-Identifier: MPL-2.0
import type { WebSetupGitInitMode } from '@otheater/protocol';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorText } from '../components/chat/texts.js';
import { LiveSwitch } from '../panes/shared/pane-state.js';
import '../styles/files.css';
import '../styles/setup.css';
import type { WizardApi } from './api.js';
import {
  crumbsOf,
  gitSwitchShown,
  hasGit,
  initFor,
  joinPath,
  outcomeOf,
  parentOf,
  withInspected,
  type ProjectDraft,
} from './project.js';

export interface ProjectStepProps {
  readonly api: WizardApi;
  /** `web.setup.git_init`. */
  readonly mode: WebSetupGitInitMode;
  readonly draft: ProjectDraft;
  readonly onDraft: (draft: ProjectDraft) => void;
  /** The folders of the projects the person has: the daemon has no route that lists folders. */
  readonly suggestions: readonly string[];
}

/**
 * The project step of the assistant and of the new-project dialog (mockup `#demo=novo-projeto`): the
 * folder (typed, climbed with the path and `..`, or picked from the projects there already are), the
 * name of the project and, for a folder with no git, the switch that starts a repository
 * (`web.setup.git_init`). [proposta] The daemon has no route that lists folders, so the picker is a
 * path field with the folders of the known projects beside it, not a tree of the disk.
 */
export function ProjectStep(props: ProjectStepProps) {
  const { t } = useTranslation();
  const { api, mode, draft, suggestions } = props;
  const [path, setPath] = useState(draft.inspected?.path ?? '');
  const [nameTouched, setNameTouched] = useState(false);
  const [making, setMaking] = useState(false);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const choose = (target: string) => {
    const wanted = target.trim();
    if (wanted === '') {
      setError(t('setup.project.pathEmpty'));
      return;
    }
    setBusy(true);
    setError(undefined);
    api.inspect(wanted).then(
      (inspected) => {
        setBusy(false);
        setPath(inspected.path);
        props.onDraft(withInspected(draft, inspected, mode, nameTouched));
      },
      (failure: unknown) => {
        setBusy(false);
        setError(errorText(failure));
      },
    );
  };

  const crumbs = crumbsOf(path);
  const parent = path === '' ? undefined : parentOf(path);
  const { inspected } = draft;
  const init = inspected === undefined ? undefined : initFor(inspected, mode, draft.switchOn);
  const outcome = inspected === undefined ? undefined : outcomeOf(inspected, init);

  return (
    <div>
      <p className="cmp">{t('setup.project.intro')}</p>
      <label className="wiz-path">
        <small>{t('setup.project.pathLabel')}</small>
        <input
          className="in"
          value={path}
          placeholder={t('setup.project.pathPlaceholder')}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setPath(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.stopPropagation();
              choose(path);
            }
          }}
        />
      </label>
      <div className="crumbs" aria-label={t('setup.project.crumbs')}>
        {crumbs.map((crumb, at) => (
          <span key={crumb.path}>
            {at > 0 && crumb.label !== '/' ? <span>/</span> : null}
            <button
              type="button"
              onClick={() => {
                setPath(crumb.path);
              }}
            >
              {crumb.label}
            </button>
          </span>
        ))}
      </div>
      <div className="ftree">
        <div className="tree">
          {parent === undefined ? null : (
            <button
              type="button"
              className="tr"
              onClick={() => {
                setPath(parent);
              }}
            >
              <span className="gl">↑</span>..
            </button>
          )}
          {suggestions.length === 0 ? (
            <div className="faint" style={{ padding: '4px 8px', fontSize: 12 }}>
              {t('setup.project.noSuggestions')}
            </div>
          ) : (
            suggestions.map((folder) => (
              <button
                type="button"
                key={folder}
                className={folder === inspected?.path ? 'tr on' : 'tr'}
                onClick={() => {
                  choose(folder);
                }}
              >
                <span className="gl">▸</span>
                {folder}
              </button>
            ))
          )}
        </div>
      </div>
      <div className="wiz-in">
        {making ? (
          <>
            <input
              className="in"
              value={newName}
              placeholder={t('setup.project.newFolderPlaceholder')}
              aria-label={t('setup.project.newFolderLabel')}
              autoComplete="off"
              onChange={(event) => {
                setNewName(event.target.value);
              }}
            />
            <button
              type="button"
              className="btn pri sm"
              disabled={newName.trim() === '' || path.trim() === ''}
              onClick={() => {
                const made = joinPath(path, newName.replace(/[\\/]/g, '-'));
                setMaking(false);
                setNewName('');
                choose(made);
              }}
            >
              {t('setup.project.newFolderCreate')}
            </button>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setMaking(false);
                setNewName('');
              }}
            >
              {t('work.cancel')}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setMaking(true);
              }}
            >
              {t('setup.project.newFolder')}
            </button>
            <button
              type="button"
              className="btn sm pri"
              disabled={busy}
              onClick={() => {
                choose(path);
              }}
            >
              {t('setup.project.use')}
            </button>
          </>
        )}
      </div>
      {error === undefined ? null : (
        <div className="note err" role="alert">
          <span>{error}</span>
        </div>
      )}
      {inspected === undefined ? null : (
        <div className="note info" role="status">
          <span>
            {t('setup.project.chosen')} <code>{inspected.path}</code>
          </span>
          <span className="sp"></span>
          <span className="faint">{t(`setup.project.state.${inspected.state}`)}</span>
        </div>
      )}
      {inspected === undefined ? null : (
        <div className="form" style={{ gridTemplateColumns: '1fr', marginTop: 8 }}>
          <label>
            {t('setup.project.name')}
            <input
              className="in"
              value={draft.name}
              autoComplete="off"
              onChange={(event) => {
                setNameTouched(true);
                props.onDraft({ ...draft, name: event.target.value });
              }}
            />
          </label>
        </div>
      )}
      {inspected === undefined || hasGit(inspected) ? null : (
        <div className="kv">
          <span>
            <span className="badge warn">{t('setup.project.noGit')}</span>{' '}
            <span className="muted" title={`web.setup.git_init: ${mode}`}>
              {t(`setup.project.git.${mode}`)}
            </span>
          </span>
          {gitSwitchShown(inspected, mode) ? (
            <LiveSwitch
              on={draft.switchOn}
              label={t('setup.project.gitSwitch')}
              onChange={(next) => {
                props.onDraft({ ...draft, switchOn: next });
              }}
            />
          ) : (
            <span />
          )}
        </div>
      )}
      {outcome === 'refuse' ? (
        <div className="note err" role="alert">
          <span>{t('setup.project.refused')}</span>
        </div>
      ) : null}
      {outcome === 'ask' ? (
        <div className="note warn" role="status">
          <span>{t('setup.project.asks')}</span>
        </div>
      ) : null}
    </div>
  );
}
