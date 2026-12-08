// SPDX-License-Identifier: MPL-2.0
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  AdapterUnavailable,
  hasErrorCode,
  hasStoreMaintenance,
  isBrowserInspect,
  isBrowserScreen,
  isLockableSecretVault,
  PermissionDenied,
  assertValidPrompts,
  DEFAULT_ROLE_PLUGIN_CEILING_MODE,
  type ClientAdapter,
  type BrowserElementInfo,
  type BrowserSession,
  type Clock,
  type LockableSecretVault,
  type OsTrigger,
  type ProfileRef,
  type PromptSource,
  type Registries,
  type RegistryEntries,
  type RoleRegistry,
  type Secret,
  type SecretVault,
  type ServiceCredentialSource,
  type Store,
} from '@otheater/core';
import {
  API_VERSION,
  buildDaemonEvent,
  DaemonStatusSchema,
  type BackupTrigger,
  type DaemonId,
  type DaemonRecoveredPayload,
  type DaemonState,
  type DaemonStatus,
} from '@otheater/protocol';
import { loadOrCreateApiToken, loadOrCreateDaemonId, sweepApiTemporaries } from './api/files.js';
import { ApiFailure } from './api/handlers.js';
import { registerChatRoutes } from './api/chat-socket.js';
import { registerEventRoutes } from './api/routes/events.js';
import { ApiServer } from './api/server.js';
import { makePairThrottle } from './api/pair-throttle.js';
import { startRemoteGateway } from './api/remote/start.js';
import { registerDiscoveryRoutes, startDiscovery } from './discovery/start.js';
import { startWebGateway } from './api/web/start.js';
import { AnalysisService } from './analysis/analysis-service.js';
import { TelemetryRetention } from './telemetry/retention.js';
import { AtifAutoExport } from './atif/atif-follower.js';
import { AtifExporter } from './atif/atif-exporter.js';
import { TrajectoryService } from './trajectory/service.js';
import { registerCommandRoutes, registerReadRoutes } from './api/routes/index.js';
import type { WorkflowRouteServices } from './api/routes/workflows.js';
import { workflowRuntimeSettings } from './workflows/runtime-config.js';
import { workflowSecuritySettings } from './workflows/security-config.js';
import type { WorkflowBindings } from './workflows/bindings.js';
import type { WorkflowLibrary } from './workflows/library.js';
import type { WorkflowRuntime } from './workflows/runtime.js';
import { createTranslator, detectSystemLocale, resolveLocale } from './i18n.js';
import { SlashCatalog, SlashCommandService } from './slash/index.js';
import { SetupService } from './setup/index.js';
import {
  buildClientEnv,
  type ClientFactory,
  type ClientFactoryParts,
  type ClientSelection,
  pathFinder,
} from './clients.js';
import { AdapterManager } from './adapters/manager.js';
import type { AdapterInstallOutcome } from './setup/service.js';
import type { SetupAdapterClient } from '@otheater/protocol';
import {
  compose,
  composeCredentialSource,
  composeOwnSchemas,
  describeElementInPage,
  productionClients,
  recordProtectionReduced,
  simulationEnvironment,
  type ComposeOverrides,
  type Composition,
  type ProductionClientsOptions,
} from './compose.js';
import { CLIENT_IDS, type DaemonConfig } from './config.js';
import { preinstallEdition } from './edition-preinstall.js';
import { ConfigLayerAnnouncer, loadLayeredConfig, type AssembledConfig } from './config-layers.js';
import { createConfigReloader } from './config-reload.js';
import { Execution } from './execution/service.js';
import type { EventHub } from './events/event-hub.js';
import type { AttemptResolver } from './execution/reconcile.js';
import { executionSettingsOf } from './execution/settings.js';
import { unboundedPoolWarning } from './execution/admission.js';
import { InstanceLock } from './instance-lock.js';
import { LayoutPreferencesStore } from './layout/preferences.js';
import type { Logger } from './logger.js';
import type { McpAccess } from './mcp/access.js';
import { DirectiveService, registerDirectiveTools } from './directives/index.js';
import { BrowserDictation } from './dictation/browser.js';
import { DictationService } from './dictation/service.js';
import { WhisperCppDictation } from './dictation/whisper-cpp.js';
import { WorktreeFiles } from './files/service.js';
import { hiddenShowFileTools, registerShowFileTool } from './files/show-file.js';
import { PipeTerminalSession } from './terminal/pipe-adapter.js';
import { registerTerminalRoutes } from './terminal/socket.js';
import { TerminalService } from './terminal/service.js';
import { hiddenTerminalTools, registerTerminalTools } from './terminal/tools.js';
import {
  TaskService,
  TaskStore,
  TaskTools,
  createScheduledTasks,
  taskRunFolderOf,
  taskSettingsOf,
} from './tasks/index.js';
import {
  QuotaService,
  quotaProbeOf,
  type QuotaProbeWiring,
  addedSubscriptionToTrack,
  quotaSettingsOf,
  subscriptionsToTrack,
  tapClient,
  WakeupManager,
  wakeupSettingsOf,
} from './quota/index.js';
import { BudgetService, budgetSettingsOf } from './budget/index.js';
import { UsageAudit, UsageService, usageAuditSettingsOf, usageSettingsOf } from './usage/index.js';
import { ToolFailure, ToolHandlers } from './mcp/handlers.js';
import {
  BrowserScreenService,
  registerBrowserScreenRoutes,
  registerBrowserTools,
  secretPathCheck,
  type BrowserTools,
} from './browser/index.js';
import {
  ExtensionHub,
  makeExtensionBrowser,
  makeProfileResolver,
  startExtensionGateway,
} from './browser/extension/index.js';
import { nodePathHost, registerWorkTools, type ToolsDeps } from './tools/index.js';
import { hiddenBundleDocsTools, registerBundleDocsTools } from './mcp/docs-tools.js';
import { registerReadTools } from './mcp/read-tools.js';
import { AskDirectorService, hiddenAskDirectorTools } from './collab/ask-director.js';
import { NOTE_TOOL_NAMES, registerNoteTools } from './collab/notes.js';
import { hiddenSupervisionTools } from './supervision/config.js';
import { SupervisionService } from './supervision/service.js';
import { FrameworkMcpServer } from './mcp/server.js';
import { PluginAggregator, type ActivePluginSource } from './plugins/aggregate.js';
import { PluginPanelService } from './plugins/panel.js';
import { pluginPermissionsFromConfig } from './plugins/permissions.js';
import { PluginEventLimiter } from './plugins/event-rate.js';
import {
  createPluginEventHandler,
  recordEventsDropped,
  LiveEventRegistry,
  pluginEventContributor,
  recordPluginNotice,
  recordRegistryNotice,
} from './plugins/events.js';
import { PluginElicitations } from './plugins/elicitation.js';
import { PluginProcessPool } from './plugins/process-pool.js';
import { pluginRuntimeFromConfig, type PluginNoticeSink } from './plugins/runtime-config.js';
import { exportsPrometheus } from './telemetry/export-config.js';
import { MetricsCollector } from './telemetry/metrics.js';
import { EventMetrics } from './telemetry/metrics-events.js';
import { PlaySpansService } from './telemetry/play-spans.js';
import { startTelemetry, type TelemetryRuntime } from './telemetry/runtime.js';
import { traceResourceExtras } from './telemetry/reparent.js';
import { TelemetryStatusService } from './telemetry/status.js';
import { OrchestrationHandlers } from './orchestration/handlers.js';
import { startStalledPlays } from './orchestration/open-play.js';
import { loadCrossCheckNotices } from './orchestration/cross-check-notices.js';
import { deprecationWarnings } from './orchestration/role-executors.js';
import { ScenarioHandlers } from './scenarios/handlers.js';
import { taskBaseIdOf } from './scenarios/service.js';
import { attachmentRootsPolicy } from './scenarios/attachment-roots.js';
import { AttachmentService } from './scenarios/attachments.js';
import { DirectSessionService } from './direct/service.js';
import { AsyncPermissionService } from './permissions/service.js';
import { ShellCommandService } from './shell/service.js';
import { createDaemonExhaustion } from './orchestration/exhaustion-wiring.js';
import { createLateHandoff } from './orchestration/handoff-wiring.js';
import { startOrchestration, type Orchestration } from './orchestration/wiring.js';
import { createLateExhaustion, type ExhaustionPort } from './execution/exhaustion.js';
import type { HandoffPort } from './execution/handoff.js';
import type { ProducerChannel } from './orchestration/channel.js';
import { dataPaths, ensureDataDir } from './paths.js';
import { situationSubject, situationText, type SituationSink } from './situations.js';
import { liveProfileSessions } from './profiles/live-sessions.js';
import { roleListsOf } from './profiles/role-lists.js';
import { profileSecretEnv } from './profiles/secret-env.js';
import { ExecutorService } from './executors/service.js';
import { ProfileLoginService } from './profiles/login.js';
import { ProfileService, profileSettingsOf } from './profiles/service.js';
import {
  BundleDocsService,
  BundleDocsStore,
  BundlePromptStore,
  bundleDocsFile,
  bundlePromptsFile,
} from './bundles/index.js';
import { defaultPromptSource, PromptEventNotifier } from './prompts.js';
import { PluginInstaller } from './plugins/install.js';
import { PluginRegistry } from './plugins/registry.js';
import { sweepDaemonFileTemporaries } from './temporaries.js';
import { pluginExtraEnv } from './plugins/secrets.js';
import { PluginTargets, scenarioPluginTarget } from './plugins/targets.js';
import { buildDaemonRegistries, defaultRegistryEntries, RegistryHolder } from './registries.js';
import {
  applyRoleSettings,
  checkRolesInConfig,
  installRoleRegistry,
  registerCustomRoles,
  uninstallRoleRegistry,
} from './role-registry.js';
import { BackupService, type BackupOutcome } from './recovery/backup.js';
import { RecoveryGate } from './recovery/gate.js';
import { announceRecovery } from './recovery/notice.js';
import { armFaults, disarmFaults } from './chaos/crash-points.js';
import { faultPlanPath, resolveFaultPlan } from './chaos/faults.js';
import type { DiskGuard } from './disk/index.js';
import { reconcileBeforeResume, type RecoveryReport } from './recovery/reconcile.js';
import { ScenarioCatalog, scenarioCatalogFile } from './scenarios/catalog.js';
import { createUnattended } from './unattended/service.js';
import { createKeepAwakeManager } from './keep-awake/index.js';
import {
  createChatNotificationChannel,
  createNotifier,
  createOsNotificationChannel,
  createPluginNotificationChannel,
} from './notification/index.js';
import { osTriggerNoLogin, windowsUserId } from './scheduler/os-trigger/no-login.js';
import { OsTriggerService } from './scheduler/os-trigger/reconcile.js';
import { runCommandOf } from './scheduler/os-trigger/run-command.js';
import { ScheduleManager } from './scheduler/manage.js';
import { ScheduleTools } from './scheduler/tools.js';
import { ScheduleRepository } from './scheduler/schedule-repository.js';
import { createQuotaGate } from './scheduler/quota-gate.js';
import { SchedulerService } from './scheduler/service.js';
import type { OtLauncher } from './profiles/shims.js';
import { resolveServiceCommand } from './service/self-command.js';
import { drainScmPending } from './service/scm-pending.js';
import { noteMissingSession, type SessionProbe } from './service/session-detect.js';
import { composeWorkflows, installBuiltinPlay } from './workflows/compose.js';
import { simulateWithFakeAgent } from './workflows/simulate-run.js';
import { createPluginToolCaller } from './workflows/plugin-tool-caller.js';
import { AppliedChangeService } from './workspace/applied-change.js';
import { installReadyWorkflows } from './workflows/definitions/ready-workflows.js';
import { createPlayRunPort } from './workflows/steps/play/run-play-port.js';
import { BackupScheduler, type ActivityProbe } from './recovery/schedule.js';
import { TrackingLauncher } from './recovery/tracking-launcher.js';
import {
  ApplyCoordinator,
  type ApplyCoordinatorOptions,
  type DesktopRoute,
} from './updates/apply/coordinator.js';
import { launchApplier } from './updates/apply/launch.js';
import { layoutOf } from './updates/apply/layout.js';
import { exists as pathExists } from './updates/apply/swap.js';
import { UpdateChecker } from './updates/checker.js';
import { desktopRouteFromConfig } from './updates/desktop-route.js';
import { detectInstallKind, updatePlatform, type UpdateInstallKind } from './updates/install.js';
import { embeddedPublicKeyPem } from './updates/key.js';
import { createUpdateSource, type FetchFunction } from './updates/source.js';
import { UpdateStaging } from './updates/staging.js';
import { execRunner } from './service/command-runner.js';
import { createSetupLauncher, type SetupLauncher } from './updates/setup/launcher.js';
import { readInstallScope, type InstallInfo } from './updates/setup/scope.js';
import { parsePublicKey } from './updates/verify.js';
import { packageVersion } from './version.js';
import { ClientRedetector, type ClientRedetectTrigger } from './client-redetect.js';
import { clientSearchEnv } from './windows-path.js';
import type { Env } from './paths.js';

/** How many times the master password is asked before the daemon gives up. */
export const MAX_PASSWORD_ATTEMPTS = 3;

export interface PasswordRequest {
  /** 1-based. */
  readonly attempt: number;
  readonly maxAttempts: number;
}

/**
 * Asks the user for the vault master password. It is injected, so the daemon itself never touches
 * a terminal: the CLI passes a TTY prompt, tests pass a function. Returning `undefined` means "no
 * password available" (no terminal, the user gave up): the vault then stays locked.
 */
export type PasswordPrompt = (request: PasswordRequest) => Promise<Secret | undefined>;

export type { ActivityProbe };

export type { ClientFactory, ClientFactoryParts };

export interface StartDaemonOptions {
  readonly dataDir: string;
  /** Already validated configuration; when absent, `<data>/config.yaml` is read (missing file = defaults). */
  readonly config?: DaemonConfig | undefined;
  /** Instances that replace configured adapters (tests: `InMemoryStore`, `FakeClock`...). */
  readonly overrides?: ComposeOverrides | undefined;
  readonly passwordPrompt?: PasswordPrompt | undefined;
  /** Aborting it stops the daemon with the reason `signal`. */
  readonly signal?: AbortSignal | undefined;
  readonly logger?: Logger | undefined;
  readonly version?: string | undefined;
  readonly activityProbe?: ActivityProbe | undefined;
  /**
   * The clients that run attempts. Without it the daemon builds the ones `clients.*` of the config
   * turns on (`productionClients`); when none is on, it starts with the execution off.
   */
  readonly clients?: ClientFactory | undefined;
  /** Environment and executable search of the default factory (tests: no real `PATH`). */
  readonly clientSearch?: ProductionClientsOptions | undefined;
  /**
   * Tells the reconciliation what it needs to resume an attempt the daemon did not start (profile,
   * Executor, policy). Without it, the attempts that were running are parked as `interrupted`.
   */
  readonly resolveAttempt?: AttemptResolver | undefined;
  /**
   * The entries the registries are built from (roles, tools, rule keys, event types, flows,
   * scenario types). Without it the daemon uses the official ones. Tests hand in an invalid set to
   * check that the daemon refuses to start. [proposta]
   */
  readonly registries?: RegistryEntries | undefined;
  /**
   * The role registry (Phase 11c, P2): the 7 official roles and the ones the tests register. Without
   * it the daemon makes its own. It is installed before the configuration is read and is the one the
   * schemas of the API, of the configuration and of the `agent` step check a role id against.
   */
  readonly roleRegistry?: RoleRegistry | undefined;
  /**
   * What runs when a framework tool without a built-in handler is called (the blackboard, orders
   * and chat steps register theirs). Without it those tools answer `not_implemented`. [proposta]
   */
  readonly mcpHandlers?: ToolHandlers | undefined;
  /**
   * Where the role prompts come from. Without it the daemon uses the source `adapters.prompts`
   * asks for (the repository folder `prompts/`, or `prompts.directory`). Tests hand in a source with a bad
   * prompt to check that the daemon refuses to start. [proposta]
   */
  readonly prompts?: PromptSource | undefined;
  /**
   * The plugins active in each project (Phase 9, P5; the registry of P4 binds here). Their tools
   * join the `otheater` MCP server as `<id>__<tool>`, filtered by role. Without it there is no
   * plugin tool and no process of a plugin. [proposta]
   */
  readonly plugins?: ActivePluginSource | undefined;
  /** Where the notices about plugins go besides the log: the point P8 turns into events. */
  readonly pluginNotices?: PluginNoticeSink | undefined;
  /**
   * What the search for updates (Phase 10, P7) is given instead of the real thing: the public key
   * (PEM; without it, the one embedded in the build), the `fetch`, the kind of install and the
   * platform. Tests hand them in so nothing touches the network or the real key. [proposta]
   */
  readonly updates?: UpdatesOptions | undefined;
  /**
   * The wake-up trigger of the operating system (Phase 9b, P9) and the `ot` it runs (P6 wires it).
   * Without both, the daemon never touches the timers of the system: tests and embedders get no
   * trigger, and only `ot daemon` of the CLI hands in the real ones. [proposta]
   */
  readonly osTrigger?: OsTrigger | undefined;
  readonly otLauncher?: OtLauncher | undefined;
  /**
   * Whether somebody is logged on (Phase 10b, P2; docs/31): asked once at start, and a daemon with
   * no login session writes `daemon.notice` of kind `no_session`. Without it the daemon never
   * asks: tests and embedders get none, and only `ot daemon` of the CLI hands in the real one.
   * [proposta]
   */
  readonly sessionProbe?: SessionProbe | undefined;
}

export interface UpdatesOptions {
  /** The executable that is replaced (Phase 10, P8); default: this process's, for the `own` install. */
  readonly exe?: string | undefined;
  /** Starts the applier; default: the real one (`apply/launch.ts`). Tests give a fake. */
  readonly launch?: ApplyCoordinatorOptions['launch'] | undefined;
  /** How the clock of the waits goes (tests): `idle` poll, journal poll, and the stable time. */
  readonly idlePollMs?: number | undefined;
  readonly reportPollMs?: number | undefined;
  readonly stableMs?: number | undefined;
  readonly releaseBuild?: boolean | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly publicKey?: string | undefined;
  readonly fetch?: FetchFunction | undefined;
  readonly installKind?: UpdateInstallKind | undefined;
  readonly platform?: string | undefined;
  /**
   * For whom the install is (Phase 12, P23b; N413). Default: read from the registry on Windows for the
   * `own` install. `'all'` makes the update run the new setup with the UAC; a test gives it, and
   * `undefined` in the option keeps the default. [proposta]
   */
  readonly installInfo?: InstallInfo | undefined;
  /** The elevated launch of the setup; default: the real one (PowerShell, UAC). Tests give a fake. */
  readonly setupLauncher?: SetupLauncher | undefined;
  /**
   * What an update does with the desktop app when it is open (Phase 13, P8; [proposta]): the mode and
   * the waits. Default (P8b): built from the configuration in force (`app.desktop.update_restart`,
   * `update_quit_timeout`, `update_ask_timeout`, `update_poll`; `desktopRouteFromConfig`), read at the
   * moment of each update. Tests give their own route. The installation takes the app in the update
   * only when `desktop/` is beside the executable.
   */
  readonly desktop?: DesktopRoute | undefined;
}

export type StopReason = 'signal' | 'shutdown' | 'error';

export interface DaemonHandle {
  readonly clock: Clock;
  readonly store: Store;
  /**
   * P2 (Phase 6): the in-process notice of a new event. `eventHub.follow({ afterId, filter, signal })`
   * is the live read the SSE (P4) and the WebSocket (P7) use; `store` above already announces
   * through it.
   */
  readonly eventHub: EventHub;
  /** Phase 11, P5 (N279): the full disk (`status()`, `paused()`); see `DiskGuard`. */
  readonly disk: DiskGuard;
  /**
   * Phase 11, P5 (test only): fills the disk of the store on purpose (see `Composition`); `undefined`
   * unless `faults.inject` armed a rule.
   */
  readonly limitStoreGrowth: ((pages: number | undefined) => Promise<number>) | undefined;
  /**
   * Phase 11, P5 (test only): the technical log of the daemon, so a chaos test can write a line at a
   * moment of its choosing (a signal, not a wait for the daemon to log something by itself).
   */
  readonly logger: Logger;
  /**
   * P3 (Phase 6): the HTTP API of the daemon, listening on `127.0.0.1` since the start. `api.handlers`
   * is where P4 to P7 register the handler of each route of `API_ROUTES` (`api.handlers.register(id,
   * handler, { command })`); `api.url` is the base URL (no token); `api.onTokenRotated(listener)` is
   * the hook the streams and sockets close on when the token changes.
   */
  readonly api: ApiServer;
  /** The id of this daemon (N168): the UUID of `daemon-id` in the data folder, the same across restarts. */
  readonly daemonId: DaemonId;
  readonly vault: SecretVault;
  /** The validated registries the daemon started with (architecture 5.18). */
  readonly registries: Registries;
  /** The role registry (Phase 11c, P2): the official roles and the ones that came in at run time. */
  readonly roleRegistry: RoleRegistry;
  /**
   * The installed plugins and where each is on (Phase 9, P4). `activeFor(project)` is what P5 starts
   * the servers from; `onNotice` is the extension point of P8. The daemon watches `plugins.json`,
   * so `ot plugin` run in another terminal reaches it.
   */
  readonly plugins: PluginRegistry;
  /**
   * The current snapshot of the registries and of the active plugins; it swaps when a plugin is
   * turned on or off (N235 (a)). A session reads `current()` once, when it opens.
   */
  readonly registryHolder: RegistryHolder;
  /** The terminal sessions (P13a of Phase 12): what the socket of the panel and the `terminal_*` tools use. */
  readonly terminalService: TerminalService;
  /** Which adapter of each port is running (what `daemon.started` recorded). */
  readonly adapters: Composition['adapters'];
  /** The code host the plays deliver to (`adapters.code_host`, P13 of Phase 11). */
  readonly codeHost: Composition['codeHost'];
  /** Whether the vault is open now (a vault without a master password is always open). */
  readonly vaultLocked: boolean;
  /**
   * The execution of attempts; `undefined` only when there is no launcher. With no client found it
   * is there with an empty pool, so a client found later enters it (P18, N321).
   */
  readonly execution: Execution | undefined;
  /** Looks for the clients again (P18, N321); `undefined` with no execution. */
  readonly clients: ClientRedetector | undefined;
  /**
   * `http://127.0.0.1:<port>/mcp`: where the framework MCP server listens, with the port it got
   * (`mcp.port: auto` takes a free one at each start). Handed to the sessions of the attempts.
   */
  readonly mcpUrl: string;
  /**
   * The door of the framework MCP server: `grant` opens a session of an attempt (what the execution
   * does). Tests use it to see the tools the server hands a role, the plugin ones included.
   */
  readonly mcp: McpAccess;
  /**
   * `http://127.0.0.1:<port>`: where the OTLP receiver of the clients' telemetry listens (Phase 8,
   * P2), with the port it got. `undefined` when `telemetry.enabled` is `off` or it could not start.
   * The token is not here: only the sessions the daemon starts are given it.
   */
  readonly telemetryUrl: string | undefined;
  /**
   * The daily aggregates and the report over them (Phase 8, P9). `undefined` with no telemetry base.
   * The schedule builds only finished days; a test with a real clock asks `aggregateDay` for today.
   */
  readonly analysis: AnalysisService | undefined;
  /**
   * The Producer's side (what the chat socket and the REST commands reach): open a chat, send messages,
   * read the Director's replies, answer its questions. `undefined` when the execution is off.
   */
  readonly producer: ProducerChannel | undefined;
  /**
   * The library of workflow definitions (Phase 11b, P10b): install, activate, deactivate. `undefined`
   * when the daemon has no code host or no issue tracker (the engine is not composed).
   */
  readonly workflowLibrary: WorkflowLibrary | undefined;
  /** The bindings of workflows to scenarios (Phase 11b, P10b); `undefined` as `workflowLibrary`. */
  readonly workflowBindings: WorkflowBindings | undefined;
  /**
   * The runtime of the workflow engine (Phase 11c, P16b): the runs of the generic workflows. A
   * workflow starts from a trigger; the tests that run one by hand (`start`, `idle`) use this.
   */
  readonly workflowRuntime: WorkflowRuntime | undefined;
  /** The orders (architecture 5.17): what is in force, the drafts and the rules. */
  readonly directives: DirectiveService;
  /** The quota of the profiles (architecture 5.6): signals, readings, state and freshness. */
  readonly quota: QuotaService;
  /**
   * The wakeups of exhausted profiles and the recheck (architecture 5.6; P9). The hooks of what
   * waits for a profile (P19, P15, the scheduler) are plugged in here with `setHook`.
   */
  readonly wakeups: WakeupManager;
  /** The consumption and the cost in money of the turns (architecture 5.6; Phase 5, P10). */
  readonly usage: UsageService;
  /**
   * The check of the consumption against \`ccusage\` (Phase 5, P12, N118): \`undefined\` when
   * \`usage.ccusage.enabled\` is off or its adapter could not be built; \`active\` says whether the
   * version check passed. The daemon works the same either way.
   */
  readonly usageAudit: UsageAudit | undefined;
  /**
   * The spending cap of the API profiles and Executors (architecture 5.6; Phase 5, P11). A spent
   * profile cap is `exhausted(budget)` in `quota`; `budget` answers for the Executors and decides
   * `on_exceeded` and `in_flight`.
   */
  readonly budget: BudgetService;
  /** The direct sessions (the Producer talking to an Actor outside any play): `undefined` when the execution is off. */
  readonly direct: DirectSessionService | undefined;
  /**
   * The accounts (architecture 5.6; Phase 5, P2 and P21): add, list, drain and remove. With the
   * execution on, a drain and a removal count and release the live sessions (the baton of P18).
   */
  readonly profiles: ProfileService;
  status(): DaemonStatus;
  /** One backup now, queued behind any running one. Rejects when the store cannot make copies. */
  backup(trigger?: BackupTrigger): Promise<BackupOutcome>;
  /** Idempotent: every call returns the same promise. */
  stop(reason?: StopReason): Promise<void>;
  /** Resolves once the daemon has stopped, by any cause. */
  readonly stopped: Promise<void>;
}

/**
 * Starts the daemon (architecture 5.1, 5.18, 5.21). Order, and why:
 * 1. data directory and the **instance lock** first: a second daemon must never open the store;
 * 2. configuration; the registries are built and validated (a problem stops the start-up, naming
 *    the entry); then `compose` (the only place that names adapters), which opens the store;
 * 3. the lock info is published (pid, start, version) for the "already running" message;
 * 4. state `recovering`: `PRAGMA quick_check` on the store. The daemon refuses to start on a
 *    damaged store and says how to restore (full reconciliation of runs is not built yet);
 * 5. the vault is unlocked with the injected prompt, if it has a master password;
 * 6. `daemon.started` is appended to the log;
 * 7. the orders catch up with the clock (what started or ended while the daemon was stopped gets
 *    its event with the real boundary time) before any session opens, and their watcher starts;
 * 8. the reconciliation (5.21), while the MCP server and the REST commands hold their calls:
 *    the client processes the dead daemon left are ended (pid and start instant), its sessions
 *    become `interrupted`, what its worktrees held uncommitted becomes a `wip(recovery)` commit,
 *    and the effects with an intent and no end are settled by their verifiers (or the Producer is
 *    asked); then the execution of attempts is built (when clients were given) and reconciles the
 *    attempts the previous daemon left running (each resumed with `session/load`, or parked), the
 *    plays are restored from their snapshots, `daemon.recovered` is written and the calls go on;
 * 9. the backup scheduler starts (only if the store can make copies);
 * 10. state `running`.
 * Any failure after step 1 releases everything taken so far and rejects.
 */
export async function startDaemon(options: StartDaemonOptions): Promise<DaemonHandle> {
  const paths = dataPaths(options.dataDir);
  const version = options.version ?? packageVersion();
  await ensureDataDir(paths.dataDir);
  const lock = await InstanceLock.acquire(paths.lock, paths.lockInfo);

  let composition: Composition | undefined;
  let mcp: FrameworkMcpServer | undefined;
  let directives: DirectiveService | undefined;
  let quota: QuotaService | undefined;
  let browserTools: BrowserTools | undefined;
  let extensionHub: ExtensionHub | undefined;
  // The browser the mirror and the indicate mode use: the router of the extension (which has the
  // daemon's own browser behind it), or that browser alone. The pick of an element inside the
  // Producer's browser reaches the screen service through `picks`, which is bound when it is made.
  let screenBrowser: BrowserSession | undefined;
  const picks: {
    sink: ((scenarioId: string, element: BrowserElementInfo) => void) | undefined;
  } = { sink: undefined };
  let telemetry: TelemetryRuntime | undefined;
  let pluginRegistry: PluginRegistry | undefined;
  let pluginEventLimiter: PluginEventLimiter | undefined;
  let roleRegistry: RoleRegistry | undefined;
  // The API server is started inside `run`; a failure after that point stops it from here.
  const apiRef: { server?: ApiServer } = {};
  // Closed until the reconciliation of the start-up ends: calls to the MCP server and to the
  // commands of the API wait here (5.21: "os comandos que mudam estado esperam").
  const gate = new RecoveryGate();
  try {
    // Phase 11c, P2: the role registry is installed before the configuration is read, so that
    // `roles.<role>` and `short_output_roles` are checked against it.
    roleRegistry = installRoleRegistry(options.roleRegistry);
    // Phase 11c, P11: the configuration is the layers (defaults, edition, bundles, `config.yaml`)
    // assembled; `options.config` (the tests) is used as it is.
    const assembledConfig: AssembledConfig | undefined =
      options.config === undefined
        ? await loadLayeredConfig({ configPath: paths.config, dataDir: paths.dataDir })
        : undefined;
    const config = options.config ?? assembledConfig?.config;
    if (config === undefined) throw new Error('the configuration was not loaded');
    applyRoleSettings(roleRegistry, config);
    // Phase 11, P1: the plan of faults of the chaos tests; empty with `faults.inject: off` and in the release build.
    armFaults(
      await resolveFaultPlan({
        mode: config.faults.inject,
        env: process.env,
        planFile: faultPlanPath(paths.dataDir, config.faults.plan_file),
      }),
    );
    // Registries first, before the store is opened: an invalid entry stops the start-up here.
    const registries = buildDaemonRegistries(options.registries);
    // Phase 9, P8: the event log validates against this one, which follows the snapshot of the
    // registries (bound in `run`), so the `plugin.<id>.<name>` of the active plugins are known to it.
    const liveEvents = new LiveEventRegistry(registries.events);
    // P11: a prompt that cites a tool its role cannot call stops the start-up here too.
    // Phase 11c, P4: the prompts come in layers (official, bundles, user) and a role of the dynamic
    // registry that extends another one is checked here too.
    const dynamicRoles = roleRegistry;
    const bundlePrompts = new BundlePromptStore(bundlePromptsFile(paths.dataDir));
    // Phase 11c, P10: the documents the bundles brought, and the index the tools search.
    const bundleDocs = new BundleDocsStore(bundleDocsFile(paths.dataDir));
    const bundleDocsService = new BundleDocsService(bundleDocs);
    const promptNotifier = new PromptEventNotifier();
    const prompts =
      options.prompts ??
      defaultPromptSource(config, paths.dataDir, {
        roles: () => dynamicRoles.definitions(),
        bundles: bundlePrompts,
        notifier: promptNotifier,
      });
    await assertValidPrompts(prompts, {
      roles: { list: () => dynamicRoles.definitions() },
      tools: registries.tools,
    });
    composition = await compose(config, {
      dataDir: paths.dataDir,
      events: { registry: liveEvents, unknownType: config.events.unknown_type },
      ...(options.overrides === undefined ? {} : { overrides: options.overrides }),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
    // What the layered prompts decided while they were validated is told once the log can take it.
    promptNotifier.attach(composition.situations);
    // P18 (N321): the `PATH` the clients are searched in and started with (on Windows, completed
    // from the registry with `clients.detection.path: merge`).
    const clientEnv = await readClientEnv(config, options, composition);
    const orchestrationHandlers = new OrchestrationHandlers();
    const scenarioHandlers = new ScenarioHandlers();
    // Phase 11b, P14: the Director's supervision of the Actors. It is bound to the Director sessions
    // by `startOrchestration`; its tools and the notices in the tool replies are wired below.
    const supervision = new SupervisionService({
      store: composition.store,
      settings: () => config.supervision,
      demandTimeoutMs: () => config.limits.demand_timeout,
      situations: composition.situations,
      clock: composition.clock,
      logger: composition.logger,
    });
    // Phase 11b, P15: the questions of the Actors to the Director (N308, option 2). It is bound with
    // the same runtime as the supervision, and relays through the channel of the supervision.
    const askDirector = new AskDirectorService({
      store: composition.store,
      settings: () => config.collab.ask_director,
      supervision: () => config.supervision,
      channel: supervision.channel,
      clock: composition.clock,
      logger: composition.logger,
    });
    // Phase 12, P12b: the files of the worktree of a demand (the Arquivos panel and `show_file`).
    // `app.files` is read at each call, so an edit of the keys applies without a restart.
    const worktreeFiles = new WorktreeFiles({
      store: composition.store,
      situations: composition.situations,
      settings: () => ({
        edit: config.app.files.edit,
        maxSize: config.app.files.max_size,
        hidden: config.app.files.hidden,
      }),
    });
    // Phase 12, P14: the dictation of the composer. `app.dictation` is read at each call, so an
    // edit of the keys (the paths of whisper.cpp and of the model too) applies without a restart.
    const dictation = new DictationService({
      local: new WhisperCppDictation({
        settings: () => ({
          binary: config.app.dictation.local.binary,
          model: config.app.dictation.local.model,
          threads: config.app.dictation.local.threads,
          timeoutMs: config.app.dictation.local.timeout,
        }),
      }),
      browser: new BrowserDictation(),
      settings: () => ({
        engine: config.app.dictation.engine,
        fallback: config.app.dictation.fallback,
        language: config.app.dictation.language,
        maxDurationMs: config.app.dictation.max_duration,
        partialIntervalMs: config.app.dictation.local.partial_interval,
      }),
      clock: composition.clock,
      situations: composition.situations,
      logger: composition.logger,
    });
    // Phase 12, P13a: the terminals (the Producer's panel and the `terminal_*` tools of the Actors).
    // Their processes are written down like the clients' (5.21) and run in the sandbox of layer 3;
    // `app.terminal` and `terminal.session` are read at each call.
    const terminalLauncher =
      composition.launcher === undefined
        ? undefined
        : new TrackingLauncher(
            composition.launcher,
            composition.store,
            composition.clock,
            composition.logger,
            composition.situations,
          );
    const terminalService = new TerminalService({
      store: composition.store,
      clock: composition.clock,
      adapter:
        terminalLauncher === undefined
          ? undefined
          : new PipeTerminalSession({
              launcher: terminalLauncher,
              clock: composition.clock,
              keepExited: config.terminal.session.keep_exited,
            }),
      confine: composition.sandbox?.confineCommand,
      env: () =>
        buildClientEnv(
          { env_inherit: config.tools.env_inherit, env_allow: config.tools.env_allow, env: {} },
          clientEnv,
        ),
      settings: () => ({ mode: config.app.terminal, session: config.terminal.session }),
      situations: composition.situations,
      logger: composition.logger,
    });
    // The framework MCP server (5.3) lives and dies with the daemon: a port that cannot be taken
    // (`mcp.port` fixed and busy) stops the start-up like any other adapter that is not there.
    // The orders (5.17): the tools of the Director come from here, unless the caller already
    // handed in its own handlers for them.
    directives = new DirectiveService({
      store: composition.store,
      clock: composition.clock,
      ruleKeys: registries.ruleKeys,
      settings: {
        timezone: config.directives.timezone,
        expiringNoticeMs: config.directives.expiring_notice,
      },
      logger: composition.logger,
    });
    quota = new QuotaService({
      store: composition.store,
      clock: composition.clock,
      settings: quotaSettingsOf(config),
      logger: composition.logger,
      situations: composition.situations,
    });
    const usage = new UsageService({
      store: composition.store,
      clock: composition.clock,
      settings: usageSettingsOf(config),
      logger: composition.logger,
      situations: composition.situations,
    });
    const handlers = options.mcpHandlers ?? new ToolHandlers();
    if (!handlers.has('propose_directive')) {
      registerDirectiveTools(handlers, directives, composition.store);
    }
    // Phase 9b, P8: `promote` and `run_task`. The service is bound once the engine and the
    // scenarios exist (`run`); until then a call answers `unavailable`.
    const taskTools = new TaskTools(composition.store);
    if (!handlers.has('promote') && !handlers.has('run_task')) taskTools.register(handlers);
    // Phase 9b, P11: `schedule`, `list_schedules` and `pause_schedule`. The manager is bound once
    // the scheduler exists (`run`); `schedule` asks the Producer through the chat prompt queue.
    const scheduleTools = new ScheduleTools(
      composition.store,
      () => (scenarioId, question) => orchestrationHandlers.openApproval(scenarioId, question),
    );
    if (!handlers.has('schedule') && !handlers.has('list_schedules')) {
      scheduleTools.register(handlers);
    }
    const workDeps: ToolsDeps = {
      store: composition.store,
      config: config.tools,
      shell: config.shell,
      // The commands are processes too: they are written down like the clients' (5.21).
      launcher:
        composition.launcher === undefined
          ? undefined
          : new TrackingLauncher(
              composition.launcher,
              composition.store,
              composition.clock,
              composition.logger,
              composition.situations,
            ),
      vcs: composition.vcs,
      codeHost: composition.codeHost,
      confine: composition.sandbox?.confineCommand,
      clock: composition.clock,
      env: clientEnv,
      host: nodePathHost(),
      logger: composition.logger,
    };
    // P6 (5.19): the browser tools. A write asks the Producer through the chat prompt queue;
    // `isSecret` is the one list of `security.secret_paths` (P4), the same the Sandbox uses.
    // Phase 12, P17: with `browser.extension.mode: on` the tools are served even where the daemon has
    // no browser of its own (the extension is the Producer's browser); the router sends a call to the
    // extension or to the other adapter by the profile of the call.
    screenBrowser = composition.browser;
    if (composition.browser !== undefined || config.browser.extension.mode === 'on') {
      extensionHub = new ExtensionHub({
        settings: () => config.browser.extension,
        situations: composition.situations,
        logger: composition.logger,
      });
      const extensionBrowser = makeExtensionBrowser({
        hub: extensionHub,
        config: () => config.browser,
        logger: composition.logger,
        other: composition.browser,
        describeElement: describeElementInPage,
        onPick: (scenarioId, element) => picks.sink?.(scenarioId, element),
      });
      screenBrowser = extensionBrowser.session;
      browserTools = registerBrowserTools(handlers, {
        ...workDeps,
        browser: config.browser,
        session: extensionBrowser.session,
        profile: makeProfileResolver({
          hub: extensionHub,
          situations: composition.situations,
          clock: composition.clock,
        }),
        dataDir: paths.dataDir,
        isSecret: secretPathCheck(config, homedir(), paths.dataDir),
        askApproval: (scenarioId, input) => orchestrationHandlers.openApproval(scenarioId, input),
      });
      extensionHub.bindControl(browserTools.control);
      browserTools.startIdleLoop();
    }
    // Phase 8, P2: the OTLP receiver is up before any client starts, so each session is given its
    // address and token. A receiver that cannot listen is a notice, not a failed start.
    telemetry = await startTelemetry({
      config,
      store: composition.telemetry,
      vault: composition.vault,
      logger: composition.logger,
      situations: composition.situations,
      scenarioOf: async (playId) => (await composition?.store.plays.get(playId))?.scenarioId,
      clock: composition.clock,
      // Phase 9, P1 (N230 (2)): the client is told the trace its spans will be in, and the receiver
      // puts them under the daemon's tree. With `telemetry.receiver.reparent: off` neither happens.
      ...(config.telemetry.receiver.reparent === 'session'
        ? { resourceExtras: traceResourceExtras }
        : {}),
    });
    // Phase 9, P4: the plugins installed with `ot plugin` are read before the MCP server starts, so
    // the tools of the active ones are in it from the first request. The registry is the source of
    // the aggregator of P5 unless a test hands in another one.
    const installedPlugins = await PluginRegistry.open({
      dataDir: paths.dataDir,
      clock: composition.clock,
      logger: composition.logger,
      frameworkToolNames: registries.tools.list().map((tool) => tool.name),
    });
    pluginRegistry = installedPlugins;
    const pluginSource: ActivePluginSource = options.plugins ?? installedPlugins;
    // Phase 9, P8: what the pool, the aggregator and the registry tell about the plugins is also an
    // event (the rule "situations become events"); the sink of the options still gets the notice.
    const pluginSituations = composition.situations;
    const pluginScenarios = composition.store.scenarios;
    const pluginNotices: PluginNoticeSink = (notice) => {
      recordPluginNotice(pluginSituations, notice);
      options.pluginNotices?.(notice);
    };
    installedPlugins.onNotice((notice) => {
      recordRegistryNotice(pluginSituations, notice);
    });
    const pluginLogger = composition.logger;
    const eventLimiter = new PluginEventLimiter(composition.clock, (summary) => {
      recordEventsDropped(pluginSituations, pluginLogger, summary);
    });
    pluginEventLimiter = eventLimiter;
    // Phase 11c, P13 (N336): what a plugin server asks in the middle of a call (`elicitation/create`)
    // goes to the Producer's approval queue, not to the client. Both ends are read when a question
    // comes in: the queue is bound by the handlers above, the situations by the composition.
    const pluginElicitations = new PluginElicitations({
      ask: () => (scenarioId, input) => orchestrationHandlers.openApproval(scenarioId, input),
      situations: () => pluginSituations,
    });
    const pluginAggregator = new PluginAggregator({
      source: pluginSource,
      pool: new PluginProcessPool({
        clock: composition.clock,
        logger: composition.logger,
        // `mcp.elicitation`, read when a connection to a server is made.
        elicitation: (plugin, project) =>
          config.mcp.elicitation === 'producer'
            ? pluginElicitations.handlerFor(plugin, project)
            : undefined,
        // A getter, so the pool reads the section as it is when it needs it (`plugins` is a section of
        // the restart, as the others outside the hot ones).
        runtime: () => pluginRuntimeFromConfig(config.plugins),
        homeRoot: join(paths.dataDir, 'plugin-homes'),
        // Phase 9, P7 (N239): the secrets the manifest declares, read from the vault when a server
        // is about to start and handed to that process alone.
        extraEnv: pluginExtraEnv({
          vault: composition.vault,
          logger: composition.logger,
          onNotice: pluginNotices,
          // Phase 11c, P7: the default target also reads the general key of the plugin.
          defaultTarget: () => pluginRuntimeFromConfig(config.plugins).defaultTarget,
          // N243 (item 60): the redaction of the telemetry knows the values before the server runs.
          refreshRedaction: async () => telemetry?.refreshVaultValues(),
        }),
        // The folder of the project (`plugins.project_dir`), read when a server is about to start:
        // the `folder` of the scenario, which for a project is the absolute path of its repository.
        projectDir: async (project) => (await pluginScenarios.get(project))?.folder,
        onNotice: pluginNotices,
        onEvent: createPluginEventHandler({
          source: pluginSource,
          runtime: () => pluginRuntimeFromConfig(config.plugins),
          situations: pluginSituations,
          logger: composition.logger,
          // N243 item 67: `plugins.event_rate`; what it drops is counted for `/metrics` and said once
          // per window.
          limiter: eventLimiter,
        }),
      }),
      logger: composition.logger,
      reservedNames: () => registries.tools.list().map((tool) => tool.name),
      onNotice: pluginNotices,
      // Phase 11c, P7 (D11): the target of each plugin that declares `targets`, chosen by the scenario.
      targets: new PluginTargets({
        vault: composition.vault,
        scenarios: pluginScenarios,
        runtime: () => pluginRuntimeFromConfig(config.plugins),
        logger: composition.logger,
        onNotice: pluginNotices,
        ask: (scenarioId, input) => orchestrationHandlers.openApproval(scenarioId, input),
      }),
    });
    mcp = await FrameworkMcpServer.start({
      registries,
      port: config.mcp.port,
      plugins: pluginAggregator,
      // Phase 9, P6: the permissions of the plugin tools. A getter, as `plugins` is read when needed.
      pluginPermissions: () => pluginPermissionsFromConfig(config.plugins.permissions),
      askApproval: (scenarioId, input) => orchestrationHandlers.openApproval(scenarioId, input),
      onPluginNotice: pluginNotices,
      projectOf: async (input) => {
        const playId = input.correlation.playId;
        if (playId === undefined) return undefined;
        // The registry reads the files again before a session takes its snapshot of the plugins
        // (a local folder whose `plugin.yaml` was edited is not seen by the watch of `plugins.json`).
        // It never throws; a source a test handed in is not the registry's to refresh.
        if (options.plugins === undefined) await installedPlugins.refresh();
        return (await composition?.store.plays.get(playId))?.scenarioId;
      },
      // N188: a getter, so `PUT /v1/config` changes it without a restart.
      get submitRetries() {
        return config.limits.submit_retries;
      },
      // Phase 11c, P13 (N336): `mcp.long_calls` and the time of the tasks, read at each call.
      longCalls: () => config.mcp.long_calls,
      taskSettings: {
        ttl: () => config.mcp.task.ttl,
        pollInterval: () => config.mcp.task.poll_interval,
      },
      elicitations: pluginElicitations,
      // #563: `mcp.progress`, read at each call.
      progress: () => ({
        mode: config.mcp.progress.mode,
        intervalMs: config.mcp.progress.interval,
      }),
      // The read tools (P7) are built in; a handler the caller already registered wins.
      // So are the tools of the Director that move a play (P8); their runtime is bound later.
      handlers: scenarioHandlers.register(
        orchestrationHandlers.register(
          supervision.register(
            registerWorkTools(
              askDirector.register(
                registerTerminalTools(
                  registerShowFileTool(
                    registerNoteTools(
                      registerBundleDocsTools(registerReadTools(handlers, composition.store), {
                        service: bundleDocsService,
                        store: composition.store,
                        settings: () => config.bundles.docs,
                      }),
                      {
                        store: composition.store,
                        settings: () => config.collab.notes,
                      },
                    ),
                    {
                      store: composition.store,
                      files: worktreeFiles,
                      mode: () => config.actors.show_file,
                      ask: (scenarioId, question) =>
                        orchestrationHandlers.openApproval(scenarioId, question),
                    },
                  ),
                  {
                    store: composition.store,
                    terminals: terminalService,
                    mode: () => config.actors.terminal_tools,
                    settings: () => ({
                      mode: config.app.terminal,
                      session: config.terminal.session,
                    }),
                    ask: (scenarioId, question) =>
                      orchestrationHandlers.openApproval(scenarioId, question),
                  },
                ),
              ),
              workDeps,
            ),
          ),
        ),
      ),
      // Phase 11b, P14: the messages of the Director wait for the next tool reply of the Actor.
      notices: (context) => supervision.noticesFor(context),
      // Phase 11b, P13: `collab.notes.mode: off` leaves the notes board out of every listing.
      // P14: the same for the tools of the supervision the mode or the switches turn off.
      // Phase 11c, P3: what a call above the ceiling of a role does.
      roleEscalation: () => config.roles.bundle?.escalation ?? 'ask_producer',
      // Phase 11c, P17c: whose ceiling also holds back the tools of a plugin.
      rolePluginCeiling: () => config.roles.plugin_ceiling ?? DEFAULT_ROLE_PLUGIN_CEILING_MODE,
      hiddenTools: () =>
        new Set<string>([
          ...(config.collab.notes.mode === 'off' ? NOTE_TOOL_NAMES : []),
          ...hiddenSupervisionTools(config.supervision),
          ...hiddenAskDirectorTools(config.collab.ask_director),
          ...hiddenBundleDocsTools(config.bundles.docs),
          ...hiddenShowFileTools(config.actors.show_file),
          ...hiddenTerminalTools(config.actors.terminal_tools),
        ]),
      logger: composition.logger,
      version,
      gate,
      // macOS with `sandbox.mcp_bridge: unix` (N161): the confined client reaches the server here.
      ...(composition.sandbox?.mcpSocket === undefined
        ? {}
        : { socketPath: composition.sandbox.mcpSocket }),
    });
    return await run({
      options,
      config,
      assembledConfig,
      composition,
      clientEnv,
      registries,
      roleRegistry,
      mcp,
      telemetry,
      browserTools,
      extensionHub,
      screenBrowser,
      picks,
      pluginRegistry: installedPlugins,
      pluginEventLimiter: eventLimiter,
      pluginAggregator,
      pluginNotices,
      liveEvents,
      directives,
      quota,
      usage,
      lock,
      version,
      prompts,
      bundlePrompts,
      bundleDocs,
      orchestrationHandlers,
      scenarioHandlers,
      supervision,
      askDirector,
      worktreeFiles,
      dictation,
      terminalService,
      taskTools,
      scheduleTools,
      gate,
      apiRef,
    });
  } catch (error) {
    if (roleRegistry !== undefined) uninstallRoleRegistry(roleRegistry);
    disarmFaults();
    gate.open();
    await apiRef.server?.stop().catch(() => undefined);
    await directives?.stop().catch(() => undefined);
    await quota?.stop().catch(() => undefined);
    await mcp?.stop().catch(() => undefined);
    pluginRegistry?.close();
    pluginEventLimiter?.close();
    await telemetry?.stopExporter().catch(() => undefined);
    await telemetry?.stop().catch(() => undefined);
    await browserTools?.close().catch(() => undefined);
    await composition?.close().catch(() => undefined);
    await lock.release().catch(() => undefined);
    throw error;
  }
}

interface RunInput {
  readonly options: StartDaemonOptions;
  readonly config: DaemonConfig;
  /** The layers the configuration was assembled from (P11 of Phase 11c); absent when `options.config` was given. */
  readonly assembledConfig: AssembledConfig | undefined;
  readonly composition: Composition;
  /** The environment the clients are searched in and started with (P18, N321). */
  readonly clientEnv: Env;
  readonly registries: Registries;
  readonly roleRegistry: RoleRegistry;
  readonly mcp: FrameworkMcpServer;
  readonly telemetry: TelemetryRuntime | undefined;
  readonly browserTools: BrowserTools | undefined;
  /** The link to the browser extension of the Producer (P17 of Phase 12); `undefined` with no browser tools. */
  readonly extensionHub: ExtensionHub | undefined;
  /** The browser of the mirror and of the indicate mode (P16, P17b): the router, or the daemon's own. */
  readonly screenBrowser: BrowserSession | undefined;
  /** Where the elements the Producer picks inside the browser go (bound with the screen service). */
  readonly picks: {
    sink: ((scenarioId: string, element: BrowserElementInfo) => void) | undefined;
  };
  /** The installed plugins, opened before the MCP server (its aggregator reads them). */
  readonly pluginRegistry: PluginRegistry;
  /** `plugins.event_rate`: counts what the plugins send; its drops are a metric. */
  readonly pluginEventLimiter: PluginEventLimiter;
  /** The aggregator of the plugins: the panel (P10) calls the tools of a plugin through it. */
  readonly pluginAggregator: PluginAggregator;
  /** Where the notices about plugins go: the log, an event, and the sink of the options. */
  readonly pluginNotices: PluginNoticeSink;
  /** The registry of events the log validates against; `run` binds it to the registry snapshot. */
  readonly liveEvents: LiveEventRegistry;
  readonly directives: DirectiveService;
  readonly quota: QuotaService;
  readonly usage: UsageService;
  readonly lock: InstanceLock;
  readonly version: string;
  readonly prompts: PromptSource;
  /** The prompts the bundles brought (the `prompts` section of a bundle writes to it). */
  readonly bundlePrompts: BundlePromptStore;
  /** The documents the bundles brought (the `docs` section of a bundle writes to it). */
  readonly bundleDocs: BundleDocsStore;
  readonly orchestrationHandlers: OrchestrationHandlers;
  readonly scenarioHandlers: ScenarioHandlers;
  readonly supervision: SupervisionService;
  readonly askDirector: AskDirectorService;
  /** The files of the worktree of a demand (P12b of Phase 12). */
  readonly worktreeFiles: WorktreeFiles;
  /** The dictation of the composer (P14 of Phase 12): the engine, the audio in memory, the events. */
  readonly dictation: DictationService;
  /** The terminal sessions (P13a of Phase 12): the socket of the panel and the `terminal_*` tools. */
  readonly terminalService: TerminalService;
  /** The handlers of `promote` and `run_task` (P8 of Phase 9b); `run` binds the service to them. */
  readonly taskTools: TaskTools;
  /** The handlers of `schedule`, `list_schedules` and `pause_schedule` (P11 of Phase 9b); `run` binds the manager. */
  readonly scheduleTools: ScheduleTools;
  readonly gate: RecoveryGate;
  /** Where `run` leaves the API server it started, so a failure of the start-up can stop it. */
  readonly apiRef: { server?: ApiServer };
}

async function run(input: RunInput): Promise<DaemonHandle> {
  const {
    options,
    config,
    assembledConfig,
    composition,
    registries,
    roleRegistry,
    mcp,
    telemetry,
    browserTools,
    extensionHub,
    screenBrowser,
    pluginRegistry: plugins,
    pluginEventLimiter,
    pluginAggregator,
    pluginNotices,
    liveEvents,
    directives,
    quota,
    usage,
    lock,
    version,
    prompts,
    bundlePrompts,
    bundleDocs,
    gate,
    apiRef,
  } = input;
  const { clock, store, vault, logger } = composition;
  const paths = dataPaths(options.dataDir, options.overrides?.profileDir);
  // Phase 9, P10: what the `/v1/plugins` routes do. The texts of the panel come in the language
  // asked (the catalogs of the daemon have `en` and `pt-BR`; any other language gets `en`).
  const pluginTranslators = {
    en: await createTranslator('en'),
    'pt-BR': await createTranslator('pt-BR'),
  };
  const pluginPanel = new PluginPanelService({
    registry: plugins,
    aggregator: pluginAggregator,
    permissions: () => pluginPermissionsFromConfig(config.plugins.permissions),
    runtime: () => pluginRuntimeFromConfig(config.plugins),
    askApproval: (scenarioId, question) =>
      input.orchestrationHandlers.openApproval(scenarioId, question),
    situations: composition.situations,
    onNotice: pluginNotices,
    logger,
    translator: (language) =>
      language.toLowerCase().split('-')[0] === 'pt'
        ? pluginTranslators['pt-BR']
        : pluginTranslators.en,
    language: () => resolveLocale(config.ui.locale, detectSystemLocale(process.env)),
  });
  const startedAt = clock.now();
  let state: DaemonState = 'starting';

  const status = (): DaemonStatus =>
    DaemonStatusSchema.parse({
      pid: process.pid,
      startedAt,
      version,
      dataDir: paths.dataDir,
      state,
    });

  await lock.publish({ pid: process.pid, startedAt, version });

  state = 'recovering';
  if (hasStoreMaintenance(store)) {
    const problems = await store.quickCheck();
    if (problems.length > 0) {
      logger.error({ problems: problems.slice(0, 5) }, 'store failed quick_check');
      throw new AdapterUnavailable(
        `The store failed its integrity check (${problems.slice(0, 3).join('; ')}). ` +
          `Restore a backup with "ot restore <backup folder>"; backups are in ${dataPaths(paths.dataDir).backups}.`,
      );
    }
  }

  if (isLockableSecretVault(vault)) {
    await unlockVault(
      vault,
      options.passwordPrompt,
      logger,
      composition.situations,
      config.vault.unlock === 'service_credential'
        ? {
            source: composeCredentialSource(options.overrides, {
              config,
              dataDir: paths.dataDir,
            }),
          }
        : undefined,
    );
  }

  await store.events.append(
    buildDaemonEvent('daemon.started', {
      pid: process.pid,
      version,
      dataDir: paths.dataDir,
      adapters: {
        store: adapterRef(composition, 'Store', config.adapters.store),
        vault: adapterRef(composition, 'SecretVault', config.adapters.vault),
        clock: adapterRef(composition, 'Clock', config.adapters.clock),
      },
    }),
  );
  // Phase 10b, P2: a daemon started with nobody logged on (at boot) says so once; the notice joins
  // the queue and is written with the others, after `daemon.started`.
  await noteMissingSession(options.sessionProbe, logger, composition.situations);
  // Phase 12, P23c: what the real Windows service host and `ot service` noted while no daemon ran
  // (the daemon ended on its own, the stop had to kill it, a password change) becomes events and
  // notices now. Nothing is there outside Windows, and the call never throws.
  await drainScmPending(paths.dataDir, logger, composition.situations);
  // P24 (N146): what compose and the vault noticed before this point is written now, after
  // `daemon.started`, and what comes later is written as it happens.
  composition.situations.open();
  // Phase 11, P5 (N279): the check of the free space starts here; `stop` and the resume of the
  // plays a full disk hit are bound below, once the handle and the runner exist.
  composition.disk.start();
  // P4 (N214): the spans of the daemon are projected from the log from here on.
  composition.daemonSpans?.start();

  // P3 (Phase 6): the API listens from here, before the reconciliation. A read (`GET /v1/status`)
  // answers at once with the state `recovering`; a command waits on the gate (5.21).
  // Phase 11 (N306): the temporaries a killed daemon left beside these three files go before they are written.
  await sweepApiTemporaries([paths.daemonId, paths.apiToken, paths.apiDiscovery], {
    logger,
    situations: composition.situations,
  });
  // N306 (continuation): the same for `config.yaml` and `plugins.json`; a failure goes to the sink of `compose`.
  await sweepDaemonFileTemporaries({ configPath: paths.config, dataDir: paths.dataDir });
  const daemonId = await loadOrCreateDaemonId(paths.daemonId, logger);
  // Phase 12, P4 (D4/N388): the web interface on the port of the API; `web.serve: off` leaves the API as it was.
  // P21c (A5): one window of failed redeems for the three pairings (device, web and extension).
  const pairThrottle = makePairThrottle(config, {
    now: () => clock.now(),
    logger,
    situations: composition.situations,
  });
  const web = await startWebGateway(config, logger, composition.situations, () => clock.now(), {
    pairThrottle,
  });
  // Phase 12, P18a: `api.remote: vpn` or `proxy`; `off` (the default) leaves the API on the loopback as it was.
  const remote = await startRemoteGateway(
    config,
    {
      paths,
      daemonId,
      logger,
      situations: composition.situations,
      now: () => clock.now(),
    },
    { pairThrottle },
  );
  // Phase 12, P17: the routes of the browser extension; `browser.extension.mode: off` leaves them out.
  const extensionGateway =
    extensionHub === undefined
      ? undefined
      : await startExtensionGateway(
          config,
          {
            hub: extensionHub,
            paths,
            daemonId,
            logger,
            situations: composition.situations,
            now: () => clock.now(),
          },
          { pairThrottle },
        );
  const api = await ApiServer.start({
    port: config.api.port,
    token: await loadOrCreateApiToken(paths.apiToken, config.api.token, logger),
    tokenMode: config.api.token,
    tokenFile: paths.apiToken,
    discoveryFile: paths.apiDiscovery,
    daemonId,
    corsOrigins: config.api.cors.origins,
    maxBodyBytes: config.api.max_body_bytes,
    maxJsonDepth: config.api.max_json_depth,
    rejectionWindowMs: config.api.rejection_events.every,
    now: () => clock.now(),
    logger,
    situations: composition.situations,
    gate,
    ...(web === undefined ? {} : { web }),
    ...(remote === undefined ? {} : { remote }),
    ...(extensionGateway === undefined ? {} : { extension: extensionGateway }),
    websocket: {
      maxPayloadBytes: config.api.chat.max_message_bytes,
      maxPendingPongs: config.api.chat.max_pending_pongs,
      closeGraceMs: config.api.chat.close_grace,
    },
  });
  apiRef.server = api;
  api.handlers.register('getStatus', () => ({
    ...status(),
    daemonId,
    apiVersion: API_VERSION,
    // N334: the layers of guarantee the daemon runs with. N405: `security.unenforced` is hot, so
    // this is the value of now (the adapters read it the same way), not the one of the start.
    security: {
      layer3: composition.sandbox !== undefined,
      unenforced: config.security.unenforced,
    },
  }));
  // P8 (Phase 10): what the applier asks of a daemon that has just replaced another. A 200 says the
  // recovery finished without an error (the state is `running`) and the API answers; it is not held
  // by the gate (a read), so a daemon still recovering answers 503 `recovering` at once.
  api.handlers.register('getHealth', () => {
    if (state !== 'running') {
      throw new ApiFailure(
        state === 'stopping' ? 'unavailable' : 'recovering',
        `The daemon is ${state}`,
      );
    }
    return { status: 'ok' as const, version, pid: process.pid };
  });
  // Phase 12, P19 (N381): the autodiscovery on the tailnet. `discovery.mode: off` (the default) starts
  // nothing and `GET /v1/discovery` says `off`. The first scan does not hold the start of the daemon.
  const discoveryService = startDiscovery(config, {
    daemonId,
    logger,
    situations: composition.situations,
    now: () => clock.now(),
  });
  registerDiscoveryRoutes(api.handlers, { daemonId, version, service: discoveryService, remote });
  // N323: the stop through the API, for a daemon the service manager does not reach. The answer
  // goes out first; the stop starts on the next turn of the event loop. Not held by the recovery
  // gate: a daemon still reconciling must be stoppable too.
  api.handlers.register(
    'stopDaemon',
    () => {
      logger.info('stop requested through the API');
      setImmediate(() => {
        void handle.stop('shutdown');
      });
      return { stopping: true as const };
    },
    { command: false },
  );
  // P4 (Phase 6): the event stream. It reads the log through the hub and heartbeats on the clock.
  registerEventRoutes({
    handlers: api.handlers,
    onTokenRotated: (listener) => api.onTokenRotated(listener),
    daemonId,
    hub: composition.eventHub,
    lastId: () => store.events.lastId(),
    clock,
    config: config.api.sse,
    logger,
    situations: composition.situations,
  });

  await directives.start();

  // Phase 9b, P7: what to do with a question nobody answers, for `ask_producer` and the `approval`
  // step. The keys are read at each question, so a reload of the configuration reaches it.
  const unattended = createUnattended({
    store,
    clock,
    logger,
    settings: () => ({
      chat: config.chat.unanswered,
      schedule: config.schedule.unattended_decision,
    }),
    rule: async (scenarioId) =>
      directives.rule<{ mode: string; wait_for?: string } | undefined>(
        'chat.unanswered',
        undefined,
        scenarioId,
      ),
  });

  // Phase 11b, P10a: the workflow engine (library, bindings, runtime and triggers). Nothing runs
  // until the recovery ends: the runtime resumes its runs and the triggers start further down.
  // Late-bound: the reloader that assembles the layers again exists further down (P11 of Phase 11c).
  const presetsRemount: { run?: () => Promise<void> } = {};
  // Phase 11c, P8: the registry of the scenario templates and the project profiles of the bundles.
  const scenarioCatalog = new ScenarioCatalog(scenarioCatalogFile(options.dataDir));
  // Phase 9b, P8: the files of the tasks (definitions and runs); the engine finds them by the id of
  // the task, and the `code` step hands the script the folder of its run.
  const taskFiles = new TaskStore({ scenariosDir: paths.scenarios });
  // Phase 10b, P6c: the Notifier is built before the workflow engine, and the same object goes to the
  // runtime (the warning of a limit, `limits.exceeded`) and to the scheduler (below). Built after the
  // engine, as it was, the runtime had none and the warning of a limit reached no channel.
  const notifier = createNotifier({
    settings: () => ({
      channels: config.notification.channels,
      os: config.notification.os,
      timeoutMs: config.notification.timeout,
    }),
    channels: [
      createChatNotificationChannel({ events: store.events, logger }),
      createOsNotificationChannel({
        mode: () => config.notification.os,
        timeoutMs: config.notification.timeout,
      }),
      createPluginNotificationChannel({
        source: options.plugins ?? plugins,
        aggregator: pluginAggregator,
      }),
    ],
    events: store.events,
    logger,
    clock,
  });
  const workflows =
    composition.codeHost === undefined || composition.issueTracker === undefined
      ? undefined
      : composeWorkflows({
          scenarioCatalog,
          tasks: {
            workflow: async (taskId, version) => {
              const saved = await taskFiles.readVersion(taskId, version).catch(() => undefined);
              return typeof saved === 'object' && saved !== null && 'workflow' in saved
                ? saved.workflow
                : undefined;
            },
            folder: (taskId) => taskFiles.folderOf(taskId),
            runFolder: (scenarioId, runId) => taskRunFolderOf(taskFiles, scenarioId, runId),
          },
          config: () => config.workflows,
          store,
          clock,
          logger,
          dataDir: options.dataDir,
          aggregator: pluginAggregator,
          plugins: options.plugins ?? plugins,
          notifier,
          ask: (scenarioId, question) =>
            input.orchestrationHandlers.openApproval(scenarioId, question),
          unattended,
          codeHost: composition.codeHost,
          issueTracker: composition.issueTracker,
          pullRequests: composition.triggerPorts.pullRequests,
          collaborators: composition.triggerPorts.collaborators,
          // Phase 11c, P15: `bundle_author` of the configuration, read live by the steps.
          bundleAuthor: () => ({
            delivery: config.bundle_author.delivery,
            generatePluginCode: config.bundle_author.generate_plugin_code,
            outputDir: config.bundle_author.output_dir,
          }),
          bundleEnv: {
            env: process.env,
            cwd: process.cwd(),
            settings: () => config.bundles,
            onPresetsChange: () => presetsRemount.run?.(),
            prompts: {
              store: bundlePrompts,
              allowOfficial: () => config.prompts.bundle.official_roles === 'allow',
            },
            docs: { store: bundleDocs },
            // Phase 11c, P6: the plugins a bundle brings go in through the installer of Phase 9,
            // into the registry the daemon watches (`bundles.plugins.enable` says where they are on).
            plugins: {
              registry: plugins,
              installer: new PluginInstaller({
                registry: plugins,
                dataDir: paths.dataDir,
                sources: config.plugins.install.sources,
                timeoutMs: config.plugins.install.timeout,
                npm: config.plugins.install.npm,
                env: process.env,
                cwd: process.cwd(),
                logger,
                frameworkToolNames: registries.tools.list().map((tool) => tool.name),
              }),
              projects: async () => (await store.scenarios.list()).map((scenario) => scenario.id),
            },
          },
          roleRegistry,
          situations: composition.situations,
          // Phase 9b, P2: the `code` step runs its script as the local tools run a command: the same
          // launcher (written down like the clients'), sandbox and environment.
          code: {
            launcher:
              composition.launcher === undefined
                ? undefined
                : new TrackingLauncher(
                    composition.launcher,
                    store,
                    clock,
                    logger,
                    composition.situations,
                  ),
            confine: composition.sandbox?.confineCommand,
            env: () =>
              buildClientEnv(
                {
                  env_inherit: config.tools.env_inherit,
                  env_allow: config.tools.env_allow,
                  env: {},
                },
                input.clientEnv,
              ),
          },
        });
  // Phase 11c, P3: the roles of the user (`roles.custom`) and the ones of the enabled bundles are
  // registered now, and a `roles.<bundle>/<role>` that no role answers to is told
  // (`roles.unknown_in_config`).
  const roleDeps = { registry: roleRegistry, situations: composition.situations, logger };
  registerCustomRoles(roleDeps, config.roles);
  await workflows?.restoreBundleRoles();
  checkRolesInConfig(roleDeps, config.roles);
  // Phase 11c, P12 (D5): the bundles of the edition are installed, disabled, at the first start with
  // that edition (`edition.preinstalled.enable`); the user turns them on.
  if (assembledConfig !== undefined) {
    await preinstallEdition({
      load: assembledConfig.editionLoad,
      mode: config.edition.preinstalled.enable,
      dataDir: paths.dataDir,
      installer: workflows?.bundles,
      events: store.events,
      logger,
    });
  }
  // Phase 11b, P12: `github-issues`, `pr-review` and `ci-fix` go into the library (idempotent); a
  // binding names them, and nothing runs before the Producer binds one. P10b: the built-in `play`
  // goes in too when it is absent (it only becomes active when the workflow has no active version).
  if (workflows !== undefined) {
    await installReadyWorkflows(workflows.library);
    await installBuiltinPlay(workflows.library);
  }
  // Phase 11c, P9 (D4): the delivery through a plugin (`delivery.mode: applied_change`). The tool is
  // called through the aggregator, the receipts are records of the side-effect journal, and the
  // keys of `delivery.applied_change` are read at every call (they change without a restart).
  const appliedChanges = new AppliedChangeService({
    sideEffects: store.sideEffects,
    tools: createPluginToolCaller(pluginAggregator),
    clock,
    situations: composition.situations,
    ask: (scenarioId, question) => input.orchestrationHandlers.openApproval(scenarioId, question),
    ...(workflows === undefined ? {} : { pluginEffects: workflows.pluginEffects }),
    settings: () => ({
      approval: config.delivery.applied_change.approval,
      undo: config.delivery.applied_change.undo,
      receiptRetentionMs: config.delivery.applied_change.receipt_retention,
      callTimeoutMs: pluginRuntimeFromConfig(config.plugins).callTimeoutMs,
    }),
    permissions: () => pluginPermissionsFromConfig(config.plugins.permissions),
    newId: () => randomUUID().slice(0, 8),
  });
  // Phase 11c, P16b: the `deliver` step of a workflow (`mode: applied_change`) goes through this
  // same service; with no `target` in the node, the scenario's own pick is the target.
  workflows?.appliedChange.bind({
    apply: async (request) => await appliedChanges.apply(request),
    targetOf: async (scenarioId, plugin) =>
      (await scenarioPluginTarget(store.scenarios, plugin, scenarioId)) ??
      pluginRuntimeFromConfig(config.plugins).defaultTarget,
  });
  const recoveryStartedAt = clock.now();
  // Before anything is resumed: the orphans, the sessions, the worktrees and the effects (5.21).
  const recovery = await reconcileBeforeResume({
    store,
    vcs: composition.vcs,
    codeHost: composition.codeHost,
    launcher: composition.launcher,
    logger,
    situations: composition.situations,
    orphans: config.recovery.orphans,
    ...(workflows === undefined ? {} : { pluginEffects: workflows.pluginEffects }),
  });
  const quotaPrepare: (() => Promise<readonly ProfileRef[]>)[] = [];
  // The runner holds the baton port from the start; the orchestration binds the real one (P18, P16b).
  const handoff = createLateHandoff();
  // The rules of exhaustion (P19) come from the roles and the budget, which exist later: the runner
  // holds the port from the start and the daemon binds the real one once the budget is up.
  const exhaustion = createLateExhaustion();
  // Phase 12, P15 (D6, N390): the asynchronous approval of permissions. The sessions of the attempts
  // and the direct sessions ask it; with `permissions.async: off` it gives them no way to ask.
  const permissions = new AsyncPermissionService({
    store,
    clock,
    logger,
    config: {
      get async() {
        return config.permissions.async;
      },
      get deadline() {
        return config.permissions.deadline;
      },
    },
  });
  // Phase 12, P16 part 2: the write approval of the browser may go to this queue
  // (`browser.approval_channel`); the browser tools were made before it, so they get it now.
  input.browserTools?.bindPermission((request) => permissions.askBrowser(request));
  const built = buildExecution(
    options,
    config,
    composition,
    input.clientEnv,
    paths.worktrees,
    mcp,
    quota,
    quotaPrepare,
    handoff.port,
    exhaustion.port,
    telemetry,
    permissions,
  );
  const execution = built?.execution;
  const clientRedetector = built?.redetector;
  // P18 (N321): the search for the clients again. `asked` (the R key of the assistant) always
  // looks and lets a failure reach the caller. The others (the assistant opening, an account being
  // added) look only with `clients.detection.redetect: auto`; a failure is logged and told, and
  // the call goes on with the clients the pool has.
  const redetectClients = async (trigger: ClientRedetectTrigger): Promise<readonly string[]> => {
    if (clientRedetector === undefined) return [];
    if (trigger === 'asked') return (await clientRedetector.redetect()).added;
    if (config.clients.detection.redetect !== 'auto') return [];
    try {
      return (await clientRedetector.redetect()).added;
    } catch (error) {
      logger.warn({ err: error, trigger }, 'the search for the clients again failed');
      composition.situations.record('daemon.notice', {
        kind: 'client_redetect_failed',
        subject: null,
        detail: situationText(error instanceof Error ? error.message : String(error)),
      });
      return [];
    }
  };
  const redetectAuto = async (): Promise<void> => {
    await redetectClients('open');
  };
  // The probes were handed over by `buildExecution`. The profiles the registry already has are
  // tracked before the readings start, so a MiniMax profile is read without waiting for a session.
  for (const prepare of quotaPrepare) {
    for (const ref of await prepare()) quota.track(ref);
  }
  // `quota.track` `always` ([proposta], 2026-11-26): every subscription is read from the start, not
  // only once a session of it opens.
  for (const ref of await subscriptionsToTrack(store, config.quota.track)) quota.track(ref);
  // The catch-up and the readings start here.
  await quota.start();
  // P7 (Phase 8, N218): `GET /metrics`, when `telemetry.export` is `prometheus` or `both`. Otherwise the
  // route is a 404 and nothing is counted.
  // P7 (Phase 10): the search for updates; `/metrics` reads its counters once it exists.
  let updatesChecker: UpdateChecker | undefined;
  let updateApply: ApplyCoordinator | undefined;
  const eventMetrics = exportsPrometheus(config.telemetry.export) ? new EventMetrics() : undefined;
  if (eventMetrics !== undefined) {
    eventMetrics.start(composition.eventHub, logger);
    const collector = new MetricsCollector({
      clock,
      store,
      pool: () => execution?.pool.stats(),
      events: eventMetrics,
      telemetry: composition.telemetry,
      exporter: () => telemetry?.exporter?.stats,
      receiver: () => telemetry?.receiver.stats,
      updates: () => updatesChecker?.counters(),
      pluginEventsDropped: () => pluginEventLimiter.droppedByPlugin(),
      cacheTtl: config.telemetry.prometheus.cache_ttl,
      logger,
    });
    api.setMetrics(() => collector.render());
  }
  let attemptsInterrupted = 0;
  let attempts: { resuming: readonly string[] } = { resuming: [] };
  if (execution !== undefined) {
    const report = await execution.reconcile();
    attemptsInterrupted = report.parked.length;
    attempts = { resuming: report.resuming };
    // The resumed attempts run on; nothing here waits for them.
    void report.done;
  }
  let orchestration: Orchestration | undefined;
  // P3 (Phase 7, N44): the registry of the `/` commands. The chat socket below is registered before
  // the services it reads exist, so it asks for the registry at each command.
  const slashRef: { current: SlashCommandService | undefined } = { current: undefined };
  let shellCommands: ShellCommandService | undefined;
  let direct: DirectSessionService | undefined;
  if (execution !== undefined) {
    // The plays: the queue, the Director sessions, the effects and the Producer channel (P8).
    orchestration = startOrchestration({
      config,
      composition,
      execution,
      quota,
      mcp,
      registries,
      prompts,
      paths,
      handlers: input.orchestrationHandlers,
      unattended,
      scenarioHandlers: input.scenarioHandlers,
      supervision: input.supervision,
      askDirector: input.askDirector,
      handoff,
      appliedChange: () => appliedChanges,
      scenarioCatalog: {
        catalog: scenarioCatalog,
        ...(workflows === undefined
          ? {}
          : { workflows: { library: workflows.library, bindings: workflows.bindings } }),
      },
      home: homedir(),
    });
    // P20 (N338): with `workflows.play.engine: workflow_runtime` every new play also gets a run of
    // the engine that follows it; with `play_runner` (the default) `follow` does nothing.
    if (workflows !== undefined) {
      const { conductors } = workflows;
      orchestration.runner.onCreated((play, createdEventId) => {
        conductors.follow(play, createdEventId);
      });
    }
    // P12: `run_play` opens plays through the runner that exists only now (late-bound port).
    if (workflows !== undefined && composition.codeHost !== undefined) {
      workflows.plays.bind(
        createPlayRunPort({
          opening: orchestration.opening,
          store,
          codeHost: composition.codeHost,
          deliveries: orchestration.deliveries,
        }),
      );
      // P10f-b: `push_play` pushes what a held play left (late-bound port).
      workflows.deliveries.bind(orchestration.deliveries);
    }
    // P10f-a: the `agent` step runs the roles through the same orchestration (late-bound port).
    workflows?.agents.bind(orchestration.agents);
    const attachmentRoots = attachmentRootsPolicy({
      config: () => config.security.attachment_roots,
      store,
      worktrees: paths.worktrees,
      env: process.env,
      platform: process.platform,
      homedir: homedir(),
    });
    // P6 (Phase 7): the `!` command of the Producer (N43). Its processes are written down like the
    // clients' (5.21); the sandbox is the one of layer 3, and `app.terminal` says whether it is used.
    shellCommands = new ShellCommandService({
      store,
      clock,
      launcher:
        composition.launcher === undefined
          ? undefined
          : new TrackingLauncher(
              composition.launcher,
              store,
              clock,
              logger,
              composition.situations,
            ),
      confine: composition.sandbox?.confineCommand,
      attachments: new AttachmentService({
        store,
        clock,
        scenariosDir: paths.scenarios,
        limits: () => ({
          maxSize: config.scenarios.attachment_max_size,
          readMax: config.scenarios.attachment_read_max,
        }),
        roots: attachmentRoots,
      }),
      channel: orchestration.channel,
      ask: (scenarioId, question) => input.orchestrationHandlers.openApproval(scenarioId, question),
      env: () =>
        buildClientEnv(
          { env_inherit: config.tools.env_inherit, env_allow: config.tools.env_allow, env: {} },
          input.clientEnv,
        ),
      scenariosDir: paths.scenarios,
      settings: () => ({
        shell: config.chat.shell_command,
        terminalMode: config.app.terminal,
        terminal: config.terminal,
      }),
      logger,
    });
    // P19 (Phase 7, N44/N190): the direct sessions with an Actor. They take a lease of the same pool
    // as any Actor, so the launcher, the sandbox and the quota of the profile apply.
    direct = new DirectSessionService({
      store,
      config,
      clock,
      logger,
      pool: execution.pool,
      selection: orchestration.selection,
      registries,
      vcs: composition.vcs,
      worktreeRoot: paths.worktrees,
      ideas: orchestration.ideas,
      opening: orchestration.opening,
      permissions,
    });
    // P27 (N206): the worktrees of direct sessions a dead daemon left behind, by
    // `direct_session.orphans`. It runs before any request can open a session.
    await direct.sweepOrphans();
    // P7 (Phase 6): the chat socket, over the Producer channel of the orchestration.
    registerChatRoutes({
      api,
      channel: orchestration.channel,
      shell: shellCommands,
      store,
      hub: composition.eventHub,
      situations: composition.situations,
      logger,
      now: () => clock.now(),
      ticketTtlMs: config.api.chat.ticket_ttl,
      maxTickets: config.api.chat.max_tickets,
      maxSockets: config.api.chat.max_sockets,
      maxQueuedMessages: config.api.chat.max_queued_messages,
      heartbeatMs: config.api.chat.heartbeat,
      stateIntervalMs: config.api.chat.state_interval,
      resumeWindowMs: config.api.chat.resume_window,
      clientIdDedupe: config.api.chat.client_id_dedupe,
      clientIdWindowMs: config.api.chat.client_id_window,
      clientIdMax: config.api.chat.client_id_max,
      commands: () => slashRef.current,
    });
  }
  // Phase 12, P13a: the terminal socket. It needs no orchestration: the sessions are the daemon's.
  registerTerminalRoutes({
    api,
    store,
    terminals: input.terminalService,
    situations: composition.situations,
    logger,
    now: () => clock.now(),
    ticketTtlMs: config.api.chat.ticket_ttl,
    maxTickets: config.api.chat.max_tickets,
    maxSockets: config.api.chat.max_sockets,
    maxQueuedMessages: config.api.chat.max_queued_messages,
    heartbeatMs: config.api.chat.heartbeat,
    slowClientBytes: Math.max(1024 * 1024, config.terminal.session.buffer_size * 2),
  });
  // Phase 12, P16: the browser on the screen of the Producer. Only an adapter that has a screen
  // (Playwright, the fake) gets the routes; without one the routes stay unregistered.
  let browserScreen: BrowserScreenService | undefined;
  if (
    input.browserTools !== undefined &&
    screenBrowser !== undefined &&
    isBrowserScreen(screenBrowser)
  ) {
    const screenService = new BrowserScreenService({
      tools: input.browserTools,
      screen: screenBrowser,
      inspect: isBrowserInspect(screenBrowser) ? screenBrowser : undefined,
      browser: config.browser,
      situations: composition.situations,
      clock,
      logger,
    });
    browserScreen = screenService;
    input.picks.sink = (scenarioId, element) => {
      void screenService.picked(scenarioId, element);
    };
    screenService.start();
    registerBrowserScreenRoutes({
      api,
      store,
      screen: browserScreen,
      situations: composition.situations,
      logger,
      now: () => clock.now(),
      ticketTtlMs: config.api.chat.ticket_ttl,
      maxTickets: config.api.chat.max_tickets,
      maxSockets: config.api.chat.max_sockets,
      maxQueuedMessages: config.api.chat.max_queued_messages,
      heartbeatMs: config.api.chat.heartbeat,
    });
  }
  // The machines of the plays come back from their snapshots; the orders were recomputed by
  // `directives.start()` above (it emits the transitions the stop made it miss).
  const diskRunner = orchestration?.runner;
  composition.disk.bind({
    resume: diskRunner === undefined ? undefined : (playId) => diskRunner.resume(playId),
    stop: () => {
      void handle.stop('error');
    },
  });
  // Phase 9b, P8: the tasks on the engine. The scenario of a task is made by the scenario service of
  // the orchestration; the rehearsal of `task.define` is the engine over the fake agent.
  const tasks = new TaskService({
    store,
    files: taskFiles,
    runtime: workflows?.runtime,
    settings: () => taskSettingsOf(config),
    validate: () => workflows?.validateOptions() ?? {},
    createTask: (taskInput) => {
      if (orchestration === undefined) {
        throw new ToolFailure('unavailable', 'This daemon has no scenarios to make a task in.');
      }
      return orchestration.scenarios.createTask(taskInput);
    },
    prospectiveId: taskBaseIdOf,
    // Phase 9b, P14: a failed `code` step wakes the Director of the task (judgment point 5).
    director:
      orchestration === undefined
        ? undefined
        : {
            wake: async ({ scenarioId, text }) => {
              await orchestration.directors.ensure(scenarioId);
              await orchestration.dispatcher.submit({ scenarioId, source: 'daemon', text });
            },
          },
    rehearse:
      workflows === undefined
        ? undefined
        : async (workflow) => {
            const settings = config.workflows;
            const result = await simulateWithFakeAgent(workflow, {
              maxSteps: settings.simulate.max_steps,
              onLimit: settings.simulate.on_limit,
              validate: workflows.validateOptions(),
              environment: simulationEnvironment(config),
              approvals: settings.simulate.approvals,
              runtime: workflowRuntimeSettings(settings),
              security: workflowSecuritySettings(settings),
            });
            return result.ok
              ? { ok: true, status: result.status, steps: result.path.length }
              : { ok: false, detail: result.detail };
          },
    clock,
    logger,
  });
  input.taskTools.bind(tasks);
  input.orchestrationHandlers.bindTaskJudge(tasks);
  const resumed = (await orchestration?.runner.resumeAll()) ?? { resumed: [], refused: [] };
  // The runs of the workflow engine (the plays of another `flowId`, which the runner above skips).
  const workflowsResumed = (await workflows?.runtime.resumeAll()) ?? { resumed: [], refused: [] };
  if (workflowsResumed.refused.length > 0) {
    logger.warn(
      { runs: workflowsResumed.refused },
      'workflow runs that could not be resumed (definition missing or changed)',
    );
  }
  // The runs of the tasks the folders say are open: settled if their play ended while the daemon
  // was down, watched otherwise (the engine took them up again just above).
  await tasks.reconcile().catch((error: unknown) => {
    logger.warn({ err: error }, 'the open task runs could not be reconciled');
  });
  // A play the daemon died too early to start (killed between its creation and START) is in NEED
  // and has no effect to dispatch again: start it now (see `startStalledPlays`).
  if (orchestration !== undefined) {
    await startStalledPlays(
      { ...orchestration.opening, store },
      resumed.resumed,
      (playId, error) => {
        logger.warn({ playId, err: error }, 'stalled play not started');
        composition.situations.record('recovery.notice', {
          kind: 'play_not_started',
          subject: situationSubject(playId),
          detail: situationText(error),
        });
      },
    );
  }
  await store.events.append(
    buildDaemonEvent(
      'daemon.recovered',
      recoveredPayload(recovery, resumed, {
        attemptsInterrupted,
        durationMs: Math.max(0, clock.now() - recoveryStartedAt),
      }),
    ),
  );
  // What the start-up did, for the chat of each scenario it touched (5.21, step 8); nothing when
  // there was nothing to settle. The record is the event, and the chat socket delivers it.
  await announceRecovery({
    store,
    logger,
    mode: config.recovery.notice,
    recovery,
    plays: resumed,
    attempts,
  });
  gate.open();
  // The ideas of a group the restart lost go back to the queue, and the queues that can move do.
  await orchestration?.ideas.settle();
  // P9: the wakeups of the exhausted profiles. What came due with the daemon stopped runs here, now
  // that everything that waits for a profile is up (5.21). The steps that own a hook (P19, P15, 9b)
  // plug it in with `wakeups.setHook` right here, before `start`, so a wakeup due at start-up finds it.
  // P11: the spending cap re-reads the spending on every turn the usage writes. It starts first, so
  // a cap that is spent (while the daemon was down, or by a lowered cap) is `exhausted(budget)`
  // before the wakeups look at the profiles.
  const budget = new BudgetService({
    store: composition.store,
    clock,
    settings: budgetSettingsOf(config),
    logger,
    quota,
    usage,
    situations: composition.situations,
  });
  await budget.start();
  if (orchestration !== undefined) {
    exhaustion.bind(
      createDaemonExhaustion({
        store: composition.store,
        selection: orchestration.selection,
        budget,
        logger,
      }),
    );
  }
  // P12 (N118): the check of the consumption against ccusage. It is an audit: it starts in the
  // background (the version check runs a process) and never holds the start-up or fails it.
  const usageAudit =
    composition.usageSource === undefined
      ? undefined
      : new UsageAudit({
          source: composition.usageSource,
          usage,
          store: composition.store,
          clock,
          logger,
          settings: usageAuditSettingsOf(config),
          situations: composition.situations,
        });
  const usageAuditStarted = usageAudit?.start();
  const wakeups = new WakeupManager({
    store: composition.store,
    clock,
    quota,
    settings: wakeupSettingsOf(config),
    logger,
    probes: (clientId) => quota.probeOf(clientId),
  });
  // Phase 9b, P6: the scheduler. The Notifier (built above, with the workflow engine) tells the
  // Producer, the keep-awake holds the machine for a run, and the trigger of the system (P9) is rewritten when a next moment changes. Each
  // piece is built here so the scheduler gets them whole; the service exists only with the workflow
  // engine, which is what a schedule fires.
  const keepAwake = createKeepAwakeManager({
    platform: process.platform,
    daemonPid: process.pid,
    mode: () => config.schedule.keep_awake,
    startupCheckMs: config.schedule.keep_awake_startup_check,
    releaseGraceMs: config.schedule.keep_awake_release_grace,
    clock,
    launcher: composition.launcher,
    situations: composition.situations,
  });
  const scheduleRepository = new ScheduleRepository({ store, clock });
  const selfCommand = resolveServiceCommand(options.otLauncher);
  const osTriggerService =
    options.osTrigger === undefined || selfCommand === undefined
      ? undefined
      : new OsTriggerService({
          trigger: options.osTrigger,
          schedules: scheduleRepository,
          clock,
          mode: () => config.schedule.os_trigger,
          // Phase 10b, P4: the daemon that is the service without a login keeps the trigger of the
          // system only where the system can (S4U on Windows; the timer of `user_linger` is the
          // user's own), and says `os_trigger_off` where it cannot.
          noLogin: () =>
            osTriggerNoLogin({
              platform: process.platform,
              service: config.service,
              userId: windowsUserId(process.env),
            }),
          commandFor: (task) => runCommandOf(selfCommand, options.dataDir, task),
          path: process.env.PATH,
          situations: composition.situations,
        });
  const scheduleQuotaGate = createQuotaGate({
    profiles: () => subscriptionsToTrack(store, config.quota.track),
    quota,
    clock,
  });
  const scheduledTasks = createScheduledTasks({
    service: tasks,
    files: taskFiles,
    scenarios: store.scenarios,
  });
  const scheduleService =
    workflows === undefined
      ? undefined
      : new SchedulerService({
          clock,
          repository: scheduleRepository,
          settings: () => config.schedule,
          runtime: workflows.runtime,
          library: workflows.library,
          // P15b: the schedules whose target is a task start it by the path of `run_task`.
          taskRunner: scheduledTasks,
          plays: store.plays,
          events: store.events,
          logger,
          notifier,
          keepAwake,
          quota: scheduleQuotaGate,
          onNextFireChanged: async () => {
            await osTriggerService?.reconcile();
          },
        });
  // Phase 9b, P10: the one door of the registry of schedules (REST, and through it the CLI).
  const scheduleManager =
    workflows === undefined || scheduleService === undefined
      ? undefined
      : new ScheduleManager({
          clock,
          repository: scheduleRepository,
          scheduler: scheduleService,
          osTrigger: osTriggerService,
          library: workflows.library,
          tasks: scheduledTasks,
          quota: scheduleQuotaGate,
          events: store.events,
          logger,
        });
  if (scheduleManager !== undefined) input.scheduleTools.bind(scheduleManager);
  // The scheduled tasks a quota postponed look again when a profile comes back.
  wakeups.setHook('scheduled_tasks', () => {
    scheduleService?.wake();
  });
  // P16: the demands that wait for an Executor look again when a profile comes back
  // (`quota.restored`), once the wakeup has settled it.
  wakeups.setHook('queued_demands', () => {
    orchestration?.selection.wake();
  });
  // P19: the attempts that wait for the reset (`AWAITING_RESUME`) resume the same conversation. The
  // hook may run more than once for a restoration; waking an attempt that is not waiting does nothing.
  wakeups.setHook('awaiting_resume', ({ profile, causes }) => {
    execution?.runner.restored(profile, causes);
  });
  await wakeups.start();

  const storeCanBackUp = hasStoreMaintenance(store);
  const service = new BackupService({
    dataDir: paths.dataDir,
    settings: config.backup,
    clock,
    logger,
    version,
    storeBackup: (dest, backupOptions) => {
      if (!hasStoreMaintenance(store)) {
        return Promise.reject(new AdapterUnavailable('This store cannot make backups'));
      }
      return store.backup(dest, backupOptions);
    },
    telemetryBackup: composition.telemetryBackup,
    recordEvent: (event) => store.events.append(event),
    situations: composition.situations,
  });
  const scheduler = new BackupScheduler({
    settings: config.backup,
    runner: service,
    clock,
    logger,
    activity: options.activityProbe,
  });
  if (storeCanBackUp) {
    scheduler.start();
  } else {
    logger.warn('this store has no backup support; scheduled backups are off');
    composition.situations.record('daemon.notice', {
      kind: 'backup_unsupported',
      subject: null,
      detail: null,
    });
  }

  // The old Executor keys keep working (P13); the notice says where the new ones are.
  for (const warning of deprecationWarnings(config.orchestration)) {
    logger.warn(warning);
    composition.situations.record('daemon.notice', {
      kind: 'deprecated_config',
      subject: null,
      detail: situationText(warning),
    });
  }

  // N378 [proposta]: `slots` with `max_sessions: unlimited` has no limit but the safety net.
  const unbounded = unboundedPoolWarning(config.pool.max_sessions, {
    mode: config.pool.admission.mode,
    fallbackMaxSessions: config.pool.admission.fallback_max_sessions,
  });
  if (unbounded !== undefined) {
    logger.warn(unbounded);
    composition.situations.record('daemon.notice', {
      kind: 'admission_unbounded',
      subject: situationSubject('pool.max_sessions'),
      detail: situationText(unbounded),
    });
  }

  // P15b (N150): a strict cross-review that the lists of the Reviewer and the Critic cannot meet.
  try {
    for (const notice of await loadCrossCheckNotices(config, store)) {
      logger.warn({ role: notice.role }, notice.message);
      composition.situations.record('daemon.notice', {
        kind: 'cross_check_unsatisfiable',
        subject: situationSubject(notice.role),
        detail: situationText(notice.message),
      });
    }
  } catch (error) {
    // The check is a courtesy: a list the resolution refuses fails again at the first selection.
    logger.warn({ err: error }, 'the cross-review check of the role lists was not done');
  }

  state = 'running';
  logger.info({ version, dataDir: paths.dataDir }, 'daemon running');

  let stopping: Promise<void> | undefined;
  // P5 (Phase 8): the automatic ATIF export; it follows the log until the daemon stops.
  let atifAuto: AtifAutoExport | undefined;
  // P9 (Phase 8): the schedule of the daily aggregates; it runs until the daemon stops.
  let analysisService: AnalysisService | undefined;
  // P8 (Phase 8): the purge of the raw telemetry; it runs until the daemon stops.
  let telemetryRetention: TelemetryRetention | undefined;
  let markStopped: () => void = () => undefined;
  const stopped = new Promise<void>((resolve) => {
    markStopped = resolve;
  });
  const onAbort = (): void => {
    void handle.stop('signal');
  };
  const stop = (reason: StopReason = 'shutdown'): Promise<void> =>
    (stopping ??= (async () => {
      state = 'stopping';
      options.signal?.removeEventListener('abort', onAbort);
      const attempt = async (what: string, step: () => Promise<unknown>): Promise<void> => {
        try {
          await step();
        } catch (error) {
          logger.error({ err: error }, `shutdown step failed: ${what}`);
        }
      };
      // First: no new request reaches a service that is about to stop (and `api.json` goes away).
      await attempt('discovery', async () => discoveryService?.stop());
      await attempt('api', () => api.stop());
      await attempt('browser extension', async () => extensionGateway?.stop());
      // Phase 11, P5: the check of the disk ends (and the notices on their way are written) first.
      await attempt('disk guard', () => composition.disk.stop());
      // The `!` commands end (their whole process tree) before the services they report to stop.
      await attempt('shell commands', async () => shellCommands?.close());
      // The terminal sessions end (their whole process tree) with them.
      await attempt('terminals', () => input.terminalService.closeAll());
      // The audio of a dictation that was never finished stays in memory only: it goes with them.
      await attempt('dictations', () => {
        input.dictation.closeAll();
        return Promise.resolve();
      });
      // The direct sessions end (their worktrees are taken) before the pool they lease from stops.
      await attempt('direct sessions', async () => direct?.shutdown());
      // A login left open is cancelled: its process must not outlive the daemon.
      await attempt('logins', () => logins.stop());
      await attempt('scheduler', () => scheduler.stop());
      // The loop of the schedules stops and gives the machine back before the engine stops.
      await attempt('schedule service', async () => scheduleService?.stop());
      await attempt('keep awake', () => keepAwake.releaseAll());
      // The triggers stop looking and the runs of the workflows stop where they are (a restart
      // resumes them) before the orchestration quiesces.
      await attempt('workflow triggers', async () => workflows?.triggers.stop());
      await attempt('tasks', () => {
        tasks.stop();
        return Promise.resolve();
      });
      await attempt('workflow runtime', async () => workflows?.runtime.stop());
      await attempt('orchestration', async () => orchestration?.quiesce());
      await attempt('directives', () => directives.stop());
      await attempt('wakeups', () => wakeups.stop());
      await attempt('budget', () => budget.stop());
      exhaustion.bind(undefined);
      await attempt('usage audit', async () => {
        await usageAuditStarted;
        await usageAudit?.stop();
      });
      await attempt('quota', () => quota.stop());
      await attempt('execution', async () => execution?.stop());
      await attempt('effects', async () => orchestration?.drain());
      // After the plays and the effects settle, so the end of a play still reaches the export.
      await attempt('atif export', async () => atifAuto?.stop());
      await attempt('telemetry retention', async () => telemetryRetention?.stop());
      await attempt('updates', async () => {
        await updatesChecker?.stop();
        await updateApply?.stop();
      });
      await attempt('analysis', async () => analysisService?.stop());
      await attempt('registries snapshot', () => {
        registryHolder.stop();
        return Promise.resolve();
      });
      await attempt('role registry', () => {
        uninstallRoleRegistry(roleRegistry);
        return Promise.resolve();
      });
      // The MCP server stops the aggregator and the processes of the plugins; only then the registry
      // they read stops watching `plugins.json`.
      await attempt('mcp', () => mcp.stop());
      await attempt('plugins', () => {
        pluginEventLimiter.close();
        plugins.close();
        return Promise.resolve();
      });
      // After the clients ended (`execution`): their last batches have arrived or never will.
      await attempt('telemetry', async () => telemetry?.stop());
      await attempt('browser screen', async () => browserScreen?.stop());
      await attempt('browser', async () => browserTools?.close());
      // The timers of the waits that are still going on stop; they write nothing from here on.
      composition.waitEvents?.close();
      // The spans of the last events are written before the telemetry store closes with the composition.
      await attempt('daemon spans', async () => composition.daemonSpans?.stop());
      // P7: the last pass of the OTLP export, with the spans just written, before the base closes.
      await attempt('telemetry export', async () => telemetry?.stopExporter());
      await attempt('metrics events', async () => eventMetrics?.stop());
      // The situations recorded so far are written before `daemon.stopped` closes the log.
      await attempt('situations', () => composition.situations.idle());
      await attempt('daemon.stopped', () =>
        store.events.append(
          buildDaemonEvent('daemon.stopped', {
            reason,
            uptimeMs: Math.max(0, clock.now() - startedAt),
          }),
        ),
      );
      await attempt('composition', () => composition.close());
      await attempt('lock', () => lock.release());
      disarmFaults();
      markStopped();
    })());

  // P21: the accounts, over the live sessions of the pool and the runner when there are any.
  const profiles = new ProfileService({
    store,
    vault,
    vaultBackend:
      composition.adapters.find((adapter) => adapter.port === 'SecretVault')?.id ??
      config.adapters.vault,
    clock,
    logger,
    situations: composition.situations,
    paths,
    settings: profileSettingsOf(config),
    adapters: (client) => {
      try {
        return execution?.pool.adapterOf(client);
      } catch {
        return undefined;
      }
    },
    transport: () => composition.transport,
    roleLists: roleListsOf(config, store),
    redetect: redetectAuto,
    // `quota.track` `always`: a subscription just registered is read at once.
    onAdded: (record) => {
      const ref = addedSubscriptionToTrack(config.quota.track, record);
      if (ref !== undefined) quota.track(ref);
    },
    ...(execution === undefined
      ? {}
      : {
          sessions: liveProfileSessions({
            pool: execution.pool,
            runner: execution.runner,
            ...(orchestration === undefined ? {} : { directors: orchestration.directors }),
          }),
        }),
  });

  // P12 (Phase 6, N170): the layout records of the interfaces, read here and not later so a start
  // never waits for them; a record that cannot be used is replaced by the default and noticed.
  const layout = await LayoutPreferencesStore.open({
    dir: paths.layout,
    situations: composition.situations,
    logger,
  });

  // P3 (Phase 7, N44): the registry of the `/` commands, on the services above. The chat socket
  // and both groups of routes read it.
  const trajectory = new TrajectoryService({ store, config: () => config, vcs: composition.vcs });
  // P5 (Phase 8, N219): the ATIF export of a play. `atif.*` is read at each export, but the block
  // is cold: `PUT /v1/config` writes it and a restart applies it (the follower starts here).
  const atif = new AtifExporter({
    store,
    clock,
    vault,
    version,
    dataDir: paths.dataDir,
    settings: () => config.atif.export,
    pricing: () => usageSettingsOf(config).pricing,
    situations: composition.situations,
  });
  if (config.atif.export.on !== 'manual') {
    atifAuto = new AtifAutoExport({
      hub: composition.eventHub,
      exporter: atif,
      settings: () => config.atif.export,
      logger,
    });
    atifAuto.start();
  }
  // P9 (Phase 8, N55 and N217): the daily aggregates and the report over them. `analysis.*` is
  // cold, like `atif.*`: a restart applies it. Without the telemetry base there is nothing to
  // aggregate, and the route answers 503.
  if (composition.telemetry !== undefined) {
    analysisService = new AnalysisService({
      clock,
      telemetry: composition.telemetry,
      events: store.events,
      usage: store.usage,
      daemonSpans: composition.daemonSpans,
      settings: () => config.analysis,
      situations: composition.situations,
      logger,
    });
    analysisService.start();
    // P8 (Phase 8, N216 (a)): the purge of the raw telemetry. It waits for the aggregates (the
    // catch-up of the analysis) and removes only the days they already cover.
    const analysis = analysisService;
    telemetryRetention = new TelemetryRetention({
      clock,
      telemetry: composition.telemetry,
      settings: () => config.telemetry.retention,
      ready: () => analysis.readyCutoff(),
      prepare: config.analysis.schedule.mode === 'off' ? undefined : () => analysis.catchUp(),
      situations: composition.situations,
      logger,
    });
    telemetryRetention.start();
  }
  // P7 and P8 (Phase 10, N58 and N73): the search for updates and the apply of the one that is
  // ready. `updates.*` is cold, like `analysis.*`. It never holds the start-up: the first search
  // runs in the background, and an origin that does not answer only makes it `failed`.
  {
    const wanted = options.updates;
    const installKind = wanted?.installKind ?? detectInstallKind();
    const key = parsePublicKey(wanted?.publicKey ?? embeddedPublicKeyPem());
    const staging = new UpdateStaging(join(paths.dataDir, 'updates', 'staging'));
    const platform = wanted?.platform ?? updatePlatform();
    const runner = execution?.runner;
    const exe = wanted?.exe ?? process.execPath;
    // P23b (N413): an install for all users is updated by its setup, which asks for the UAC.
    const installInfo =
      installKind === 'own'
        ? (wanted?.installInfo ??
          (await readInstallScope({ platform: process.platform, run: execRunner, exe })))
        : undefined;
    const setupRoute =
      installInfo?.scope === 'all'
        ? {
            info: installInfo,
            launcher: wanted?.setupLauncher ?? createSetupLauncher(),
            autostart: config.service.autostart,
          }
        : undefined;
    updateApply = new ApplyCoordinator({
      settings: config.updates,
      version,
      dataDir: paths.dataDir,
      layout: installKind === 'own' ? layoutOf(exe) : undefined,
      setup: setupRoute,
      key,
      platform,
      staging,
      clock,
      situations: composition.situations,
      logger,
      work:
        runner === undefined
          ? undefined
          : {
              active: () => runner.active,
              hold: () => {
                runner.hold();
              },
              release: () => {
                runner.release();
              },
            },
      backup: storeCanBackUp
        ? async () => {
            const made = await service.run('update');
            return made.ok
              ? { ok: true, dir: made.created.dir }
              : { ok: false, detail: made.error.message };
          }
        : undefined,
      ownSchemas: composeOwnSchemas(),
      launch: wanted?.launch ?? ((layout, exe) => launchApplier(layout, exe)),
      shutdown: () => stop('shutdown'),
      effectiveMode: () => updatesChecker?.status().effectiveMode ?? 'off',
      forget: (forgotten) => updatesChecker?.forget(forgotten),
      releaseBuild: wanted?.releaseBuild,
      env: wanted?.env,
      idlePollMs: wanted?.idlePollMs,
      reportPollMs: wanted?.reportPollMs,
      stableMs: wanted?.stableMs,
      desktop: wanted?.desktop ?? desktopRouteFromConfig(config),
    });
    updatesChecker = new UpdateChecker({
      settings: config.updates,
      currentVersion: version,
      platform,
      installKind,
      assetKind: setupRoute === undefined ? 'exe' : 'setup',
      // The app archive is downloaded only for an installation that has the app (`desktop/` beside `ot`).
      desktopInstalled:
        installKind === 'own' ? () => pathExists(layoutOf(exe).desktopDir) : undefined,
      key,
      source: createUpdateSource(
        config.updates.source === 'url' && config.updates.url !== undefined
          ? { kind: 'url', url: config.updates.url }
          : { kind: 'github' },
        { fetch: wanted?.fetch ?? fetch },
      ),
      staging,
      clock,
      situations: composition.situations,
      logger,
      applier: updateApply,
    });
    updateApply.start();
    updatesChecker.start();
  }
  const slash = new SlashCommandService({
    store,
    clock,
    logger,
    config,
    quota,
    usage,
    budget,
    profiles,
    directives,
    catalog: await SlashCatalog.load(),
    // N188: a getter, so `ui.locale` follows `PUT /v1/config`.
    get locale() {
      return resolveLocale(config.ui.locale, detectSystemLocale(process.env));
    },
    channel: orchestration?.channel,
    runner: orchestration?.runner,
    directors: orchestration?.directors,
    direct,
    pauseMode: () => config.pause.mode,
    trajectory,
  });
  slashRef.current = slash;
  // P4 (Phase 7, N121): the setup assistant. It cadastres Executors through the same service as
  // `ot executor add` (only its dry run: nothing enters `config.yaml` before the confirmation) and
  // reads the model catalogs of the clients the pool has; with no execution it sees no client.
  const clientAdapter = (client: string) => {
    try {
      return execution?.pool.adapterOf(client);
    } catch {
      return undefined;
    }
  };
  // P23 (Phase 7, N208 item 3, N202 (c)): one reload of a write of `config.yaml` into the running
  // configuration, shared by `PUT /v1/config`, the confirmation of the assistant and the cadastro
  // of an Executor. The spending caps are copied at the start, so they are read again when a hot
  // path touches `profiles` or `executors`.
  const layerAnnouncer = new ConfigLayerAnnouncer(store.events, logger);
  let announcedUnenforced = config.security.unenforced;
  const configReloader = createConfigReloader({
    config,
    events: store.events,
    logger,
    layers:
      assembledConfig === undefined
        ? undefined
        : {
            initial: assembledConfig,
            assemble: () => loadLayeredConfig({ configPath: paths.config, dataDir: paths.dataDir }),
            announce: (assembled) => layerAnnouncer.announce(assembled),
          },
    onHot: async (hot) => {
      // N405: `security.unenforced` changed with the daemon running. The adapters already read the
      // new value for the next session; without layer 3 the notice makes the interfaces read the
      // status again (the banner of the TUI), and the log says it too.
      if (
        hot.includes('security.unenforced') &&
        config.security.unenforced !== announcedUnenforced
      ) {
        announcedUnenforced = config.security.unenforced;
        if (composition.sandbox === undefined) {
          recordProtectionReduced(config, logger, composition.situations);
        }
      }
      if (hot.some((path) => path.startsWith('profiles.') || path.startsWith('executors.'))) {
        await budget.applySettings(budgetSettingsOf(config));
      }
      // Phase 11c, P3: the ceiling of a role with no `extends` and no `max_effect` is read again.
      if (hot.some((path) => path.startsWith('roles.bundle'))) {
        applyRoleSettings(roleRegistry, config);
      }
    },
  });
  // The presets of the bundles reach the running daemon through the reloader (P11 of Phase 11c).
  presetsRemount.run = async () => {
    await configReloader.remount();
  };
  if (assembledConfig !== undefined) await layerAnnouncer.announce(assembledConfig);
  // One service of Executors for the setup assistant and for the change of effort (N446).
  const executorService = new ExecutorService({
    store,
    clock,
    logger,
    configPath: paths.config,
    catalogs: (client) => clientAdapter(client)?.models,
    reload: configReloader.reload,
  });
  const setup = new SetupService({
    store,
    clock,
    logger,
    configPath: paths.config,
    profiles,
    reload: configReloader.reload,
    executors: executorService,
    catalogs: (client) => clientAdapter(client)?.models,
    installedClients: () =>
      new Set(CLIENT_IDS.filter((client) => clientAdapter(client) !== undefined)),
    clientReasons: (client) => clientRedetector?.reasonOf(client),
    redetect: redetectClients,
    installAdapter: built?.installAdapter,
    layer3: () => composition.sandbox !== undefined,
  });

  // Phase 11b, P10b: what the routes of the workflows act on (absent: they answer 503).
  const workflowRouteServices: WorkflowRouteServices | undefined =
    workflows === undefined
      ? undefined
      : {
          library: workflows.library,
          bindings: workflows.bindings,
          bundles: workflows.bundles,
          validateOptions: workflows.validateOptions,
          settings: () => config.workflows,
          // P10f-c: the store `simulate` (mode `fake_agent`) runs in, made for each run and thrown away.
          simulation: {
            environment: simulationEnvironment(config),
            runtime: () => workflowRuntimeSettings(config.workflows),
            security: () => workflowSecuritySettings(config.workflows),
          },
        };

  // P5 (Phase 6): the read routes of the REST API. They need the services above, so they are
  // registered here and not where `getStatus` is; a read before this point answers 404.
  registerReadRoutes(api.handlers, {
    workflows: workflowRouteServices,
    schedules: scheduleManager,
    store,
    vcs: composition.vcs,
    scenarioTemplates: orchestration?.templates,
    slash,
    direct,
    permissions,
    trajectory,
    atif,
    analysis: analysisService,
    // P10 (Phase 8): the telemetry panels of the Usage tab. The spans need the base; the state is
    // told even without it (`off`, `no_base`).
    playSpans:
      composition.telemetry === undefined
        ? undefined
        : new PlaySpansService({ telemetry: composition.telemetry, plays: store.plays }),
    telemetryStatus: new TelemetryStatusService({
      config,
      store: composition.telemetry,
      daemonSpans: composition.daemonSpans !== undefined,
      receiver: () => telemetry?.receiver,
      exporter: () => telemetry?.exporter?.stats,
    }),
    attempts: execution?.runner,
    plugins: pluginPanel,
    appliedChanges,
    files: input.worktreeFiles,
    updates: updatesChecker,
    config,
    quota,
    usage,
    budget,
    profiles,
    layout,
    setup,
    attachments: new AttachmentService({
      store,
      clock,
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
    }),
  });

  // P5 (Phase 7, N186): the official login of the accounts, opened from an interface.
  const logins = new ProfileLoginService({
    store,
    clock,
    logger,
    adapters: (client) => {
      try {
        return execution?.pool.adapterOf(client);
      } catch {
        return undefined;
      }
    },
  });

  // P6 (Phase 6): the commands of the REST API, on the same services. They wait for `gate` (the
  // reconciliation of the start-up) before they run, which the server does for every command.
  registerCommandRoutes(api.handlers, {
    workflows: workflowRouteServices,
    schedules: scheduleManager,
    store,
    clock,
    logger,
    situations: composition.situations,
    directives,
    profiles,
    logins,
    configPath: paths.config,
    config,
    reloader: configReloader,
    idempotencyTtlMs: () => config.api.idempotency_ttl,
    idempotencyMaxEntries: () => config.api.idempotency_max_entries,
    layout,
    channel: orchestration?.channel,
    runner: orchestration?.runner,
    attempts: execution?.runner,
    pauseMode: () => config.pause.mode,
    ideas: orchestration?.ideas,
    slash,
    setup,
    executors: executorService,
    direct,
    permissions,
    plugins: pluginPanel,
    appliedChanges,
    files: input.worktreeFiles,
    dictation: input.dictation,
    updates: updatesChecker,
    updateApply,
  });

  // Phase 9, P4: the snapshot of the registries follows the plugins that are on (the registry was
  // opened with the MCP server, which starts them on a call: that is P5).
  const registryHolder = new RegistryHolder(registries, {
    base: options.registries ?? defaultRegistryEntries(),
    logger,
  });
  // Phase 9, P8: the `plugin.<id>.<name>` of the active plugins join the registry of events, and
  // the log validates against the snapshot in force.
  registryHolder.contribute(pluginEventContributor);
  liveEvents.bind(() => registryHolder.current().registries.events);
  registryHolder.follow(plugins);
  plugins.watch();

  const handle: DaemonHandle = {
    clock,
    // The store as the adapter built it; the daemon's own code appends through the validated one.
    store: composition.rawStore,
    eventHub: composition.eventHub,
    disk: composition.disk,
    limitStoreGrowth: composition.limitStoreGrowth,
    logger: composition.logger,
    api,
    daemonId,
    vault,
    registries,
    roleRegistry,
    plugins,
    registryHolder,
    terminalService: input.terminalService,
    adapters: composition.adapters,
    codeHost: composition.codeHost,
    execution,
    clients: clientRedetector,
    mcpUrl: mcp.url,
    mcp,
    telemetryUrl: telemetry?.receiver.url,
    producer: orchestration?.channel,
    workflowLibrary: workflows?.library,
    workflowBindings: workflows?.bindings,
    workflowRuntime: workflows?.runtime,
    analysis: analysisService,
    profiles,
    directives,
    quota,
    wakeups,
    usage,
    usageAudit,
    budget,
    direct,
    get vaultLocked() {
      return isLockableSecretVault(vault) && vault.isLocked;
    },
    status,
    backup: (trigger = 'manual') => {
      if (!storeCanBackUp) {
        return Promise.reject(new AdapterUnavailable('This store cannot make backups'));
      }
      return service.run(trigger);
    },
    stop,
    stopped,
  };
  // Phase 11b, P10a: the triggers of the bindings start last, once nothing in the start-up can fail
  // any more (a loop left running by a failed start would write to a store that is closing).
  // `workflows.triggers.poll.mode: off` makes the loop of the code host look at nothing (the one of
  // the events follows `event_poll`).
  workflows?.triggers.start();
  // Phase 9b, P6: the scheduler looks at what the previous daemon left (a moment lost while it was
  // down is decided here) and starts its loop; then the trigger of the system is made to match.
  api.setScheduleFire((task) => scheduleService?.fire(task) ?? Promise.resolve(undefined));
  await scheduleService?.start();
  await osTriggerService?.reconcile();
  if (options.signal !== undefined) {
    if (options.signal.aborted) void handle.stop('signal');
    else options.signal.addEventListener('abort', onAbort, { once: true });
  }
  return handle;
}

function buildExecution(
  options: StartDaemonOptions,
  config: DaemonConfig,
  composition: Composition,
  clientEnv: Env,
  worktreeRoot: string,
  mcp: McpAccess,
  quota: QuotaService,
  quotaPrepare: (() => Promise<readonly ProfileRef[]>)[],
  handoff: HandoffPort,
  exhaustion: ExhaustionPort,
  telemetry: TelemetryRuntime | undefined,
  permissions: AsyncPermissionService,
):
  | {
      execution: Execution;
      redetector: ClientRedetector;
      installAdapter: (client: SetupAdapterClient) => Promise<AdapterInstallOutcome>;
    }
  | undefined {
  const { logger } = composition;
  const { launcher: rawLauncher } = composition;
  if (rawLauncher === undefined) {
    logger.warn('this platform has no process launcher yet; the execution of attempts is off');
    composition.situations.record('daemon.notice', {
      kind: 'execution_off',
      subject: 'no_launcher',
      detail: null,
    });
    return undefined;
  }
  // Every process the clients start is written down, so the next daemon can find the orphans (5.21).
  const launcher = new TrackingLauncher(
    rawLauncher,
    composition.store,
    composition.clock,
    logger,
    composition.situations,
  );
  const factoryOf = (env: Env): ClientFactory =>
    options.clients ?? productionClients(config, { ...options.clientSearch, env });
  const parts: ClientFactoryParts = {
    launcher,
    clock: composition.clock,
    transport: composition.transport,
    paths: dataPaths(options.dataDir, options.overrides?.profileDir),
    logger,
    situations: composition.situations,
    // The API key of a profile reaches only the process of that profile (Phase 5, P2).
    secretEnv: profileSecretEnv({
      store: composition.store,
      vault: composition.vault,
      apiKeyEnv: config.profiles.api_key_env,
      logger,
      situations: composition.situations,
    }),
    ...(composition.sandbox === undefined
      ? {}
      : {
          sandbox: {
            capabilities: composition.sandbox.capabilities,
            // The framework MCP server is the daemon's own loopback service the client must reach.
            launchWrapper: composition.sandbox.launchWrapper(() => [
              mcp.url,
              // The clients export their telemetry to the receiver, also from inside the sandbox.
              ...(telemetry === undefined ? [] : [telemetry.receiver.url]),
            ]),
          },
        }),
  };
  const firstSelections: ClientSelection[] = [];
  const built = factoryOf(clientEnv)({
    ...parts,
    report: (selections) => firstSelections.push(...selections),
  });
  if (built.length === 0) {
    // P18 (N321): the execution is built with an empty pool, so a client found later (the setup
    // assistant looks again) enters it without a restart. Until then no attempt can start.
    logger.warn(
      'no client is enabled (none configured or found in PATH); no attempt can run until one is found',
    );
    composition.situations.record('daemon.notice', {
      kind: 'execution_off',
      subject: 'no_client',
      detail: null,
    });
  }
  // The service listens to the sessions of every client (the limit error with its reset time, the
  // usage events), and each client has its quota probe (P6 to P8); the service takes it from here.
  const tap = (client: ClientAdapter): ClientAdapter =>
    tapClient(client, quota, logger, composition.situations);
  // P25: an OpenCode profile linked to a Codex one is read through the probe of Codex.
  const handProbe = (
    client: ClientAdapter,
    codexQuota: ClientAdapter['quota'] | undefined,
  ): QuotaProbeWiring['prepare'] => {
    const wiring = quotaProbeOf(client, {
      config,
      codexQuota,
      store: composition.store,
      vault: composition.vault,
      clock: composition.clock,
      logger,
      situations: composition.situations,
    });
    quota.addProbe(client.id, wiring.probe);
    return wiring.prepare;
  };
  const clients = built.map(tap);
  const codexQuota = clients.find((client) => client.id === 'codex')?.quota;
  for (const client of clients) {
    const prepare = handProbe(client, codexQuota);
    if (prepare !== undefined) quotaPrepare.push(prepare);
  }
  const execution = new Execution({
    clients,
    launcher,
    transport: () => composition.transport,
    store: composition.store,
    vcs: composition.vcs,
    clock: composition.clock,
    settings: executionSettingsOf(config),
    worktreeRoot,
    logger,
    mcp,
    quota,
    memory: composition.memory,
    situations: composition.situations,
    handoff,
    exhaustion,
    permissions,
    ...(telemetry === undefined ? {} : { telemetry: telemetry.clients }),
    ...(composition.waitEvents === undefined ? {} : { waits: composition.waitEvents }),
    ...(options.resolveAttempt === undefined ? {} : { resolver: options.resolveAttempt }),
  });
  // P18 (N321): the search for the clients again, with the environment read again. A client found
  // is tapped, gets its quota probe, and its profiles are tracked, as the ones of the start.
  const redetector = new ClientRedetector({
    pool: execution.pool,
    build: async (skip, report) => {
      const env = await readClientEnv(config, options, composition);
      return factoryOf(env)({ ...parts, skip, report });
    },
    wire: async (client) => {
      const tapped = tap(client);
      const linked = execution.pool.has('codex')
        ? execution.pool.adapterOf('codex').quota
        : undefined;
      const prepare = handProbe(tapped, tapped.id === 'codex' ? tapped.quota : linked);
      if (prepare !== undefined) for (const ref of await prepare()) quota.track(ref);
      const subscriptions = await subscriptionsToTrack(
        composition.store,
        config.quota.track,
        tapped.id,
      );
      for (const ref of subscriptions) quota.track(ref);
      return tapped;
    },
    logger,
    situations: composition.situations,
  });
  redetector.note(firstSelections);
  // P18b (N321): the assistant installs the adapter of a client when the person asks (key I), so
  // `clients.adapters.install` is not read here: the person asked. One manager, so a second press
  // waits for the install that runs. A failed download is an answer (`failure`), not an error.
  const adapters = new AdapterManager({
    adaptersDir: parts.paths.adapters,
    install: config.clients.adapters.install,
    registry: config.clients.adapters.registry,
    redirectHosts: config.clients.adapters.redirect_hosts,
    redirectMax: config.clients.adapters.redirect_max,
    tarMaxEntries: config.clients.adapters.tar_max_entries,
    find:
      options.clientSearch?.findExecutable ??
      pathFinder(clientEnv, {
        ...(options.clientSearch?.platform === undefined
          ? {}
          : { platform: options.clientSearch.platform }),
      }),
    logger,
    situations: composition.situations,
    ...options.clientSearch?.adapters,
  });
  const installAdapter = async (client: SetupAdapterClient): Promise<AdapterInstallOutcome> => {
    try {
      await adapters.ensure(client);
      const status = adapters.status(client);
      return { adapter: status.adapter, version: status.version, installed: true, failure: null };
    } catch (error) {
      const status = adapters.status(client);
      return {
        adapter: status.adapter,
        version: status.version,
        installed: false,
        failure: status.failure ?? (error instanceof Error ? error.message : String(error)),
      };
    }
  };
  return { execution, redetector, installAdapter };
}

/**
 * The environment the clients are searched in and started with (P18, N321): the one of the
 * options (tests) or of the process, completed on Windows from the `Path` of the registry. A key
 * that cannot be read is told (`client_path_unreadable`) and left out.
 */
async function readClientEnv(
  config: DaemonConfig,
  options: StartDaemonOptions,
  composition: Pick<Composition, 'logger' | 'situations'>,
): Promise<Env> {
  const search = options.clientSearch;
  const result = await clientSearchEnv(search?.env ?? process.env, {
    mode: config.clients.detection.path,
    ...(search?.platform === undefined ? {} : { platform: search.platform }),
    ...(search?.registryRunner === undefined ? {} : { run: search.registryRunner }),
  });
  for (const key of result.failed) {
    composition.logger.warn({ key }, 'the Path of the registry could not be read; it is left out');
    composition.situations.record('daemon.notice', {
      kind: 'client_path_unreadable',
      subject: situationSubject(key),
      detail: null,
    });
  }
  if (result.added > 0) {
    composition.logger.info(
      { added: result.added },
      'folders of the Path of the registry added to the PATH the clients are searched in',
    );
  }
  return result.env;
}

function recoveredPayload(
  recovery: RecoveryReport,
  plays: { resumed: string[]; refused: string[] },
  extra: { attemptsInterrupted: number; durationMs: number },
): DaemonRecoveredPayload {
  return {
    durationMs: extra.durationMs,
    orphansKilled: recovery.orphansKilled,
    sessionsInterrupted: recovery.sessionsInterrupted,
    attemptsInterrupted: extra.attemptsInterrupted,
    wipCommits: recovery.wipCommits,
    effectsResolved: recovery.effectsResolved,
    playsResumed: plays.resumed,
    playsRefused: plays.refused,
    pending: recovery.pending.map((item) => ({
      kind: 'effect' as const,
      key: item.key,
      effectType: item.effectType,
      playId: item.playId,
      reason: item.reason,
    })),
  };
}

function adapterRef(
  composition: Composition,
  port: 'Store' | 'SecretVault' | 'Clock',
  configured: string,
): { id: string; portVersion: string } {
  const record = composition.adapters.find((adapter) => adapter.port === port);
  return {
    // The id of the record: the adapter in use, which `adapters.vault: auto` chooses at start (N323).
    id: record?.id ?? configured,
    portVersion: record?.portVersion ?? 'unknown',
  };
}

/**
 * What {@link unlockVault} takes to try the credential of the system first (`vault.unlock:
 * service_credential`). `source` is `undefined` when this system has none (the composition decides,
 * `composeCredentialSource`): the flow then goes straight to the prompt, with no notice.
 */
export interface VaultCredentialUnlock {
  readonly source: ServiceCredentialSource | undefined;
}

/**
 * The password of the system for the service (P3). `true` when it opened the vault. The reason of a
 * failure is a fixed text, or the masked message of the source: never the password.
 */
async function unlockWithCredential(
  vault: LockableSecretVault,
  source: ServiceCredentialSource,
  logger: Logger,
  situations: SituationSink | undefined,
): Promise<boolean> {
  const { mechanism } = source;
  const failed = (detail: string | null): false => {
    logger.warn({ mechanism }, 'the credential of the system did not open the vault');
    situations?.record('daemon.notice', {
      kind: 'vault_credential_failed',
      subject: mechanism,
      detail,
    });
    return false;
  };
  let password: Secret | null;
  try {
    password = await source.read();
  } catch (error) {
    return failed(situationText(error));
  }
  if (password === null) {
    logger.warn({ mechanism }, 'no credential of the system is sealed for the vault');
    situations?.record('daemon.notice', {
      kind: 'vault_credential_missing',
      subject: mechanism,
      detail: null,
    });
    return false;
  }
  try {
    await vault.unlock(password);
  } catch (error) {
    return failed(
      hasErrorCode(error, 'PERMISSION_DENIED')
        ? 'the sealed password does not open the vault'
        : situationText(error),
    );
  }
  logger.info({ mechanism }, 'vault unlocked by the credential of the system');
  situations?.record('vault.unlocked', { mechanism });
  return true;
}

/**
 * [proposta] The master password flow: up to {@link MAX_PASSWORD_ATTEMPTS} tries through the
 * prompt; a wrong password (`PermissionDenied`) asks again and, after the last try, rejects so the
 * daemon does not start. With no prompt, or a prompt that answers `undefined`, the daemon starts
 * with the vault locked and a warning: what needs secrets fails later with `VaultLocked`.
 *
 * Phase 10b, P3 (`vault.unlock: service_credential`, docs/31, D8): when `credential` names a
 * source, the password the system keeps for the service is tried before the prompt. It opens the
 * vault (`vault.unlocked` with the mechanism), or it is missing (`daemon.notice
 * vault_credential_missing`), or it fails to be read or does not open the vault (`daemon.notice
 * vault_credential_failed`); in the last two the flow above goes on, so with no terminal the vault
 * stays locked as before. The opening by the prompt writes `vault.unlocked` with `prompt` [proposta].
 * The password never reaches a log, an event or an error text.
 */
export async function unlockVault(
  vault: LockableSecretVault,
  prompt: PasswordPrompt | undefined,
  logger: Logger,
  situations?: SituationSink,
  credential?: VaultCredentialUnlock,
): Promise<void> {
  if (!vault.isLocked) return;
  if (
    credential?.source !== undefined &&
    (await unlockWithCredential(vault, credential.source, logger, situations))
  ) {
    return;
  }
  if (prompt === undefined) {
    logger.warn('the vault is locked and no password prompt is available; it stays locked');
    situations?.record('daemon.notice', {
      kind: 'vault_locked',
      subject: 'no_prompt',
      detail: null,
    });
    return;
  }
  for (let attempt = 1; attempt <= MAX_PASSWORD_ATTEMPTS; attempt += 1) {
    const password = await prompt({ attempt, maxAttempts: MAX_PASSWORD_ATTEMPTS });
    if (password === undefined) {
      logger.warn('no master password given; the vault stays locked');
      situations?.record('daemon.notice', {
        kind: 'vault_locked',
        subject: 'no_password',
        detail: null,
      });
      return;
    }
    try {
      await vault.unlock(password);
      logger.info('vault unlocked');
      situations?.record('vault.unlocked', { mechanism: 'prompt' });
      return;
    } catch (error) {
      if (!hasErrorCode(error, 'PERMISSION_DENIED')) throw error;
      logger.warn({ attempt }, 'wrong master password');
      situations?.record('daemon.notice', {
        kind: 'vault_wrong_password',
        subject: null,
        detail: `attempt ${String(attempt)} of ${String(MAX_PASSWORD_ATTEMPTS)}`,
      });
    }
  }
  throw new PermissionDenied(
    `Wrong master password ${String(MAX_PASSWORD_ATTEMPTS)} times; the daemon was not started`,
  );
}
