// SPDX-License-Identifier: MPL-2.0
import { homedir } from 'node:os';
import type { PromptSource, Registries } from '@otheater/core';
import type { Composition } from '../compose.js';
import type { DaemonConfig } from '../config.js';
import type { Execution } from '../execution/service.js';
import type { McpAccess } from '../mcp/access.js';
import type { DataPaths } from '../paths.js';
import type { QuotaService } from '../quota/service.js';
import { PlayRunner } from '../pipeline/index.js';
import { ConventionConfirmer } from '../project/confirm.js';
import { PromptDispatcher } from '../prompt-dispatcher.js';
import type { AskDirectorService } from '../collab/ask-director.js';
import type { SupervisionService } from '../supervision/service.js';
import { attachmentRootsPolicy } from '../scenarios/attachment-roots.js';
import {
  AttachmentService,
  ChatFlow,
  ConsultService,
  ScenarioService,
  ScenarioTemplateService,
  type ScenarioCatalog,
  type ScenarioHandlers,
} from '../scenarios/index.js';
import type { WorkflowBindings } from '../workflows/bindings.js';
import type { WorkflowLibrary } from '../workflows/library.js';
import { IdeaQueueService } from '../ideas/index.js';
import { Workspace } from '../workspace/index.js';
import type { AgentRunPort } from '../workflows/steps/agent/agent.js';
import { createAgentRunPort } from '../workflows/steps/agent/agent-port.js';
import { ProducerChannel } from './channel.js';
import { DirectorSessions } from './director.js';
import { createDaemonHandoff, type LateHandoff } from './handoff-wiring.js';
import type { OrchestrationHandlers } from './handlers.js';
import type { PlayOpening } from './open-play.js';
import type { AppliedChangeService } from '../workspace/applied-change.js';
import type { UnattendedPort } from '../unattended/service.js';
import { OrchestrationEffects, type PlayDeliveries } from './play-effects.js';
import { ChatPresence } from './presence.js';
import { RoleSelection } from './role-selection.js';

export interface OrchestrationInput {
  readonly config: DaemonConfig;
  readonly composition: Composition;
  readonly execution: Execution;
  /**
   * What the choice of the Executor reads: the quota of each profile (P16); and what the failover
   * of the Director tells it about a limit error (P20).
   */
  readonly quota: Pick<QuotaService, 'statusOf' | 'ingestLimitHit'>;
  readonly mcp: McpAccess;
  readonly registries: Registries;
  readonly prompts: PromptSource;
  readonly paths: Pick<DataPaths, 'profiles' | 'worktrees' | 'scenarios' | 'dataDir'>;
  readonly handlers: OrchestrationHandlers;
  /** The handlers of `consult` and `read_attachment` (P12), bound here with the services. */
  readonly scenarioHandlers: ScenarioHandlers;
  /**
   * The baton of the attempts (P18, P16b): the runner already holds it, and the wiring binds the
   * real port here, with the selection that is built here. Absent, a handoff parks the attempt.
   */
  readonly handoff?: LateHandoff;
  /** The absolute home of the account, for `security.secret_paths`. */
  readonly home?: string;
  /** The Director's supervision (P14 of Phase 11b), bound here with the Director sessions. */
  readonly supervision?: SupervisionService;
  /** What to do with a question nobody answers (P7 of Phase 9b), bound with the same runtime. */
  readonly unattended?: UnattendedPort;
  /** The questions of the Actors to the Director (P15 of Phase 11b), bound with the same runtime. */
  readonly askDirector?: AskDirectorService;
  /**
   * The delivery through a plugin (P9 of Phase 11c), read when a play delivers with
   * `delivery.mode: applied_change`: the service exists after the plugins and the workflows, so it
   * is late-bound. `undefined`: that delivery cannot run.
   */
  readonly appliedChange?: (() => AppliedChangeService | undefined) | undefined;
  /**
   * The registry of the scenario templates and of the project profiles of the bundles (P8 of
   * Phase 11c) and, when the daemon has the workflow engine, what binds the workflow of a template.
   * Absent: only the official `software` profile exists and no template can be used.
   */
  readonly scenarioCatalog?:
    | {
        readonly catalog: ScenarioCatalog;
        readonly workflows?: {
          readonly library: WorkflowLibrary;
          readonly bindings: WorkflowBindings;
        };
      }
    | undefined;
}

/** The plays of the daemon, running: what `startDaemon` builds once the execution exists (P8). */
export interface Orchestration {
  readonly runner: PlayRunner;
  readonly channel: ProducerChannel;
  readonly scenarios: ScenarioService;
  /** Creates a scenario from a template of a bundle (P8 of Phase 11c); absent without a registry. */
  readonly templates: ScenarioTemplateService | undefined;
  readonly attachments: AttachmentService;
  readonly chatFlow: ChatFlow;
  /** The idea queue of the scenarios (5.20). */
  readonly ideas: IdeaQueueService;
  /** What opens a play from a need: the Director's `open_play`, the idea queue and the direct session (P19). */
  readonly opening: PlayOpening;
  /** The choice of the Executor of each role, and the demands waiting for one (P16). */
  readonly selection: RoleSelection;
  /** What the `agent` step of the workflows runs the roles with (P10f-a). */
  readonly agents: AgentRunPort;
  /** What the `push_play` step delivers a held play with (P10f-b). */
  readonly deliveries: PlayDeliveries;
  /** The Director sessions of the scenarios (P21b: the removal of a profile moves them). */
  readonly directors: DirectorSessions;
  /** The single queue of prompts: what wakes a Director with a text (P14: a failed step of a task). */
  readonly dispatcher: PromptDispatcher;
  /**
   * First step of the shutdown, before the execution stops: closes the door of the Producer
   * channel, frees the questions that wait for the Producer, and stops the plays from taking the
   * results of work that is ending. Idempotent.
   */
  quiesce(): Promise<void>;
  /** Last step, after the execution stopped: waits for the work of the effects to end. */
  drain(): Promise<void>;
}

/**
 * Puts the pieces of the play together (architecture 5.4): the single queue of prompts, the
 * Director sessions it feeds, the effects that open Actors and integrate and deliver, the machine
 * runner, the MCP handlers of the Director's tools, and the Producer channel the API uses.
 *
 * The runner is not asked to resume the plays the previous daemon left (`resumeAll`) here: the
 * reconciliation of the start-up (`recovery/reconcile.ts`, P9) calls it, once it has checked what
 * each play left behind.
 */
export function startOrchestration(input: OrchestrationInput): Orchestration {
  const { config, composition, execution, mcp, registries, prompts, paths, handlers } = input;
  const { scenarioHandlers } = input;
  const { store, logger } = composition;
  // The queue of ideas hears the end of every play; it is built after the runner it needs.
  const late: { ideas?: IdeaQueueService } = {};
  const selection = new RoleSelection({
    store,
    config,
    quota: input.quota,
    pool: execution.pool,
    paths,
    clock: composition.clock,
    logger,
    situations: composition.situations,
  });
  const dispatcher = new PromptDispatcher({
    store,
    order: config.prompt_queue.order,
    // Phase 8, P15 (N222 (a)): a prompt that waits in the queue past the threshold is told in the log.
    ...(composition.waitEvents === undefined ? {} : { waits: composition.waitEvents }),
    onError: (error, item) => {
      logger.error({ err: error, scenarioId: item?.scenarioId }, 'a prompt could not be delivered');
    },
    onQueued: (item) => {
      composition.situations.record(
        'prompt.queued',
        { promptId: item.id, source: item.source, priority: item.priority },
        { scenarioId: item.scenarioId },
      );
    },
  });
  const directors = new DirectorSessions({
    store,
    execution,
    mcp,
    dispatcher,
    prompts,
    registries,
    selection,
    config,
    paths,
    logger,
    clock: composition.clock,
    quota: input.quota,
    onReply: (scenarioId, reply) => {
      composition.situations.record(
        'chat.director_reply',
        {
          replyId: reply.seq,
          to: reply.to,
          text: reply.text,
          ...(reply.generated === undefined
            ? {}
            : {
                generated: true as const,
                tools: [...reply.generated.tools],
                ...(reply.generated.playId === null ? {} : { playId: reply.generated.playId }),
              }),
          // #570: the figures of the turn, for the footer of the reply.
          ...(reply.turn === undefined ? {} : { turn: reply.turn }),
        },
        { scenarioId },
      );
    },
    onSilent: (scenarioId, silent) => {
      composition.situations.record('chat.director_silent', silent, { scenarioId });
    },
  });
  const workspace =
    composition.codeHost === undefined
      ? undefined
      : new Workspace({
          store,
          vcs: composition.vcs,
          codeHost: composition.codeHost,
          worktreeRoot: paths.worktrees,
        });
  if (workspace === undefined) {
    logger.warn(
      'no code host is set up: plays cannot be opened, because they could not deliver their work',
    );
  }
  const presence = new ChatPresence({
    clock: composition.clock,
    // N188: getters, so `chat.presence*` follow `PUT /v1/config`.
    get mode() {
      return config.chat.presence;
    },
    get windowMs() {
      return config.chat.presence_window;
    },
  });
  const effects = new OrchestrationEffects({
    store,
    execution,
    vcs: composition.vcs,
    workspace,
    dispatcher,
    directors,
    prompts,
    registries,
    selection,
    config,
    paths,
    logger,
    attended: ({ scenarioId }) => presence.attended(scenarioId),
    appliedChange: input.appliedChange,
    clock: composition.clock,
    redirectReason: (attemptId) => input.supervision?.redirectReason(attemptId),
    redirectFeedback: (playId, demandId) => input.supervision?.redirectFeedback(playId, demandId),
    onDiskFull: (playId) => {
      composition.disk.hit(playId);
    },
  });
  const runner = new PlayRunner({
    store,
    clock: composition.clock,
    effects,
    logger,
    // P3 of Phase 11b (D2/N311): what start-up does with a play saved by the 1.x machine.
    legacySnapshot: config.workflows.legacy_snapshot,
    onDiskFull: (playId) => {
      composition.disk.hit(playId);
    },
    onFinish: (play) => {
      void late.ideas?.onPlayFinished(play).catch((error: unknown) => {
        logger.error(
          { err: error, playId: play.id },
          'the ideas of a finished play were not settled',
        );
      });
    },
  });
  effects.bind(runner);
  const chatFlow = new ChatFlow({ store, logger });
  handlers.bind({
    store,
    runner,
    workspace,
    directors,
    config,
    logger,
    chatFlow,
    selection,
    disk: composition.disk,
    unattended: input.unattended,
  });
  // P14 of Phase 11b: the supervision follows the log and speaks to the Director through its queue.
  // The bind is not awaited: the follower starts at once, and a failure only costs the supervision.
  void input.supervision
    ?.bind({
      directors,
      dispatcher,
      hub: composition.eventHub,
      cancelAttempt: (attemptId) => execution.runner.cancelAttempt(attemptId),
    })
    .catch((error: unknown) => {
      logger.warn({ err: error }, 'the supervision of the Director did not start');
    });
  // P15 of Phase 11b: the questions of the Actors reach the Director through the same queue.
  void input.askDirector
    ?.bind({ directors, dispatcher, hub: composition.eventHub })
    .catch((error: unknown) => {
      logger.warn({ err: error }, 'the questions of the Actors to the Director did not start');
    });
  const profileCatalog = input.scenarioCatalog?.catalog;
  const scenarios = new ScenarioService({
    store,
    vcs: composition.vcs,
    registries,
    scenariosDir: paths.scenarios,
    conventionsMode: () => config.project.conventions,
    initSettings: () => ({
      mode: config.projects.init.mode,
      emptyMode: config.projects.init.empty_mode,
      message: config.projects.init.message,
      profile: config.projects.init.profile,
    }),
    ...(profileCatalog === undefined
      ? {}
      : { profiles: (name: string) => profileCatalog.profile(name) }),
  });
  const templates =
    input.scenarioCatalog === undefined
      ? undefined
      : new ScenarioTemplateService({
          catalog: input.scenarioCatalog.catalog,
          scenarios,
          registries,
          store,
          roles: () => config.scenarios.templates.roles,
          workflows: input.scenarioCatalog.workflows,
        });
  const confirmer = new ConventionConfirmer({ store, board: handlers.board, logger });
  const attachments = new AttachmentService({
    store,
    clock: composition.clock,
    scenariosDir: paths.scenarios,
    limits: () => ({
      maxSize: config.scenarios.attachment_max_size,
      readMax: config.scenarios.attachment_read_max,
    }),
    roots: attachmentRootsPolicy({
      config: () => config.security.attachment_roots,
      store,
      worktrees: paths.worktrees,
      env: process.env,
      platform: process.platform,
      homedir: homedir(),
    }),
  });
  const consult = new ConsultService({
    store,
    vcs: composition.vcs,
    runner: execution.runner,
    adapters: execution.pool,
    registries,
    prompts,
    config,
    paths,
    attachments,
    chatFlow,
    selection,
    logger,
  });
  scenarioHandlers.bind({
    store,
    directors,
    attachments,
    consult,
    adapters: execution.pool,
    config,
  });
  const opening: PlayOpening = {
    store,
    runner,
    workspace,
    blackboard: store.blackboard,
    config,
    disk: composition.disk,
  };
  const ideas = new IdeaQueueService({
    store,
    vcs: composition.vcs,
    runner: execution.runner,
    registries,
    prompts,
    config,
    paths,
    opening,
    selection,
    logger,
  });
  late.ideas = ideas;
  const agents = createAgentRunPort({
    store,
    vcs: composition.vcs,
    runner: execution.runner,
    registries,
    prompts,
    config,
    selection,
    directors,
    dispatcher,
  });
  const channel = new ProducerChannel({
    store,
    ideas,
    scenarios,
    attachments,
    directors,
    dispatcher,
    runner,
    board: handlers.board,
    logger,
    presence,
    confirmer,
    selection,
    conventionsMode: () => config.project.conventions,
    openDirector: () => config.scenarios.open.director,
    ...(templates === undefined ? {} : { templates }),
  });
  if (input.handoff !== undefined && input.home !== undefined) {
    input.handoff.bind(
      createDaemonHandoff({
        config,
        store,
        selection,
        execution,
        prompts,
        registries,
        paths,
        logger,
        home: input.home,
        dataDir: paths.dataDir,
      }),
    );
  }
  let quiet: Promise<void> | undefined;
  return {
    runner,
    directors,
    dispatcher,
    channel,
    scenarios,
    templates,
    attachments,
    chatFlow,
    ideas,
    opening,
    selection,
    agents,
    deliveries: effects,
    quiesce: () =>
      (quiet ??= (async () => {
        handlers.board.abortAll('The daemon is stopping.');
        handlers.bind(undefined);
        await input.supervision?.unbind();
        await input.askDirector?.unbind();
        scenarioHandlers.bind(undefined);
        selection.close();
        input.handoff?.bind(undefined);
        effects.close();
        await runner.close();
        await directors.close();
      })()),
    drain: async () => {
      await effects.idle();
      await ideas.idle();
    },
  };
}
