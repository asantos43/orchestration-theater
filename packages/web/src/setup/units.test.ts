// SPDX-License-Identifier: MPL-2.0
import type { SetupApi } from '@otheater/client';
import type {
  ApiScenario,
  InspectFolderResult,
  SetupDetectedProfile,
  SetupRunView,
  SetupStepId,
  SetupStepSubmission,
} from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETUP_WEB_CONFIG, setupConfigFrom } from './config.js';
import {
  crumbsOf,
  EMPTY_PROJECT_DRAFT,
  folderName,
  folderSuggestions,
  gitSwitchShown,
  gitSwitchStart,
  hasGit,
  initFor,
  joinPath,
  outcomeOf,
  parentOf,
  projectBody,
  projectReady,
  withInspected,
} from './project.js';
import { sampleInspect, sampleWizardApi, SAMPLE_FOLDERS } from './api.js';
import {
  accountReady,
  accountState,
  advanceToReview,
  autoSubmission,
  backsTo,
  backToStep,
  clientsOf,
  gateOf,
  hasSecurityStep,
  nextStep,
  openFirstRun,
  planOf,
  presetNameOf,
  presetOptionsOf,
  presetStart,
  previousStep,
  profilesOf,
  readyAccounts,
  wizardIndex,
} from './wizard.js';

function inspected(
  state: InspectFolderResult['state'],
  extra: Partial<InspectFolderResult> = {},
): InspectFolderResult {
  const hasRepo = state === 'repo' || state === 'inside_repo';
  return {
    path: '/work/app',
    state,
    git: hasRepo ? { root: '/work/app', branch: 'main' } : null,
    initMode: 'ask',
    emptyMode: 'ask',
    ...extra,
  };
}

describe('the path of the folder', () => {
  it('cuts a path in crumbs from its root', () => {
    expect(crumbsOf('/a/b')).toEqual([
      { label: '/', path: '/' },
      { label: 'a', path: '/a' },
      { label: 'b', path: '/a/b' },
    ]);
    expect(crumbsOf('C:\\dev\\app').map((crumb) => crumb.path)).toEqual([
      'C:\\',
      'C:\\dev',
      'C:\\dev\\app',
    ]);
    expect(crumbsOf('~/x').map((crumb) => crumb.path)).toEqual(['~', '~/x']);
    expect(crumbsOf('')).toEqual([]);
    expect(crumbsOf('/')).toEqual([{ label: '/', path: '/' }]);
  });

  it('finds the parent, the name and joins a subfolder', () => {
    expect(parentOf('/a/b')).toBe('/a');
    expect(parentOf('/a')).toBe('/');
    expect(parentOf('/')).toBeUndefined();
    expect(folderName('/a/b')).toBe('b');
    expect(folderName('')).toBe('');
    expect(joinPath('/a', 'novo')).toBe('/a/novo');
    expect(joinPath('/', ' x/ ')).toBe('/x');
    expect(joinPath('C:\\a', 'b')).toBe('C:\\a\\b');
  });

  it('suggests the folders of the projects and the folders that hold them, with no repeats', () => {
    const scenario = (folder: string): ApiScenario =>
      ({ id: folder, folder }) as unknown as ApiScenario;
    expect(
      folderSuggestions([scenario('/p/b'), scenario('/p/a'), scenario('/p/a'), scenario('')]),
    ).toEqual(['/p', '/p/a', '/p/b']);
    expect(folderSuggestions([])).toEqual([]);
  });
});

describe('git in the new project', () => {
  it('says where git is and when the switch is drawn', () => {
    expect(hasGit(inspected('repo'))).toBe(true);
    expect(hasGit(inspected('inside_repo'))).toBe(true);
    expect(hasGit(inspected('files'))).toBe(false);
    expect(gitSwitchShown(inspected('files'), 'ask')).toBe(true);
    expect(gitSwitchShown(inspected('files'), 'always')).toBe(false);
    expect(gitSwitchShown(inspected('files'), 'never')).toBe(false);
    expect(gitSwitchShown(inspected('repo'), 'ask')).toBe(false);
    expect(gitSwitchStart('ask')).toBe(true);
    expect(gitSwitchStart('always')).toBe(true);
    expect(gitSwitchStart('never')).toBe(false);
  });

  it('chooses the init from the folder, the key and the switch', () => {
    expect(initFor(inspected('files'), 'ask', true)).toBe('empty_commit');
    expect(initFor(inspected('empty'), 'ask', true)).toBe('empty_repo');
    expect(initFor(inspected('missing'), 'always', false)).toBe('empty_repo');
    expect(initFor(inspected('files'), 'ask', false)).toBeUndefined();
    expect(initFor(inspected('files'), 'never', true)).toBeUndefined();
    expect(initFor(inspected('repo'), 'always', true)).toBeUndefined();
  });

  it('tells what the daemon does with no init', () => {
    expect(outcomeOf(inspected('files'), 'empty_commit')).toBe('open');
    expect(outcomeOf(inspected('repo'), undefined)).toBe('open');
    expect(outcomeOf(inspected('files', { initMode: 'refuse' }), undefined)).toBe('refuse');
    expect(outcomeOf(inspected('files', { initMode: 'ask' }), undefined)).toBe('ask');
    expect(outcomeOf(inspected('files', { initMode: 'commit_all' }), undefined)).toBe('open');
    expect(outcomeOf(inspected('empty', { emptyMode: 'refuse' }), undefined)).toBe('refuse');
    expect(outcomeOf(inspected('missing', { emptyMode: 'ask' }), undefined)).toBe('ask');
    expect(outcomeOf(inspected('empty', { emptyMode: 'empty_repo' }), undefined)).toBe('open');
  });

  it('builds the draft and the body of the scenario', () => {
    expect(projectReady(EMPTY_PROJECT_DRAFT, 'ask')).toBe(false);
    expect(projectBody(EMPTY_PROJECT_DRAFT, 'ask')).toBeUndefined();

    const found = inspected('files');
    const draft = withInspected(EMPTY_PROJECT_DRAFT, found, 'ask', false);
    expect(draft).toEqual({ inspected: found, name: 'app', switchOn: true });
    expect(projectReady(draft, 'ask')).toBe(true);
    expect(projectBody(draft, 'ask')).toEqual({
      type: 'project',
      repo: '/work/app',
      name: 'app',
      init: 'empty_commit',
    });

    // A name the person typed stays; one the person erased comes back from the folder.
    expect(withInspected({ ...draft, name: 'minha' }, found, 'ask', true).name).toBe('minha');
    expect(withInspected({ ...draft, name: ' ' }, found, 'ask', true).name).toBe('app');

    // The switch is off in `never`; the body has no init, and an `ask` of the daemon keeps the step shut? No: it goes.
    const never = withInspected(EMPTY_PROJECT_DRAFT, found, 'never', false);
    expect(never.switchOn).toBe(false);
    expect(projectBody(never, 'never')).toEqual({
      type: 'project',
      repo: '/work/app',
      name: 'app',
    });

    // A refusal of the daemon shuts the step; a name left empty too.
    const refused = withInspected(
      EMPTY_PROJECT_DRAFT,
      inspected('files', { initMode: 'refuse' }),
      'never',
      false,
    );
    expect(projectReady(refused, 'never')).toBe(false);
    expect(projectReady({ ...draft, name: '  ' }, 'ask')).toBe(false);
  });

  it('keeps the example data coherent', () => {
    expect(sampleInspect('/home/dev/projetos/loja-api').state).toBe('repo');
    expect(sampleInspect('/home/dev/projetos/site-novo').state).toBe('missing');
    expect(sampleInspect('/home/dev/vazia').state).toBe('empty');
    expect(sampleInspect('/home/dev/projetos/loja-api/src').state).toBe('inside_repo');
    expect(sampleInspect('/home/dev/outra').state).toBe('files');
    expect(SAMPLE_FOLDERS.length).toBeGreaterThan(0);
  });
});

describe('the keys of the assistant', () => {
  it('reads the flat configuration and falls back to the defaults', () => {
    expect(DEFAULT_SETUP_WEB_CONFIG).toEqual({
      gitInit: 'ask',
      firstRun: 'auto',
      project: 'optional',
    });
    expect(setupConfigFrom({})).toEqual(DEFAULT_SETUP_WEB_CONFIG);
    expect(
      setupConfigFrom({
        'web.setup.git_init': 'never',
        'web.setup.first_run': 'manual',
        'web.setup.project': 'required',
      }),
    ).toEqual({ gitInit: 'never', firstRun: 'manual', project: 'required' });
    expect(setupConfigFrom({ 'web.setup.project': 'optional' }).project).toBe('optional');
    expect(
      setupConfigFrom({
        'web.setup.git_init': 'bogus',
        'web.setup.first_run': 3,
        'web.setup.project': 'never',
      }),
    ).toEqual(DEFAULT_SETUP_WEB_CONFIG);
  });
});

// ---- the assistant ---------------------------------------------------------------------------

function profile(
  profileId: string,
  extra: Partial<SetupDetectedProfile> = {},
): SetupDetectedProfile {
  return {
    profileId,
    client: 'claude-code',
    kind: 'token_plan',
    state: 'active',
    hasSecret: false,
    login: 'logged_out',
    usable: false,
    ...extra,
  };
}

function run(
  step: SetupStepId,
  steps: readonly SetupStepId[] = ['detect', 'preset', 'executors', 'review'],
  id = 'SR1',
): SetupRunView {
  const prompts: Record<string, SetupRunView['prompt']> = {
    detect: {
      step: 'detect',
      clients: [{ client: 'claude-code', installed: true }],
      profiles: [profile('claude-code/a')],
    },
    preset: { step: 'preset', current: null, options: ['quality', 'balanced', 'economical'] },
    review: {
      step: 'review',
      plan: {
        flow: 'first_run',
        preset: 'balanced',
        roles: [],
        executors: [],
        budgets: [],
        writes: [],
        notes: [],
      },
    },
  };
  return {
    id,
    flow: 'first_run',
    state: 'active',
    step,
    steps: [...steps],
    done: [],
    prompt: prompts[step] ?? null,
    result: null,
    createdAt: 0,
    updatedAt: 0,
    finishedAt: null,
  };
}

/** A fake of the routes of the assistant that records the calls and walks the run like the daemon. */
function fakeSetup(initial: SetupRunView | null, steps?: readonly SetupStepId[]) {
  const calls: string[] = [];
  const submissions: SetupStepSubmission[] = [];
  let active = initial;
  let conflicts = 0;
  const order = steps ?? initial?.steps ?? ['detect', 'preset', 'executors', 'review'];
  const at = (delta: number, from: SetupRunView): SetupRunView => {
    const next = order[order.indexOf(from.step) + delta];
    return run(next ?? from.step, order, from.id);
  };
  const setup: SetupApi = {
    overview: () => {
      calls.push('overview');
      return Promise.resolve({
        firstRunNeeded: true,
        flows: [{ flow: 'first_run', steps: [...order], active, lastFinished: null }],
      });
    },
    start: () => {
      calls.push('start');
      if (conflicts > 0) {
        conflicts -= 1;
        active = run('detect', order);
        return Promise.reject(new Error('conflict'));
      }
      active = run('detect', order);
      return Promise.resolve(active);
    },
    submit: (_id, body) => {
      calls.push(`submit:${body.step}`);
      submissions.push(body);
      active = at(1, active ?? run('detect', order));
      return Promise.resolve(active);
    },
    back: () => {
      calls.push('back');
      active = at(-1, active ?? run('detect', order));
      return Promise.resolve(active);
    },
    confirm: () => Promise.resolve(run('review', order)),
    cancel: () => Promise.resolve(run('review', order)),
  };
  return {
    setup,
    calls,
    submissions,
    raceOnStart() {
      conflicts = 1;
      active = null;
    },
  };
}

describe('the pages of the assistant', () => {
  it('walks the five steps of the mockup', () => {
    expect(wizardIndex('project')).toBe(2);
    expect(previousStep('detect')).toBeUndefined();
    expect(previousStep('project')).toBe('accounts');
    expect(nextStep('preset')).toBe('review');
    expect(nextStep('review')).toBeUndefined();
  });

  it('tells the state of an account and which count as ready', () => {
    const none = new Set<string>();
    expect(accountState(profile('a'), none, none)).toBe('logged_out');
    expect(accountState(profile('a', { login: 'logged_in' }), none, none)).toBe('logged_in');
    expect(accountState(profile('a', { login: 'unknown' }), none, none)).toBe('unknown');
    expect(accountState(profile('a', { kind: 'api', hasSecret: true }), none, none)).toBe('key');
    expect(accountState(profile('a', { kind: 'api', hasSecret: false }), none, none)).toBe(
      'logged_out',
    );
    expect(accountState(profile('a'), new Set(['a']), none)).toBe('logged_in');
    expect(accountState(profile('a'), new Set(['a']), new Set(['a']))).toBe('pending');
    expect(accountReady('key')).toBe(true);
    expect(accountReady('logged_in')).toBe(true);
    expect(accountReady('unknown')).toBe(false);
    expect(accountReady('pending')).toBe(false);
    expect(accountReady('logged_out')).toBe(false);
  });

  it('lists the accounts that are ready, in the order of the daemon', () => {
    const profiles = [
      profile('a', { login: 'logged_in' }),
      profile('b'),
      profile('c', { kind: 'api', hasSecret: true }),
      profile('d'),
    ];
    expect(readyAccounts(profiles, new Set())).toEqual(['a', 'c']);
    expect(readyAccounts(profiles, new Set(['d']))).toEqual(['a', 'c', 'd']);
    expect(readyAccounts([], new Set())).toEqual([]);
  });

  it('reads the prompts of the run', () => {
    expect(profilesOf(run('detect')).map((entry) => entry.profileId)).toEqual(['claude-code/a']);
    expect(clientsOf(run('detect'))).toHaveLength(1);
    expect(profilesOf(run('preset'))).toEqual([]);
    expect(profilesOf(undefined)).toEqual([]);
    expect(clientsOf(undefined)).toEqual([]);
    expect(planOf(run('review'))?.flow).toBe('first_run');
    expect(planOf(run('detect'))).toBeUndefined();
    expect(presetOptionsOf(run('preset'))).toEqual(['quality', 'balanced', 'economical']);
    expect(presetOptionsOf(run('detect'))).toEqual([]);
  });

  it('starts the preset page on the file, else on balanced, else on the first option', () => {
    expect(presetStart(run('detect'))).toBeUndefined();
    expect(presetStart(run('preset'))).toBe('balanced');
    const current = run('preset');
    expect(
      presetStart({
        ...current,
        prompt: { step: 'preset', current: 'quality', options: ['quality', 'balanced'] },
      }),
    ).toBe('quality');
    expect(
      presetStart({
        ...current,
        prompt: { step: 'preset', current: null, options: ['economical'] },
      }),
    ).toBe('economical');
    expect(presetNameOf('quality')).toBe('quality');
    expect(presetNameOf('turbo')).toBeUndefined();
    expect(presetNameOf(undefined)).toBeUndefined();
  });

  it('counts the steps back and sees the security question', () => {
    const steps: SetupStepId[] = ['detect', 'preset', 'security', 'executors', 'review'];
    expect(backsTo(run('review', steps), 'detect')).toBe(4);
    expect(backsTo(run('preset', steps), 'preset')).toBe(0);
    expect(backsTo(run('detect', steps), 'review')).toBe(0);
    expect(backsTo(run('detect'), 'security')).toBe(0);
    expect(hasSecurityStep(run('detect', steps))).toBe(true);
    expect(hasSecurityStep(run('detect'))).toBe(false);
  });

  it('answers the steps the page has nothing to ask at', () => {
    expect(autoSubmission(run('executors'), false)).toEqual({
      step: 'executors',
      input: { executors: [], budgets: [], exclude: [], roles: [] },
    });
    expect(autoSubmission({ ...run('detect'), step: 'security' }, true)).toEqual({
      step: 'security',
      input: { warn: true },
    });
    expect(autoSubmission(run('review'), false)).toBeUndefined();
  });

  it('shuts a step with its gate', () => {
    const open = { ready: 1, projectReady: true, preset: 'balanced' };
    expect(gateOf('accounts', { ...open, ready: 0 })).toBe('accounts');
    expect(gateOf('accounts', open)).toBeUndefined();
    expect(gateOf('project', { ...open, projectReady: false })).toBe('project');
    // An empty path does not open the step in either mode of web.setup.project: Pular is the way out (N442).
    expect(
      gateOf('project', { ...open, projectReady: projectReady(EMPTY_PROJECT_DRAFT, 'ask') }),
    ).toBe('project');
    expect(gateOf('preset', { ...open, preset: undefined })).toBe('preset');
    expect(gateOf('detect', { ready: 0, projectReady: false, preset: undefined })).toBeUndefined();
    expect(gateOf('review', { ready: 0, projectReady: false, preset: undefined })).toBeUndefined();
  });
});

describe('the run over the routes of the assistant', () => {
  it('starts a run when none is active', async () => {
    const fake = fakeSetup(null);
    const opened = await openFirstRun(fake.setup);
    expect(opened.step).toBe('detect');
    expect(fake.calls).toEqual(['overview', 'start']);
  });

  it('resumes the active run and brings it back to detect', async () => {
    const fake = fakeSetup(run('review'));
    const opened = await openFirstRun(fake.setup);
    expect(opened.step).toBe('detect');
    expect(fake.calls).toEqual(['overview', 'back', 'back', 'back']);
  });

  it('picks up the run another page started in between', async () => {
    const fake = fakeSetup(null);
    fake.raceOnStart();
    const opened = await openFirstRun(fake.setup);
    expect(opened.step).toBe('detect');
    expect(fake.calls).toEqual(['overview', 'start', 'overview']);
  });

  it('gives the error back when the start fails and no run exists', async () => {
    const setup: SetupApi = {
      ...fakeSetup(null).setup,
      start: () => Promise.reject(new Error('boom')),
    };
    await expect(openFirstRun(setup)).rejects.toThrow('boom');
  });

  it('goes back one step at a time', async () => {
    const fake = fakeSetup(run('executors'));
    const got = await backToStep(fake.setup, run('executors'), 'detect');
    expect(got.step).toBe('detect');
    expect(fake.calls).toEqual(['back', 'back']);
    expect(await backToStep(fake.setup, run('detect'), 'detect')).toMatchObject({ step: 'detect' });
  });

  it('answers preset, then security and executors, until review', async () => {
    const steps: SetupStepId[] = ['detect', 'preset', 'security', 'executors', 'review'];
    const fake = fakeSetup(run('preset', steps), steps);
    const got = await advanceToReview(fake.setup, run('preset', steps), 'economical', true);
    expect(got.step).toBe('review');
    expect(fake.calls).toEqual(['submit:preset', 'submit:security', 'submit:executors']);
    expect(fake.submissions[0]).toEqual({ step: 'preset', input: { preset: 'economical' } });
    expect(fake.submissions[1]).toEqual({ step: 'security', input: { warn: true } });
  });

  it('stops at a step it does not know', async () => {
    const steps: SetupStepId[] = ['detect', 'preset', 'review'];
    const fake = fakeSetup(run('preset', steps), steps);
    const setup: SetupApi = {
      ...fake.setup,
      submit: () => Promise.resolve({ ...run('detect', steps), step: 'detect' }),
    };
    const got = await advanceToReview(setup, run('preset', steps), 'balanced', false);
    expect(got.step).toBe('detect');
  });
});

describe('the assistant over the example data', () => {
  it('keeps a run in memory from detect to the confirmation', async () => {
    const api = sampleWizardApi();
    const overview = await api.setup.overview();
    expect(overview.firstRunNeeded).toBe(true);
    expect(overview.flows[0]?.active).toBeNull();

    const started = await api.setup.start('first_run');
    expect(started.step).toBe('detect');
    expect(profilesOf(started)).toHaveLength(3);

    const atPreset = await api.setup.submit(started.id, {
      step: 'detect',
      input: { accounts: [] },
    });
    expect(atPreset.step).toBe('preset');
    const reached = await advanceToReview(api.setup, atPreset, 'quality', false);
    expect(reached.step).toBe('review');
    expect(planOf(reached)?.preset).toBe('quality');

    const done = await api.setup.confirm(reached.id);
    expect(done.state).toBe('confirmed');
  });

  it('resumes the run it already has', async () => {
    const api = sampleWizardApi();
    await api.setup.start('first_run');
    const opened = await openFirstRun(api.setup);
    expect(opened.step).toBe('detect');
  });

  it('shows the three modes of login and opens a fake project', async () => {
    const api = sampleWizardApi();
    expect(await api.login.startLogin('opencode/zen')).toMatchObject({
      status: 'local',
      mode: 'terminal',
    });
    expect(await api.login.startLogin('codex/trabalho')).toMatchObject({
      mode: 'device_code',
      code: 'WXYZ-1234',
    });
    expect(await api.login.startLogin('claude-code/pessoal')).toMatchObject({
      mode: 'browser',
      takesCode: true,
    });
    const first = await api.createProject({ type: 'project', repo: '/home/dev/x' }, 'k1');
    const second = await api.createProject(
      { type: 'project', repo: '/home/dev/y', name: 'Y' },
      'k2',
    );
    expect(first.scenario.name).toBe('x');
    expect(second.scenario.name).toBe('Y');
    expect(first.scenario.id).not.toBe(second.scenario.id);
  });
});
