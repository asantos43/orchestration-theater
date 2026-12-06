// SPDX-License-Identifier: MPL-2.0
import {
  AdapterUnavailable,
  Conflict,
  InvalidInput,
  NotFound,
  type EventEnvelope,
  type Store,
} from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import type { SetupPlan, SetupRunView } from '@otheater/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CLAUDE,
  CODEX,
  DEFAULT_PROFILES,
  ListCatalog,
  MINIMAX,
  MINIMAX_EXECUTOR,
  MINIMAX_MODEL,
  T0,
  makeSetupRig,
  type SetupRig,
} from './rig-fixture.js';

const rigs: SetupRig[] = [];
afterEach(async () => {
  for (const rig of rigs.splice(0)) await rig.dispose();
});

async function rigOf(
  options: Omit<Parameters<typeof makeSetupRig>[0], 'store' | 'clock'> & { store?: Store } = {},
): Promise<SetupRig> {
  const clock = new FakeClock(T0);
  const rig = await makeSetupRig({
    ...options,
    clock,
    store: options.store ?? new InMemoryStore({ clock }),
  });
  rigs.push(rig);
  return rig;
}

async function eventTypes(rig: SetupRig): Promise<string[]> {
  const events: readonly EventEnvelope[] = await rig.store.events.readFrom(0, 1000);
  return events.map((event) => event.type).filter((type) => type.startsWith('setup.'));
}

const API_EXECUTORS = { executors: [{ profileId: MINIMAX, model: MINIMAX_MODEL }] };

/** The three answers of a first run, ready for the review. */
async function toReview(rig: SetupRig, service = rig.service()): Promise<SetupRunView> {
  const run = await service.start('first_run');
  await service.submit(run.id, { step: 'detect', input: {} });
  await service.submit(run.id, { step: 'preset', input: { preset: 'quality' } });
  return service.submit(run.id, { step: 'executors', input: API_EXECUTORS });
}

describe('the first run, from the start to the confirmation', () => {
  it('says a first run is needed while the configuration has no preset and no Executor', async () => {
    const rig = await rigOf();
    const overview = await rig.service().overview();
    expect(overview.firstRunNeeded).toBe(true);
    expect(overview.flows.map((flow) => [flow.flow, flow.active])).toEqual([
      ['first_run', null],
      ['add_account', null],
      ['change_preset', null],
    ]);
  });

  it('detects the clients and the accounts as states, and proposes the usable ones', async () => {
    const rig = await rigOf({ installed: ['claude-code', 'codex'] });
    const run = await rig.service().start('first_run');
    expect(run).toMatchObject({ flow: 'first_run', state: 'active', step: 'detect', done: [] });
    expect(run.prompt).toMatchObject({ step: 'detect' });
    if (run.prompt?.step !== 'detect') throw new Error('expected the detect prompt');
    expect(run.prompt.clients).toEqual([
      { client: 'claude-code', installed: true },
      { client: 'codex', installed: true },
      { client: 'opencode', installed: false },
    ]);
    expect(run.prompt.profiles.map((p) => [p.profileId, p.usable, p.hasSecret, p.login])).toEqual([
      [CLAUDE, true, false, 'logged_in'],
      [CODEX, true, false, 'logged_in'],
      [MINIMAX, true, true, null],
    ]);
  });

  it('a subscription account that is logged out is detected but not proposed', async () => {
    const rig = await rigOf();
    rig.logins.set(CODEX, 'logged_out');
    const service = rig.service();
    const run = await service.start('first_run');
    const after = await service.submit(run.id, { step: 'detect', input: {} });
    expect(after.done[0]).toMatchObject({
      step: 'detect',
      output: { accounts: [CLAUDE, MINIMAX] },
    });
  });

  it('runs every step, shows the plan, and writes the expected configuration at the confirmation', async () => {
    const rig = await rigOf();
    const service = rig.service();
    const review = await toReview(rig, service);
    expect(review.step).toBe('review');
    expect(review.prompt?.step).toBe('review');
    // Nothing is written before the confirmation.
    expect(await rig.text()).toBe('');

    if (review.prompt?.step !== 'review') throw new Error('expected the review prompt');
    const { plan } = review.prompt;
    expect(plan.preset).toBe('quality');
    expect(plan.executors.map((executor) => executor.id).sort()).toEqual(
      [
        `claude-opus-high@${CLAUDE}`,
        `claude-sonnet-medium@${CLAUDE}`,
        `claude-haiku-low@${CLAUDE}`,
        `codex-sol-high@${CODEX}`,
        `codex-luna-low@${CODEX}`,
        MINIMAX_EXECUTOR,
      ].sort(),
    );
    // The API account has an Executor and no cap: the suggested one is proposed.
    expect(plan.budgets).toEqual([{ profileId: MINIMAX, dailyUsd: 20, monthlyUsd: 200 }]);
    expect(plan.notes.map((note) => note.code)).toContain('budget_suggested');

    const done = await service.confirm(review.id);
    expect(done).toMatchObject({ state: 'confirmed', prompt: null, step: 'review' });
    expect(done.result?.preset).toBe('quality');
    expect(done.result?.executors.sort()).toEqual(plan.executors.map((e) => e.id).sort());

    const config = await rig.config();
    expect(config.roles.preset).toBe('quality');
    expect(Object.keys(config.executors.entries).sort()).toEqual(
      plan.executors.map((e) => e.id).sort(),
    );
    expect(config.executors.entries[MINIMAX_EXECUTOR]).toMatchObject({
      client: 'opencode',
      profile: 'minimax',
      model: MINIMAX_MODEL,
      effort: 'medium',
      provider: 'minimax',
    });
    expect(config.profiles.entries[MINIMAX]?.budget).toMatchObject({
      daily_usd: 20,
      monthly_usd: 200,
    });
    // `setup.role_lists: explicit`: each role has its list, from the accounts that exist.
    // `roles.api_fallback` puts the API Executor at the end of the roles that the preset does not give it.
    expect(config.roles.author?.executors).toEqual([
      `claude-opus-high@${CLAUDE}`,
      `codex-sol-high@${CODEX}`,
      MINIMAX_EXECUTOR,
    ]);
    expect(config.roles.actor?.executors).toEqual([
      `codex-sol-high@${CODEX}`,
      `claude-sonnet-medium@${CLAUDE}`,
      MINIMAX_EXECUTOR,
    ]);
    // The Executors that do not exist (the local `gemma4` of the Director) were dropped.
    expect(config.roles.director?.executors).toEqual([
      `claude-haiku-low@${CLAUDE}`,
      `codex-luna-low@${CODEX}`,
      MINIMAX_EXECUTOR,
    ]);

    // The table of Executors has a valid row for each one.
    for (const id of done.result?.executors ?? []) {
      expect((await rig.store.executors.get(id))?.validity).toBe('valid');
    }
    expect(await eventTypes(rig)).toEqual([
      'setup.started',
      'setup.step',
      'setup.step',
      'setup.step',
      'setup.confirmed',
      'setup.preset_models_unavailable',
    ]);
    // N447: the same data the review has, as an event for hooks and plugins.
    const events: readonly EventEnvelope[] = await rig.store.events.readFrom(0, 1000);
    const unavailable = events.find((event) => event.type === 'setup.preset_models_unavailable');
    expect(unavailable?.payload).toMatchObject({ preset: 'quality', flow: 'first_run' });
    const models = (unavailable?.payload as { models: { role: string; head: string }[] }).models;
    expect(models.length).toBeGreaterThan(0);
    const fromReview = plan.notes
      .filter((note) => note.code === 'no_account')
      .map((note) => ({ role: note.role, head: note.head, reason: note.reason }));
    expect(models).toEqual(fromReview);
    expect((await service.overview()).firstRunNeeded).toBe(false);
  });

  it('keeps the comments of the file and writes only keys that are not secrets', async () => {
    const rig = await rigOf({ configYaml: '# my notes\nlog:\n  level: warn # keep it quiet\n' });
    const service = rig.service();
    const review = await toReview(rig, service);
    await service.confirm(review.id);
    const text = await rig.text();
    expect(text).toContain('# my notes');
    expect(text).toContain('level: warn # keep it quiet');
    expect(text).not.toMatch(/vault:/);
    expect(text).not.toMatch(/secret|token|api_key/i);
    expect((await rig.config()).log.level).toBe('warn');
  });

  it('without any API account, the plan has no cap and the lists use the official clients only', async () => {
    const rig = await rigOf({ profiles: DEFAULT_PROFILES.slice(0, 2) });
    const service = rig.service();
    const run = await service.start('first_run');
    await service.submit(run.id, { step: 'detect', input: {} });
    await service.submit(run.id, { step: 'preset', input: { preset: 'balanced' } });
    const review = await service.submit(run.id, { step: 'executors', input: {} });
    if (review.prompt?.step !== 'review') throw new Error('expected the review prompt');
    expect(review.prompt.plan.budgets).toEqual([]);
    await service.confirm(run.id);
    const config = await rig.config();
    expect(config.roles.preset).toBe('balanced');
    expect(config.profiles.entries[MINIMAX]).toBeUndefined();
    expect(config.roles.author?.executors).toEqual([
      `claude-sonnet-high@${CLAUDE}`,
      `codex-sol-medium@${CODEX}`,
    ]);
  });

  it('a cap the Producer gives wins over the suggested one, and null means none', async () => {
    const rig = await rigOf();
    const service = rig.service();
    const run = await service.start('first_run');
    await service.submit(run.id, { step: 'detect', input: {} });
    await service.submit(run.id, { step: 'preset', input: { preset: 'quality' } });
    await service.submit(run.id, {
      step: 'executors',
      input: { ...API_EXECUTORS, budgets: [{ profileId: MINIMAX, dailyUsd: 5, monthlyUsd: null }] },
    });
    await service.confirm(run.id);
    const budget = (await rig.config()).profiles.entries[MINIMAX]?.budget;
    expect(budget?.daily_usd).toBe(5);
    expect(budget?.monthly_usd).toBeUndefined();
  });

  it('a catalog that is down is a note, not a failure', async () => {
    const rig = await rigOf({ catalogs: { codex: new ListCatalog([], { fail: true }) } });
    const service = rig.service();
    const run = await service.start('first_run');
    await service.submit(run.id, { step: 'detect', input: {} });
    const after = await service.submit(run.id, { step: 'preset', input: { preset: 'quality' } });
    expect(after.done[1]).toMatchObject({ step: 'preset' });
    const notes = after.done[1]?.step === 'preset' ? after.done[1].output.notes : [];
    expect(notes.map((note) => note.code)).toContain('catalog_unavailable');
    expect(after.done[1]?.step === 'preset' ? after.done[1].output.discovered : []).not.toEqual([]);
  });
});

describe('each step is validated before moving on', () => {
  it('refuses an answer for a step the run is not at, and an unknown account', async () => {
    const rig = await rigOf();
    const service = rig.service();
    const run = await service.start('first_run');
    await expect(
      service.submit(run.id, { step: 'preset', input: { preset: 'quality' } }),
    ).rejects.toBeInstanceOf(Conflict);
    await expect(
      service.submit(run.id, { step: 'detect', input: { accounts: ['claude-code/nobody'] } }),
    ).rejects.toBeInstanceOf(InvalidInput);
    await expect(
      service.submit(run.id, { step: 'detect', input: { accounts: [CLAUDE, CLAUDE] } }),
    ).rejects.toBeInstanceOf(InvalidInput);
    // None of the refusals moved the run.
    expect(await service.get(run.id)).toMatchObject({ step: 'detect', done: [] });
  });

  it('refuses an input that does not fit the schema of the step', async () => {
    const rig = await rigOf();
    const service = rig.service();
    const run = await service.start('first_run');
    await service.submit(run.id, { step: 'detect', input: {} });
    await expect(
      service.submit(run.id, { step: 'preset', input: { preset: 'lavish' } as never }),
    ).rejects.toThrow();
    expect(await service.get(run.id)).toMatchObject({ step: 'preset' });
  });

  it('refuses a model the catalog does not list, and an account that is not in the run', async () => {
    const rig = await rigOf();
    const service = rig.service();
    const run = await service.start('first_run');
    await service.submit(run.id, { step: 'detect', input: { accounts: [CLAUDE, MINIMAX] } });
    await service.submit(run.id, { step: 'preset', input: { preset: 'quality' } });
    await expect(
      service.submit(run.id, {
        step: 'executors',
        input: { executors: [{ profileId: MINIMAX, model: 'no/such-model' }] },
      }),
    ).rejects.toBeInstanceOf(InvalidInput);
    await expect(
      service.submit(run.id, {
        step: 'executors',
        input: { executors: [{ profileId: CODEX, model: 'sol' }] },
      }),
    ).rejects.toBeInstanceOf(InvalidInput);
    expect(await service.get(run.id)).toMatchObject({ step: 'executors' });
  });

  it('refuses a cap on an account that is not an API one', async () => {
    const rig = await rigOf();
    const service = rig.service();
    const run = await service.start('first_run');
    await service.submit(run.id, { step: 'detect', input: {} });
    await service.submit(run.id, { step: 'preset', input: { preset: 'quality' } });
    await expect(
      service.submit(run.id, {
        step: 'executors',
        input: { budgets: [{ profileId: CLAUDE, dailyUsd: 3, monthlyUsd: null }] },
      }),
    ).rejects.toBeInstanceOf(InvalidInput);
  });

  it('refuses to confirm before the review, and a step after the review', async () => {
    const rig = await rigOf();
    const service = rig.service();
    const run = await service.start('first_run');
    await expect(service.confirm(run.id)).rejects.toBeInstanceOf(Conflict);
    await service.cancel(run.id);
    const review = await toReview(rig, service);
    await expect(service.submit(review.id, { step: 'detect', input: {} })).rejects.toBeInstanceOf(
      Conflict,
    );
    await expect(service.get('setup-missing')).rejects.toBeInstanceOf(NotFound);
  });

  it('one active run per flow: the second start says which run to resume', async () => {
    const rig = await rigOf();
    const service = rig.service();
    const run = await service.start('first_run');
    await expect(service.start('first_run')).rejects.toThrow(run.id);
    // Another flow is independent.
    expect((await service.start('change_preset')).flow).toBe('change_preset');
  });
});

describe('resuming', () => {
  it('after the TUI closes and the daemon restarts, the run is at the same step with the same answers', async () => {
    const rig = await rigOf();
    const first = rig.service();
    const run = await first.start('first_run');
    await first.submit(run.id, { step: 'detect', input: {} });
    const before = await first.submit(run.id, { step: 'preset', input: { preset: 'balanced' } });

    const second = rig.service(); // a new service over the same store and file: a restart
    const overview = await second.overview();
    const active = overview.flows.find((flow) => flow.flow === 'first_run')?.active;
    expect(active?.id).toBe(run.id);
    expect(active).toEqual(before);
    expect(active?.step).toBe('executors');
    expect(active?.done.map((entry) => entry.step)).toEqual(['detect', 'preset']);

    const review = await second.submit(run.id, { step: 'executors', input: API_EXECUTORS });
    expect(review.step).toBe('review');
    const done = await second.confirm(run.id);
    expect(done.state).toBe('confirmed');
    expect((await rig.config()).roles.preset).toBe('balanced');
  });
});

describe('back', () => {
  it('undoes only the state of the step it leaves', async () => {
    const rig = await rigOf();
    const service = rig.service();
    const run = await service.start('first_run');
    const afterDetect = await service.submit(run.id, { step: 'detect', input: {} });
    await service.submit(run.id, { step: 'preset', input: { preset: 'economical' } });
    const back = await service.back(run.id);
    expect(back.step).toBe('preset');
    expect(back.done).toEqual(afterDetect.done);
    expect(await rig.text()).toBe('');
    // It can be answered again, differently.
    const again = await service.submit(run.id, { step: 'preset', input: { preset: 'quality' } });
    expect(again.done[1]).toMatchObject({ step: 'preset', input: { preset: 'quality' } });
    expect(await eventTypes(rig)).toEqual([
      'setup.started',
      'setup.step',
      'setup.step',
      'setup.back',
      'setup.step',
    ]);
  });

  it('goes back from the review to the last answered step, and refuses at the first step', async () => {
    const rig = await rigOf();
    const service = rig.service();
    const review = await toReview(rig, service);
    const back = await service.back(review.id);
    expect(back.step).toBe('executors');
    expect(back.done.map((entry) => entry.step)).toEqual(['detect', 'preset']);
    await service.back(review.id);
    await service.back(review.id);
    await expect(service.back(review.id)).rejects.toBeInstanceOf(InvalidInput);
  });
});

describe('cancel', () => {
  it('leaves config.yaml untouched, whether the file existed or not', async () => {
    const existing = '# mine\nlog:\n  level: debug\n';
    const rig = await rigOf({ configYaml: existing });
    const service = rig.service();
    const review = await toReview(rig, service);
    const cancelled = await service.cancel(review.id);
    expect(cancelled).toMatchObject({ state: 'cancelled', prompt: null });
    expect(await rig.text()).toBe(existing);
    await expect(service.confirm(review.id)).rejects.toBeInstanceOf(Conflict);
    expect(await rig.store.executors.list({})).toEqual([]);

    const bare = await rigOf();
    const run = await bare.service().start('first_run');
    await bare.service().cancel(run.id);
    expect(await bare.text()).toBe('');
    expect(await eventTypes(bare)).toEqual(['setup.started', 'setup.cancelled']);
  });

  it('frees the flow for another run, and the overview remembers how the last one ended', async () => {
    const rig = await rigOf();
    const service = rig.service();
    const run = await service.start('first_run');
    await service.cancel(run.id);
    const status = (await service.overview()).flows.find((flow) => flow.flow === 'first_run');
    expect(status?.active).toBeNull();
    expect(status?.lastFinished).toMatchObject({ id: run.id, state: 'cancelled' });
    expect((await service.start('first_run')).id).not.toBe(run.id);
    expect((await service.overview()).firstRunNeeded).toBe(true);
  });
});

describe('the confirmation', () => {
  it('writes through the editor of PUT /v1/config: a file the daemon cannot read stays as it was', async () => {
    const broken = 'log: [unclosed\n';
    const rig = await rigOf({ configYaml: broken });
    const service = rig.service();
    // The overview and the start read the file, so a broken one stops the run at the start.
    await expect(service.start('first_run')).rejects.toThrow();
    expect(await rig.text()).toBe(broken);
  });

  it('is safe to repeat: a confirm that stopped halfway finishes the job', async () => {
    const rig = await rigOf();
    const service = rig.service();
    const review = await toReview(rig, service);
    await service.confirm(review.id);
    const written = await rig.text();
    // The same run, confirmed again, is a conflict, and the file does not change.
    await expect(service.confirm(review.id)).rejects.toBeInstanceOf(Conflict);
    expect(await rig.text()).toBe(written);
  });

  it('with setup.role_lists: preset, no list is written: the preset resolves them', async () => {
    const rig = await rigOf({
      configYaml: 'setup:\n  role_lists: preset\n',
    });
    const service = rig.service();
    const review = await toReview(rig, service);
    await service.confirm(review.id);
    const config = await rig.config();
    // Lists left to the preset: no explicit list is written, the preset resolves them.
    expect(config.roles.author?.executors).toBeUndefined();
    expect(config.roles.preset).toBe('quality');
    expect(config.executors.entries[MINIMAX_EXECUTOR]).toBeDefined();
  });

  it('two confirmations at once write once', async () => {
    const rig = await rigOf();
    const service = rig.service();
    const review = await toReview(rig, service);
    const results = await Promise.allSettled([
      service.confirm(review.id),
      service.confirm(review.id),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((await eventTypes(rig)).filter((type) => type === 'setup.confirmed')).toHaveLength(1);
  });
});

describe('the other two flows (skeleton)', () => {
  it('change_preset: the preset and the review, and the lists follow the new preset', async () => {
    const rig = await rigOf({ configYaml: 'roles:\n  preset: quality\n' });
    const service = rig.service();
    const run = await service.start('change_preset');
    expect(run.steps).toEqual(['preset', 'review']);
    expect(run.prompt).toMatchObject({ step: 'preset', current: 'quality' });
    const review = await service.submit(run.id, {
      step: 'preset',
      input: { preset: 'economical' },
    });
    expect(review.step).toBe('review');
    await service.confirm(run.id);
    const config = await rig.config();
    expect(config.roles.preset).toBe('economical');
    expect(config.roles.author?.executors).toEqual([
      `claude-sonnet-medium@${CLAUDE}`,
      `codex-sol-medium@${CODEX}`,
    ]);
  });

  it('add_account: the account, its Executors, and the review, over the lists of the file', async () => {
    const rig = await rigOf({
      configYaml: 'roles:\n  preset: quality\n',
      profiles: DEFAULT_PROFILES.slice(0, 1),
    });
    const service = rig.service();
    // First the Executors of the first account, through a change of preset.
    const seed = await service.start('change_preset');
    await service.submit(seed.id, { step: 'preset', input: { preset: 'quality' } });
    await service.confirm(seed.id);
    const before = await rig.config();
    expect(before.roles.author?.executors).toEqual([`claude-opus-high@${CLAUDE}`]);

    // A second account arrives: the flow brings it in without touching the first one's entries.
    await rig.store.profiles.create({
      client: 'codex',
      name: 'main',
      kind: 'token_plan',
      provider: 'openai',
      dir: '/profiles/codex/main',
      secretRef: null,
    });
    const run = await service.start('add_account');
    expect(run.steps).toEqual(['account', 'executors', 'review']);
    await service.submit(run.id, { step: 'account', input: { profileId: CODEX } });
    const review = await service.submit(run.id, { step: 'executors', input: {} });
    if (review.prompt?.step !== 'review') throw new Error('expected the review prompt');
    expect(review.prompt.plan.preset).toBeNull();
    expect(review.prompt.plan.executors.map((executor) => executor.profileId)).toEqual([
      CODEX,
      CODEX,
    ]);
    await service.confirm(run.id);
    const after = await rig.config();
    expect(after.roles.preset).toBe('quality');
    expect(after.executors.entries[`claude-opus-high@${CLAUDE}`]).toBeDefined();
    expect(after.executors.entries[`codex-sol-high@${CODEX}`]).toBeDefined();
    // The lists the file had keep their order and take the new Executor where on_register puts it.
    expect(after.roles.author?.executors).toContain(`claude-opus-high@${CLAUDE}`);
    expect(after.roles.author?.executors).toContain(`codex-sol-high@${CODEX}`);
  });

  it('add_account refuses an account that is not registered', async () => {
    const rig = await rigOf();
    const service = rig.service();
    const run = await service.start('add_account');
    await expect(
      service.submit(run.id, { step: 'account', input: { profileId: 'codex/ghost' } }),
    ).rejects.toBeInstanceOf(InvalidInput);
  });
});

describe('the models of an account after its login (N324)', () => {
  it('says the login the client gives, and marks the models with the Executors of the preset the account step finds', async () => {
    const rig = await rigOf({
      configYaml: `roles:\n  preset: quality\nexecutors:\n  codex-luna@${CODEX}:\n    client: codex\n    profile: main\n    model: luna\n`,
    });
    const service = rig.service();
    const models = await service.models(CODEX);
    expect(models).toMatchObject({
      profileId: CODEX,
      kind: 'token_plan',
      login: 'logged_in',
      preset: 'quality',
      catalog: 'listed',
      reason: null,
    });
    expect(models.models.map((model) => model.id)).toEqual(['sol', 'luna']);
    expect(models.models.find((model) => model.id === 'luna')?.registered).toEqual([
      `codex-luna@${CODEX}`,
    ]);
    expect(models.models.find((model) => model.id === 'sol')?.registered).toEqual([]);

    // The marks are the ids the account step would put in the plan: unchecking is excluding them.
    const run = await service.start('add_account');
    const after = await service.submit(run.id, { step: 'account', input: { profileId: CODEX } });
    const discovered = after.done[0]?.step === 'account' ? after.done[0].output.discovered : [];
    expect(discovered.length).toBeGreaterThan(0);
    expect(
      models.models.flatMap((model) => model.preset.map((mark) => mark.id)).toSorted(),
    ).toEqual(discovered.map((executor) => executor.id).toSorted());
  });

  it('marks the models of the preset by family in a catalog with versions (N333)', async () => {
    const listed = ['gpt-5.6-sol', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'];
    const rig = await rigOf({
      configYaml: 'roles:\n  preset: quality\n',
      catalogs: { codex: new ListCatalog(listed) },
    });
    const models = await rig.service().models(CODEX);
    const marks = Object.fromEntries(
      models.models.map((model) => [model.id, model.preset.map((mark) => mark.id)]),
    );
    expect(marks['gpt-6.2-sol']).toEqual([`codex-sol-high@${CODEX}`]);
    expect(marks['gpt-6-luna']).toEqual([`codex-luna-low@${CODEX}`]);
    expect(marks['gpt-5.6-sol']).toEqual([]);
    expect(marks['gpt-6.1-terra']).toEqual([]);
  });

  it('setup.preset_match: exact and executors.aliases change what the preset marks', async () => {
    const listed = ['gpt-5.6-sol', 'gpt-6.2-sol', 'gpt-6-luna'];
    const exact = await rigOf({
      configYaml: 'roles:\n  preset: quality\nsetup:\n  preset_match: exact\n',
      catalogs: { codex: new ListCatalog(listed) },
    });
    const none = await exact.service().models(CODEX);
    expect(none.models.every((model) => model.preset.length === 0)).toBe(true);
    const aliased = await rigOf({
      configYaml:
        'roles:\n  preset: quality\nsetup:\n  preset_match: exact\nexecutors:\n  aliases:\n    codex-sol: gpt-5.6-sol\n',
      catalogs: { codex: new ListCatalog(listed) },
    });
    const marked = await aliased.service().models(CODEX);
    expect(
      marked.models.filter((model) => model.preset.length > 0).map((model) => model.id),
    ).toEqual(['gpt-5.6-sol']);
  });

  it('passes on which ids are aliases the client resolves', async () => {
    const rig = await rigOf({
      catalogs: {
        codex: new ListCatalog(['auto', 'sol', 'luna'], {
          floating: { auto: 'account', sol: 'family' },
        }),
      },
    });
    const models = await rig.service().models(CODEX);
    expect(models.models.map((model) => [model.id, model.floating])).toEqual([
      ['auto', 'account'],
      ['sol', 'family'],
      ['luna', null],
    ]);
  });

  it('a logged-out account says so, and a catalog that fails is said, not thrown', async () => {
    const rig = await rigOf({ catalogs: { codex: new ListCatalog([], { fail: true }) } });
    rig.logins.set(CLAUDE, 'logged_out');
    const service = rig.service();
    expect((await service.models(CLAUDE)).login).toBe('logged_out');
    expect(await service.models(CODEX)).toMatchObject({
      catalog: 'unavailable',
      reason: 'the catalog is down',
      models: [],
    });
  });

  it('an API account has no login, a client with no catalog is none, and an unknown account is not found', async () => {
    const rig = await rigOf();
    delete rig.catalogs.codex;
    const service = rig.service();
    const api = await service.models(MINIMAX);
    expect(api).toMatchObject({ kind: 'api', login: null });
    expect(api.models.every((model) => model.preset.length === 0)).toBe(true);
    expect(await service.models(CODEX)).toMatchObject({ catalog: 'none', models: [] });
    await expect(service.models('codex/ghost')).rejects.toBeInstanceOf(NotFound);
  });

  it('the executors step leaves out the unchecked Executors of the preset, and refuses an id it did not find', async () => {
    const rig = await rigOf({ configYaml: 'roles:\n  preset: quality\n' });
    const service = rig.service();
    const run = await service.start('add_account');
    const after = await service.submit(run.id, { step: 'account', input: { profileId: CODEX } });
    const discovered = after.done[0]?.step === 'account' ? after.done[0].output.discovered : [];
    const [dropped, kept] = discovered.map((executor) => executor.id);
    if (dropped === undefined || kept === undefined) throw new Error('expected two Executors');
    await expect(
      service.submit(run.id, { step: 'executors', input: { exclude: [`codex-ghost@${CODEX}`] } }),
    ).rejects.toBeInstanceOf(InvalidInput);
    await expect(
      service.submit(run.id, { step: 'executors', input: { exclude: [dropped, dropped] } }),
    ).rejects.toBeInstanceOf(InvalidInput);

    const review = await service.submit(run.id, {
      step: 'executors',
      input: { exclude: [dropped] },
    });
    if (review.prompt?.step !== 'review') throw new Error('expected the review prompt');
    expect(review.prompt.plan.executors.map((executor) => executor.id)).toEqual([kept]);
    await service.confirm(run.id);
    const config = await rig.config();
    expect(config.executors.entries[kept]).toBeDefined();
    expect(config.executors.entries[dropped]).toBeUndefined();
    expect(await rig.store.executors.get(dropped)).toBeUndefined();
  });
});

describe('SetupService gives roles to an Executor at the executors step (N333)', () => {
  async function atExecutors() {
    const rig = await rigOf({ configYaml: 'roles:\n  preset: quality\n' });
    const service = rig.service();
    const run = await service.start('add_account');
    const after = await service.submit(run.id, { step: 'account', input: { profileId: CODEX } });
    const discovered = after.done[0]?.step === 'account' ? after.done[0].output.discovered : [];
    const ids = discovered.map((executor) => executor.id);
    if (ids.length < 2) throw new Error('expected two Executors');
    return { rig, service, run, ids };
  }

  it('puts the Executor at the end of each role, in the review and in the file', async () => {
    const { rig, service, run, ids } = await atExecutors();
    const [dropped, kept] = ids;
    if (dropped === undefined || kept === undefined) throw new Error('expected two Executors');
    const plain = await service.submit(run.id, {
      step: 'executors',
      input: { exclude: [dropped] },
    });
    if (plain.prompt?.step !== 'review') throw new Error('expected the review prompt');
    const without = plain.prompt.plan.roles.find((list) => !list.executors.includes(kept));
    if (without === undefined) throw new Error('expected a role that lacks the Executor');
    // The review goes back and answers again, with the roles added.
    await service.back(run.id);
    const review = await service.submit(run.id, {
      step: 'executors',
      input: { exclude: [dropped], roles: [{ executorId: kept, roles: [without.role] }] },
    });
    if (review.prompt?.step !== 'review') throw new Error('expected the review prompt');
    const list = review.prompt.plan.roles.find((entry) => entry.role === without.role);
    expect(list?.executors.at(-1)).toBe(kept);
    expect(review.prompt.plan.writes).toContain(`roles.${without.role}.executors`);
    await service.confirm(run.id);
    const config = await rig.config();
    expect(config.roles[without.role]?.executors?.at(-1)).toBe(kept);
  });

  it('refuses an Executor of another run, one that was left out, a repeated one and a repeated role', async () => {
    const { service, run, ids } = await atExecutors();
    const [dropped, kept] = ids;
    if (dropped === undefined || kept === undefined) throw new Error('expected two Executors');
    const submit = (roles: { executorId: string; roles: ('author' | 'critic')[] }[]) =>
      service.submit(run.id, { step: 'executors', input: { exclude: [dropped], roles } });
    await expect(
      submit([{ executorId: `codex-ghost@${CODEX}`, roles: ['author'] }]),
    ).rejects.toBeInstanceOf(InvalidInput);
    await expect(submit([{ executorId: dropped, roles: ['author'] }])).rejects.toBeInstanceOf(
      InvalidInput,
    );
    await expect(
      submit([
        { executorId: kept, roles: ['author'] },
        { executorId: kept, roles: ['critic'] },
      ]),
    ).rejects.toBeInstanceOf(InvalidInput);
    await expect(
      submit([{ executorId: kept, roles: ['author', 'author'] }]),
    ).rejects.toBeInstanceOf(InvalidInput);
  });

  it('writes the whole list the review edited, in the review and in the file (N448)', async () => {
    const { rig, service, run, ids } = await atExecutors();
    const [first, second] = ids;
    if (first === undefined || second === undefined) throw new Error('expected two Executors');
    const plain = await service.submit(run.id, { step: 'executors', input: {} });
    if (plain.prompt?.step !== 'review') throw new Error('expected the review prompt');
    expect(plain.prompt.plan.roles.find((list) => list.role === 'author')?.executors).not.toEqual([
      first,
      second,
    ]);
    await service.back(run.id);
    const review = await service.submit(run.id, {
      step: 'executors',
      input: {
        roleLists: [{ role: 'author', executors: [{ executorId: first }, { executorId: second }] }],
      },
    });
    if (review.prompt?.step !== 'review') throw new Error('expected the review prompt');
    const list = review.prompt.plan.roles.find((entry) => entry.role === 'author');
    expect(list?.executors).toEqual([first, second]);
    expect(review.prompt.plan.writes).toContain('roles.author.executors');
    await service.confirm(run.id);
    const config = await rig.config();
    expect(config.roles.author?.executors).toEqual([first, second]);
  });

  it('refuses a list with an Executor of no run, one left out, a repeat and a role given twice (N448)', async () => {
    const { service, run, ids } = await atExecutors();
    const [dropped, kept] = ids;
    if (dropped === undefined || kept === undefined) throw new Error('expected two Executors');
    const submit = (
      roleLists: { role: 'author'; executors: { executorId?: string; request?: number }[] }[],
    ) => service.submit(run.id, { step: 'executors', input: { exclude: [dropped], roleLists } });
    await expect(
      submit([{ role: 'author', executors: [{ executorId: `codex-ghost@${CODEX}` }] }]),
    ).rejects.toBeInstanceOf(InvalidInput);
    await expect(
      submit([{ role: 'author', executors: [{ executorId: dropped }] }]),
    ).rejects.toBeInstanceOf(InvalidInput);
    await expect(
      submit([{ role: 'author', executors: [{ executorId: kept }, { executorId: kept }] }]),
    ).rejects.toBeInstanceOf(InvalidInput);
    await expect(
      submit([
        { role: 'author', executors: [{ executorId: kept }] },
        { role: 'author', executors: [] },
      ]),
    ).rejects.toBeInstanceOf(InvalidInput);
    // A request that is not one of this answer is refused too.
    await expect(submit([{ role: 'author', executors: [{ request: 3 }] }])).rejects.toBeInstanceOf(
      InvalidInput,
    );
  });
});

describe('SetupService looks for the clients again (P18, N321)', () => {
  it('opening and starting search as open; redetect searches as asked and gives the clients with why', async () => {
    const rig = await rigOf({ installed: ['codex'] });
    const triggers: string[] = [];
    const service = rig.service({
      redetect: (trigger) => {
        triggers.push(trigger);
        return Promise.resolve(trigger === 'asked' ? ['codex'] : []);
      },
      clientReasons: (client) => (client === 'codex' ? 'found_in_path' : 'not_found'),
    });
    await service.overview();
    const run = await service.start('first_run');
    expect(triggers).toEqual(['open', 'open']);
    if (run.prompt?.step !== 'detect') throw new Error('expected the detect prompt');
    expect(run.prompt.clients).toContainEqual({
      client: 'opencode',
      installed: false,
      reason: 'not_found',
    });

    expect(await service.redetect()).toEqual({
      added: ['codex'],
      clients: [
        { client: 'claude-code', installed: false, reason: 'not_found' },
        { client: 'codex', installed: true, reason: 'found_in_path' },
        { client: 'opencode', installed: false, reason: 'not_found' },
      ],
    });
    expect(triggers).toEqual(['open', 'open', 'asked']);
  });

  it('with no search wired, redetect adds nothing and the clients carry no reason', async () => {
    const rig = await rigOf({ installed: ['claude-code'] });
    expect(await rig.service().redetect()).toEqual({
      added: [],
      clients: [
        { client: 'claude-code', installed: true },
        { client: 'codex', installed: false },
        { client: 'opencode', installed: false },
      ],
    });
  });
});

describe('SetupService installs an adapter when asked (P18b, N321)', () => {
  it('installs, then searches as asked, and gives the clients with why', async () => {
    const rig = await rigOf({ installed: ['claude-code'] });
    const triggers: string[] = [];
    const service = rig.service({
      installAdapter: (client) =>
        Promise.resolve({
          adapter: `${client}-acp`,
          version: '1.0.0',
          installed: true,
          failure: null,
        }),
      redetect: (trigger) => {
        triggers.push(trigger);
        return Promise.resolve(['claude-code']);
      },
      clientReasons: (client) => (client === 'claude-code' ? 'managed_installed' : 'not_found'),
    });
    expect(await service.installAdapter('claude-code')).toEqual({
      client: 'claude-code',
      adapter: 'claude-code-acp',
      version: '1.0.0',
      installed: true,
      failure: null,
      added: ['claude-code'],
      clients: [
        { client: 'claude-code', installed: true, reason: 'managed_installed' },
        { client: 'codex', installed: false, reason: 'not_found' },
        { client: 'opencode', installed: false, reason: 'not_found' },
      ],
    });
    expect(triggers).toEqual(['asked']);
  });

  it('a failed install does not search again and says why', async () => {
    const rig = await rigOf();
    const triggers: string[] = [];
    const service = rig.service({
      installAdapter: () =>
        Promise.resolve({
          adapter: 'codex-acp',
          version: '1.0.0',
          installed: false,
          failure: 'offline',
        }),
      redetect: (trigger) => {
        triggers.push(trigger);
        return Promise.resolve([]);
      },
    });
    const result = await service.installAdapter('codex');
    expect(result).toMatchObject({ installed: false, failure: 'offline', added: [] });
    expect(triggers).toEqual([]);
  });

  it('without the installer wired (no launcher), it is unavailable', async () => {
    const rig = await rigOf();
    await expect(rig.service().installAdapter('codex')).rejects.toBeInstanceOf(AdapterUnavailable);
  });
});

describe('the security step: the question of security.unenforced (N334, [proposta])', () => {
  const noLayer3 = { layer3: () => false };

  /** The answers of a first run up to the step after the preset. */
  async function toSecurity(rig: SetupRig, service = rig.service(noLayer3)): Promise<SetupRunView> {
    const run = await service.start('first_run');
    await service.submit(run.id, { step: 'detect', input: {} });
    return service.submit(run.id, { step: 'preset', input: { preset: 'quality' } });
  }

  it('asks, before the Executors, when layer 3 is missing and the value is refuse', async () => {
    const rig = await rigOf();
    const service = rig.service(noLayer3);
    expect((await service.overview()).flows[0]?.steps).toEqual([
      'detect',
      'preset',
      'security',
      'executors',
      'review',
    ]);
    const asked = await toSecurity(rig, service);
    expect(asked.steps).toEqual(['detect', 'preset', 'security', 'executors', 'review']);
    expect(asked.step).toBe('security');
    expect(asked.prompt).toEqual({ step: 'security', layer3: false, unenforced: 'refuse' });
  });

  it('on a yes the review lists the key and the confirmation writes warn, with nothing left for a restart (N405)', async () => {
    const rig = await rigOf();
    const service = rig.service(noLayer3);
    const asked = await toSecurity(rig, service);
    await service.submit(asked.id, { step: 'security', input: { warn: true } });
    const review = await service.submit(asked.id, { step: 'executors', input: API_EXECUTORS });
    if (review.prompt?.step !== 'review') throw new Error('expected the review prompt');
    expect(review.prompt.plan.writes).toContain('security.unenforced');
    expect(review.prompt.plan.notes.map((note) => note.code)).toContain('unenforced_warn');
    // Nothing is written before the confirmation.
    expect(await rig.text()).toBe('');
    const done = await service.confirm(review.id);
    expect((await rig.config()).security.unenforced).toBe('warn');
    expect(done.result?.written).toContain('security.unenforced');
    // N405: `security.unenforced` is a hot key, so the assistant asks for no restart.
    expect(done.result?.restart).toBeUndefined();
    expect(await eventTypes(rig)).toContain('setup.confirmed');
  });

  it('on a no nothing changes, and the review says the Director will not open here', async () => {
    const rig = await rigOf();
    const service = rig.service(noLayer3);
    const asked = await toSecurity(rig, service);
    await service.submit(asked.id, { step: 'security', input: { warn: false } });
    const review = await service.submit(asked.id, { step: 'executors', input: API_EXECUTORS });
    if (review.prompt?.step !== 'review') throw new Error('expected the review prompt');
    expect(review.prompt.plan.writes).not.toContain('security.unenforced');
    expect(review.prompt.plan.notes.map((note) => note.code)).toContain('director_will_not_open');
    const done = await service.confirm(review.id);
    expect((await rig.config()).security.unenforced).toBe('refuse');
    expect(await rig.text()).not.toContain('unenforced');
    expect(done.result?.restart).toBeUndefined();
  });

  it('goes back from the Executors to the question, and the answer can change', async () => {
    const rig = await rigOf();
    const service = rig.service(noLayer3);
    const asked = await toSecurity(rig, service);
    await service.submit(asked.id, { step: 'security', input: { warn: true } });
    const back = await service.back(asked.id);
    expect(back.step).toBe('security');
    await service.submit(asked.id, { step: 'security', input: { warn: false } });
    const review = await service.submit(asked.id, { step: 'executors', input: API_EXECUTORS });
    if (review.prompt?.step !== 'review') throw new Error('expected the review prompt');
    expect(review.prompt.plan.writes).not.toContain('security.unenforced');
  });

  it('setup.unenforced_prompt: never does not ask, writes nothing, and the review still says it', async () => {
    const rig = await rigOf({ configYaml: 'setup:\n  unenforced_prompt: never\n' });
    const service = rig.service(noLayer3);
    const run = await service.start('first_run');
    expect(run.steps).toEqual(['detect', 'preset', 'executors', 'review']);
    await service.submit(run.id, { step: 'detect', input: {} });
    await service.submit(run.id, { step: 'preset', input: { preset: 'quality' } });
    const review = await service.submit(run.id, { step: 'executors', input: API_EXECUTORS });
    if (review.prompt?.step !== 'review') throw new Error('expected the review prompt');
    expect(review.prompt.plan.writes).not.toContain('security.unenforced');
    expect(review.prompt.plan.notes.map((note) => note.code)).toContain('director_will_not_open');
    await service.confirm(review.id);
    expect((await rig.config()).security.unenforced).toBe('refuse');
  });

  it('does not ask with layer 3, with warn or allow already in the file, or without the wiring', async () => {
    for (const [yaml, extra] of [
      ['', { layer3: () => true }],
      ['security:\n  unenforced: warn\n', noLayer3],
      ['security:\n  unenforced: allow\n', noLayer3],
      ['', {}],
    ] as const) {
      const rig = await rigOf({ configYaml: yaml });
      const run = await rig.service(extra).start('first_run');
      expect(run.steps).toEqual(['detect', 'preset', 'executors', 'review']);
    }
  });

  it('refuses an answer that does not fit the schema, and the other flows have no such step', async () => {
    const rig = await rigOf();
    const service = rig.service(noLayer3);
    const asked = await toSecurity(rig, service);
    await expect(
      service.submit(asked.id, { step: 'security', input: { warn: 'yes' } } as never),
    ).rejects.toThrow();
    expect(await service.get(asked.id)).toMatchObject({ step: 'security' });
    expect((await service.start('add_account')).steps).toEqual(['account', 'executors', 'review']);
    expect((await service.start('change_preset')).steps).toEqual(['preset', 'review']);
  });
});

describe('SetupService: roles given exactly, and an Executor named by request (N335)', () => {
  async function firstRun() {
    const rig = await rigOf();
    const service = rig.service();
    const run = await service.start('first_run');
    await service.submit(run.id, { step: 'detect', input: {} });
    await service.submit(run.id, { step: 'preset', input: { preset: 'quality' } });
    return { rig, service, run };
  }

  async function atExecutors() {
    const rig = await rigOf({ configYaml: 'roles:\n  preset: quality\n' });
    const service = rig.service();
    const run = await service.start('add_account');
    const after = await service.submit(run.id, { step: 'account', input: { profileId: CODEX } });
    const discovered = after.done[0]?.step === 'account' ? after.done[0].output.discovered : [];
    const ids = discovered.map((executor) => executor.id);
    if (ids.length < 2) throw new Error('expected two Executors');
    return { rig, service, run, ids };
  }

  it('exact swaps the roles of two Executors in one answer, in the review and in the file', async () => {
    const { rig, service, run, ids } = await atExecutors();
    const [first, second] = ids;
    if (first === undefined || second === undefined) throw new Error('expected two Executors');
    const plain = await service.submit(run.id, { step: 'executors', input: {} });
    if (plain.prompt?.step !== 'review') throw new Error('expected the review prompt');
    // The preset gives each role to one of the two: the swap takes every role to the other one.
    const ownedBy = (id: string, plan: SetupPlan) =>
      plan.roles.filter((list) => list.executors.includes(id)).map((list) => list.role);
    const firstRoles = ownedBy(first, plain.prompt.plan);
    const secondRoles = ownedBy(second, plain.prompt.plan);
    if (firstRoles.length === 0 || secondRoles.length === 0) throw new Error('expected a split');
    await service.back(run.id);
    const review = await service.submit(run.id, {
      step: 'executors',
      input: {
        roles: [
          { executorId: first, mode: 'exact', roles: secondRoles },
          { executorId: second, mode: 'exact', roles: firstRoles },
        ],
      },
    });
    if (review.prompt?.step !== 'review') throw new Error('expected the review prompt');
    expect(ownedBy(first, review.prompt.plan)).toEqual(secondRoles);
    expect(ownedBy(second, review.prompt.plan)).toEqual(firstRoles);
    // Nothing was left empty: no role fell back to the preset.
    expect(review.prompt.plan.notes.filter((note) => note.code === 'role_emptied')).toEqual([]);
    await service.confirm(run.id);
    const config = await rig.config();
    for (const role of firstRoles) expect(config.roles[role]?.executors).toEqual([second]);
    for (const role of secondRoles) expect(config.roles[role]?.executors).toEqual([first]);
  });

  it('exact with no roles takes the Executor out of every role, with a note for each role left empty', async () => {
    const { service, run, ids } = await atExecutors();
    const [dropped, kept] = ids;
    if (dropped === undefined || kept === undefined) throw new Error('expected two Executors');
    const review = await service.submit(run.id, {
      step: 'executors',
      input: { exclude: [dropped], roles: [{ executorId: kept, mode: 'exact', roles: [] }] },
    });
    if (review.prompt?.step !== 'review') throw new Error('expected the review prompt');
    const emptied = review.prompt.plan.notes.filter((note) => note.code === 'role_emptied');
    expect(emptied.every((note) => note.severity === 'warning')).toBe(true);
    expect(emptied.length).toBeGreaterThan(0);
  });

  it('a request names the Executor the same answer registers, and the confirmation rebuilds it from the done step', async () => {
    const { rig, service, run } = await firstRun();
    const review = await service.submit(run.id, {
      step: 'executors',
      input: { ...API_EXECUTORS, roles: [{ request: 0, mode: 'exact', roles: ['critic'] }] },
    });
    if (review.prompt?.step !== 'review') throw new Error('expected the review prompt');
    const holders = review.prompt.plan.roles
      .filter((list) => list.executors.includes(MINIMAX_EXECUTOR))
      .map((list) => list.role);
    expect(holders).toEqual(['critic']);
    // A new service over the same store rebuilds the facts from the done steps (ids, not requests).
    const again = rig.service();
    await again.confirm(run.id);
    const config = await rig.config();
    expect(config.roles.critic?.executors?.at(-1)).toBe(MINIMAX_EXECUTOR);
    expect(config.roles.author?.executors?.includes(MINIMAX_EXECUTOR) ?? false).toBe(false);
  });

  it('refuses a request outside the Executors of the answer', async () => {
    const { service, run } = await firstRun();
    await expect(
      service.submit(run.id, {
        step: 'executors',
        input: { ...API_EXECUTORS, roles: [{ request: 1, roles: ['critic'] }] },
      }),
    ).rejects.toBeInstanceOf(InvalidInput);
  });

  it('refuses a request together with an executorId, or neither', async () => {
    const { service, run } = await firstRun();
    await expect(
      service.submit(run.id, {
        step: 'executors',
        input: {
          ...API_EXECUTORS,
          roles: [{ executorId: MINIMAX_EXECUTOR, request: 0, roles: ['critic'] }],
        },
      }),
    ).rejects.toThrow(/exactly one of executorId and request/);
    await expect(
      service.submit(run.id, {
        step: 'executors',
        input: { ...API_EXECUTORS, roles: [{ roles: ['critic'] }] },
      }),
    ).rejects.toThrow(/exactly one of executorId and request/);
  });

  it('the rules for a repeated Executor apply to the request resolved', async () => {
    const { service, run } = await firstRun();
    await expect(
      service.submit(run.id, {
        step: 'executors',
        input: {
          ...API_EXECUTORS,
          roles: [
            { executorId: MINIMAX_EXECUTOR, roles: ['author'] },
            { request: 0, roles: ['critic'] },
          ],
        },
      }),
    ).rejects.toBeInstanceOf(InvalidInput);
  });

  it('mode add (the default) is the same as before: it only adds', async () => {
    const { service, run, ids } = await atExecutors();
    const [dropped, kept] = ids;
    if (dropped === undefined || kept === undefined) throw new Error('expected two Executors');
    const plain = await service.submit(run.id, {
      step: 'executors',
      input: { exclude: [dropped] },
    });
    if (plain.prompt?.step !== 'review') throw new Error('expected the review prompt');
    const target = plain.prompt.plan.roles.find((list) => !list.executors.includes(kept));
    if (target === undefined) throw new Error('expected a role that lacks the Executor');
    const answer = (placement: Record<string, unknown>) => ({
      step: 'executors' as const,
      input: {
        exclude: [dropped],
        roles: [{ executorId: kept, ...placement, roles: [target.role] }],
      },
    });
    await service.back(run.id);
    const base = await service.submit(run.id, answer({}));
    await service.back(run.id);
    const explicit = await service.submit(run.id, answer({ mode: 'add' }));
    if (base.prompt?.step !== 'review' || explicit.prompt?.step !== 'review') {
      throw new Error('expected the review prompt');
    }
    expect(explicit.prompt.plan.roles).toEqual(base.prompt.plan.roles);
    // Every list of the plain review is still there, with the Executor added to the target.
    for (const list of plain.prompt.plan.roles) {
      const now = base.prompt.plan.roles.find((entry) => entry.role === list.role);
      expect(now?.executors).toEqual(
        list.role === target.role ? [...list.executors, kept] : list.executors,
      );
    }
  });
});
