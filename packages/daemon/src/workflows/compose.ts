// SPDX-License-Identifier: MPL-2.0
import { join } from 'node:path';
import {
  knownRoleIds,
  NotFound,
  OFFICIAL_SCENARIO_TYPES,
  type Clock,
  type CodeHost,
  type EventLog,
  type IssueTracker,
  type Notifier,
  type RoleRegistry,
  type Store,
} from '@otheater/core';
import { isTaskId, PLAY_WORKFLOW, type ValidateOptions } from '@otheater/workflows';
import type { DaemonConfig } from '../config.js';
import type { AskApproval } from '../browser/approval.js';
import type { UnattendedPort } from '../unattended/service.js';
import type { Logger } from '../logger.js';
import type { Env } from '../paths.js';
import type { PluginAggregator } from '../plugins/aggregate.js';
import type { PluginInstaller } from '../plugins/install.js';
import type { PluginRegistry } from '../plugins/registry.js';
import {
  situationSubject,
  situationText,
  writeSituation,
  type SituationErrorLog,
  type SituationSink,
} from '../situations.js';
import { PluginEffectRegistry } from '../workspace/plugin-effects.js';
import {
  BundleInstaller,
  BundleRegistry,
  BundleRolesStore,
  BundleSectionRegistry,
  bundlePaths,
  bundleRolesFile,
  createDocsSection,
  createPluginsSection,
  createPresetsSection,
  createPromptsSection,
  createRolesSection,
  createWorkflowsSection,
  restoreBundleRoles,
  PresetStore,
  presetStorePath,
  type BundleSection,
  type BundleValidation,
  type BundlesSettings,
  type DocsSectionDeps,
  type PromptsSectionDeps,
} from '../bundles/index.js';
import { registerRole } from '../role-registry.js';
import { createScenariosSection } from '../bundles/sections/scenarios.js';
import type { ScenarioCatalog } from '../scenarios/catalog.js';
import { packageVersion } from '../version.js';
import { WorkflowBindings, type BudgetWarning } from './bindings.js';
import { commentFinderOf } from './comment-finder.js';
import { registerWorkflowEffects } from './effects.js';
import { WorkflowLibrary } from './library.js';
import { createPluginToolCaller } from './plugin-tool-caller.js';
import { workflowRuntimeSettings } from './runtime-config.js';
import { WorkflowRuntime } from './runtime.js';
import { workflowSecuritySettings } from './security-config.js';
import {
  CODE_HOST_STEP_RUNNERS,
  GENERIC_STEP_RUNNERS,
  createCodeStep,
  createModelStep,
  type CodeStepDeps,
} from './steps/index.js';
import { registerCodeHostEffects } from './steps/codehost/index.js';
import type { StepRunner } from './steps/types.js';
import {
  createConductorHost,
  createPlayStepRunners,
  conductorDefinition,
  PlayConductors,
  PLAY_CONDUCTOR_WORKFLOW_ID,
  PLAY_WORKFLOW_ID,
} from './steps/play/index.js';
import {
  createBundleAuthorSteps,
  DEFAULT_BUNDLE_AUTHOR_SETTINGS,
  registerBundleAuthorEffects,
  type BundleAuthorSettings,
} from './steps/bundle-author.js';
import {
  createLatePlayDeliveries,
  createPushPlayStep,
  type LatePlayDeliveries,
} from './steps/play/push-play.js';
import {
  createLatePlayRunPort,
  createRunPlayStep,
  type LatePlayRunPort,
} from './steps/play/run-play.js';
import {
  createDeliverStep,
  createLateAppliedChange,
  type LateAppliedChange,
} from './steps/applied-change.js';
import {
  createAgentStep,
  createLateAgentRunPort,
  type LateAgentRunPort,
} from './steps/agent/agent.js';
import type { ActivePluginReader } from './triggers/plugin-events.js';
import { createWorkflowTriggers, type WorkflowTriggers } from './triggers/service.js';
import type { CollaboratorCheck, PullRequestLister } from './triggers/types.js';

/**
 * The workflow engine as the daemon wires it (Phase 11b, P10a): the library of definitions, the
 * bindings, the runtime with the code of the generic steps and of the code host steps, the
 * registry of the verifiers of effects the recovery of the start-up reads, and the triggers.
 *
 * What the daemon does with the parts (see `daemon.ts`):
 * - `pluginEffects` goes to `reconcileBeforeResume`, so an effect of a workflow that was cut by a
 *   crash is settled before anything runs again;
 * - `runtime.resumeAll()` runs next to the one of the plays, right after the recovery;
 * - `triggers.start()` runs once the gate opens, and `triggers.stop()` and `runtime.stop()` are the
 *   first things the shutdown does to the workflows. With `workflows.triggers.poll.mode: off` the
 *   loop of the code host looks at nothing (`event_poll` is the key of the other one).
 *
 * The play still runs by the machine of `pipeline/` (see the plan, P10a, "Como ficou"). The bridge
 * is `run_play` (P12): it opens a play through the runner of today. The orchestration exists only
 * after the workflows are composed, so `plays` is a port the daemon binds (`plays.bind`) once it
 * has the runner; a `run_play` that runs before that fails with `step_failed`.
 *
 * The step types of the `play` (`createPlayStepRunners`) are added only with
 * `workflows.play.engine: workflow_runtime` (P20, N338, [proposta]; read when the daemon starts, so
 * a change needs a restart). Then each new play also gets a run of the engine that follows it, the
 * "conductor" (`steps/play/conductor.ts`): `conductors.follow` is what the daemon calls with every
 * play the runner creates, and the version of the `play` that the conductor runs is resolved here
 * (`play-conductor` is the `play` of the library under another id), including its migration when
 * a new version of the `play` is activated.
 */

export interface ComposeWorkflowsInput {
  /** The resolved `workflows` block; the triggers and the library read it at every use. */
  readonly config: () => DaemonConfig['workflows'];
  readonly store: Store;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly dataDir: string;
  /** The data of the plugins: the tools `call_tool` calls and the plugins active in a project. */
  readonly aggregator: PluginAggregator;
  readonly plugins: ActivePluginReader;
  /** Opens the question of an `approval` to the Producer. */
  readonly ask: AskApproval;
  /** What an `approval` with `on_timeout: recommended` does when nobody answers (P7 of Phase 9b). */
  readonly unattended?: UnattendedPort | undefined;
  readonly codeHost: CodeHost;
  readonly issueTracker: IssueTracker;
  /** What `pr_opened`, `ci_failed` and `authors: collaborators` read; absent when the host is not GitHub. */
  readonly pullRequests?: PullRequestLister | undefined;
  readonly collaborators?: CollaboratorCheck | undefined;
  /**
   * Told after the budget of a binding ran out and the chat was told (P10b). The record is already
   * written (`workflow.budget_exhausted`, by the bindings) and so is the notice of the chat
   * (`scenario.system_message`, kind `workflow_budget`); this is for whoever wants more.
   */
  readonly onBudgetExhausted?: ((warning: BudgetWarning) => void) | undefined;
  /**
   * The `Notifier` port (Phase 9b, P3): the runtime tells the Producer through it that a limit of a
   * definition stopped a run (P5, event `limits.exceeded`). Absent: only the event is written.
   */
  readonly notifier?: Notifier | undefined;
  /** Where the library records `workflow.library.changed` (P10e); absent: it records nothing. */
  readonly situations?: SituationSink | undefined;
  /**
   * What the installer of bundles runs `git` and `ssh-keygen` with, where a relative origin is
   * resolved from, and `bundles` of the configuration, read live. Absent: the daemon composes no
   * installer and the bundle routes answer 503.
   */
  readonly bundleAuthor?: (() => BundleAuthorSettings) | undefined;
  readonly bundleEnv?:
    | {
        readonly env: Env;
        readonly cwd: string;
        readonly settings: () => BundlesSettings;
        /**
         * Runs after the presets that the bundles bring changed (install, enable, disable, remove):
         * the daemon assembles the layers of the configuration again (P11 of Phase 11c).
         */
        readonly onPresetsChange?: (() => Promise<void> | void) | undefined;
        /**
         * What the `plugins` section of a bundle needs (P6): the registry and the installer of
         * plugins and the projects (scenarios) a plugin may be turned on in. Absent: bundles have no
         * `plugins` section.
         */
        readonly plugins?:
          | {
              readonly registry: Pick<PluginRegistry, 'get' | 'enable' | 'disable'>;
              readonly installer: Pick<PluginInstaller, 'stageCited' | 'stageEmbedded' | 'remove'>;
              readonly projects: () => Promise<readonly string[]>;
            }
          | undefined;
        /** The `prompts` section of a bundle (Phase 11c, P4); absent: bundles cannot bring prompts. */
        readonly prompts?: PromptsSectionDeps | undefined;
        /** The `docs` section of a bundle (Phase 11c, P10); absent: bundles cannot bring documents. */
        readonly docs?: DocsSectionDeps | undefined;
      }
    | undefined;
  /**
   * The role registry of the daemon (Phase 11c, P3): the `roles` section of a bundle registers its
   * roles in it. Absent: no `roles` section, and a bundle that has one is refused.
   */
  readonly roleRegistry?: RoleRegistry | undefined;
  /**
   * Where the `scenarios` section of a bundle saves its templates and profiles (P8 of Phase 11c).
   * Absent: the installer has no `scenarios` section.
   */
  readonly scenarioCatalog?: ScenarioCatalog | undefined;
  /**
   * What the `code` step runs a script with (Phase 9b, P2): the launcher, the sandbox of the local
   * tools and their environment. Absent: the step refuses with `no_launcher`.
   */
  readonly code?:
    | {
        readonly launcher: CodeStepDeps['launcher'];
        readonly confine?: CodeStepDeps['confine'];
        readonly env: CodeStepDeps['env'];
      }
    | undefined;
  /**
   * The tasks on the engine (Phase 9b, P8): a task is a workflow whose id is the id of the task, and
   * whose definitions are the files of its folder, not the library. Absent: no task runs.
   */
  readonly tasks?:
    | {
        /** The workflow of a saved version of a task; none when the task or the version is not there. */
        readonly workflow: (taskId: string, version: string) => Promise<unknown>;
        /** The folder of a task. */
        readonly folder: (taskId: string) => string;
        /** The folder of a run of a task (where its artifact goes); none for a run of another workflow. */
        readonly runFolder: (scenarioId: string, runId: string) => string | undefined;
      }
    | undefined;
}

export interface ComposedWorkflows {
  readonly library: WorkflowLibrary;
  readonly bindings: WorkflowBindings;
  readonly runtime: WorkflowRuntime;
  readonly triggers: WorkflowTriggers;
  /** The verifiers of the effects of the workflows (and, later, of the plugins). */
  readonly pluginEffects: PluginEffectRegistry;
  /** The door of `run_play` to the plays of the orchestration; the daemon binds it (P12). */
  readonly plays: LatePlayRunPort;
  /**
   * The conductors of the plays (P20): the daemon gives it every play the runner creates
   * (`runner.onCreated`). It does nothing unless `workflows.play.engine` is `workflow_runtime`.
   */
  readonly conductors: PlayConductors;
  /** The door of `push_play` to the plays held before the push; the daemon binds it (P10f-b). */
  readonly deliveries: LatePlayDeliveries;
  /** The door of the `agent` step to the sessions of the roles; the daemon binds it (P10f-a). */
  readonly agents: LateAgentRunPort;
  /** The door of `deliver` (`mode: applied_change`) to the delivery through a plugin; the daemon binds it (P16b). */
  readonly appliedChange: LateAppliedChange;
  /** The installer of bundles (P5 of Phase 11c); absent when `input.bundleEnv` is. */
  readonly bundles: BundleInstaller | undefined;
  /**
   * Registers again the roles of the enabled bundles (P3): the registry of roles is in memory, the
   * contracts are in `<data>/bundles/roles.json`. The daemon calls it once, at the start. Resolves
   * the names registered; with no installer it resolves empty.
   */
  readonly restoreBundleRoles: () => Promise<readonly string[]>;
  /**
   * What the validator of the library and of the runtime checks against, read live: the rule
   * `workflows.security.require_approval` of the configuration of now (P10b).
   */
  readonly validateOptions: () => ValidateOptions;
}

/**
 * Puts the `play` of the engine in the library (P10b; source `builtin`). A version that is already
 * saved with the same content is left as it is, so a restart never touches what the Producer chose
 * to activate. It becomes the active version only when the workflow has none yet. When the saved
 * `play@version` has another content, `workflows.builtin.on_change` decides (`installBuiltin`).
 * Resolves `true` when the version was not in the library and is now.
 */
export async function installBuiltinPlay(
  library: Pick<WorkflowLibrary, 'installBuiltin'>,
): Promise<boolean> {
  return (await library.installBuiltin(PLAY_WORKFLOW)) === 'installed';
}

/**
 * The `deliver` step type of the daemon: the delivery of an applied change (`mode: applied_change`),
 * or, when the conductors are on, the delivery stage of the play for any other mode (P20).
 */
function deliverStepOf(applied: StepRunner, play: StepRunner | undefined): StepRunner {
  if (play === undefined) return applied;
  return {
    type: 'deliver',
    run: async (ctx) =>
      ctx.params.mode === 'applied_change' ? await applied.run(ctx) : await play.run(ctx),
  };
}

export function composeWorkflows(input: ComposeWorkflowsInput): ComposedWorkflows {
  const { store, clock, logger } = input;
  // `workflows.security.require_approval`, read at every validation: a reload of the configuration
  // changes the rule without a restart. The library, the installer and the runtime share it.
  // `roles`: the roles of the role registry at that moment, so a role a bundle brings is valid in
  // the `agent` step (Phase 11c, P2).
  const validateOptions = (): ValidateOptions => ({
    roles: knownRoleIds(),
    requireApproval: workflowSecuritySettings(input.config()).requireApproval,
  });
  // The runtime does not exist yet when the library is built (the runtime resolves its definitions
  // through the library): `onActivated` reaches it through this reference.
  const runtimeRef: { current?: WorkflowRuntime } = {};
  const library = new WorkflowLibrary({
    store,
    settings: input.config,
    validateOptions,
    situations: input.situations,
    logger,
    onActivated: async (workflowId, version) => {
      try {
        await runtimeRef.current?.onActivated(workflowId, version);
        // P20: the conductors of the plays are runs of `play-conductor`, so a new version of the
        // `play` asks their migration too (the real plays are not runs of the engine).
        if (workflowId === PLAY_WORKFLOW_ID) {
          await runtimeRef.current?.onActivated(PLAY_CONDUCTOR_WORKFLOW_ID, version);
        }
      } catch (error) {
        // The version is active; the runs stay where they are (as with `pin`). Told, not hidden.
        logger.warn({ err: error, workflowId, version }, 'the migration of the open runs failed');
        await writeSituation(store.events, logger, 'daemon.notice', {
          kind: 'workflow_migration_failed',
          subject: situationSubject(`${workflowId}@${version}`),
          detail: situationText(error),
        });
      }
    },
  });
  const bindings = new WorkflowBindings({
    store,
    library,
    clock,
    settings: input.config,
    logger,
    onBudgetExhausted: (warning) => {
      void announceBudget(store, logger, warning).then(() => input.onBudgetExhausted?.(warning));
    },
  });
  // The scenario of a project: its `folder` is the absolute path of the repository, which is the
  // `repo` of the calls to the code host and the issue tracker (the steps never take it from a run).
  const repoOf = async (scenarioId: string): Promise<string> => {
    const scenario = await store.scenarios.get(scenarioId);
    if (scenario === undefined) throw new NotFound(`There is no scenario ${scenarioId}`);
    return scenario.folder;
  };
  const plays = createLatePlayRunPort();
  const deliveries = createLatePlayDeliveries();
  const agents = createLateAgentRunPort();
  const appliedChange = createLateAppliedChange();
  const pluginEffects = new PluginEffectRegistry();
  registerWorkflowEffects(pluginEffects, store, {
    codeOnResume: () => workflowRuntimeSettings(input.config()).codeOnResume,
  });
  // [proposta] The finder of comments (P10b): it settles a `comment` a crash cut off by the marker
  // of its key, when the issue tracker can list comments (the GitHub one can). Without one, the
  // comment stays `effect_ambiguous` rather than risk a second one.
  const findComment = commentFinderOf(input.issueTracker);
  registerCodeHostEffects(pluginEffects, { findComment });
  registerBundleAuthorEffects(pluginEffects, { codeHost: input.codeHost });
  // [proposta] P15: the steps of `bundle-author` use the validator of the installer, which is built
  // after the runtime; it is bound below.
  const bundleValidator: { validate?: (path: string) => Promise<BundleValidation> } = {};
  // [proposta] P20: the real host of the play step types (the conductors). Its runners are
  // registered only when the engine of the play is `workflow_runtime` at the start of the daemon.
  const conductorHost = createConductorHost({
    store,
    clock,
    pollMs: () => workflowRuntimeSettings(input.config()).waitEventPollMs,
    logger,
  });
  const allPlaySteps =
    input.config().play.engine === 'workflow_runtime' ? createPlayStepRunners(conductorHost) : [];
  // `deliver` is also the step of the applied changes (mode `applied_change`): one runner for both,
  // told apart by `params.mode`, so the conductor of a play never takes the delivery of another run.
  const playDeliver = allPlaySteps.find((runner) => runner.type === 'deliver');
  const playSteps = allPlaySteps.filter((runner) => runner.type !== 'deliver');
  const runtime = new WorkflowRuntime({
    store,
    clock,
    settings: workflowRuntimeSettings(input.config()),
    steps: [
      ...GENERIC_STEP_RUNNERS,
      ...playSteps,
      ...CODE_HOST_STEP_RUNNERS,
      createRunPlayStep(plays.port),
      createPushPlayStep(deliveries.deliveries),
      createAgentStep(agents.port),
      createModelStep(agents.port),
      createCodeStep({
        launcher: input.code?.launcher,
        confine: input.code?.confine,
        env: input.code?.env ?? (() => ({})),
        taskFolder: repoOf,
        workflowFolder: (workflowId) =>
          input.tasks !== undefined && isTaskId(workflowId)
            ? input.tasks.folder(workflowId)
            : join(input.dataDir, 'workflows', workflowId),
        runFolder: input.tasks?.runFolder,
      }),
      deliverStepOf(createDeliverStep(appliedChange.port), playDeliver),
      ...createBundleAuthorSteps({
        settings: input.bundleAuthor ?? (() => DEFAULT_BUNDLE_AUTHOR_SETTINGS),
        dataDir: input.dataDir,
        cwd: input.bundleEnv?.cwd ?? process.cwd(),
        env: input.bundleEnv?.env ?? process.env,
        validator: () => bundleValidator.validate,
      }),
    ],
    tools: createPluginToolCaller(input.aggregator),
    ask: input.ask,
    unattended: input.unattended,
    pluginEffects,
    codeHost: {
      codeHost: input.codeHost,
      issueTracker: input.issueTracker,
      repoOf,
      // Read at each step: `require_approval` is also the second line of defence at run time.
      get security() {
        return workflowSecuritySettings(input.config());
      },
      findComment,
    },
    source: {
      // The library first; the id of a task is not one a bundle or the Producer names (`task-`), so
      // a task finds its own saved version here and an old run resumes in the version it began in.
      resolve: async ({ id, version }) => {
        // P20: a conductor is the `play` of the library under the id `play-conductor`.
        if (id === PLAY_CONDUCTOR_WORKFLOW_ID) {
          return conductorDefinition(
            (await library.resolve(PLAY_WORKFLOW_ID, version))?.definition,
          );
        }
        const found = (await library.resolve(id, version))?.definition;
        if (found !== undefined || input.tasks === undefined || !isTaskId(id)) return found;
        return await input.tasks.workflow(id, version);
      },
    },
    // The same rule of approval the library applies when it saves a definition.
    validate: {
      get requireApproval() {
        return workflowSecuritySettings(input.config()).requireApproval;
      },
    },
    runningOnChange: () => input.config().running_on_change,
    notifier: input.notifier,
    logger,
  });
  runtimeRef.current = runtime;
  const triggers = createWorkflowTriggers({
    clock,
    events: store.events,
    logger,
    plays: store.plays,
    bindings,
    library,
    runtime,
    plugins: input.plugins,
    dataDir: input.dataDir,
    settings: () => input.config().triggers,
    repoOf,
    tracker: input.issueTracker,
    pullRequests: input.pullRequests,
    ci: input.codeHost,
    collaborators: input.collaborators,
  });
  const conductors = new PlayConductors({
    host: conductorHost,
    runtime,
    library,
    store,
    engine: () => input.config().play.engine,
    logger,
  });
  const paths = bundlePaths(input.dataDir);
  const bundleRegistry = new BundleRegistry(paths.file);
  // The roles of the bundles (P3): one registry in memory, the contracts in a file of the data dir.
  const roleRegistry = input.roleRegistry;
  const roleDeps =
    roleRegistry === undefined
      ? undefined
      : {
          registry: roleRegistry,
          register: (
            roleInput: unknown,
            source: Parameters<typeof registerRole>[2],
            options?: Parameters<typeof registerRole>[3],
          ) =>
            registerRole(
              {
                registry: roleRegistry,
                situations: input.situations,
                logger,
              },
              roleInput,
              source,
              options,
            ),
          store: new BundleRolesStore(bundleRolesFile(input.dataDir)),
          logger,
        };
  const bundles =
    input.bundleEnv === undefined
      ? undefined
      : new BundleInstaller({
          // Each section of a bundle is registered here (`workflows`, P5; `roles`, P3; `prompts`, P4;
          // `plugins`, P6; `scenarios`, P8; `presets`, P11). `roles` comes before the sections that
          // validate a role by the registry.
          sections: bundleSections(
            createWorkflowsSection({ library, validateOptions, logger }),
            roleDeps === undefined ? undefined : createRolesSection(roleDeps),
            input.bundleEnv,
            input.scenarioCatalog,
            input.dataDir,
            store.events,
            logger,
          ),
          registry: bundleRegistry,
          settings: input.bundleEnv.settings,
          stagingDir: paths.staging,
          events: store.events,
          logger,
          clock,
          env: input.bundleEnv.env,
          cwd: input.bundleEnv.cwd,
          otheaterVersion: packageVersion(),
        });
  if (bundles !== undefined) {
    bundleValidator.validate = (path) => bundles.validate(path);
  }
  return {
    library,
    bindings,
    runtime,
    triggers,
    pluginEffects,
    plays,
    conductors,
    deliveries,
    agents,
    appliedChange,
    bundles,
    restoreBundleRoles: async () =>
      roleDeps === undefined || bundles === undefined
        ? []
        : restoreBundleRoles({
            bundles: bundleRegistry,
            store: roleDeps.store,
            register: roleDeps.register,
            logger,
          }),
    validateOptions,
  };
}

/**
 * The chat of the scenario of a binding is told that its budget ran out (P10b, [proposta]): one
 * `scenario.system_message` event of the kind `workflow_budget`, which the chat socket delivers
 * and the TUI and `ot chat` render. The event of the record, `workflow.budget_exhausted`, is the
 * bindings' own. A write that fails is only logged, as with every situation.
 */
async function announceBudget(
  store: Pick<Store, 'events'>,
  logger: Logger,
  warning: BudgetWarning,
): Promise<void> {
  const { binding, action } = warning;
  if (binding.budgetUsd === null || binding.budgetUsd <= 0) return;
  await writeSituation(
    store.events,
    logger,
    'scenario.system_message',
    {
      scenarioId: binding.scenarioId,
      kind: 'workflow_budget',
      bindingId: binding.id,
      workflowId: binding.workflowId,
      action,
      budgetUsd: binding.budgetUsd,
      spentUsd: binding.spentUsd,
      period: binding.budgetPeriod,
    },
    { scenarioId: binding.scenarioId },
  );
}

/** The section registry of the installer: `workflows`, then `roles`, `prompts`, `plugins` and `scenarios` when wired, and `presets`. */
function bundleSections(
  workflows: BundleSection,
  roles: BundleSection | undefined,
  env: NonNullable<ComposeWorkflowsInput['bundleEnv']>,
  scenarioCatalog: ScenarioCatalog | undefined,
  dataDir: string,
  events: Pick<EventLog, 'append'>,
  logger: SituationErrorLog,
): BundleSectionRegistry {
  const sections = new BundleSectionRegistry().register(workflows);
  if (roles !== undefined) sections.register(roles);
  if (env.prompts !== undefined) sections.register(createPromptsSection(env.prompts));
  if (env.docs !== undefined) sections.register(createDocsSection(env.docs));
  const { plugins } = env;
  if (plugins !== undefined) {
    sections.register(
      createPluginsSection({
        registry: plugins.registry,
        installer: plugins.installer,
        projects: plugins.projects,
        settings: () => env.settings().plugins,
        events,
        logger,
      }),
    );
  }
  if (scenarioCatalog !== undefined) {
    sections.register(
      createScenariosSection({
        catalog: scenarioCatalog,
        baseTypes: () => OFFICIAL_SCENARIO_TYPES.map((type) => type.id),
      }),
    );
  }
  sections.register(
    createPresetsSection({
      store: new PresetStore(presetStorePath(dataDir)),
      onChange: env.onPresetsChange,
      events,
      logger,
    }),
  );
  return sections;
}
