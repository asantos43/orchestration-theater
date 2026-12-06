// SPDX-License-Identifier: MPL-2.0
import type { SetupModel, SetupModels, SetupRunView } from '@otheater/protocol';
import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../../../errors.js';
import {
  choiceOf,
  modelEffortAdded,
  modelEffortToggled,
  modelPickStart,
} from '../../setup/model-pick.js';
import type { SettingsSetup } from './api.js';
import {
  effortStartModeOf,
  modelPickModeOf,
  modelsAfterLoginOf,
  modelsReadOf,
  opensModelsAfterLogin,
  quotaShowOf,
  readModels,
  registerModels,
  toggleModel,
} from './model-register.js';

/*
 * The part of the list of models that is not about a screen (N324, part B2; issue #619): when the list
 * opens after a login, what reading the models gives, and what writing the checked ones gives. A fake
 * of the routes of the assistant stands in for the daemon.
 */

const PROFILE = 'codex/main';

function model(id: string, extra: Partial<SetupModel> = {}): SetupModel {
  return {
    id,
    name: null,
    family: null,
    efforts: [],
    local: false,
    contextWindow: null,
    floating: null,
    preset: [],
    registered: [],
    ...extra,
  };
}

function found(extra: Partial<SetupModels> = {}): SetupModels {
  return {
    profileId: PROFILE,
    kind: 'token_plan',
    login: 'logged_in',
    preset: 'balanced',
    catalog: 'listed',
    reason: null,
    models: [model('gpt-a', { preset: [{ id: 'gpt-a-high', effort: 'high' }] }), model('gpt-b')],
    notes: [],
    ...extra,
  };
}

function conflict(): ApiRequestError {
  return new ApiRequestError({
    status: 409,
    body: { code: 'conflict', message: 'a run is open' },
  });
}

/** What the run says after the step of the account: the Executors the preset found for it. */
function atAccount(): SetupRunView {
  return {
    id: 'run-1',
    done: [
      {
        step: 'account',
        input: { profileId: PROFILE },
        output: {
          profile: { profileId: PROFILE },
          discovered: [{ id: 'gpt-a-high', profileId: PROFILE, model: 'gpt-a', effort: 'high' }],
          notes: [],
        },
      },
    ],
  } as unknown as SetupRunView;
}

function atReview(executors: readonly string[]): SetupRunView {
  return {
    id: 'run-1',
    done: [],
    prompt: { step: 'review', plan: { executors: executors.map((id) => ({ id })) } },
  } as unknown as SetupRunView;
}

interface FakeSetup extends SettingsSetup {
  readonly calls: string[];
}

function fakeSetup(
  options: {
    readonly models?: SetupModels | Error;
    readonly start?: Error;
    readonly submit?: (step: string) => SetupRunView | Error;
    readonly confirm?: SetupRunView | Error;
  } = {},
): FakeSetup {
  const calls: string[] = [];
  const settle = <T>(value: T | Error): Promise<T> =>
    value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  return {
    calls,
    models: () => settle(options.models ?? found()),
    start: () => {
      calls.push('start');
      return options.start === undefined
        ? Promise.resolve({ id: 'run-1' } as SetupRunView)
        : Promise.reject(options.start);
    },
    submit: (_runId, body) => {
      calls.push(`submit:${body.step}`);
      const answer =
        options.submit?.(body.step) ?? (body.step === 'account' ? atAccount() : atReview(['x']));
      return settle(answer);
    },
    confirm: () => {
      calls.push('confirm');
      return settle(
        options.confirm ??
          ({
            result: { executors: ['gpt-b-high'] },
          } as unknown as SetupRunView),
      );
    },
    cancel: () => {
      calls.push('cancel');
      return Promise.resolve({} as SetupRunView);
    },
  };
}

describe('the configuration of the list', () => {
  it('reads the two keys of ui, with their defaults', () => {
    expect(modelsAfterLoginOf({})).toBe('empty');
    expect(modelPickModeOf({})).toBe('preset');
    expect(modelsAfterLoginOf(undefined)).toBe('empty');
    const config = {
      ui: { settingsTab: { modelsAfterLogin: 'always' }, setup: { modelPick: 'all' } },
    };
    expect(modelsAfterLoginOf(config)).toBe('always');
    expect(modelPickModeOf(config)).toBe('all');
  });

  it('reads ui.setup.effortStart (N449), `preset` by default and for a mode it does not know', () => {
    expect(effortStartModeOf({})).toBe('preset');
    expect(effortStartModeOf(undefined)).toBe('preset');
    expect(effortStartModeOf({ ui: { setup: { effortStart: 'high' } } })).toBe('high');
    expect(effortStartModeOf({ ui: { setup: { effortStart: 'medium' } } })).toBe('medium');
    expect(effortStartModeOf({ ui: { setup: { effortStart: 'low' } } })).toBe('preset');
  });
});

describe('quotaShowOf (ui.quota.show, N443)', () => {
  it('is remaining by default', () => {
    expect(quotaShowOf({})).toBe('remaining');
    expect(quotaShowOf(undefined)).toBe('remaining');
    expect(quotaShowOf({ ui: {} })).toBe('remaining');
    expect(quotaShowOf({ ui: { quota: {} } })).toBe('remaining');
  });

  it('reads the two modes', () => {
    expect(quotaShowOf({ ui: { quota: { show: 'remaining' } } })).toBe('remaining');
    expect(quotaShowOf({ ui: { quota: { show: 'used' } } })).toBe('used');
  });

  it('falls back to the default on a value it does not understand', () => {
    expect(quotaShowOf({ ui: { quota: { show: 'left' } } })).toBe('remaining');
    expect(quotaShowOf({ ui: { quota: { show: 7 } } })).toBe('remaining');
    expect(quotaShowOf({ ui: { quota: 'used' } })).toBe('remaining');
    expect(quotaShowOf('used')).toBe('remaining');
  });
});

describe('opensModelsAfterLogin', () => {
  const mine = [{ profileId: PROFILE }];
  const others = [{ profileId: 'claude-code/main' }];
  const base = { profileId: PROFILE, added: false, worked: true } as const;

  it('opens after the login of an account just added, in every mode, even a failed one', () => {
    for (const mode of ['added', 'empty', 'always'] as const) {
      expect(opensModelsAfterLogin({ ...base, mode, added: true, executors: mine })).toBe(true);
      expect(
        opensModelsAfterLogin({ ...base, mode, added: true, worked: false, executors: mine }),
      ).toBe(true);
    }
  });

  it('opens with `empty` only when the account has no Executor yet', () => {
    expect(opensModelsAfterLogin({ ...base, mode: 'empty', executors: others })).toBe(true);
    expect(opensModelsAfterLogin({ ...base, mode: 'empty', executors: [] })).toBe(true);
    expect(opensModelsAfterLogin({ ...base, mode: 'empty', executors: mine })).toBe(false);
    expect(opensModelsAfterLogin({ ...base, mode: 'empty', executors: undefined })).toBe(false);
  });

  it('opens with `always` after every login that worked, and with `added` never for an old account', () => {
    expect(opensModelsAfterLogin({ ...base, mode: 'always', executors: mine })).toBe(true);
    expect(opensModelsAfterLogin({ ...base, mode: 'added', executors: [] })).toBe(false);
  });

  it('never opens after a login that failed, unless the account was just added', () => {
    for (const mode of ['added', 'empty', 'always'] as const) {
      expect(opensModelsAfterLogin({ ...base, mode, worked: false, executors: [] })).toBe(false);
    }
  });
});

describe('reading the models', () => {
  it('says the account is logged out before anything else', () => {
    expect(modelsReadOf(found({ login: 'logged_out' }), 'preset')).toEqual({ kind: 'logged_out' });
  });

  it('gives the list with the models checked as the mode says', () => {
    const preset = modelsReadOf(found(), 'preset');
    expect(preset.kind === 'pick' ? preset.pick.checked : undefined).toEqual(['gpt-a']);
    const all = modelsReadOf(found(), 'all');
    expect(all.kind === 'pick' ? all.pick.checked : undefined).toEqual(['gpt-a', 'gpt-b']);
    const none = modelsReadOf(found(), 'none');
    expect(none.kind === 'pick' ? none.pick.checked : undefined).toEqual([]);
  });

  it('starts the efforts as ui.setup.effortStart says (N449)', () => {
    const efforts = (read: ReturnType<typeof modelsReadOf>) =>
      read.kind === 'pick' ? read.pick.efforts : undefined;
    const withEfforts = found({
      models: [model('gpt-a', { efforts: ['low', 'medium', 'high'] })],
    });
    expect(efforts(modelsReadOf(withEfforts, 'all'))).toEqual({ 'gpt-a': ['medium'] });
    expect(efforts(modelsReadOf(withEfforts, 'all', 'high'))).toEqual({ 'gpt-a': ['high'] });
  });

  it('says the catalog is unavailable, with the reason', () => {
    expect(
      modelsReadOf(found({ catalog: 'unavailable', reason: 'timeout', models: [] }), 'preset'),
    ).toEqual({ kind: 'unavailable', reason: 'timeout' });
  });

  it('says the client lists no models (assisted or none)', () => {
    expect(modelsReadOf(found({ catalog: 'none', models: [] }), 'preset')).toEqual({
      kind: 'noCatalog',
    });
  });

  it('says every listed model is already an Executor', () => {
    const registered = found({
      models: [model('gpt-a', { registered: ['gpt-a-high'] })],
    });
    expect(modelsReadOf(registered, 'preset')).toEqual({ kind: 'allRegistered' });
    expect(modelsReadOf(found({ catalog: 'assisted', models: [] }), 'preset')).toEqual({
      kind: 'allRegistered',
    });
  });

  it('turns a failing route into `failed`, keeping the error', async () => {
    const error = new Error('daemon down');
    const read = await readModels(fakeSetup({ models: error }), PROFILE, 'preset');
    expect(read).toEqual({ kind: 'failed', error });
  });

  it('reads through the route', async () => {
    const read = await readModels(fakeSetup(), PROFILE, 'all');
    expect(read.kind).toBe('pick');
    // N449: the effort mode goes through to the list.
    const high = await readModels(
      fakeSetup({ models: found({ models: [model('gpt-a', { efforts: ['low', 'high'] })] }) }),
      PROFILE,
      'all',
      'high',
    );
    expect(high.kind === 'pick' ? high.pick.efforts : undefined).toEqual({ 'gpt-a': ['high'] });
  });
});

describe('toggleModel', () => {
  const pick = modelPickStart(
    found({ models: [model('a'), model('b', { registered: ['b-1'] })] }),
    'none',
  );

  it('checks and unchecks an offered model', () => {
    if (pick === undefined) throw new Error('no list');
    const checked = toggleModel(pick, 'a');
    expect(checked.checked).toEqual(['a']);
    expect(toggleModel(checked, 'a').checked).toEqual([]);
  });

  it('leaves alone a registered model and an unknown one', () => {
    if (pick === undefined) throw new Error('no list');
    expect(toggleModel(pick, 'b')).toBe(pick);
    expect(toggleModel(pick, 'nope')).toBe(pick);
  });
});

describe('registering the checked models', () => {
  function choice(checked: readonly string[]) {
    const pick = modelPickStart(found(), 'none');
    if (pick === undefined) throw new Error('no list');
    return choiceOf({ ...pick, checked });
  }

  it('writes nothing, and does not say it is saving, when nothing is checked', async () => {
    const setup = fakeSetup();
    const saving = vi.fn();
    expect(await registerModels(setup, choice([]), saving)).toEqual({ kind: 'none' });
    expect(saving).not.toHaveBeenCalled();
    expect(setup.calls).toEqual([]);
  });

  it('runs account, executors and confirm, in this order, and gives the ids written', async () => {
    const setup = fakeSetup();
    const saving = vi.fn();
    const result = await registerModels(setup, choice(['gpt-b']), saving);
    expect(result).toEqual({ kind: 'registered', ids: ['gpt-b-high'] });
    expect(saving).toHaveBeenCalledTimes(1);
    expect(setup.calls).toEqual(['start', 'submit:account', 'submit:executors', 'confirm']);
  });

  it('gives no ids when the confirmation brings no result', async () => {
    const setup = fakeSetup({ confirm: {} as SetupRunView });
    expect(await registerModels(setup, choice(['gpt-b']))).toEqual({ kind: 'registered', ids: [] });
  });

  it('cancels the run and writes nothing when the plan has no Executor', async () => {
    const setup = fakeSetup({
      submit: (step) => (step === 'account' ? atAccount() : atReview([])),
    });
    expect(await registerModels(setup, choice(['gpt-b']))).toEqual({ kind: 'none' });
    expect(setup.calls).toEqual(['start', 'submit:account', 'submit:executors', 'cancel']);
  });

  it('says `busy` when a run of the flow is open somewhere else, and starts nothing more', async () => {
    const setup = fakeSetup({ start: conflict() });
    expect(await registerModels(setup, choice(['gpt-b']))).toEqual({ kind: 'busy' });
    expect(setup.calls).toEqual(['start']);
  });

  it('says `failed` when the start fails for another reason, with no run to cancel', async () => {
    const error = new Error('down');
    const setup = fakeSetup({ start: error });
    expect(await registerModels(setup, choice(['gpt-b']))).toEqual({ kind: 'failed', error });
    expect(setup.calls).toEqual(['start']);
  });

  it('cancels the run it started when a step fails', async () => {
    const error = new Error('refused');
    const setup = fakeSetup({ submit: (step) => (step === 'account' ? error : atReview(['x'])) });
    expect(await registerModels(setup, choice(['gpt-b']))).toEqual({ kind: 'failed', error });
    expect(setup.calls).toEqual(['start', 'submit:account', 'cancel']);
  });

  it('cancels the run it started when the confirmation fails', async () => {
    const error = new Error('not written');
    const setup = fakeSetup({ confirm: error });
    expect(await registerModels(setup, choice(['gpt-b']))).toEqual({ kind: 'failed', error });
    expect(setup.calls.at(-1)).toBe('cancel');
  });
});

describe('registering a model at more than one effort (N446)', () => {
  it('sends one request per effort selected, and takes the preset one at another effort out', async () => {
    const pick = modelPickStart(
      found({
        models: [
          model('gpt-a', {
            efforts: ['low', 'medium', 'high'],
            preset: [{ id: 'gpt-a-high', effort: 'high' }],
          }),
          model('gpt-b', { efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }),
        ],
      }),
      'all',
    );
    if (pick === undefined) throw new Error('no list');
    // gpt-a: low and medium instead of the preset's high; gpt-b: the default and one more.
    const edited = modelEffortAdded(
      modelEffortToggled(modelEffortToggled(pick, 'gpt-a', 'low'), 'gpt-a', 'high'),
      'gpt-b',
    );
    const bodies: unknown[] = [];
    const base = fakeSetup();
    const setup: SettingsSetup = {
      ...base,
      submit: (runId, body) => {
        bodies.push(body);
        return base.submit(runId, body);
      },
    };
    const choice = choiceOf(modelEffortToggled(edited, 'gpt-a', 'medium'));
    const result = await registerModels(setup, choice);
    expect(result.kind).toBe('registered');
    expect(bodies[1]).toEqual({
      step: 'executors',
      input: {
        executors: [
          { profileId: PROFILE, model: 'gpt-a', effort: 'low', alias: 'gpt-a' },
          { profileId: PROFILE, model: 'gpt-a', effort: 'medium', alias: 'gpt-a' },
          { profileId: PROFILE, model: 'gpt-b', effort: 'medium' },
          { profileId: PROFILE, model: 'gpt-b', effort: 'high' },
        ],
        exclude: ['gpt-a-high'],
        budgets: [],
      },
    });
  });
});
