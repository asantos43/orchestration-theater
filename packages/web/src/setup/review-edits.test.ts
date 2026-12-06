// SPDX-License-Identifier: MPL-2.0
import type { SetupApi } from '@otheater/client';
import type { SetupPlan, SetupRunView, SetupStepId, SetupStepSubmission } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import { itemsOf, newItem, withAdded } from '../panes/settings/role-editor-model.js';
import {
  editsToInput,
  executorsOfPlan,
  roleIdsOf,
  withRoleEdit,
  type ReviewEdits,
} from './review.js';
import { applyReviewEdits } from './wizard.js';

/*
 * The lists edited on the page Confirmar (N448, issue #630): what the page keeps, and what it answers
 * to the daemon when the person confirms. Nothing goes to the daemon before that.
 */

const PROFILE = 'codex/main';

const PLAN = {
  flow: 'first_run',
  preset: 'balanced',
  roles: [
    { role: 'author', executors: ['gpt-a-high@codex/main'], whenExhausted: 'next' },
    { role: 'reviewer', executors: ['gpt-b-medium@codex/main'], whenExhausted: 'next' },
  ],
  executors: [
    {
      id: 'gpt-a-high@codex/main',
      profileId: PROFILE,
      model: 'gpt-a',
      alias: 'gpt-a',
      effort: 'high',
      provider: 'openai',
    },
    {
      id: 'gpt-b-medium@codex/main',
      profileId: PROFILE,
      model: 'gpt-b',
      alias: 'gpt-b',
      effort: 'medium',
      provider: 'openai',
    },
  ],
  budgets: [],
  writes: [],
  notes: [],
} as unknown as SetupPlan;

const EXECUTORS = executorsOfPlan(PLAN);

/** The author list with two efforts of `gpt-c` added at the end. */
function authorWithTwoEfforts(): ReviewEdits {
  const base = itemsOf(['gpt-a-high@codex/main'], EXECUTORS);
  const added = withAdded(
    base,
    [newItem(EXECUTORS, PROFILE, 'gpt-c', 'low'), newItem(EXECUTORS, PROFILE, 'gpt-c', 'high')],
    'end',
  );
  return withRoleEdit(PLAN, {}, 'author', added);
}

describe('the edits of the page Confirmar', () => {
  it('read the Executors of the plan as the editor knows Executors', () => {
    expect(EXECUTORS.map((executor) => executor.id)).toEqual([
      'gpt-a-high@codex/main',
      'gpt-b-medium@codex/main',
    ]);
    expect(EXECUTORS[0]).toMatchObject({ client: 'codex', profile: 'main', model: 'gpt-a' });
  });

  it('show the plan list until a role is edited, then the edited one', () => {
    expect(roleIdsOf(PLAN, 'author', {})).toEqual(['gpt-a-high@codex/main']);
    const edits = authorWithTwoEfforts();
    expect(roleIdsOf(PLAN, 'author', edits)).toEqual([
      'gpt-a-high@codex/main',
      'gpt-c-low@codex/main',
      'gpt-c-high@codex/main',
    ]);
    expect(roleIdsOf(PLAN, 'reviewer', edits)).toEqual(['gpt-b-medium@codex/main']);
  });

  it('drop the edit of a role that goes back to the list of the plan', () => {
    const edits = authorWithTwoEfforts();
    const back = withRoleEdit(PLAN, edits, 'author', itemsOf(['gpt-a-high@codex/main'], EXECUTORS));
    expect(back).toEqual({});
  });

  it('become new Executors (not shared) and the whole list of each role edited', () => {
    const input = editsToInput(authorWithTwoEfforts(), 'only_here');
    expect(input.executors).toEqual([
      { profileId: PROFILE, model: 'gpt-c', effort: 'low', presetExpand: false },
      { profileId: PROFILE, model: 'gpt-c', effort: 'high', presetExpand: false },
    ]);
    expect(input.roleLists).toEqual([
      {
        role: 'author',
        executors: [{ executorId: 'gpt-a-high@codex/main' }, { request: 0 }, { request: 1 }],
      },
    ]);
  });

  it('leave the new Executors to the presets with the mode presets', () => {
    const input = editsToInput(authorWithTwoEfforts(), 'presets');
    expect(input.executors.every((request) => !('presetExpand' in request))).toBe(true);
  });
});

function fakeRun(step: SetupStepId): SetupRunView {
  return {
    id: 'run-1',
    flow: 'first_run',
    state: 'active',
    step,
    steps: ['detect', 'preset', 'executors', 'review'],
    done: [],
    prompt: null,
    result: null,
    createdAt: 0,
    updatedAt: 0,
    finishedAt: null,
  };
}

describe('applying the edits before the confirmation', () => {
  function fakeSetup(): { setup: SetupApi; calls: string[]; submissions: SetupStepSubmission[] } {
    const calls: string[] = [];
    const submissions: SetupStepSubmission[] = [];
    let step: SetupStepId = 'review';
    const order: SetupStepId[] = ['detect', 'preset', 'executors', 'review'];
    const setup = {
      back: () => {
        calls.push('back');
        step = order[Math.max(0, order.indexOf(step) - 1)] ?? 'detect';
        return Promise.resolve(fakeRun(step));
      },
      submit: (_id: string, body: SetupStepSubmission) => {
        calls.push(`submit:${body.step}`);
        submissions.push(body);
        step = 'review';
        return Promise.resolve(fakeRun('review'));
      },
    } as unknown as SetupApi;
    return { setup, calls, submissions };
  }

  it('asks the daemon nothing when nothing was edited', async () => {
    const fake = fakeSetup();
    const run = fakeRun('review');
    expect(await applyReviewEdits(fake.setup, run, {}, 'only_here')).toBe(run);
    expect(fake.calls).toEqual([]);
  });

  it('goes back to the executors step and answers it again with the new Executors and the lists', async () => {
    const fake = fakeSetup();
    const got = await applyReviewEdits(
      fake.setup,
      fakeRun('review'),
      authorWithTwoEfforts(),
      'only_here',
    );
    expect(got.step).toBe('review');
    expect(fake.calls).toEqual(['back', 'submit:executors']);
    expect(fake.submissions[0]).toEqual({
      step: 'executors',
      input: {
        executors: [
          { profileId: PROFILE, model: 'gpt-c', effort: 'low', presetExpand: false },
          { profileId: PROFILE, model: 'gpt-c', effort: 'high', presetExpand: false },
        ],
        budgets: [],
        exclude: [],
        roles: [],
        roleLists: [
          {
            role: 'author',
            executors: [{ executorId: 'gpt-a-high@codex/main' }, { request: 0 }, { request: 1 }],
          },
        ],
      },
    });
  });
});
