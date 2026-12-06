// SPDX-License-Identifier: MPL-2.0
import type { SetupApi } from '@otheater/client';
import type {
  SetupDetectedClient,
  SetupDetectedProfile,
  SetupPlan,
  SetupRunView,
  SetupStepId,
  SetupStepSubmission,
} from '@otheater/protocol';
import { editsToInput, type ReviewEdits } from './review.js';

/*
 * The logic of the setup assistant of the web (P9b of docs/32), with no React. The mockup has five
 * steps (Detectar, Contas, Projeto, Preset, Confirmar); the daemon's `first_run` has `detect`,
 * `preset`, `security` (sometimes), `executors` and `review`. [proposta] The mapping:
 *
 * - Detectar and Contas both draw the `detect` prompt (the clients, then the accounts); the answer to
 *   `detect` goes when the person leaves Projeto, with the accounts that are ready.
 * - Projeto is the web's own step: no daemon step, the folder is opened as a scenario at the end.
 * - Preset draws `preset`; the `security` question (when the run has it) is a switch of this page,
 *   and `executors` is answered empty (the Executors the catalogs found, no API key here).
 * - Confirmar draws `review` and confirms.
 */

export const WIZARD_STEPS = ['detect', 'accounts', 'project', 'preset', 'review'] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

export function wizardIndex(step: WizardStep): number {
  return WIZARD_STEPS.indexOf(step);
}

/** The step before; `undefined` at the first. */
export function previousStep(step: WizardStep): WizardStep | undefined {
  return WIZARD_STEPS[wizardIndex(step) - 1];
}

/** The step after; `undefined` at the last. */
export function nextStep(step: WizardStep): WizardStep | undefined {
  return WIZARD_STEPS[wizardIndex(step) + 1];
}

/** What the mockup's badge says of an account. */
export type AccountState = 'key' | 'logged_in' | 'pending' | 'unknown' | 'logged_out';

/** The state of an account: a login that is running, one that worked here, then what the daemon says. */
export function accountState(
  profile: SetupDetectedProfile,
  logged: ReadonlySet<string>,
  pending: ReadonlySet<string>,
): AccountState {
  if (pending.has(profile.profileId)) return 'pending';
  if (logged.has(profile.profileId)) return 'logged_in';
  if (profile.kind === 'api') return profile.hasSecret ? 'key' : 'logged_out';
  if (profile.login === 'logged_in') return 'logged_in';
  if (profile.login === 'unknown') return 'unknown';
  return 'logged_out';
}

/** An account that can serve: a key in the vault or a login that is valid. [proposta] `unknown` does not count. */
export function accountReady(state: AccountState): boolean {
  return state === 'key' || state === 'logged_in';
}

/** The ids of the accounts that are ready, in the order the daemon lists them: what `detect` is answered with. */
export function readyAccounts(
  profiles: readonly SetupDetectedProfile[],
  logged: ReadonlySet<string>,
): string[] {
  return profiles
    .filter((profile) => accountReady(accountState(profile, logged, new Set())))
    .map((profile) => profile.profileId);
}

/** The accounts of the `detect` prompt; none when the run is at another step. */
export function profilesOf(run: SetupRunView | undefined): readonly SetupDetectedProfile[] {
  return run?.prompt?.step === 'detect' ? run.prompt.profiles : [];
}

/** The clients of the `detect` prompt; none when the run is at another step. */
export function clientsOf(run: SetupRunView | undefined): readonly SetupDetectedClient[] {
  return run?.prompt?.step === 'detect' ? run.prompt.clients : [];
}

/** The plan of the `review` prompt, once the run is there. */
export function planOf(run: SetupRunView | undefined): SetupPlan | undefined {
  return run?.prompt?.step === 'review' ? run.prompt.plan : undefined;
}

/** How many `back` it takes to bring the run to `target`; 0 when it is there already or the step is not in the run. */
export function backsTo(run: SetupRunView, target: SetupStepId): number {
  const at = run.steps.indexOf(run.step);
  const to = run.steps.indexOf(target);
  return at < 0 || to < 0 ? 0 : Math.max(0, at - to);
}

/** Whether the run has the `security` question (the daemon adds it when layer 3 is missing). */
export function hasSecurityStep(run: SetupRunView): boolean {
  return run.steps.includes('security');
}

/**
 * What answers the step the run is at when the page has nothing to ask there: `security` takes the
 * switch of the page, `executors` is answered empty. `undefined` at the other steps.
 */
export function autoSubmission(run: SetupRunView, warn: boolean): SetupStepSubmission | undefined {
  if (run.step === 'security') return { step: 'security', input: { warn } };
  if (run.step === 'executors') {
    return { step: 'executors', input: { executors: [], budgets: [], exclude: [], roles: [] } };
  }
  return undefined;
}

/** The text key of what keeps a step shut (the mockup's gates), or `undefined` when it can go on. */
export type GateKey = 'accounts' | 'project' | 'preset';

export function gateOf(
  step: WizardStep,
  context: {
    readonly ready: number;
    readonly projectReady: boolean;
    readonly preset: string | undefined;
  },
): GateKey | undefined {
  if (step === 'accounts' && context.ready === 0) return 'accounts';
  if (step === 'project' && !context.projectReady) return 'project';
  if (step === 'preset' && context.preset === undefined) return 'preset';
  return undefined;
}

/** The preset the page starts with: the one in the file, else the middle of the options (`balanced` when it is there). */
export function presetStart(run: SetupRunView | undefined): string | undefined {
  const prompt = run?.prompt;
  if (prompt?.step !== 'preset') return undefined;
  if (prompt.current !== null) return prompt.current;
  if (prompt.options.includes('balanced')) return 'balanced';
  return prompt.options[0];
}

/** The presets the daemon offers; none when the run is not at the `preset` prompt. */
export function presetOptionsOf(run: SetupRunView | undefined): readonly string[] {
  return run?.prompt?.step === 'preset' ? run.prompt.options : [];
}

/** The presets the daemon knows (`roles.preset`). */
export type PresetName = Extract<SetupStepSubmission, { step: 'preset' }>['input']['preset'];
const PRESET_NAMES: readonly PresetName[] = ['quality', 'balanced', 'economical'];

/** The preset a text names; `undefined` for any other text (a preset a newer daemon adds). */
export function presetNameOf(value: string | undefined): PresetName | undefined {
  return PRESET_NAMES.find((name) => name === value);
}

// ---- the run, over the routes of the assistant ---------------------------------------------------

/** Brings the run back to `target`, one `back` at a time (the daemon has no jump). */
export async function backToStep(
  setup: SetupApi,
  run: SetupRunView,
  target: SetupStepId,
): Promise<SetupRunView> {
  let current = run;
  for (let left = backsTo(run, target); left > 0; left -= 1) {
    current = await setup.back(current.id);
  }
  return current;
}

/**
 * The run of the first-run flow the assistant works on: the one that is active (the daemon keeps one
 * per flow, so it is resumed), else a new one; always brought back to `detect`, the first step the
 * page draws. [proposta] Closing the assistant keeps the run; the next opening picks it up.
 */
export async function openFirstRun(setup: SetupApi): Promise<SetupRunView> {
  const resume = async (): Promise<SetupRunView | undefined> =>
    (await setup.overview()).flows.find((flow) => flow.flow === 'first_run')?.active ?? undefined;
  let run = await resume();
  if (run === undefined) {
    try {
      run = await setup.start('first_run');
    } catch (error: unknown) {
      // Another page started it between the two calls.
      run = await resume();
      if (run === undefined) throw error;
    }
  }
  return backToStep(setup, run, 'detect');
}

/**
 * Reads the run again (`GET /v1/setup`) so the `detect` prompt shows the accounts as they are now (N444: the
 * Accounts step adds an account and logs in without leaving the assistant). `undefined` when the run is
 * not the one that is active at `detect` any more: the page keeps what it has.
 */
export async function rereadDetect(
  setup: SetupApi,
  runId: string,
): Promise<SetupRunView | undefined> {
  const active = (await setup.overview()).flows.find((flow) => flow.flow === 'first_run')?.active;
  return active?.id === runId && active.prompt?.step === 'detect' ? active : undefined;
}

/**
 * Answers `preset`, then the steps the page has nothing to ask at (`security`, `executors`), until the
 * run is at `review`. The number of rounds is bounded: a daemon with a step this page does not know
 * stops the loop at that step, and the caller shows what is there.
 */
export async function advanceToReview(
  setup: SetupApi,
  run: SetupRunView,
  preset: PresetName,
  warn: boolean,
): Promise<SetupRunView> {
  let current = await setup.submit(run.id, { step: 'preset', input: { preset } });
  for (let round = 0; round < 6 && current.step !== 'review'; round += 1) {
    const answer = autoSubmission(current, warn);
    if (answer === undefined) break;
    current = await setup.submit(current.id, answer);
  }
  return current;
}

/**
 * Writes the lists edited on the page Confirmar (N448): the run goes back to `executors` (which takes
 * that answer back; the answers before it stay) and answers it again with the new Executors and the
 * lists, so the plan of `review` is the one Confirmar writes. Nothing is written to the file here.
 */
export async function applyReviewEdits(
  setup: SetupApi,
  run: SetupRunView,
  edits: ReviewEdits,
  newExecutor: 'only_here' | 'presets',
): Promise<SetupRunView> {
  if (Object.keys(edits).length === 0) return run;
  const { executors, roleLists } = editsToInput(edits, newExecutor);
  const at = await backToStep(setup, run, 'executors');
  return setup.submit(at.id, {
    step: 'executors',
    input: { executors, budgets: [], exclude: [], roles: [], roleLists },
  });
}
