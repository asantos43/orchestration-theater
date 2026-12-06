// SPDX-License-Identifier: MPL-2.0
import {
  setupApiOf,
  settingsApiOf,
  type ApiClient,
  type SettingsApi,
  type SetupApi,
} from '@otheater/client';
import {
  API_ROUTES,
  type ApiScenario,
  type InspectFolderResult,
  type OpenScenarioBody,
  type OpenScenarioResult,
  type SetupModels,
  type SetupPrompt,
  type SetupRunView,
  type SetupStepId,
  type StartProfileLoginResult,
} from '@otheater/protocol';
import { folderName, parentOf } from './project.js';

/*
 * What the setup assistant and the new-project dialog ask of the daemon (P9b of docs/32): the routes
 * of the assistant (`/v1/setup/*`), the official login (`/v1/profiles/:c/:n/login*`), the folder
 * check (`/v1/folders/inspect`) and the opening of a scenario. A thin face, so a test (and the
 * `sample` data mode, which has no daemon) puts a fake in its place and the screens never see the
 * client.
 */

export interface WizardApi {
  readonly setup: SetupApi;
  /**
   * What the Accounts step needs to add an account and to list its models (N444): the same API the
   * Settings tab uses. Absent in the `sample` data mode, which has no daemon: the step then has no form.
   */
  readonly settings?: SettingsApi | undefined;
  readonly login: Pick<SettingsApi, 'startLogin' | 'submitLoginCode' | 'cancelLogin'>;
  inspect(path: string): Promise<InspectFolderResult>;
  /** The models an account lists, for the role editor of the page Confirmar (N448); the example data has none. */
  models?(profileId: string): Promise<SetupModels>;
  /** Opens the project; the `Idempotency-Key` is the caller's, so a retry of the same press repeats nothing. */
  createProject(body: OpenScenarioBody, idempotencyKey: string): Promise<OpenScenarioResult>;
}

/** The assistant over the typed client of the daemon. */
export function wizardApiOf(client: ApiClient): WizardApi {
  const settings = settingsApiOf(client);
  return {
    setup: setupApiOf(client),
    settings,
    login: {
      startLogin: (profileId) => settings.startLogin(profileId),
      submitLoginCode: (profileId, code) => settings.submitLoginCode(profileId, code),
      cancelLogin: (profileId) => settings.cancelLogin(profileId),
    },
    inspect: (path) => client.inspectFolder(path),
    ...(settings.setup === undefined
      ? {}
      : {
          models: (profileId: string) =>
            settings.setup?.models(profileId) ?? Promise.reject(new Error('no models')),
        }),
    createProject: (body, idempotencyKey) =>
      client.call(API_ROUTES.openScenario, {
        body,
        headers: { 'idempotency-key': idempotencyKey },
      }),
  };
}

// ---- the `sample` data mode: the example data of the mockup, no daemon --------------------------

/** The folders the example data offers (a base folder and two projects). */
export const SAMPLE_FOLDERS: readonly string[] = [
  '/home/dev/projetos',
  '/home/dev/projetos/loja-api',
  '/home/dev/projetos/site-novo',
];

const SAMPLE_STEPS: readonly SetupStepId[] = ['detect', 'preset', 'executors', 'review'];

function samplePrompt(step: SetupStepId, preset: string | null): SetupPrompt {
  switch (step) {
    case 'detect':
      return {
        step: 'detect',
        clients: [
          { client: 'claude-code', installed: true },
          { client: 'codex', installed: true },
          { client: 'opencode', installed: true },
        ],
        profiles: [
          {
            profileId: 'claude-code/pessoal',
            client: 'claude-code',
            kind: 'token_plan',
            state: 'active',
            hasSecret: false,
            login: 'logged_out',
            usable: false,
          },
          {
            profileId: 'codex/trabalho',
            client: 'codex',
            kind: 'token_plan',
            state: 'active',
            hasSecret: false,
            login: 'logged_out',
            usable: false,
          },
          {
            profileId: 'opencode/zen',
            client: 'opencode',
            kind: 'token_plan',
            state: 'active',
            hasSecret: false,
            login: 'logged_out',
            usable: false,
          },
        ],
      };
    case 'preset':
      return { step: 'preset', current: null, options: ['quality', 'balanced', 'economical'] };
    case 'executors':
      return {
        step: 'executors',
        apiProfiles: [],
        suggestedBudget: { dailyUsd: 5, monthlyUsd: 100 },
      };
    default:
      return {
        step: 'review',
        plan: {
          flow: 'first_run',
          preset: preset === 'quality' || preset === 'economical' ? preset : 'balanced',
          roles: [
            { role: 'author', executors: ['claude-code/pessoal'], whenExhausted: 'next' },
            { role: 'reviewer', executors: ['codex/trabalho'], whenExhausted: 'next' },
          ],
          executors: [],
          budgets: [],
          writes: ['roles.preset'],
          notes: [],
        },
      };
  }
}

/** The login the example data shows for each client, in the three modes of the mockup. */
function sampleLogin(profileId: string): StartProfileLoginResult {
  if (profileId.startsWith('opencode/')) {
    return {
      status: 'local',
      profileId,
      mode: 'terminal',
      command: `ot profile exec ${profileId} login`,
    };
  }
  if (profileId.startsWith('codex/')) {
    return {
      status: 'started',
      profileId,
      mode: 'device_code',
      url: 'https://example.invalid/device',
      code: 'WXYZ-1234',
      takesCode: false,
    };
  }
  return {
    status: 'started',
    profileId,
    mode: 'browser',
    url: 'https://example.invalid/login',
    code: null,
    takesCode: true,
  };
}

function sampleScenario(body: OpenScenarioBody, id: string): ApiScenario {
  const folder = body.repo ?? '/home/dev/projetos';
  return {
    id,
    kind: 'project',
    flowId: 'default',
    name: body.name ?? folderName(folder),
    folder,
    profile: 'software',
    baseBranch: 'main',
    originScenarioId: null,
    directorState: 'asleep',
    state: 'active',
    createdAt: 0,
    updatedAt: 0,
  };
}

/** What the example data says of a folder: a project of the list is a repository, `novo` is not there yet, `vazia` is empty. */
export function sampleInspect(path: string): InspectFolderResult {
  const name = folderName(path);
  const base = { path, initMode: 'ask', emptyMode: 'ask' } as const;
  if (SAMPLE_FOLDERS.includes(path) && name === 'loja-api') {
    return { ...base, state: 'repo', git: { root: path, branch: 'main' } };
  }
  if (name.includes('novo') || name.includes('nova'))
    return { ...base, state: 'missing', git: null };
  if (name.includes('vazia')) return { ...base, state: 'empty', git: null };
  const parent = parentOf(path);
  if (parent?.endsWith('/loja-api') === true) {
    return { ...base, state: 'inside_repo', git: { root: parent, branch: 'main' } };
  }
  return { ...base, state: 'files', git: null };
}

/** The assistant over the example data: a run kept in memory, a login that only the page can end. */
export function sampleWizardApi(): WizardApi {
  let step: SetupStepId | undefined;
  let preset: string | null = null;
  let finished: 'confirmed' | 'cancelled' | undefined;
  let created = 0;

  const view = (): SetupRunView => {
    const current = step ?? 'detect';
    return {
      id: 'SR1',
      flow: 'first_run',
      state: finished ?? 'active',
      step: current,
      steps: [...SAMPLE_STEPS],
      done: [],
      prompt: finished === undefined ? samplePrompt(current, preset) : null,
      result:
        finished === 'confirmed'
          ? { preset: 'balanced', executors: [], written: ['roles.preset'] }
          : null,
      createdAt: 0,
      updatedAt: 0,
      finishedAt: finished === undefined ? null : 0,
    };
  };
  const move = (delta: number): SetupRunView => {
    const at = SAMPLE_STEPS.indexOf(step ?? 'detect');
    step = SAMPLE_STEPS[Math.min(SAMPLE_STEPS.length - 1, Math.max(0, at + delta))];
    return view();
  };

  return {
    setup: {
      overview: () =>
        Promise.resolve({
          firstRunNeeded: true,
          flows: [
            {
              flow: 'first_run',
              steps: [...SAMPLE_STEPS],
              active: step === undefined ? null : view(),
              lastFinished: null,
            },
          ],
        }),
      start: () => {
        step = 'detect';
        finished = undefined;
        return Promise.resolve(view());
      },
      submit: (_runId, body) => {
        if (body.step === 'preset') preset = body.input.preset;
        return Promise.resolve(move(1));
      },
      back: () => Promise.resolve(move(-1)),
      confirm: () => {
        finished = 'confirmed';
        return Promise.resolve(view());
      },
      cancel: () => {
        finished = 'cancelled';
        return Promise.resolve(view());
      },
    },
    login: {
      startLogin: (profileId) => Promise.resolve(sampleLogin(profileId)),
      submitLoginCode: () => Promise.resolve(),
      cancelLogin: () => Promise.resolve(),
    },
    inspect: (path) => Promise.resolve(sampleInspect(path)),
    createProject: (body) => {
      created += 1;
      return Promise.resolve({
        scenario: sampleScenario(body, `sample-${String(created)}`),
        cursor: 0,
        lastEventId: 0,
      });
    },
  };
}
