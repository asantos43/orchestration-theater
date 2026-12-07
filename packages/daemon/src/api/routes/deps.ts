// SPDX-License-Identifier: MPL-2.0
import type { Clock, Store, Vcs } from '@otheater/core';
import type { BudgetService } from '../../budget/index.js';
import type { BundleInstaller } from '../../bundles/index.js';
import type { DaemonConfig, PauseMode } from '../../config.js';
import type { ConfigReloader } from '../../config-reload.js';
import type { DictationService } from '../../dictation/service.js';
import type { DirectSessionService } from '../../direct/service.js';
import type { ExecutorService } from '../../executors/service.js';
import type { AsyncPermissionService } from '../../permissions/service.js';
import type { DirectiveService } from '../../directives/index.js';
import type { WorktreeFiles } from '../../files/service.js';
import type { AttemptRunner } from '../../execution/attempt-runner.js';
import type { IdeaQueueService } from '../../ideas/index.js';
import type { LayoutPreferencesStore } from '../../layout/preferences.js';
import type { Logger } from '../../logger.js';
import type { SituationSink } from '../../situations.js';
import type { ProducerChannel } from '../../orchestration/channel.js';
import type { PlayRunner } from '../../pipeline/runner.js';
import type { PluginPanelService } from '../../plugins/panel.js';
import type { AppliedChangeService } from '../../workspace/applied-change.js';
import type { ApplyCoordinator } from '../../updates/apply/coordinator.js';
import type { UpdateChecker } from '../../updates/checker.js';
import type { ProfileLoginService } from '../../profiles/login.js';
import type { ProfileService } from '../../profiles/service.js';
import type { QuotaService } from '../../quota/index.js';
import type { ScheduleManager } from '../../scheduler/manage.js';
import type { AnalysisService } from '../../analysis/analysis-service.js';
import type { AtifExporter } from '../../atif/atif-exporter.js';
import type { AttachmentService } from '../../scenarios/attachments.js';
import type { ScenarioTemplateService } from '../../scenarios/template-service.js';
import type { SlashCommandService } from '../../slash/index.js';
import type { SetupService } from '../../setup/index.js';
import type { PlaySpansService } from '../../telemetry/play-spans.js';
import type { TelemetryStatusService } from '../../telemetry/status.js';
import type { TrajectoryService } from '../../trajectory/service.js';
import type { UsageService } from '../../usage/index.js';
import type { ValidateOptions } from '@otheater/workflows';
import type { WorkflowsSettings } from '../../workflows/config.js';
import type { WorkflowBindings } from '../../workflows/bindings.js';
import type { WorkflowLibrary } from '../../workflows/library.js';
import type { SimulationServices } from '../../workflows/simulate-run.js';

/** What the routes of the workflows act on; the daemon builds it from the composition. */
export interface WorkflowRouteServices {
  readonly library: WorkflowLibrary;
  readonly bindings: WorkflowBindings;
  /** The installer of bundles (P5 of Phase 11c); absent: the bundle routes answer 503. */
  readonly bundles?: BundleInstaller | undefined;
  /** What the validator checks against, read at every call (`workflows.security.require_approval`...). */
  readonly validateOptions: () => ValidateOptions;
  /** `workflows`, read live. */
  readonly settings: () => WorkflowsSettings;
  /**
   * Where `simulate` in the `fake_agent` mode gets its throwaway store (P10f-c). Absent: that mode
   * answers 503 `unavailable`, and the dry walk still works.
   */
  readonly simulation?: SimulationServices | undefined;
}

/**
 * What the handlers of the REST routes read (P5 of docs/17). Each route file takes this and
 * registers its own routes; `registerReadRoutes` (index.ts) calls them all once the services
 * exist. [proposta] P6 (the commands) follows the same pattern: one `register<Resource>Commands`
 * per file, with the deps it needs added here.
 */
export interface ReadRouteDeps {
  readonly store: Store;
  /** The effective configuration the daemon started with. */
  readonly config: DaemonConfig;
  readonly quota: QuotaService;
  readonly usage: UsageService;
  readonly budget: BudgetService;
  readonly profiles: ProfileService;
  readonly attachments: AttachmentService;
  /** The version control the inspection of a folder asks (N332). */
  readonly vcs: Vcs;
  /** The scenario templates of the bundles (P8 of Phase 11c); absent: the list is empty. */
  readonly scenarioTemplates?: ScenarioTemplateService | undefined;
  /** The layout preferences of the interfaces (P12). */
  readonly layout: LayoutPreferencesStore;
  /** The registry of the `/` commands (P3 of Phase 7); absent: the routes answer 503. */
  readonly slash?: SlashCommandService | undefined;
  /** The setup assistant (P4 of docs/18); absent: its routes answer 503 `unavailable`. */
  readonly setup?: SetupService | undefined;
  /** The direct sessions with an Actor (P19 of Phase 7); absent: their routes answer 503. */
  readonly direct?: DirectSessionService | undefined;
  /** The asynchronous approval of permissions (P15 of Phase 12); absent: its routes answer 503. */
  readonly permissions?: AsyncPermissionService | undefined;
  /** The trajectory of a play (P14 of docs/18); absent: its routes answer 503 `unavailable`. */
  readonly trajectory?: TrajectoryService | undefined;
  /** The ATIF export of a play (P5 of Phase 8); absent: its route answers 503 `unavailable`. */
  readonly atif?: AtifExporter | undefined;
  /** The report of the analysis (P9 of Phase 8); absent: its route answers 503 `unavailable`. */
  readonly analysis?: AnalysisService | undefined;
  /** The spans of a play (P10 of Phase 8); absent: its route answers 503 `unavailable`. */
  readonly playSpans?: PlaySpansService | undefined;
  /** The state of the telemetry (P10 of Phase 8); absent: its route answers 503 `unavailable`. */
  readonly telemetryStatus?: TelemetryStatusService | undefined;
  /**
   * The runner of the attempts (P25 of docs/18): the list of the attempts of a play asks it for the
   * model and the pause of the ones in flight. Absent, the list answers from the registry alone.
   */
  readonly attempts?: AttemptRunner | undefined;
  /** The plugins (P10 of Phase 9); absent: their routes answer 503 `unavailable`. */
  readonly plugins?: PluginPanelService | undefined;
  /** The delivery through a plugin (P9 of Phase 11c); absent: its routes answer 503 `unavailable`. */
  readonly appliedChanges?: AppliedChangeService | undefined;
  /** The search for updates (P7 of Phase 10); absent: its routes answer 503 `unavailable`. */
  readonly updates?: UpdateChecker | undefined;
  /** The workflow engine (P10b of Phase 11b); absent: its routes answer 503 `unavailable`. */
  readonly workflows?: WorkflowRouteServices | undefined;
  /** The management of the schedules (P10 of Phase 9b); absent: its routes answer 503 `unavailable`. */
  readonly schedules?: ScheduleManager | undefined;
  /** The files of the worktree of a demand (P12b of Phase 12); absent: its routes answer 503. */
  readonly files?: WorktreeFiles | undefined;
}

/**
 * What the handlers of the REST commands act on (P6 of docs/17). [proposta] Same pattern as
 * {@link ReadRouteDeps}: one `register<Resource>Commands` per file. The services that exist only
 * when the daemon runs plays (`channel`, `runner`, `ideas`) are optional: a command that needs one
 * answers 503 `unavailable` when the daemon has none.
 */
export interface CommandRouteDeps {
  readonly store: Store;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Where the events of a client (`POST /v1/client-events`, Phase 13) are written; absent: the route answers 503. */
  readonly situations?: SituationSink | undefined;
  readonly directives: DirectiveService;
  readonly profiles: ProfileService;
  /** The official login of a subscription account (P5 of Phase 7). */
  readonly logins: ProfileLoginService;
  /** `<data>/config.yaml`, the file `PUT /v1/config` edits. */
  readonly configPath: string;
  /**
   * The configuration the daemon runs with. `PUT /v1/config` reloads `ui`, `chat`, `limits` and
   * `roles` into it in place (N188); absent, every edit applies on restart.
   */
  readonly config?: DaemonConfig | undefined;
  /**
   * The reload of a write of the file into `config` (P23): the daemon's own, shared with the setup
   * assistant and the cadastro of an Executor. Absent, the route builds one over `config`.
   */
  readonly reloader?: ConfigReloader | undefined;
  /** `api.idempotency_ttl`, read at each command. */
  readonly idempotencyTtlMs: () => number;
  /** `api.idempotency_max_entries`, read at each command. */
  readonly idempotencyMaxEntries?: () => number;
  /** The Producer's channel: opens scenarios, attaches files and answers decisions. */
  readonly channel?: ProducerChannel | undefined;
  readonly runner?: PlayRunner | undefined;
  /** N176: the runner of the attempts, for pausing, resuming and cancelling one Actor. */
  readonly attempts?: AttemptRunner | undefined;
  /** N176: `pause.mode`, read at each pause that does not name its own mode. */
  readonly pauseMode?: (() => PauseMode) | undefined;
  readonly ideas?: IdeaQueueService | undefined;
  /** The layout preferences of the interfaces (P12). */
  readonly layout: LayoutPreferencesStore;
  /** The registry of the `/` commands (P3 of Phase 7); absent: the route answers 503. */
  readonly slash?: SlashCommandService | undefined;
  /** The setup assistant (P4 of docs/18); absent: its routes answer 503 `unavailable`. */
  readonly setup?: SetupService | undefined;
  /** The cadastro of the Executors (N446: the change of effort); absent: its route answers 503. */
  readonly executors?: ExecutorService | undefined;
  /** The direct sessions with an Actor (P19 of Phase 7); absent: their routes answer 503. */
  readonly direct?: DirectSessionService | undefined;
  /** The asynchronous approval of permissions (P15 of Phase 12); absent: its routes answer 503. */
  readonly permissions?: AsyncPermissionService | undefined;
  /** The plugins (P10 of Phase 9); absent: their routes answer 503 `unavailable`. */
  readonly plugins?: PluginPanelService | undefined;
  /** The delivery through a plugin (P9 of Phase 11c); absent: its routes answer 503 `unavailable`. */
  readonly appliedChanges?: AppliedChangeService | undefined;
  /** The search for updates (P7 of Phase 10); absent: its routes answer 503 `unavailable`. */
  readonly updates?: UpdateChecker | undefined;
  /** The apply of the version that is ready (P8 of Phase 10); absent: its route answers 503. */
  readonly updateApply?: ApplyCoordinator | undefined;
  /** The dictation of the composer (P14 of Phase 12); absent: its routes answer 503. */
  readonly dictation?: DictationService | undefined;
  /** The workflow engine (P10b of Phase 11b); absent: its routes answer 503 `unavailable`. */
  readonly workflows?: WorkflowRouteServices | undefined;
  /** The management of the schedules (P10 of Phase 9b); absent: its routes answer 503 `unavailable`. */
  readonly schedules?: ScheduleManager | undefined;
  /** The files of the worktree of a demand (P12b of Phase 12); absent: its routes answer 503. */
  readonly files?: WorktreeFiles | undefined;
}
