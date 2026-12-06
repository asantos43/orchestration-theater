// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '../../../client.js';
import {
  API_ROUTES,
  type AddExecutorResult,
  type AddProfileBody,
  type AddProfileResult,
  type ApiConfig,
  type ApiExecutor,
  type ApiProfile,
  type ApiRoles,
  type ChangeExecutorEffortResult,
  type ConfigEditBody,
  type ConfigEditResult,
  type RemoveProfileResult,
  type SetupDetectedClient,
  type SetupModels,
  type SetupRunView,
  type SetupStepSubmission,
  type StartProfileLoginResult,
} from '@otheater/protocol';

/**
 * The routes of the assistant behind the list of models after the login of an account added with
 * A (N324, item 2, part B2; the owner on 2026-11-26). The list reads what the client says
 * (`GET /v1/setup/models/:client/:name`), and the checked models are written by a run of the flow
 * `add_account` (account, Executors, review, confirm), so no route of its own writes them.
 */
export interface SettingsSetup {
  models(profileId: string): Promise<SetupModels>;
  start(flow: 'add_account'): Promise<SetupRunView>;
  submit(runId: string, body: SetupStepSubmission): Promise<SetupRunView>;
  confirm(runId: string): Promise<SetupRunView>;
  cancel(runId: string): Promise<SetupRunView>;
}

/**
 * What the tab Settings asks of the daemon (P16 of Phase 7). It is the thin, typed face of the
 * routes the tab uses, so a test can put a fake in its place and the screen never sees the
 * client. [proposta] Every command carries its own `Idempotency-Key`: a repeat of one call (a
 * retry of the client) does not repeat the effect, and two presses of the key are two commands.
 */
export interface SettingsApi {
  /** Every account, all the pages. */
  profiles(): Promise<readonly ApiProfile[]>;
  executors(): Promise<readonly ApiExecutor[]>;
  roles(): Promise<ApiRoles>;
  /** The effective configuration (what is held back is `[redacted]`). */
  config(): Promise<ApiConfig>;
  /** The keys a scenario overrides, with the values a secret could hold held back. */
  scenarioOverride(scenarioId: string): Promise<Readonly<Record<string, unknown>>>;
  /**
   * The clients and whether each is ready on the machine (N326): the form that adds an account
   * offers only the ready ones. It looks for the clients again first (`POST /v1/setup/redetect`),
   * so a client installed while the TUI is open is offered without a restart.
   */
  clients(): Promise<readonly SetupDetectedClient[]>;
  addProfile(body: AddProfileBody): Promise<AddProfileResult>;
  removeProfile(profileId: string): Promise<RemoveProfileResult>;
  putConfig(edit: ConfigEditBody): Promise<ConfigEditResult>;
  startLogin(profileId: string): Promise<StartProfileLoginResult>;
  submitLoginCode(profileId: string, code: string): Promise<void>;
  cancelLogin(profileId: string): Promise<void>;
  /** N324, part B2: without it a new account is added as before, with no list of models. */
  readonly setup?: SettingsSetup | undefined;
  /**
   * N446 (the owner on 2026-12-06): changes the effort of an Executor. The one at the new effort
   * takes its place in each role list and the old one leaves (`POST /v1/executors/effort`).
   * Without it a screen shows the effort and does not offer the change.
   */
  readonly changeExecutorEffort?:
    ((executorId: string, effort: string) => Promise<ChangeExecutorEffortResult>) | undefined;
  /**
   * N448: registers an Executor (an account, a model of its catalog and an effort) without placing it
   * in a role list (`POST /v1/executors`); the role editor writes the list afterwards. `presetExpand:
   * false` keeps it out of the roles that have no list of their own. Without it a screen cannot
   * create the Executors a list names.
   */
  readonly addExecutor?:
    | ((input: {
        profileId: string;
        model: string;
        effort?: string | undefined;
        presetExpand?: boolean | undefined;
      }) => Promise<AddExecutorResult>)
    | undefined;
}

/** `claude-code/main` to the two parts the routes take. */
export function profileParams(profileId: string): { client: string; name: string } {
  const at = profileId.indexOf('/');
  return at < 0
    ? { client: profileId, name: '' }
    : { client: profileId.slice(0, at), name: profileId.slice(at + 1) };
}

const PAGE = 200;

function key(): { readonly 'idempotency-key': string } {
  return { 'idempotency-key': globalThis.crypto.randomUUID() };
}

/** The settings API over the typed client of the daemon. */
export function settingsApiOf(client: ApiClient): SettingsApi {
  return {
    profiles: async () => {
      const found: ApiProfile[] = [];
      let after: string | undefined;
      do {
        const page = await client.call(API_ROUTES.listProfiles, {
          query: after === undefined ? { limit: PAGE } : { limit: PAGE, after },
        });
        found.push(...page.items);
        after = page.nextCursor ?? undefined;
      } while (after !== undefined);
      return found;
    },
    executors: async () => {
      const found: ApiExecutor[] = [];
      let after: string | undefined;
      do {
        const page = await client.call(API_ROUTES.listExecutors, {
          query: after === undefined ? { limit: PAGE } : { limit: PAGE, after },
        });
        found.push(...page.items);
        after = page.nextCursor ?? undefined;
      } while (after !== undefined);
      return found;
    },
    roles: () => client.call(API_ROUTES.listRoles, {}),
    config: () => client.call(API_ROUTES.getConfig, {}),
    scenarioOverride: async (scenarioId) =>
      (await client.call(API_ROUTES.getScenario, { params: { scenarioId } })).configOverride,
    clients: async () =>
      (await client.call(API_ROUTES.redetectSetupClients, { headers: key() })).clients,
    addProfile: (body) => client.call(API_ROUTES.addProfile, { body, headers: key() }),
    removeProfile: (profileId) =>
      client.call(API_ROUTES.removeProfile, {
        params: profileParams(profileId),
        query: {},
        headers: key(),
      }),
    putConfig: (edit) => client.call(API_ROUTES.putConfig, { body: edit, headers: key() }),
    addExecutor: (input) =>
      client.call(API_ROUTES.addExecutor, {
        body: {
          profileId: input.profileId,
          model: input.model,
          ...(input.effort === undefined ? {} : { effort: input.effort }),
          ...(input.presetExpand === undefined ? {} : { presetExpand: input.presetExpand }),
        },
        headers: key(),
      }),
    changeExecutorEffort: (executorId, effort) =>
      client.call(API_ROUTES.changeExecutorEffort, {
        body: { executorId, effort },
        headers: key(),
      }),
    startLogin: (profileId) =>
      client.call(API_ROUTES.startProfileLogin, {
        params: profileParams(profileId),
        headers: key(),
      }),
    submitLoginCode: async (profileId, code) => {
      await client.call(API_ROUTES.submitProfileLoginCode, {
        params: profileParams(profileId),
        body: { code },
        headers: key(),
      });
    },
    cancelLogin: async (profileId) => {
      await client.call(API_ROUTES.cancelProfileLogin, {
        params: profileParams(profileId),
        headers: key(),
      });
    },
    setup: {
      models: (profileId) =>
        client.call(API_ROUTES.getSetupModels, { params: profileParams(profileId) }),
      start: (flow) => client.call(API_ROUTES.startSetup, { params: { flow }, headers: key() }),
      submit: (runId, body) =>
        client.call(API_ROUTES.submitSetupStep, { params: { runId }, body, headers: key() }),
      confirm: (runId) =>
        client.call(API_ROUTES.confirmSetup, { params: { runId }, headers: key() }),
      cancel: (runId) => client.call(API_ROUTES.cancelSetup, { params: { runId }, headers: key() }),
    },
  };
}
