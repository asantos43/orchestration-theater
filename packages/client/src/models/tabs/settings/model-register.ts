// SPDX-License-Identifier: MPL-2.0
import type { SetupModels } from '@otheater/protocol';
import { ApiRequestError } from '../../../errors.js';
import {
  parseUiSettings,
  type QuotaShowMode,
  type SettingsTabModelsAfterLoginMode,
  type SetupEffortStartMode,
  type SetupModelPickMode,
} from '../../settings.js';
import {
  modelPickStart,
  seedOfChoices,
  type ModelChoice,
  type ModelPick,
} from '../../setup/model-pick.js';
import type { SettingsSetup } from './api.js';

/*
 * The part of the list of models (N324, part B2; N330; issue #619) that is not about a screen: when
 * the list opens after a login, what reading the models of an account gives, and what writing the
 * checked ones as Executors gives. The tab Settings of the TUI and of the web both use it, so the two
 * say the same things in the same cases. Every result is data: the screen picks the words.
 */

/** `ui.settingsTab.modelsAfterLogin` of the effective configuration (`GET /v1/config`), `empty` by default. */
export function modelsAfterLoginOf(config: unknown): SettingsTabModelsAfterLoginMode {
  return parseUiSettings(uiOf(config)).settingsTab.modelsAfterLogin;
}

/** `ui.setup.modelPick` of the effective configuration: which models start checked, `preset` by default. */
export function modelPickModeOf(config: unknown): SetupModelPickMode {
  return parseUiSettings(uiOf(config)).setup.modelPick;
}

/** `ui.setup.effortStart` of the effective configuration (N449): the effort a checked model starts with, `preset` by default. */
export function effortStartModeOf(config: unknown): SetupEffortStartMode {
  return parseUiSettings(uiOf(config)).setup.effortStart;
}

/**
 * `ui.quota.show` of the effective configuration (`GET /v1/config`): what the percent of a quota
 * window says, `remaining` (what is left, default) or `used` (N330). The TUI and the web read the
 * same key (N443, issue #622); a value that is missing or not understood is the default.
 */
export function quotaShowOf(config: unknown): QuotaShowMode {
  return parseUiSettings(uiOf(config)).quota.show;
}

function uiOf(config: unknown): unknown {
  return typeof config === 'object' && config !== null
    ? (config as { ui?: unknown }).ui
    : undefined;
}

/** What the decision to open the list needs of the Executors: whose account each one runs on. */
export interface ExecutorOwner {
  readonly profileId: string;
}

/**
 * Whether the list of models opens once the login of an account ended (N330, [proposta]):
 * after the login of an account that was just added in every mode (`added` stops there); with
 * `empty` (default) also after a login that worked of an account with no Executor; with `always`
 * after every login that worked. `executors` is what the screen holds; `undefined` (not loaded yet)
 * means no list for the `empty` mode, as before.
 */
export function opensModelsAfterLogin(input: {
  readonly mode: SettingsTabModelsAfterLoginMode;
  readonly profileId: string;
  /** The account was added just before this login. */
  readonly added: boolean;
  /** The login worked. */
  readonly worked: boolean;
  readonly executors: readonly ExecutorOwner[] | undefined;
}): boolean {
  if (input.added) return true;
  if (!input.worked) return false;
  if (input.mode === 'always') return true;
  if (input.mode === 'added') return false;
  return input.executors?.every((item) => item.profileId !== input.profileId) ?? false;
}

/** What reading the models of an account gave. */
export type ModelListRead =
  /** The route failed (the account is unknown, the client could not be asked, the daemon is down). */
  | { readonly kind: 'failed'; readonly error: unknown }
  /** The client says the account is not logged in, so it does not list the models. */
  | { readonly kind: 'logged_out' }
  /** The client's catalog could not be read; `reason` is what the daemon said. */
  | { readonly kind: 'unavailable'; readonly reason: string }
  /** The client of the account lists no models: its Executors come through the assistant. */
  | { readonly kind: 'noCatalog' }
  /** Every listed model already runs as an Executor of the account. */
  | { readonly kind: 'allRegistered' }
  /** The list to choose from, with the models checked as `ui.setup.modelPick` says. */
  | { readonly kind: 'pick'; readonly pick: ModelPick };

/** What the daemon said, as the result of a read: the order of the cases is the one of the TUI. */
export function modelsReadOf(
  found: SetupModels,
  mode: SetupModelPickMode,
  effortStart: SetupEffortStartMode = 'preset',
): ModelListRead {
  if (found.login === 'logged_out') return { kind: 'logged_out' };
  const pick = modelPickStart(found, mode, effortStart);
  if (pick !== undefined) return { kind: 'pick', pick };
  if (found.catalog === 'unavailable') return { kind: 'unavailable', reason: found.reason ?? '' };
  return { kind: found.catalog === 'none' ? 'noCatalog' : 'allRegistered' };
}

/** Reads the models of an account (`GET /v1/setup/models/:client/:name`) and says what came of it. */
export async function readModels(
  setup: Pick<SettingsSetup, 'models'>,
  profileId: string,
  mode: SetupModelPickMode,
  effortStart: SetupEffortStartMode = 'preset',
): Promise<ModelListRead> {
  let found: SetupModels;
  try {
    found = await setup.models(profileId);
  } catch (error) {
    return { kind: 'failed', error };
  }
  return modelsReadOf(found, mode, effortStart);
}

/** Checks or unchecks one model of the list; a model that already is an Executor does not take part. */
export function toggleModel(pick: ModelPick, modelId: string): ModelPick {
  const model = pick.models.find((item) => item.id === modelId);
  if (model === undefined || model.registered.length > 0) return pick;
  const checked = pick.checked.includes(modelId)
    ? pick.checked.filter((id) => id !== modelId)
    : [...pick.checked, modelId];
  return { ...pick, checked };
}

/** What writing the checked models gave. */
export type ModelsRegistered =
  /** Nothing was checked, or the plan came out with no Executor: nothing was written. */
  | { readonly kind: 'none' }
  /** A run of the flow `add_account` is open somewhere else (the assistant): nothing was written. */
  | { readonly kind: 'busy' }
  /** The write failed (the run was cancelled, so nothing was written). */
  | { readonly kind: 'failed'; readonly error: unknown }
  /** The Executors written, by id. */
  | { readonly kind: 'registered'; readonly ids: readonly string[] };

/**
 * Writes the checked models as Executors at once, through a run of the flow `add_account`
 * (N324, part B2): the account, then the step of the Executors with the requests and `exclude`
 * that the choice gives, then the confirmation. [proposta] A run of that flow already open (in the
 * assistant) is left as it is: nothing is written and the result says `busy`. A run this started and
 * that fails is cancelled. `onSaving` is called once the writing really starts, so a screen can say
 * so (it is not called when nothing is checked).
 */
export async function registerModels(
  setup: SettingsSetup,
  choice: ModelChoice,
  onSaving?: () => void,
): Promise<ModelsRegistered> {
  const profileId = choice.profileId;
  if (choice.checked.length === 0) return { kind: 'none' };
  onSaving?.();
  let runId: string;
  try {
    runId = (await setup.start('add_account')).id;
  } catch (error) {
    if (error instanceof ApiRequestError && error.code === 'conflict') return { kind: 'busy' };
    return { kind: 'failed', error };
  }
  try {
    const atAccount = await setup.submit(runId, { step: 'account', input: { profileId } });
    const seed = seedOfChoices(atAccount, { [profileId]: choice });
    const atReview = await setup.submit(runId, {
      step: 'executors',
      input: { executors: [...seed.executors], exclude: [...seed.exclude], budgets: [] },
    });
    const plan = atReview.prompt?.step === 'review' ? atReview.prompt.plan : undefined;
    if (plan?.executors.length === 0) {
      await setup.cancel(runId);
      return { kind: 'none' };
    }
    const done = await setup.confirm(runId);
    return { kind: 'registered', ids: done.result?.executors ?? [] };
  } catch (error) {
    void setup.cancel(runId).catch(() => undefined);
    return { kind: 'failed', error };
  }
}
