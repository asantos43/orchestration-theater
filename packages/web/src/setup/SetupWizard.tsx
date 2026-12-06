// SPDX-License-Identifier: MPL-2.0
import type {
  OpenScenarioResult,
  SetupDetectedClient,
  SetupDetectedProfile,
  SetupRunView,
  StartProfileLoginResult,
  WebSetupGitInitMode,
  WebSetupProjectMode,
} from '@otheater/protocol';
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient, useDaemonStores } from '../api-context.js';
import { errorText } from '../components/chat/texts.js';
import { lastEventId, type LoginEnd } from '../panes/settings/actions.js';
import type { ModelsReader } from '../panes/settings/role-editor.js';
import { accountsOfDetected, useRolesConfig } from '../panes/settings/roles-config.js';
import { LiveSwitch } from '../panes/shared/pane-state.js';
import { SAMPLE_WIZARD_CLIENTS } from '../sample.js';
import '../styles/setup.css';
import type { WizardApi } from './api.js';
import { LoginBox } from './LoginBox.js';
import {
  EMPTY_PROJECT_DRAFT,
  hasGit,
  initFor,
  projectReady,
  type ProjectDraft,
} from './project.js';
import { ProjectStep } from './ProjectStep.js';
import { ReviewRoles } from './ReviewRoles.js';
import type { ReviewEdits } from './review.js';
import { useCreateProject } from './use-create-project.js';
import {
  accountReady,
  accountState,
  advanceToReview,
  applyReviewEdits,
  backToStep,
  gateOf,
  hasSecurityStep,
  nextStep,
  openFirstRun,
  planOf,
  presetNameOf,
  presetOptionsOf,
  presetStart,
  previousStep,
  readyAccounts,
  WIZARD_STEPS,
  wizardIndex,
  type WizardStep,
} from './wizard.js';

export interface SetupWizardProps {
  readonly api: WizardApi;
  /** `web.setup.git_init`. */
  readonly mode: WebSetupGitInitMode;
  /** `web.setup.project` (N442): with `optional` the step Projeto has the button Pular. */
  readonly projectMode: WebSetupProjectMode;
  /** The folders of the projects there are already (the picker's list). */
  readonly suggestions: readonly string[];
  /** The assistant is over: the run is confirmed and the project is open (`undefined` when it was skipped). */
  readonly onDone: (result: OpenScenarioResult | undefined) => void;
  /** The person left. The run stays in the daemon, so the next opening picks it up. */
  readonly onClose: () => void;
  /** Opens the Settings tab (the accounts are added there). */
  readonly onOpenSettings: () => void;
}

interface Detected {
  readonly profiles: readonly SetupDetectedProfile[];
  readonly clients: readonly SetupDetectedClient[];
}

/** The reader of the models of an account for the editor of the page Confirmar (none in the example data). */
function modelsOf(api: WizardApi): ModelsReader | undefined {
  if (api.models === undefined) return undefined;
  return (profileId) => {
    if (api.models === undefined) return Promise.reject(new Error(profileId));
    return api.models(profileId);
  };
}

const NOTHING_DETECTED: Detected = { profiles: [], clients: [] };

// The route and the field the first-run note names (code, not translated).
const SETUP_ROUTE = 'GET /v1/setup';
const FIRST_RUN_FIELD = 'firstRunNeeded';

interface Pending {
  readonly info: StartProfileLoginResult;
  /** The last event of the stream when the login started. */
  readonly since: number;
}

const STEP_KEYS: Record<WizardStep, string> = {
  detect: 'setup.steps.detect',
  accounts: 'setup.steps.accounts',
  project: 'setup.steps.project',
  preset: 'setup.steps.preset',
  review: 'setup.steps.review',
};

/**
 * The setup assistant (mockup `#demo=assistente`): the five steps Detectar, Contas, Projeto, Preset and
 * Confirmar over the `first_run` flow of the daemon (the mapping is in `wizard.ts`). Nothing is
 * written to `config.yaml` before the last step; each answer to the daemon is kept in its run.
 */
export function SetupWizard(props: SetupWizardProps) {
  const { t } = useTranslation();
  const { api, mode, projectMode } = props;
  const stores = useDaemonStores();
  // Without a daemon (`sample`), the first step says what the mockup says: the versions, the note and the text (N440).
  const sampleMode = useApiClient() === undefined;
  const [run, setRun] = useState<SetupRunView | undefined>(undefined);
  // What the `detect` prompt said stays on the page: the run leaves that step when the accounts are answered.
  const [detected, setDetected] = useState<Detected>(NOTHING_DETECTED);
  const take = (view: SetupRunView) => {
    setRun(view);
    if (view.prompt?.step === 'detect') {
      setDetected({ profiles: view.prompt.profiles, clients: view.prompt.clients });
    }
  };
  const [step, setStep] = useState<WizardStep>('detect');
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [logged, setLogged] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState<ReadonlyMap<string, Pending>>(new Map());
  const [loginNote, setLoginNote] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState<ProjectDraft>(EMPTY_PROJECT_DRAFT);
  const [preset, setPreset] = useState<string | undefined>(undefined);
  const [warn, setWarn] = useState(false);
  // The lists edited on the page Confirmar (N448): they go to the daemon only when the person confirms.
  const [edits, setEdits] = useState<ReviewEdits>({});
  const rolesConfig = useRolesConfig(useApiClient());
  const created = useRef<OpenScenarioResult | undefined>(undefined);
  const opening = useRef<{ api: WizardApi; run: Promise<SetupRunView> } | undefined>(undefined);
  const creation = useCreateProject(api, mode);

  // The run: the one that was left half done, or a new one, at its first step.
  useEffect(() => {
    let live = true;
    // One opening per api: the second run of the effect (React strict mode) reuses the first answer.
    const current = opening.current?.api === api ? opening.current : undefined;
    const asked = current?.run ?? openFirstRun(api.setup);
    opening.current = { api, run: asked };
    asked.then(
      (opened) => {
        if (live) take(opened);
      },
      (error: unknown) => {
        if (live) setFailure(errorText(error));
      },
    );
    return () => {
      live = false;
    };
  }, [api]);

  const { profiles, clients } = detected;
  const ready = readyAccounts(profiles, logged).length;
  const chosenPreset = preset ?? (step === 'preset' ? presetStart(run) : undefined);
  const plan = planOf(run);
  const gate = gateOf(step, {
    ready,
    projectReady: projectReady(draft, mode),
    preset: chosenPreset,
  });
  const index = wizardIndex(step);
  const last = step === 'review';

  // The error of a step is not the error of the next one.
  const go = (to: WizardStep) => {
    setFailure(undefined);
    creation.clear();
    setStep(to);
  };

  /** Runs a command of the assistant: one at a time, and what the daemon refuses is said on the page. */
  const work = (command: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    command().then(
      () => {
        setBusy(false);
      },
      (error: unknown) => {
        setBusy(false);
        setFailure(errorText(error));
      },
    );
  };

  const back = () => {
    const before = previousStep(step);
    if (before === undefined) {
      props.onClose();
      return;
    }
    if (run === undefined) return;
    if (step === 'preset') {
      // The `detect` answer is taken back, so the run can answer it again with other accounts.
      work(async () => {
        take(await backToStep(api.setup, run, 'detect'));
        go(before);
      });
      return;
    }
    if (step === 'review') {
      work(async () => {
        take(await backToStep(api.setup, run, 'preset'));
        setEdits({});
        go(before);
      });
      return;
    }
    go(before);
  };

  /**
   * Leaves the step Projeto. The accounts that are ready are the answer to `detect`; the run goes to
   * `preset`. Skipping (N442, `web.setup.project: optional`) drops the folder, so the assistant opens
   * no project at the end; choosing a folder again, after going back, brings it back.
   */
  const leaveProject = (skip: boolean) => {
    if (run === undefined) return;
    work(async () => {
      const answered = await api.setup.submit(run.id, {
        step: 'detect',
        input: { accounts: readyAccounts(profiles, logged) },
      });
      take(answered);
      if (skip) {
        setDraft(EMPTY_PROJECT_DRAFT);
        created.current = undefined;
      }
      setPreset((current) => current ?? presetStart(answered));
      go('preset');
    });
  };

  const next = () => {
    if (gate !== undefined || run === undefined) return;
    const after = nextStep(step);
    if (step === 'project') {
      leaveProject(false);
      return;
    }
    if (step === 'preset') {
      const name = presetNameOf(chosenPreset);
      if (name === undefined) return;
      work(async () => {
        take(await advanceToReview(api.setup, run, name, warn));
        setEdits({});
        go('review');
      });
      return;
    }
    if (step === 'review') {
      confirm();
      return;
    }
    if (after !== undefined) go(after);
  };

  /**
   * The project first (the part that can fail), then the confirmation of the run. With no project
   * (skipped, `web.setup.project: optional`) only the run is confirmed.
   */
  const confirm = () => {
    if (run === undefined || busy) return;
    setBusy(true);
    setFailure(undefined);
    // The edited lists are answered (to `executors`, back from `review`) right before the confirmation.
    const confirmRun = async () => {
      const applied = await applyReviewEdits(api.setup, run, edits, rolesConfig.newExecutor);
      if (applied !== run) {
        take(applied);
        setEdits({});
      }
      await api.setup.confirm(applied.id);
    };
    if (draft.inspected === undefined && created.current === undefined) {
      confirmRun().then(
        () => {
          setBusy(false);
          props.onDone(undefined);
        },
        (error: unknown) => {
          setBusy(false);
          setFailure(errorText(error));
        },
      );
      return;
    }
    const opening =
      created.current === undefined
        ? creation.create(draft)
        : Promise.resolve<OpenScenarioResult | undefined>(created.current);
    opening
      .then(async (result) => {
        if (result === undefined) return undefined;
        created.current = result;
        await confirmRun();
        return result;
      })
      .then(
        (result) => {
          setBusy(false);
          if (result !== undefined) props.onDone(result);
        },
        (error: unknown) => {
          setBusy(false);
          setFailure(errorText(error));
        },
      );
  };

  // ---- the accounts ------------------------------------------------------------------------------

  const startLogin = (profile: SetupDetectedProfile) => {
    setLoginNote(undefined);
    const since = lastEventId(stores);
    api.login.startLogin(profile.profileId).then(
      (info) => {
        setPending((current) => new Map(current).set(profile.profileId, { info, since }));
      },
      (error: unknown) => {
        setLoginNote(errorText(error));
      },
    );
  };
  const endLogin = (profileId: string, end: LoginEnd) => {
    setPending((current) => {
      const rest = new Map(current);
      rest.delete(profileId);
      return rest;
    });
    if (end.worked) {
      setLogged((current) => new Set(current).add(profileId));
      setLoginNote(undefined);
    } else {
      setLoginNote(t('setup.login.failed', { profile: profileId, reason: end.reason }));
    }
  };
  const noPending = useMemo(() => new Set<string>(pending.keys()), [pending]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (busy) return;
    back();
  };

  // ---- the pages ---------------------------------------------------------------------------------

  const detectSample = (
    <div>
      <div className="note ok">
        <span>
          {t('setup.sample.firstRun.before')}
          <code>{SETUP_ROUTE}</code>
          {t('setup.sample.firstRun.between')}
          <code>{FIRST_RUN_FIELD}</code>
          {t('setup.sample.firstRun.after')}
        </span>
      </div>
      {clients.map((client) => {
        const known = SAMPLE_WIZARD_CLIENTS.find((one) => one.client === client.client);
        return (
          <div className="cli-row" key={client.client}>
            <div>
              <b>{known?.name ?? client.client}</b>
              {known === undefined ? null : (
                <>
                  {' '}
                  <span className="faint">
                    {t('setup.sample.version', { version: known.version })}
                  </span>
                </>
              )}
            </div>
            <div className="actions">
              <span className={client.installed ? 'badge ok' : 'badge warn'}>
                {client.installed ? t('setup.detect.found') : t('setup.detect.missing')}
              </span>
            </div>
          </div>
        );
      })}
      <p className="cmp" style={{ marginTop: 10 }}>
        {t('setup.sample.families')}
      </p>
    </div>
  );

  const detectPage = sampleMode ? (
    detectSample
  ) : (
    <div>
      <p className="cmp">{t('setup.detect.intro')}</p>
      {clients.length === 0 ? (
        <div className="faint">{t('setup.detect.none')}</div>
      ) : (
        clients.map((client) => (
          <div className="cli-row" key={client.client}>
            <span>
              <b>{client.client}</b>
            </span>
            <span className={client.installed ? 'badge ok' : 'badge warn'}>
              {client.installed ? t('setup.detect.found') : t('setup.detect.missing')}
            </span>
          </div>
        ))
      )}
    </div>
  );

  const accountsPage = (
    <div>
      <p className="cmp">{t('setup.accounts.intro')}</p>
      {profiles.length === 0 ? (
        <div className="note warn" role="status">
          <span>{t('setup.accounts.none')}</span>
          <span className="sp"></span>
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              props.onOpenSettings();
              props.onClose();
            }}
          >
            {t('setup.accounts.openSettings')}
          </button>
        </div>
      ) : (
        profiles.map((profile) => {
          const state = accountState(profile, logged, noPending);
          const login = pending.get(profile.profileId);
          const shown = login === undefined ? state : 'pending';
          const tone = accountReady(shown) ? 'ok' : shown === 'pending' ? 'run' : 'warn';
          return (
            <div className="cli-row" key={profile.profileId}>
              <span>
                <b>{profile.profileId}</b>{' '}
                <span className="faint">{t(`setup.accounts.kind.${profile.kind}`)}</span>
              </span>
              <span className="actions">
                <span className={`badge ${tone}`}>{t(`setup.accounts.state.${shown}`)}</span>
                {profile.kind === 'api' || accountReady(shown) || login !== undefined ? null : (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => {
                      startLogin(profile);
                    }}
                  >
                    {t('setup.accounts.login')}
                  </button>
                )}
              </span>
              {profile.kind === 'api' && shown === 'logged_out' ? (
                <span className="d">{t('setup.accounts.needsKey')}</span>
              ) : null}
              {login === undefined ? null : (
                <div style={{ gridColumn: '1 / -1' }}>
                  <LoginBox
                    info={login.info}
                    api={api.login}
                    since={login.since}
                    simulated={stores === undefined}
                    onEnd={(end) => {
                      endLogin(profile.profileId, end);
                    }}
                    onCancel={() => {
                      setPending((current) => {
                        const rest = new Map(current);
                        rest.delete(profile.profileId);
                        return rest;
                      });
                    }}
                  />
                </div>
              )}
            </div>
          );
        })
      )}
      {loginNote === undefined ? null : (
        <div className="note err" role="alert">
          <span>{loginNote}</span>
        </div>
      )}
    </div>
  );

  const options = presetOptionsOf(run);
  const presetPage = (
    <div>
      <p className="cmp">{t('setup.preset.intro')}</p>
      <div className="seg" role="group" aria-label={t('setup.preset.label')}>
        {options.map((option) => (
          <button
            type="button"
            key={option}
            className={option === chosenPreset ? 'on' : undefined}
            aria-pressed={option === chosenPreset}
            onClick={() => {
              setPreset(option);
            }}
          >
            {t(`setup.preset.name.${option}`, { defaultValue: option })}
          </button>
        ))}
      </div>
      {chosenPreset === undefined ? null : (
        <p className="cmp" style={{ margin: '8px 0 6px' }}>
          {t(`setup.preset.desc.${chosenPreset}`, { defaultValue: '' })}
        </p>
      )}
      {run !== undefined && hasSecurityStep(run) ? (
        <div className="kv">
          <span className="muted" title={t('setup.preset.warnHint')}>
            {t('setup.preset.warn')}
          </span>
          <LiveSwitch on={warn} label={t('setup.preset.warn')} onChange={setWarn} />
        </div>
      ) : null}
    </div>
  );

  const reviewPage = (
    <div>
      <div className="note">
        <span>{t('setup.review.intro')}</span>
      </div>
      <ul className="ckl">
        <li>
          <span className="badge ok">{t('setup.review.ok')}</span>
          <span>{t('setup.review.clients', { count: clients.length })}</span>
        </li>
        <li>
          <span className={ready > 0 ? 'badge ok' : 'badge warn'}>
            {t('setup.review.accountsBadge', { ready, total: profiles.length })}
          </span>
          <span>{t('setup.review.accounts')}</span>
        </li>
        {draft.inspected === undefined ? (
          <li>
            <span className="badge warn">{t('setup.review.noProjectBadge')}</span>
            <span>{t('setup.review.noProject')}</span>
          </li>
        ) : (
          <li>
            <span className="badge ok">{t('setup.review.projectBadge')}</span>
            <span>
              <code>{draft.inspected.path}</code> {t('setup.review.as')} <b>{draft.name}</b>
              {!hasGit(draft.inspected) &&
              initFor(draft.inspected, mode, draft.switchOn) !== undefined
                ? ` ${t('setup.review.withGit')}`
                : ''}
            </span>
          </li>
        )}
        <li>
          <span className="badge ok">{t('setup.review.presetBadge')}</span>
          <span>
            <code>{plan?.preset ?? chosenPreset ?? ''}</code>
          </span>
        </li>
      </ul>
      {plan === undefined ? null : (
        <ReviewRoles
          plan={plan}
          editor={{
            edits,
            onEdits: setEdits,
            accounts: accountsOfDetected(profiles, rolesConfig.addAccounts),
            models: modelsOf(api),
            addAt: rolesConfig.addAt,
            disabled: busy,
          }}
        />
      )}
    </div>
  );

  const page =
    run === undefined && failure === undefined ? (
      <div className="faint" role="status">
        {t('setup.loading')}
      </div>
    ) : step === 'detect' ? (
      detectPage
    ) : step === 'accounts' ? (
      accountsPage
    ) : step === 'project' ? (
      <ProjectStep
        api={api}
        mode={mode}
        draft={draft}
        onDraft={(nextDraft) => {
          creation.clear();
          setDraft(nextDraft);
        }}
        suggestions={props.suggestions}
      />
    ) : step === 'preset' ? (
      presetPage
    ) : (
      reviewPage
    );

  const shownFailure = failure ?? creation.failure;
  const blocked = run === undefined || busy || creation.busy;

  return (
    <div
      className="ovl on"
      id="wiz-ovl"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
      onKeyDown={onKeyDown}
    >
      <div className="dlg wiz" role="dialog" aria-modal="true" aria-label={t('setup.title')}>
        <div className="dlg-h">
          <h2>{t('setup.title')}</h2>
          <span className="badge info">{t('setup.saved')}</span>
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
          <div className="wiz-steps">
            <div className="pipe">
              {WIZARD_STEPS.map((id, at) => (
                <Fragment key={id}>
                  {at === 0 ? null : <div className={at <= index ? 'link done' : 'link'}></div>}
                  <div
                    className={at < index ? 'st done' : at === index ? 'st cur' : 'st'}
                    aria-current={at === index ? 'step' : undefined}
                  >
                    <div className="c">{at < index ? '✓' : String(at + 1)}</div>
                    <span>{t(STEP_KEYS[id])}</span>
                  </div>
                </Fragment>
              ))}
            </div>
          </div>
          {page}
          {shownFailure === undefined ? null : (
            <div className="note err" role="alert">
              <span>{shownFailure}</span>
            </div>
          )}
        </div>
        <div className="dlg-f">
          <span className="faint" style={{ fontSize: 12, alignSelf: 'center' }}>
            {gate === undefined
              ? t('setup.footer', { step: index + 1, total: WIZARD_STEPS.length })
              : t(`setup.gate.${gate}`)}
          </span>
          <span className="sp"></span>
          <button className="btn" type="button" id="wiz-back" disabled={busy} onClick={back}>
            {index === 0 ? t('setup.exit') : t('setup.back')}
          </button>
          {step === 'project' && projectMode === 'optional' ? (
            <button
              className="btn"
              type="button"
              id="wiz-skip"
              disabled={blocked}
              onClick={() => {
                leaveProject(true);
              }}
            >
              {t('setup.skip')}
            </button>
          ) : null}
          <button
            className="btn pri"
            type="button"
            id="wiz-next"
            disabled={gate !== undefined || blocked}
            onClick={next}
          >
            {last ? t('setup.confirm') : t('setup.next')}
          </button>
        </div>
      </div>
    </div>
  );
}
