// SPDX-License-Identifier: MPL-2.0
import type { SetupExecutor, SetupModel, SetupModels, SetupRunView } from '@otheater/protocol';
import type { UiTranslate } from '../../ui/text.js';
import { describe, expect, it } from 'vitest';
import {
  choiceOf,
  modelPickKey,
  modelPickLines,
  effortsStartOf,
  modelEffortAdded,
  modelEffortCycled,
  modelEffortDropped,
  modelEffortToggled,
  modelPickStart,
  seedOfChoices,
  type ModelPick,
} from './model-pick.js';

const ACCOUNT = 'claude-code/work';

function must(pick: ModelPick | undefined): ModelPick {
  if (pick === undefined) throw new Error('no list');
  return pick;
}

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

function found(models: readonly SetupModel[], extra: Partial<SetupModels> = {}): SetupModels {
  return {
    profileId: ACCOUNT,
    kind: 'token_plan',
    login: 'logged_in',
    preset: 'balanced',
    catalog: 'listed',
    reason: null,
    models: [...models],
    notes: [],
    ...extra,
  };
}

const MODELS = [
  model('old', { registered: [`old@${ACCOUNT}`] }),
  model('opus', { name: 'Opus', preset: [{ id: `opus@${ACCOUNT}`, effort: null }] }),
  model('haiku'),
];

function executor(id: string, modelId: string, profileId = ACCOUNT): SetupExecutor {
  return {
    id,
    profileId,
    model: modelId,
    alias: modelId,
    effort: null,
    provider: 'anthropic',
    source: 'discovered',
    presetExpand: true,
    local: null,
  };
}

function runWith(accounts: readonly string[], discovered: readonly SetupExecutor[]): SetupRunView {
  return {
    id: 'setup_run1',
    flow: 'first_run',
    state: 'active',
    step: 'executors',
    steps: ['detect', 'preset', 'executors', 'review'],
    done: [
      {
        step: 'detect',
        input: { accounts: [...accounts] },
        output: { clients: [], profiles: [], accounts: [...accounts] },
      },
      {
        step: 'preset',
        input: { preset: 'balanced' },
        output: { preset: 'balanced', discovered: [...discovered], roles: [], notes: [] },
      },
    ],
    prompt: null,
    result: null,
    createdAt: 0,
    updatedAt: 0,
    finishedAt: null,
  } as unknown as SetupRunView;
}

const t = ((key: string, options?: Record<string, unknown>) =>
  options === undefined ? key : `${key} ${JSON.stringify(options)}`) as unknown as UiTranslate;

describe('the start of the list (ui.setup.modelPick)', () => {
  it('checks the models of the preset, all of them, or none, and never a registered one', () => {
    expect(modelPickStart(found(MODELS), 'preset')?.checked).toEqual(['opus']);
    expect(modelPickStart(found(MODELS), 'all')?.checked).toEqual(['opus', 'haiku']);
    expect(modelPickStart(found(MODELS), 'none')?.checked).toEqual([]);
  });

  it('starts the cursor on the first model that is not registered', () => {
    expect(modelPickStart(found(MODELS), 'preset')?.cursor).toBe(1);
  });

  it('gives no list when there is nothing to choose', () => {
    expect(modelPickStart(found([], { catalog: 'none' }), 'preset')).toBeUndefined();
    expect(modelPickStart(found(MODELS, { catalog: 'unavailable' }), 'preset')).toBeUndefined();
    expect(modelPickStart(found(MODELS.slice(0, 1)), 'all')).toBeUndefined();
  });
});

describe('the keys of the list', () => {
  const start = must(modelPickStart(found(MODELS), 'preset'));

  it('walks inside the list and toggles the model under the cursor', () => {
    const down = modelPickKey(start, 'Down').pick;
    expect(down.cursor).toBe(2);
    expect(modelPickKey(down, 'Down').pick.cursor).toBe(2);
    expect(modelPickKey(modelPickKey(start, 'Up').pick, 'Up').pick.cursor).toBe(0);
    expect(modelPickKey(down, 'Space').pick.checked).toEqual(['opus', 'haiku']);
    expect(modelPickKey(start, 'Space').pick.checked).toEqual([]);
  });

  it('leaves a registered model as it is', () => {
    const onOld = { ...start, cursor: 0 };
    expect(modelPickKey(onOld, 'Space').pick.checked).toEqual(['opus']);
  });

  it('ends with Enter or Esc, and other keys do nothing', () => {
    expect(modelPickKey(start, 'Enter').done).toBe('confirm');
    expect(modelPickKey(start, 'Esc').done).toBe('cancel');
    expect(modelPickKey(start, 'x')).toEqual({ pick: start });
    expect(choiceOf(start)).toEqual({
      profileId: ACCOUNT,
      offered: ['opus', 'haiku'],
      checked: ['opus'],
      efforts: { opus: [], haiku: [] },
    });
  });

  it('draws the marks, the name and the tags', () => {
    const lines = modelPickLines(start, t).map((line) => line.text);
    expect(lines[0]).toContain('setup.models.title');
    expect(lines[1]).toBe('[=] old  setup.models.registered');
    expect(lines[2]).toBe('[x] opus (Opus)  setup.models.inPreset');
    expect(lines[3]).toBe('[ ] haiku');
    expect(lines.at(-1)).toBe('setup.models.keys');
    expect(modelPickLines(start, t)[2]?.selected).toBe(true);
  });

  it('says which ids are aliases the client resolves (N324)', () => {
    const pick = must(
      modelPickStart(
        found([
          model('default', { name: 'Default (recommended)', floating: 'account' }),
          model('opus', { floating: 'family', preset: [{ id: `opus@${ACCOUNT}`, effort: null }] }),
          model('claude-opus-5'),
        ]),
        'preset',
      ),
    );
    const lines = modelPickLines(pick, t).map((line) => line.text);
    expect(lines[1]).toBe('[ ] default (Default (recommended))  setup.models.floating.account');
    expect(lines[2]).toBe('[x] opus  setup.models.floating.family, setup.models.inPreset');
    expect(lines[3]).toBe('[ ] claude-opus-5');
  });
});

describe('what the choices give the step of the Executors [proposta]', () => {
  const discovered = [executor('opus-x', 'opus'), executor('sonnet-x', 'sonnet')];

  it('requests a checked model the preset did not find, and excludes an unchecked one it found', () => {
    const seed = seedOfChoices(runWith([ACCOUNT], discovered), {
      [ACCOUNT]: {
        profileId: ACCOUNT,
        offered: ['opus', 'sonnet', 'haiku'],
        checked: ['sonnet', 'haiku'],
      },
    });
    expect(seed).toEqual({
      executors: [{ profileId: ACCOUNT, model: 'haiku' }],
      exclude: ['opus-x'],
    });
  });

  it('gives nothing for an account the detection left out', () => {
    const seed = seedOfChoices(runWith(['codex/main'], discovered), {
      [ACCOUNT]: { profileId: ACCOUNT, offered: ['opus', 'haiku'], checked: ['haiku'] },
    });
    expect(seed).toEqual({ executors: [], exclude: [] });
  });

  it('does not touch what another account found', () => {
    const other = [executor('opus-y', 'opus', 'claude-code/main')];
    const seed = seedOfChoices(runWith([ACCOUNT, 'claude-code/main'], other), {
      [ACCOUNT]: { profileId: ACCOUNT, offered: ['opus'], checked: [] },
    });
    expect(seed).toEqual({ executors: [], exclude: [] });
  });
});

describe('the efforts of each model (N446)', () => {
  const GPT = model('gpt', {
    efforts: ['low', 'medium', 'high'],
    defaultEffort: 'high',
  });
  const list = found([
    GPT,
    model('mini', { efforts: ['low', 'medium'] }),
    model('plain'),
    model('opus', {
      efforts: ['low', 'medium', 'high'],
      preset: [{ id: `opus-high@${ACCOUNT}`, effort: 'high' }],
    }),
    model('old', { efforts: ['low', 'high'], registered: [`old@${ACCOUNT}`] }),
  ]);

  it('starts on the preset effort, else the catalog default, else medium, else none', () => {
    const start = must(modelPickStart(list, 'all'));
    expect(start.efforts).toEqual({
      gpt: ['high'],
      mini: ['medium'],
      // The catalog lists no effort and suggests none: the daemon decides, as before.
      plain: [],
      opus: ['high'],
    });
    expect(effortsStartOf(model('x', { preset: [{ id: 'x@a', effort: null }] }))).toEqual([]);
    // A suggestion the model does not take is not used.
    expect(effortsStartOf(model('x', { efforts: ['low'], defaultEffort: 'high' }))).toEqual([
      'low',
    ]);
  });

  it('starts on medium or high when ui.setup.effortStart says so and the model takes it (N449)', () => {
    expect(must(modelPickStart(list, 'all', 'preset')).efforts).toEqual(
      must(modelPickStart(list, 'all')).efforts,
    );
    // `medium`: it comes before the catalog's suggestion (gpt) and the first effort (plain);
    // opus, which the preset names at high, keeps the effort of the preset.
    expect(must(modelPickStart(list, 'all', 'medium')).efforts).toEqual({
      gpt: ['medium'],
      mini: ['medium'],
      plain: ['medium'],
      opus: ['high'],
    });
    // `high`: `mini` does not take it and falls back to the order of `preset` (medium).
    expect(must(modelPickStart(list, 'all', 'high')).efforts).toEqual({
      gpt: ['high'],
      mini: ['medium'],
      plain: ['high'],
      opus: ['high'],
    });
    // A model whose catalog lists no effort takes the three the client assumes.
    expect(effortsStartOf(model('x'), 'high')).toEqual(['high']);
    // A model that does not take the effort of the mode: the order of `preset` (the catalog's suggestion).
    expect(effortsStartOf(model('x', { efforts: ['low'], defaultEffort: 'low' }), 'high')).toEqual([
      'low',
    ]);
    // The mode never overrides what the preset gives a model, even when the model takes the mode's effort.
    expect(
      effortsStartOf(
        model('y', {
          efforts: ['low', 'medium', 'high'],
          preset: [{ id: `y-low@${ACCOUNT}`, effort: 'low' }],
        }),
        'high',
      ),
    ).toEqual(['low']);
    expect(
      effortsStartOf(model('n', { preset: [{ id: `n@${ACCOUNT}`, effort: null }] }), 'high'),
    ).toEqual([]);
    expect(effortsStartOf(model('z', { efforts: ['xhigh', 'max'] }), 'high')).toEqual(['xhigh']);
  });

  it('toggles an effort: more than one can be selected, the last one stays', () => {
    const start = must(modelPickStart(list, 'all'));
    const two = modelEffortToggled(start, 'gpt', 'low');
    expect(two.efforts.gpt).toEqual(['low', 'high']);
    expect(modelEffortToggled(two, 'gpt', 'high').efforts.gpt).toEqual(['low']);
    expect(modelEffortToggled(start, 'gpt', 'high')).toBe(start);
    // An effort the model does not take, and a registered model, change nothing.
    expect(modelEffortToggled(start, 'mini', 'high')).toBe(start);
    expect(modelEffortToggled(start, 'old', 'low')).toBe(start);
    expect(modelEffortToggled(start, 'plain', 'medium').efforts.plain).toEqual(['medium']);
  });

  it('cycles the effort of the model on the row with the keys, adds and drops others', () => {
    const start = { ...must(modelPickStart(list, 'all')), cursor: 0 };
    const right = modelPickKey(start, 'Right').pick;
    expect(right.efforts.gpt).toEqual(['low']);
    expect(modelPickKey(right, 'E').pick.efforts.gpt).toEqual(['medium']);
    expect(modelPickKey(right, 'Left').pick.efforts.gpt).toEqual(['high']);
    const plus = modelPickKey(modelPickKey(start, 'Left').pick, '+').pick;
    expect(plus.efforts.gpt).toEqual(['medium', 'high']);
    // The TUI names the plus key `Plus`.
    expect(modelPickKey(modelPickKey(start, 'Left').pick, 'Plus').pick.efforts.gpt).toEqual([
      'medium',
      'high',
    ]);
    expect(modelPickKey(modelPickKey(plus, '+').pick, '+').pick.efforts.gpt).toEqual([
      'low',
      'medium',
      'high',
    ]);
    expect(modelPickKey(plus, '-').pick.efforts.gpt).toEqual(['medium']);
    expect(modelPickKey(modelPickKey(plus, '-').pick, '-').pick.efforts.gpt).toEqual(['medium']);
    // The cursor on a registered row: the keys do nothing.
    const onOld = { ...start, cursor: 4 };
    expect(modelPickKey(onOld, 'E').pick).toBe(onOld);
    expect(modelEffortCycled(start, 'plain', 1).efforts.plain).toEqual(['low']);
    expect(modelEffortAdded(start, 'plain').efforts.plain).toEqual(['low']);
    expect(modelEffortDropped(start, 'plain')).toBe(start);
  });

  it('draws the efforts of a checked model and keeps them in the choice', () => {
    const start = must(modelPickStart(list, 'preset'));
    const lines = modelPickLines(modelEffortToggled(start, 'opus', 'low'), t).map(
      (line) => line.text,
    );
    expect(lines.find((line) => line.includes(' opus'))).toContain(
      'setup.models.effort {"efforts":"low, high"}',
    );
    // An unchecked model shows none.
    expect(lines.find((line) => line.includes(' gpt'))).not.toContain('setup.models.effort');
    expect(choiceOf(modelEffortToggled(start, 'opus', 'low')).efforts).toMatchObject({
      opus: ['low', 'high'],
      gpt: ['high'],
    });
  });
});

describe('what the efforts give the step of the Executors (N446)', () => {
  const high = { ...executor('opus-high@claude-code/work', 'opus'), alias: 'opus', effort: 'high' };
  const run = runWith([ACCOUNT], [high]);

  it('requests one Executor per effort selected that the preset did not find, with its alias', () => {
    const seed = seedOfChoices(run, {
      [ACCOUNT]: {
        profileId: ACCOUNT,
        offered: ['opus', 'haiku'],
        checked: ['opus', 'haiku'],
        efforts: { opus: ['low', 'high'], haiku: ['medium', 'high'] },
      },
    });
    expect(seed).toEqual({
      executors: [
        { profileId: ACCOUNT, model: 'opus', effort: 'low', alias: 'opus' },
        { profileId: ACCOUNT, model: 'haiku', effort: 'medium' },
        { profileId: ACCOUNT, model: 'haiku', effort: 'high' },
      ],
      exclude: [],
    });
  });

  it('excludes what the preset found at an effort that is not selected anymore', () => {
    const seed = seedOfChoices(run, {
      [ACCOUNT]: {
        profileId: ACCOUNT,
        offered: ['opus'],
        checked: ['opus'],
        efforts: { opus: ['medium'] },
      },
    });
    expect(seed).toEqual({
      executors: [{ profileId: ACCOUNT, model: 'opus', effort: 'medium', alias: 'opus' }],
      exclude: ['opus-high@claude-code/work'],
    });
  });

  it('keeps the preset as it is when no effort is chosen, and an unchecked model is excluded', () => {
    expect(
      seedOfChoices(run, {
        [ACCOUNT]: {
          profileId: ACCOUNT,
          offered: ['opus'],
          checked: ['opus'],
          efforts: { opus: [] },
        },
      }),
    ).toEqual({ executors: [], exclude: [] });
    expect(
      seedOfChoices(run, {
        [ACCOUNT]: {
          profileId: ACCOUNT,
          offered: ['opus'],
          checked: [],
          efforts: { opus: ['high'] },
        },
      }),
    ).toEqual({ executors: [], exclude: ['opus-high@claude-code/work'] });
  });
});
