// SPDX-License-Identifier: MPL-2.0
import type {
  SetupDoneStep,
  SetupExecutorRequest,
  SetupModel,
  SetupModels,
  SetupRunView,
} from '@otheater/protocol';
import type { UiTranslate } from '../../ui/text.js';
import type { SetupEffortStartMode, SetupModelPickMode } from '../settings.js';
import { aliasOf, DEFAULT_EFFORTS, discoveredOfRun } from './executor-list.js';
import type { ExecutorsSeed } from './model.js';

/**
 * The list of models after the login of an account (N324, item 2; the owner on 2026-11-26). The
 * daemon says which models the client lists and which of them the preset uses
 * (`GET /v1/setup/models/:client/:name`). The person checks the ones that enter, and the choice
 * goes into the step of the Executors: a checked model the preset does not use becomes a request,
 * and an unchecked model the preset uses goes in `exclude`. This module is pure: what each key does
 * to the list, what it draws and what it gives the step. Nothing here calls the daemon.
 *
 * A model that already runs as an Executor of the account (`registered`) is shown but does not
 * take part: it is there already.
 *
 * N446 (the owner on 2026-12-06): each model also carries the efforts it enters with. A checked
 * model starts with the effort the preset gives it, or the one the catalog suggests when the preset
 * does not name it; more than one effort can be selected, and each one becomes one Executor
 * (`<alias>-<effort>@<account>`). `efforts[model]` is empty only for a model the preset gives with
 * no effort at all: then the preset's Executor stays as it is until an effort is chosen.
 */

export interface ModelPick {
  readonly profileId: string;
  readonly models: readonly SetupModel[];
  /** The ids of the models checked. */
  readonly checked: readonly string[];
  readonly cursor: number;
  /** N446: the efforts selected for each offered model, in the order of {@link effortOptionsOf}. */
  readonly efforts: Readonly<Record<string, readonly string[]>>;
}

/** What the person chose for one account, kept until the step of the Executors opens. */
export interface ModelChoice {
  readonly profileId: string;
  /** The ids of the models offered (not the registered ones). */
  readonly offered: readonly string[];
  readonly checked: readonly string[];
  /** N446: the efforts selected for each offered model; absent: the efforts are not chosen. */
  readonly efforts?: Readonly<Record<string, readonly string[]>>;
}

function offeredModels(models: readonly SetupModel[]): readonly SetupModel[] {
  return models.filter((model) => model.registered.length === 0);
}

/** N446: the efforts a model takes; {@link DEFAULT_EFFORTS} when its catalog lists none. */
export function effortOptionsOf(model: SetupModel): readonly string[] {
  return model.efforts.length > 0 ? model.efforts : DEFAULT_EFFORTS;
}

/**
 * N446: the efforts a model starts with. The ones the preset gives it; when the preset names it
 * with no effort, none (its Executor stays as it is); when the preset does not name it, the effort
 * the catalog suggests, else `medium` (or the first) of the efforts the catalog lists, else none
 * (the daemon decides, as before N446). [proposta]
 *
 * N449 (`ui.setup.effortStart`, the owner on 2026-12-06): `start` is the mode. `preset` (default) is
 * the order above; `medium` and `high` come right after the effort of the preset (a model the preset
 * names keeps what the preset gives it) and before the catalog's suggestion: a model the preset does
 * not name starts at that effort when it takes it, and one that does not take it follows the order
 * of `preset`. [proposta]
 */
export function effortsStartOf(
  model: SetupModel,
  start: SetupEffortStartMode = 'preset',
): readonly string[] {
  const options = effortOptionsOf(model);
  if (model.preset.length > 0) {
    const given = model.preset.flatMap((entry) => (entry.effort === null ? [] : [entry.effort]));
    return options.filter((effort) => given.includes(effort));
  }
  if (start !== 'preset' && options.includes(start)) return [start];
  const suggested = model.defaultEffort;
  if (suggested !== undefined && suggested !== null && options.includes(suggested)) {
    return [suggested];
  }
  // The catalog lists no efforts and suggests none: the model enters as before, and the daemon decides.
  if (model.efforts.length === 0) return [];
  const fallback = options.includes('medium') ? 'medium' : options[0];
  return fallback === undefined ? [] : [fallback];
}

function effortsOfModels(
  models: readonly SetupModel[],
  start: SetupEffortStartMode,
): Record<string, readonly string[]> {
  return Object.fromEntries(
    offeredModels(models).map((model) => [model.id, effortsStartOf(model, start)]),
  );
}

/** N446: the list in the order of the options of the model, with the efforts it does not take dropped. */
function inOrder(model: SetupModel, efforts: readonly string[]): readonly string[] {
  return effortOptionsOf(model).filter((effort) => efforts.includes(effort));
}

function withEfforts(pick: ModelPick, model: SetupModel, efforts: readonly string[]): ModelPick {
  return { ...pick, efforts: { ...pick.efforts, [model.id]: inOrder(model, efforts) } };
}

function offeredAt(pick: ModelPick, modelId: string): SetupModel | undefined {
  const model = pick.models.find((item) => item.id === modelId);
  return model === undefined || model.registered.length > 0 ? undefined : model;
}

/**
 * N446: adds the effort to the model or, when it is there, takes it off. The last effort stays: a
 * model is left out of the list with its box, not by emptying its efforts. An effort the model does
 * not take, or a registered model, changes nothing.
 */
export function modelEffortToggled(pick: ModelPick, modelId: string, effort: string): ModelPick {
  const model = offeredAt(pick, modelId);
  if (model === undefined || !effortOptionsOf(model).includes(effort)) return pick;
  const current = pick.efforts[modelId] ?? [];
  if (!current.includes(effort)) return withEfforts(pick, model, [...current, effort]);
  if (current.length <= 1) return pick;
  return withEfforts(
    pick,
    model,
    current.filter((item) => item !== effort),
  );
}

/**
 * N446: moves the effort of the model to the next (`step` 1) or previous (-1) one of its options,
 * with the wrap, and leaves only that one selected. With none selected it starts at the first
 * (or the last, going back).
 */
export function modelEffortCycled(pick: ModelPick, modelId: string, step: 1 | -1): ModelPick {
  const model = offeredAt(pick, modelId);
  if (model === undefined) return pick;
  const options = effortOptionsOf(model);
  const current = pick.efforts[modelId] ?? [];
  const from = current[step === 1 ? current.length - 1 : 0];
  const at = from === undefined ? -1 : options.indexOf(from);
  const next = options[(at + step + options.length) % options.length];
  return next === undefined ? pick : withEfforts(pick, model, [next]);
}

/**
 * N446: selects one more effort for the model: the first option after the last selected one that is
 * not selected yet (a second Executor of the model). Everything selected already changes nothing.
 */
export function modelEffortAdded(pick: ModelPick, modelId: string): ModelPick {
  const model = offeredAt(pick, modelId);
  if (model === undefined) return pick;
  const options = effortOptionsOf(model);
  const current = pick.efforts[modelId] ?? [];
  const last = current.length === 0 ? -1 : options.indexOf(current[current.length - 1] ?? '');
  for (let step = 1; step <= options.length; step += 1) {
    const candidate = options[(last + step) % options.length];
    if (candidate !== undefined && !current.includes(candidate)) {
      return withEfforts(pick, model, [...current, candidate]);
    }
  }
  return pick;
}

/** N446: takes the last selected effort off the model; the only one stays. */
export function modelEffortDropped(pick: ModelPick, modelId: string): ModelPick {
  const model = offeredAt(pick, modelId);
  const current = pick.efforts[modelId] ?? [];
  if (model === undefined || current.length <= 1) return pick;
  return withEfforts(pick, model, current.slice(0, -1));
}

/**
 * The list a login opens, with the models checked as `ui.setup.modelPick` says (`preset`: the ones
 * the preset uses; `all`; `none`). `undefined` when there is nothing to choose: no catalog, a
 * catalog that could not be read, or every listed model already registered.
 */
export function modelPickStart(
  found: SetupModels,
  mode: SetupModelPickMode,
  effortStart: SetupEffortStartMode = 'preset',
): ModelPick | undefined {
  if (found.catalog === 'none' || found.catalog === 'unavailable') return undefined;
  const offered = offeredModels(found.models);
  if (offered.length === 0) return undefined;
  const checked = offered
    .filter((model) => mode === 'all' || (mode === 'preset' && model.preset.length > 0))
    .map((model) => model.id);
  const cursor = Math.max(
    0,
    found.models.findIndex((model) => model.registered.length === 0),
  );
  return {
    profileId: found.profileId,
    models: found.models,
    checked,
    cursor,
    efforts: effortsOfModels(found.models, effortStart),
  };
}

export interface ModelPickStep {
  readonly pick: ModelPick;
  /** `confirm`: Enter took the choice; `cancel`: Esc left it, and the daemon's default stands. */
  readonly done?: 'confirm' | 'cancel';
}

/**
 * One key on the list: ↑/↓ walk it, Space checks or unchecks, Enter takes it, Esc leaves it. N446:
 * →/E take the effort of the model on the row to the next one, ← to the previous one, `+` selects
 * one more effort (one more Executor of the model) and `-` takes the last one off.
 */
export function modelPickKey(pick: ModelPick, combo: string | undefined): ModelPickStep {
  const last = Math.max(0, pick.models.length - 1);
  switch (combo) {
    case 'Esc':
      return { pick, done: 'cancel' };
    case 'Enter':
      return { pick, done: 'confirm' };
    case 'Up':
      return { pick: { ...pick, cursor: Math.max(0, pick.cursor - 1) } };
    case 'Down':
      return { pick: { ...pick, cursor: Math.min(last, pick.cursor + 1) } };
    case 'Space': {
      const model = pick.models[pick.cursor];
      if (model === undefined || model.registered.length > 0) return { pick };
      const checked = pick.checked.includes(model.id)
        ? pick.checked.filter((id) => id !== model.id)
        : [...pick.checked, model.id];
      return { pick: { ...pick, checked } };
    }
    case 'Right':
    case 'E':
      return { pick: effortKey(pick, (id) => modelEffortCycled(pick, id, 1)) };
    case 'Left':
      return { pick: effortKey(pick, (id) => modelEffortCycled(pick, id, -1)) };
    // The TUI names the plus key `Plus` (`+` is the separator of the combinations).
    case 'Plus':
    case '+':
      return { pick: effortKey(pick, (id) => modelEffortAdded(pick, id)) };
    case '-':
      return { pick: effortKey(pick, (id) => modelEffortDropped(pick, id)) };
    default:
      return { pick };
  }
}

/** Applies an effort change to the model under the cursor. */
function effortKey(pick: ModelPick, change: (modelId: string) => ModelPick): ModelPick {
  const model = pick.models[pick.cursor];
  return model === undefined ? pick : change(model.id);
}

/** What the list keeps once Enter took it. */
export function choiceOf(pick: ModelPick): ModelChoice {
  return {
    profileId: pick.profileId,
    offered: offeredModels(pick.models).map((model) => model.id),
    checked: [...pick.checked],
    efforts: Object.fromEntries(
      Object.entries(pick.efforts).map(([id, efforts]) => [id, [...efforts]]),
    ),
  };
}

/** One line of the list as a screen draws it. */
export interface ModelPickLine {
  readonly key: string;
  readonly text: string;
  readonly selected?: boolean;
  readonly dim?: boolean;
  readonly tone?: 'accent';
}

/**
 * The lines of the list. `keys` is the key of the text of the hint (the assistant's by default):
 * the tab Settings has its own, since there Esc writes nothing.
 */
export function modelPickLines(
  pick: ModelPick,
  t: UiTranslate,
  keys = 'setup.models.keys',
): readonly ModelPickLine[] {
  const lines: ModelPickLine[] = [
    { key: 'mp.title', text: t('setup.models.title', { profile: pick.profileId }), tone: 'accent' },
  ];
  pick.models.forEach((model, index) => {
    const registered = model.registered.length > 0;
    const box = registered ? '[=]' : pick.checked.includes(model.id) ? '[x]' : '[ ]';
    const name = model.name !== null && model.name !== model.id ? ` (${model.name})` : '';
    const tags = [
      ...(model.floating === null ? [] : [t(`setup.models.floating.${model.floating}`)]),
      ...(model.preset.length > 0 ? [t('setup.models.inPreset')] : []),
      ...(registered ? [t('setup.models.registered')] : []),
      ...(!registered &&
      pick.checked.includes(model.id) &&
      (pick.efforts[model.id] ?? []).length > 0
        ? [t('setup.models.effort', { efforts: (pick.efforts[model.id] ?? []).join(', ') })]
        : []),
    ];
    lines.push({
      key: `mp.${String(index)}`,
      text: `${box} ${model.id}${name}${tags.length > 0 ? `  ${tags.join(', ')}` : ''}`,
      selected: index === pick.cursor,
      ...(registered ? { dim: true } : {}),
    });
  });
  lines.push({ key: 'mp.keys', text: t(keys), dim: true });
  return lines;
}

/** The accounts the run took in so far: the ones the detection kept, or the one of the flow. */
function accountsOf(done: readonly SetupDoneStep[]): ReadonlySet<string> {
  const accounts = new Set<string>();
  for (const step of done) {
    if (step.step === 'detect') for (const id of step.input.accounts ?? []) accounts.add(id);
    if (step.step === 'account') accounts.add(step.input.profileId);
  }
  return accounts;
}

/**
 * What the choices give the step of the Executors (N324). [proposta] The marks are matched by the
 * model id against what the run discovered, and not by the ids of the list: the preset chosen in
 * the run may not be the one in force when the list was read. An account the detection left out
 * gives nothing.
 */
export function seedOfChoices(
  run: SetupRunView,
  choices: Readonly<Record<string, ModelChoice>>,
): ExecutorsSeed {
  const accounts = accountsOf(run.done);
  const discovered = discoveredOfRun(run.done);
  const executors: SetupExecutorRequest[] = [];
  const exclude: string[] = [];
  for (const choice of Object.values(choices)) {
    if (!accounts.has(choice.profileId)) continue;
    for (const model of choice.offered) {
      const covered = discovered.filter(
        (executor) => executor.profileId === choice.profileId && executor.model === model,
      );
      const checked = choice.checked.includes(model);
      const wanted = choice.efforts?.[model] ?? [];
      const leave = (id: string): void => {
        if (!exclude.includes(id)) exclude.push(id);
      };
      if (!checked) {
        for (const executor of covered) leave(executor.id);
        continue;
      }
      if (wanted.length === 0) {
        // No effort chosen: what the preset found stays, and a model it did not find enters as is.
        if (covered.length === 0) executors.push({ profileId: choice.profileId, model });
        continue;
      }
      // N446: one Executor per effort selected. The preset's ones at another effort leave, the
      // efforts it does not cover are requested (with the alias the preset uses, when it found one).
      for (const executor of covered) {
        if (executor.effort === null || !wanted.includes(executor.effort)) leave(executor.id);
      }
      const first = covered[0];
      const alias = first === undefined ? undefined : aliasOf(first.id, first.effort);
      for (const effort of wanted) {
        if (covered.some((executor) => executor.effort === effort)) continue;
        executors.push({
          profileId: choice.profileId,
          model,
          effort,
          ...(alias === undefined ? {} : { alias }),
        });
      }
    }
  }
  return { executors, exclude };
}
