// SPDX-License-Identifier: MPL-2.0
import { createEventRegistry, defineEventType, InvalidInput, type NewEvent } from '@otheater/core';
import { z } from 'zod';
import { BACKUP_TRIGGERS } from './api.js';
import {
  DirectiveActivatedPayloadSchema,
  DirectiveCreatedPayloadSchema,
  DirectiveExpiredPayloadSchema,
  DirectiveExpiringPayloadSchema,
  DirectiveRevokedPayloadSchema,
  DirectiveSuspendedPayloadSchema,
  DirectiveValidityChangedPayloadSchema,
} from './directive-events.js';
import {
  BudgetExceededPayloadSchema,
  BudgetRestoredPayloadSchema,
  BudgetUnknownCostPayloadSchema,
  BudgetWarningPayloadSchema,
  QuotaExhaustedPayloadSchema,
  QuotaNearLimitPayloadSchema,
  QuotaProbeFailedPayloadSchema,
  QuotaRestoredPayloadSchema,
  QuotaSignalDroppedPayloadSchema,
  QuotaUpdatedPayloadSchema,
} from './quota-events.js';
import {
  DemandResumedPayloadSchema,
  DemandWaitingPayloadSchema,
  ExecutorChangedPayloadSchema,
  ExecutorEffortChangedPayloadSchema,
  ExecutorSelectedPayloadSchema,
  ScenarioDirectorResumedPayloadSchema,
  ScenarioDirectorWaitingPayloadSchema,
} from './selection-events.js';
import {
  ApiClientRejectedPayloadSchema,
  ApiStartedPayloadSchema,
  ApiStreamLaggedPayloadSchema,
} from './api-events.js';
import {
  ConfigEditedPayloadSchema,
  ConfigChangedPayloadSchema,
  ScenarioDecisionAnsweredPayloadSchema,
} from './api-command-events.js';
import { LayoutAdjustedPayloadSchema, LayoutChangedPayloadSchema } from './layout-events.js';
import {
  SetupBackPayloadSchema,
  SetupCancelledPayloadSchema,
  SetupConfirmedPayloadSchema,
  SetupPresetModelsUnavailablePayloadSchema,
  SetupStartedPayloadSchema,
  SetupStepPayloadSchema,
} from './setup-events.js';
import {
  ApiChatClosedPayloadSchema,
  ApiChatMessageDroppedPayloadSchema,
  ChatAskClosedPayloadSchema,
  ChatAskPayloadSchema,
  ChatDirectorReplyPayloadSchema,
  ChatDirectorSilentPayloadSchema,
  ChatMessageDeduplicatedPayloadSchema,
  PromptQueuedPayloadSchema,
} from './chat-events.js';
import {
  DirectSessionClosedPayloadSchema,
  DirectSessionCommandPayloadSchema,
  DirectSessionMessagePayloadSchema,
  DirectSessionOpenedPayloadSchema,
  DirectSessionPermissionPayloadSchema,
  DirectSessionPromotedPayloadSchema,
  DirectSessionRefusedPayloadSchema,
  DirectSessionToolPayloadSchema,
  DirectSessionTurnFinishedPayloadSchema,
} from './direct-events.js';
import {
  ShellCommandFinishedPayloadSchema,
  ShellCommandStartedPayloadSchema,
} from './shell-events.js';
import {
  DecisionAnsweredPayloadSchema,
  DecisionCreatedPayloadSchema,
  DemandTransitionedPayloadSchema,
  ScenarioArchivedPayloadSchema,
} from './record-events.js';
import {
  DaemonNoticePayloadSchema,
  RecoveryNoticePayloadSchema,
  ScenarioNoticePayloadSchema,
} from './notice-events.js';
import { AtifExportFailedPayloadSchema, AtifExportedPayloadSchema } from './atif-events.js';
import {
  ActorAnswerPayloadSchema,
  ActorQuestionPayloadSchema,
  ActorQuestionTimeoutPayloadSchema,
  CollabLimitReachedPayloadSchema,
  NotePostedPayloadSchema,
} from './collab-events.js';
import {
  SupervisionBroadcastPayloadSchema,
  SupervisionLimitReachedPayloadSchema,
  SupervisionRedirectPayloadSchema,
  SupervisionSignalPayloadSchema,
  SupervisionStatusRequestedPayloadSchema,
  SupervisionWarningPayloadSchema,
} from './supervision-events.js';
import {
  WorkflowNotifiedPayloadSchema,
  WorkflowRunFinishedPayloadSchema,
  WorkflowRunRefusedPayloadSchema,
  WorkflowRunStartedPayloadSchema,
  WorkflowStepFinishedPayloadSchema,
  WorkflowStepStartedPayloadSchema,
} from './workflow-events.js';
import {
  WorkflowMigratedPayloadSchema,
  WorkflowMigrationRefusedPayloadSchema,
} from './workflow-migration-events.js';
import { WorkflowAgentOutputInvalidPayloadSchema } from './workflow-agent-events.js';
import {
  WorkflowCodeRefusedPayloadSchema,
  WorkflowCodeUnconfinedPayloadSchema,
  WorkflowDeliveryFinishedPayloadSchema,
  WorkflowModelSchemaInvalidPayloadSchema,
} from './workflow-task-events.js';
import {
  DeliveryHeldPayloadSchema,
  WorkflowPlayCancelledPayloadSchema,
  WorkflowPlayConductorLostPayloadSchema,
  WorkflowPushCompletedPayloadSchema,
  WorkflowPushRefusedPayloadSchema,
} from './workflow-play-events.js';
import { WorkflowSnapshotRejectedPayloadSchema } from './workflow-snapshot-events.js';
import {
  DeliveryAppliedPayloadSchema,
  DeliveryApplyFailedPayloadSchema,
  DeliveryUndoFailedPayloadSchema,
  DeliveryUndonePayloadSchema,
} from './applied-change-events.js';
import { LimitsExceededPayloadSchema } from './limits-events.js';
import {
  NotificationFailedPayloadSchema,
  NotificationSentPayloadSchema,
} from './notification-events.js';
import {
  TaskDefinitionPrunedPayloadSchema,
  TaskDefinitionSavedPayloadSchema,
  TaskDraftCancelledPayloadSchema,
  TaskDraftProposedPayloadSchema,
  TaskPromotionConfirmedPayloadSchema,
  TaskRehearsalFinishedPayloadSchema,
  TaskRunArtifactMissingPayloadSchema,
  TaskRunFinishedPayloadSchema,
  TaskRunPrunedPayloadSchema,
  TaskRunRefusedPayloadSchema,
  TaskRunStartedPayloadSchema,
  TaskStepFailedPayloadSchema,
  TaskStepJudgedPayloadSchema,
} from './task-events.js';
import {
  WorkflowBindingChangedPayloadSchema,
  WorkflowBudgetExhaustedPayloadSchema,
} from './workflow-binding-events.js';
import {
  WorkflowApprovalRequestedPayloadSchema,
  WorkflowApprovalResolvedPayloadSchema,
  WorkflowUntrustedTruncatedPayloadSchema,
  WorkflowWriteRefusedPayloadSchema,
} from './workflow-codehost-events.js';
import {
  WorkflowPollFailedPayloadSchema,
  WorkflowTriggerFiredPayloadSchema,
  WorkflowTriggerSkippedPayloadSchema,
} from './workflow-trigger-events.js';
import { WorkflowLibraryChangedPayloadSchema } from './workflow-library-events.js';
import { DecisionUnattendedPayloadSchema } from './unattended-events.js';
import {
  BundleDraftCreatedPayloadSchema,
  BundleDraftInvalidPayloadSchema,
  BundleInstalledPayloadSchema,
  BundlePluginHashChangedPayloadSchema,
  BundlePluginInstalledPayloadSchema,
  BundleRejectedPayloadSchema,
  BundleRemovedPayloadSchema,
  BundleSignatureFailedPayloadSchema,
  BundleUpdatedPayloadSchema,
} from './bundle-events.js';
import {
  TelemetryBatchRejectedPayloadSchema,
  TelemetryExportFailedPayloadSchema,
  TelemetryPurgedPayloadSchema,
  TelemetryReceiverStartedPayloadSchema,
  TelemetryRedactedPayloadSchema,
  TelemetryStoreResetPayloadSchema,
} from './telemetry-events.js';
import { UsageNoticePayloadSchema, UsageRecordedPayloadSchema } from './usage-events.js';
import {
  PermissionAnsweredPayloadSchema,
  PermissionAskedPayloadSchema,
  PermissionDeniedPayloadSchema,
  PermissionExpiredPayloadSchema,
  PermissionGrantedPayloadSchema,
  PermissionRequestedPayloadSchema,
} from './permission-events.js';
import {
  IdeaAddedPayloadSchema,
  IdeaDeferredPayloadSchema,
  IdeaDiscardedPayloadSchema,
  IdeaDonePayloadSchema,
  IdeaGroupedPayloadSchema,
  IdeaPlayOpenedPayloadSchema,
  IdeaQueueHeldPayloadSchema,
  IdeaReturnedPayloadSchema,
} from './idea-events.js';
import {
  ProfileAddedPayloadSchema,
  ProfileDrainedPayloadSchema,
  ProfileDrainingPayloadSchema,
  ProfileNoticeAcceptedPayloadSchema,
  ProfileNoticeShownPayloadSchema,
  ProfileRemovedPayloadSchema,
  ProfileExecEndedPayloadSchema,
  ProfileExecStartedPayloadSchema,
  ProfileLoginCompletedPayloadSchema,
  ProfileLoginFailedPayloadSchema,
  ProfileLoginSkippedPayloadSchema,
  ProfileLoginStartedPayloadSchema,
  ProfileShimsRcChangedPayloadSchema,
  ProfileShimsSyncedPayloadSchema,
  ProfileWarningPayloadSchema,
} from './profile-events.js';
import {
  ProjectRepoInitializedPayloadSchema,
  ScenarioAttachmentAddedPayloadSchema,
  ScenarioChatTransitionedPayloadSchema,
  ScenarioSystemMessagePayloadSchema,
  ScenarioCreatedPayloadSchema,
  ScenarioDirectorSleptPayloadSchema,
  ScenarioDirectorSwitchedPayloadSchema,
  ScenarioDirectorWokePayloadSchema,
  PlayNoticePayloadSchema,
} from './scenario-events.js';
import {
  AttemptAbortedPayloadSchema,
  AttemptCancelledPayloadSchema,
  AttemptCheckpointFailedPayloadSchema,
  AttemptCheckpointPayloadSchema,
  AttemptPausedPayloadSchema,
  AttemptResetWaitEndedPayloadSchema,
  AttemptResetWaitStartedPayloadSchema,
  AttemptResumedPayloadSchema,
  AttemptSubmitFailedPayloadSchema,
  AttemptSubmittedPayloadSchema,
  SessionClosedPayloadSchema,
  SessionCancelEscalatedPayloadSchema,
  SessionHandoffFailedPayloadSchema,
  SessionHandoffPayloadSchema,
  SessionInterruptedPayloadSchema,
  SessionOpenedPayloadSchema,
  SessionProcessesLeftPayloadSchema,
  SessionPromptFinishedPayloadSchema,
  SessionResumedPayloadSchema,
  SessionTurnTimeoutPayloadSchema,
  SessionUpdatePayloadSchema,
} from './session-events.js';
import {
  BrowserActionPayloadSchema,
  BrowserApprovalPayloadSchema,
  BrowserRefusedPayloadSchema,
} from './browser-events.js';
import {
  BrowserExtensionConnectedPayloadSchema,
  BrowserExtensionDegradedPayloadSchema,
  BrowserExtensionDisconnectedPayloadSchema,
  BrowserExtensionFallbackPayloadSchema,
  BrowserExtensionPairedPayloadSchema,
  BrowserExtensionRefusedPayloadSchema,
  BrowserExtensionStoppedPayloadSchema,
  BrowserExtensionWaitTimeoutPayloadSchema,
} from './browser-extension-events.js';
import {
  BrowserAnnotationAddedPayloadSchema,
  BrowserControlChangedPayloadSchema,
  BrowserScreenDegradedPayloadSchema,
  BrowserScreenDeniedPayloadSchema,
  BrowserScreenSocketClosedPayloadSchema,
  BrowserScreenStartedPayloadSchema,
  BrowserScreenStoppedPayloadSchema,
} from './browser-screen-events.js';
import {
  FilesEditRefusedPayloadSchema,
  FilesOpenedPayloadSchema,
  FilesSavedPayloadSchema,
  FilesShownPayloadSchema,
} from './files-events.js';
import { TerminalOutputPayloadSchema } from './terminal-events.js';
import {
  TerminalClosedPayloadSchema,
  TerminalDegradedPayloadSchema,
  TerminalDeniedPayloadSchema,
  TerminalOpenedPayloadSchema,
  TerminalSocketClosedPayloadSchema,
  TerminalToolUsedPayloadSchema,
} from './terminal-session-events.js';
import {
  DictationFailedPayloadSchema,
  DictationFallbackPayloadSchema,
  DictationStartedPayloadSchema,
  DictationStoppedPayloadSchema,
} from './dictation-events.js';
import { WaitEndedPayloadSchema, WaitStartedPayloadSchema } from './wait-events.js';
import {
  PluginDisabledPayloadSchema,
  PluginEnabledPayloadSchema,
  PluginEventRejectedPayloadSchema,
  PluginInstalledPayloadSchema,
  PluginPanelTruncatedPayloadSchema,
  PluginRemovedPayloadSchema,
  PluginSecretMissingPayloadSchema,
  PluginTargetMissingPayloadSchema,
  PluginServerFailedPayloadSchema,
  PluginServerStartedPayloadSchema,
  PluginServerStoppedPayloadSchema,
  PluginToolRejectedPayloadSchema,
} from './plugin-events.js';
import {
  McpElicitationAnsweredPayloadSchema,
  McpSkillsDigestMismatchPayloadSchema,
  McpTaskFinishedPayloadSchema,
  McpTaskInputRequiredPayloadSchema,
  McpTaskStartedPayloadSchema,
} from './mcp-events.js';
import { PromptFallbackPayloadSchema, PromptLayerAppliedPayloadSchema } from './prompt-events.js';
import {
  ScheduleOsTriggerFailedPayloadSchema,
  ScheduleOsTriggerSetPayloadSchema,
} from './os-trigger-events.js';
import {
  ServiceElevationFailedPayloadSchema,
  ServiceElevationRequestedPayloadSchema,
  ServiceScmFailedPayloadSchema,
  ServiceScmFallbackPayloadSchema,
  ServiceScmHostEventPayloadSchema,
  ServiceScmInstalledPayloadSchema,
  ServiceScmPasswordChangedPayloadSchema,
  ServiceScmUninstalledPayloadSchema,
  ServiceScmWarningPayloadSchema,
} from './service-events.js';
import { VaultUnlockedPayloadSchema } from './vault-events.js';
import {
  ScheduleCreatedPayloadSchema,
  ScheduleDeferredPayloadSchema,
  ScheduleDeletedPayloadSchema,
  ScheduleFiredPayloadSchema,
  ScheduleMissedPayloadSchema,
  SchedulePausedPayloadSchema,
  ScheduleResumedPayloadSchema,
  ScheduleRunFailedPayloadSchema,
  ScheduleRunFinishedPayloadSchema,
  ScheduleRunStartedPayloadSchema,
  ScheduleSkippedPayloadSchema,
  ScheduleUpdatedPayloadSchema,
} from './schedule-events.js';
import {
  BundleDocsDeniedPayloadSchema,
  BundleDocsLimitReachedPayloadSchema,
  BundleDocsReadPayloadSchema,
} from './bundle-docs-events.js';
import {
  RoleConfigUnknownPayloadSchema,
  RoleEffectDeniedPayloadSchema,
  RoleEscalationAnsweredPayloadSchema,
  RoleEscalationRequestedPayloadSchema,
  RoleRegisteredPayloadSchema,
  RoleRejectedPayloadSchema,
} from './role-events.js';
import {
  ConfigLayerRejectedPayloadSchema,
  ConfigLayerRemountFailedPayloadSchema,
  ConfigLayerShadowedPayloadSchema,
  ConfigPresetAppliedPayloadSchema,
} from './config-layer-events.js';
import {
  EditionInvalidPayloadSchema,
  EditionLoadedPayloadSchema,
  EditionPreinstalledPayloadSchema,
  EditionPreinstallFailedPayloadSchema,
} from './edition-events.js';
import {
  ScheduleKeepAwakeFailedPayloadSchema,
  ScheduleKeepAwakeReleasedPayloadSchema,
  ScheduleKeepAwakeStartedPayloadSchema,
} from './keep-awake-events.js';
import {
  WebSessionOpenedPayloadSchema,
  WebSessionClosedPayloadSchema,
  WebSessionRejectedPayloadSchema,
} from './web-events.js';
import {
  DesktopAboutLoadFailedPayloadSchema,
  DesktopAboutRejectedPayloadSchema,
  DesktopAboutStateFailedPayloadSchema,
  DesktopClosedToTrayPayloadSchema,
  DesktopConfigUnreadablePayloadSchema,
  DesktopDeepLinkOpenedPayloadSchema,
  DesktopDeepLinkRejectedPayloadSchema,
  DesktopEventStreamFailedPayloadSchema,
  DesktopGpuFallbackPayloadSchema,
  DesktopNavigationBlockedPayloadSchema,
  DesktopNoServicePayloadSchema,
  DesktopPresenceUnavailablePayloadSchema,
  DesktopQuickChatRejectedPayloadSchema,
  DesktopQuickChatSentPayloadSchema,
  DesktopQuitPayloadSchema,
  DesktopShortcutUnavailablePayloadSchema,
  DesktopStartedPayloadSchema,
  DesktopTrayUnavailablePayloadSchema,
  DesktopUpdateQuitRequestedPayloadSchema,
} from './desktop-events.js';
import {
  ApiDeviceRevokedPayloadSchema,
  ApiPairCompletedPayloadSchema,
  ApiPairIssuedPayloadSchema,
  ApiPairRejectedPayloadSchema,
  ApiPairThrottledPayloadSchema,
  ApiRemoteDegradedPayloadSchema,
  ApiRemoteStartedPayloadSchema,
  ApiTlsGeneratedPayloadSchema,
} from './remote-events.js';
import {
  DiscoveryAvailablePayloadSchema,
  DiscoveryFoundPayloadSchema,
  DiscoveryLostPayloadSchema,
  DiscoveryRejectedPayloadSchema,
  DiscoveryUnavailablePayloadSchema,
} from './discovery-events.js';
import { ScenarioTemplateAppliedPayloadSchema } from './scenario-template-events.js';
import { DaemonUpdatePayloadSchema } from './update-events.js';
import { ToolCalledPayloadSchema, ToolFinishedPayloadSchema } from './tool-events.js';
import {
  DeliveryCompletedPayloadSchema,
  WorkspaceIntegratedPayloadSchema,
  WorkspaceIntegrationFailedPayloadSchema,
} from './workspace-events.js';

/**
 * Registry of the event types the daemon itself writes (architecture 5.18, "Registros"). The
 * `EventLog` port only checks the envelope; the schema of each payload, per type and
 * `schemaVersion`, is checked here before the event is appended.
 *
 * Every payload is a strict object: an unknown field is an error, so a typo does not slip into
 * the log and a new field needs a new `schemaVersion`.
 */

const AdapterRefSchema = z.strictObject({
  /**
   * Adapter id as written in the configuration (`sqlite`, `keyring`, `system`); for `adapters.vault:
   * auto`, the one it chose (`keyring` or `encrypted-file`).
   */
  id: z.string().min(1),
  /** Version of the port contract the daemon runs with (not the adapter package version). */
  portVersion: z.string().min(1),
});

/** [proposta] Fields of `daemon.started`. */
export const DaemonStartedPayloadSchema = z.strictObject({
  pid: z.int().min(1),
  version: z.string().min(1),
  dataDir: z.string().min(1),
  adapters: z.strictObject({
    store: AdapterRefSchema,
    vault: AdapterRefSchema,
    clock: AdapterRefSchema,
  }),
});

export const DAEMON_STOP_REASONS = ['signal', 'shutdown', 'error'] as const;

/** [proposta] Fields of `daemon.stopped`. */
export const DaemonStoppedPayloadSchema = z.strictObject({
  reason: z.enum(DAEMON_STOP_REASONS),
  uptimeMs: z.int().min(0),
});

/** [proposta] Fields of `daemon.backup`: one event per backup attempt, good or failed. */
export const DaemonBackupPayloadSchema = z.strictObject({
  ok: z.boolean(),
  trigger: z.enum(BACKUP_TRIGGERS),
  /** Folder of the finished copy (only when `ok`). */
  path: z.string().min(1).optional(),
  method: z.string().min(1).optional(),
  durationMs: z.number().min(0).optional(),
  bytes: z.int().min(0).optional(),
  /** Times the online copy started over because the store changed under it. */
  restarts: z.int().min(0).optional(),
  integrity: z.literal('ok').optional(),
  /** Only when not `ok`. */
  error: z.strictObject({ code: z.string().min(1), message: z.string() }).optional(),
  /** Names of the old copies the rotation removed after a good copy. */
  removed: z.array(z.string()),
});

/**
 * [proposta] Fields of `daemon.recovered` (architecture 5.21, step 8 of the reconciliation): what
 * the start-up found and did, written once the plays were resumed. `pending` lists what still
 * needs the Producer.
 */
export const DaemonRecoveredPayloadSchema = z.strictObject({
  durationMs: z.int().min(0),
  /** Client processes of the dead daemon that were alive, matched by pid and start instant, and ended. */
  orphansKilled: z.int().min(0),
  /** Sessions that were `active` and are now `interrupted`. */
  sessionsInterrupted: z.int().min(0),
  /** Attempts that were in progress and are now parked as `interrupted`. */
  attemptsInterrupted: z.int().min(0),
  /** `wip(recovery)` commits made over what the worktrees held uncommitted. */
  wipCommits: z.int().min(0),
  /** Effects that had an intent and no end, and that the verifier settled. */
  effectsResolved: z.int().min(0),
  /** Plays whose machine was restored from the snapshot. */
  playsResumed: z.array(z.string().min(1)),
  /** Plays that could not be restored. */
  playsRefused: z.array(z.string().min(1)),
  pending: z.array(
    z.strictObject({
      kind: z.literal('effect'),
      /** Idempotency key of the effect nobody could settle. */
      key: z.string().min(1),
      effectType: z.string().min(1),
      playId: z.string().min(1).nullable(),
      reason: z.string(),
    }),
  ),
});

/**
 * The definitions of the 36 event types the daemon writes. This list is what the daemon hands to
 * the event registry at start-up; `DAEMON_EVENT_TYPES` below is derived from it.
 */
export const DAEMON_EVENT_DEFINITIONS = [
  defineEventType({
    type: 'daemon.started',
    schemaVersion: 1,
    payload: DaemonStartedPayloadSchema,
  }),
  defineEventType({
    type: 'daemon.stopped',
    schemaVersion: 1,
    payload: DaemonStoppedPayloadSchema,
  }),
  defineEventType({ type: 'daemon.backup', schemaVersion: 1, payload: DaemonBackupPayloadSchema }),
  defineEventType({
    type: 'daemon.recovered',
    schemaVersion: 1,
    payload: DaemonRecoveredPayloadSchema,
  }),
  defineEventType({
    type: 'session.opened',
    schemaVersion: 1,
    payload: SessionOpenedPayloadSchema,
  }),
  defineEventType({
    type: 'session.update',
    schemaVersion: 1,
    payload: SessionUpdatePayloadSchema,
  }),
  defineEventType({
    type: 'session.prompt_finished',
    schemaVersion: 1,
    payload: SessionPromptFinishedPayloadSchema,
  }),
  defineEventType({
    type: 'session.interrupted',
    schemaVersion: 1,
    payload: SessionInterruptedPayloadSchema,
  }),
  defineEventType({
    type: 'session.resumed',
    schemaVersion: 1,
    payload: SessionResumedPayloadSchema,
  }),
  defineEventType({
    type: 'session.handoff',
    schemaVersion: 1,
    payload: SessionHandoffPayloadSchema,
  }),
  defineEventType({
    type: 'session.handoff_failed',
    schemaVersion: 1,
    payload: SessionHandoffFailedPayloadSchema,
  }),
  defineEventType({
    type: 'attempt.reset_wait_started',
    schemaVersion: 1,
    payload: AttemptResetWaitStartedPayloadSchema,
  }),
  defineEventType({
    type: 'attempt.reset_wait_ended',
    schemaVersion: 1,
    payload: AttemptResetWaitEndedPayloadSchema,
  }),
  defineEventType({
    type: 'session.cancel_escalated',
    schemaVersion: 1,
    payload: SessionCancelEscalatedPayloadSchema,
  }),
  defineEventType({
    type: 'session.processes_left',
    schemaVersion: 1,
    payload: SessionProcessesLeftPayloadSchema,
  }),
  defineEventType({
    type: 'session.turn_timeout',
    schemaVersion: 1,
    payload: SessionTurnTimeoutPayloadSchema,
  }),
  defineEventType({
    type: 'session.closed',
    schemaVersion: 1,
    payload: SessionClosedPayloadSchema,
  }),
  defineEventType({
    type: 'permission.asked',
    schemaVersion: 1,
    payload: PermissionAskedPayloadSchema,
  }),
  defineEventType({
    type: 'permission.answered',
    schemaVersion: 1,
    payload: PermissionAnsweredPayloadSchema,
  }),
  defineEventType({
    type: 'permission.requested',
    schemaVersion: 1,
    payload: PermissionRequestedPayloadSchema,
  }),
  defineEventType({
    type: 'permission.granted',
    schemaVersion: 1,
    payload: PermissionGrantedPayloadSchema,
  }),
  defineEventType({
    type: 'permission.denied',
    schemaVersion: 1,
    payload: PermissionDeniedPayloadSchema,
  }),
  defineEventType({
    type: 'permission.expired',
    schemaVersion: 1,
    payload: PermissionExpiredPayloadSchema,
  }),
  defineEventType({
    type: 'attempt.checkpoint',
    schemaVersion: 1,
    payload: AttemptCheckpointPayloadSchema,
  }),
  defineEventType({
    type: 'attempt.checkpoint_failed',
    schemaVersion: 1,
    payload: AttemptCheckpointFailedPayloadSchema,
  }),
  defineEventType({
    type: 'attempt.aborted',
    schemaVersion: 1,
    payload: AttemptAbortedPayloadSchema,
  }),
  defineEventType({
    type: 'attempt.submitted',
    schemaVersion: 1,
    payload: AttemptSubmittedPayloadSchema,
  }),
  defineEventType({
    type: 'attempt.submit_failed',
    schemaVersion: 1,
    payload: AttemptSubmitFailedPayloadSchema,
  }),
  defineEventType({
    type: 'attempt.paused',
    schemaVersion: 1,
    payload: AttemptPausedPayloadSchema,
  }),
  defineEventType({
    type: 'attempt.resumed',
    schemaVersion: 1,
    payload: AttemptResumedPayloadSchema,
  }),
  defineEventType({
    type: 'attempt.cancelled',
    schemaVersion: 1,
    payload: AttemptCancelledPayloadSchema,
  }),
  defineEventType({
    type: 'tool.called',
    schemaVersion: 1,
    payload: ToolCalledPayloadSchema,
  }),
  defineEventType({
    type: 'tool.finished',
    schemaVersion: 1,
    payload: ToolFinishedPayloadSchema,
  }),
  defineEventType({
    type: 'terminal.output',
    schemaVersion: 1,
    payload: TerminalOutputPayloadSchema,
  }),
  defineEventType({
    type: 'browser.action',
    schemaVersion: 1,
    payload: BrowserActionPayloadSchema,
  }),
  defineEventType({
    type: 'browser.refused',
    schemaVersion: 1,
    payload: BrowserRefusedPayloadSchema,
  }),
  defineEventType({
    type: 'browser.approval',
    schemaVersion: 1,
    payload: BrowserApprovalPayloadSchema,
  }),
  defineEventType({
    type: 'browser.screen.started',
    schemaVersion: 1,
    payload: BrowserScreenStartedPayloadSchema,
  }),
  defineEventType({
    type: 'browser.screen.stopped',
    schemaVersion: 1,
    payload: BrowserScreenStoppedPayloadSchema,
  }),
  defineEventType({
    type: 'browser.screen.denied',
    schemaVersion: 1,
    payload: BrowserScreenDeniedPayloadSchema,
  }),
  defineEventType({
    type: 'browser.screen.degraded',
    schemaVersion: 1,
    payload: BrowserScreenDegradedPayloadSchema,
  }),
  defineEventType({
    type: 'browser.screen.socket_closed',
    schemaVersion: 1,
    payload: BrowserScreenSocketClosedPayloadSchema,
  }),
  defineEventType({
    type: 'browser.control.changed',
    schemaVersion: 1,
    payload: BrowserControlChangedPayloadSchema,
  }),
  defineEventType({
    type: 'browser.annotation.added',
    schemaVersion: 1,
    payload: BrowserAnnotationAddedPayloadSchema,
  }),
  defineEventType({
    type: 'browser.extension.paired',
    schemaVersion: 1,
    payload: BrowserExtensionPairedPayloadSchema,
  }),
  defineEventType({
    type: 'browser.extension.connected',
    schemaVersion: 1,
    payload: BrowserExtensionConnectedPayloadSchema,
  }),
  defineEventType({
    type: 'browser.extension.disconnected',
    schemaVersion: 1,
    payload: BrowserExtensionDisconnectedPayloadSchema,
  }),
  defineEventType({
    type: 'browser.extension.stopped',
    schemaVersion: 1,
    payload: BrowserExtensionStoppedPayloadSchema,
  }),
  defineEventType({
    type: 'browser.extension.wait_timeout',
    schemaVersion: 1,
    payload: BrowserExtensionWaitTimeoutPayloadSchema,
  }),
  defineEventType({
    type: 'browser.extension.fallback',
    schemaVersion: 1,
    payload: BrowserExtensionFallbackPayloadSchema,
  }),
  defineEventType({
    type: 'browser.extension.refused',
    schemaVersion: 1,
    payload: BrowserExtensionRefusedPayloadSchema,
  }),
  defineEventType({
    type: 'browser.extension.degraded',
    schemaVersion: 1,
    payload: BrowserExtensionDegradedPayloadSchema,
  }),
  defineEventType({
    type: 'files.opened',
    schemaVersion: 1,
    payload: FilesOpenedPayloadSchema,
  }),
  defineEventType({
    type: 'files.saved',
    schemaVersion: 1,
    payload: FilesSavedPayloadSchema,
  }),
  defineEventType({
    type: 'files.shown',
    schemaVersion: 1,
    payload: FilesShownPayloadSchema,
  }),
  defineEventType({
    type: 'files.edit_refused',
    schemaVersion: 1,
    payload: FilesEditRefusedPayloadSchema,
  }),
  defineEventType({
    type: 'terminal.opened',
    schemaVersion: 1,
    payload: TerminalOpenedPayloadSchema,
  }),
  defineEventType({
    type: 'terminal.closed',
    schemaVersion: 1,
    payload: TerminalClosedPayloadSchema,
  }),
  defineEventType({
    type: 'terminal.denied',
    schemaVersion: 1,
    payload: TerminalDeniedPayloadSchema,
  }),
  defineEventType({
    type: 'terminal.tool_used',
    schemaVersion: 1,
    payload: TerminalToolUsedPayloadSchema,
  }),
  defineEventType({
    type: 'terminal.degraded',
    schemaVersion: 1,
    payload: TerminalDegradedPayloadSchema,
  }),
  defineEventType({
    type: 'terminal.socket_closed',
    schemaVersion: 1,
    payload: TerminalSocketClosedPayloadSchema,
  }),
  defineEventType({
    type: 'dictation.started',
    schemaVersion: 1,
    payload: DictationStartedPayloadSchema,
  }),
  defineEventType({
    type: 'dictation.stopped',
    schemaVersion: 1,
    payload: DictationStoppedPayloadSchema,
  }),
  defineEventType({
    type: 'dictation.failed',
    schemaVersion: 1,
    payload: DictationFailedPayloadSchema,
  }),
  defineEventType({
    type: 'dictation.fallback',
    schemaVersion: 1,
    payload: DictationFallbackPayloadSchema,
  }),
  defineEventType({
    type: 'workspace.integrated',
    schemaVersion: 1,
    payload: WorkspaceIntegratedPayloadSchema,
  }),
  defineEventType({
    type: 'workspace.integration_failed',
    schemaVersion: 1,
    payload: WorkspaceIntegrationFailedPayloadSchema,
  }),
  defineEventType({
    type: 'delivery.completed',
    schemaVersion: 1,
    payload: DeliveryCompletedPayloadSchema,
  }),
  defineEventType({
    type: 'delivery.held',
    schemaVersion: 1,
    payload: DeliveryHeldPayloadSchema,
  }),
  // The delivery by a tool of a plugin (Phase 11c, P9, D4).
  defineEventType({
    type: 'delivery.applied',
    schemaVersion: 1,
    payload: DeliveryAppliedPayloadSchema,
  }),
  defineEventType({
    type: 'delivery.apply_failed',
    schemaVersion: 1,
    payload: DeliveryApplyFailedPayloadSchema,
  }),
  defineEventType({
    type: 'delivery.undone',
    schemaVersion: 1,
    payload: DeliveryUndonePayloadSchema,
  }),
  defineEventType({
    type: 'delivery.undo_failed',
    schemaVersion: 1,
    payload: DeliveryUndoFailedPayloadSchema,
  }),
  // The `Notifier` port (Phase 9b, P3): one event for each delivery tried.
  defineEventType({
    type: 'notification.sent',
    schemaVersion: 1,
    payload: NotificationSentPayloadSchema,
  }),
  defineEventType({
    type: 'notification.failed',
    schemaVersion: 1,
    payload: NotificationFailedPayloadSchema,
  }),
  // The tasks on the workflow engine (Phase 9b, P8).
  defineEventType({
    type: 'task.definition.saved',
    schemaVersion: 1,
    payload: TaskDefinitionSavedPayloadSchema,
  }),
  defineEventType({
    type: 'task.definition.pruned',
    schemaVersion: 1,
    payload: TaskDefinitionPrunedPayloadSchema,
  }),
  defineEventType({
    type: 'task.rehearsal.finished',
    schemaVersion: 1,
    payload: TaskRehearsalFinishedPayloadSchema,
  }),
  defineEventType({
    type: 'task.draft.proposed',
    schemaVersion: 1,
    payload: TaskDraftProposedPayloadSchema,
  }),
  defineEventType({
    type: 'task.draft.cancelled',
    schemaVersion: 1,
    payload: TaskDraftCancelledPayloadSchema,
  }),
  defineEventType({
    type: 'task.promotion.confirmed',
    schemaVersion: 1,
    payload: TaskPromotionConfirmedPayloadSchema,
  }),
  defineEventType({
    type: 'task.run.started',
    schemaVersion: 1,
    payload: TaskRunStartedPayloadSchema,
  }),
  defineEventType({
    type: 'task.run.finished',
    schemaVersion: 1,
    payload: TaskRunFinishedPayloadSchema,
  }),
  defineEventType({
    type: 'task.run.refused',
    schemaVersion: 1,
    payload: TaskRunRefusedPayloadSchema,
  }),
  defineEventType({
    type: 'task.run.artifact_missing',
    schemaVersion: 1,
    payload: TaskRunArtifactMissingPayloadSchema,
  }),
  defineEventType({
    type: 'task.run.pruned',
    schemaVersion: 1,
    payload: TaskRunPrunedPayloadSchema,
  }),
  // A `code` step of a task run failed and the Director judges it (Phase 9b, P14).
  defineEventType({
    type: 'task.step.failed',
    schemaVersion: 1,
    payload: TaskStepFailedPayloadSchema,
  }),
  defineEventType({
    type: 'task.step.judged',
    schemaVersion: 1,
    payload: TaskStepJudgedPayloadSchema,
  }),
  defineEventType({
    type: 'directive.created',
    schemaVersion: 1,
    payload: DirectiveCreatedPayloadSchema,
  }),
  defineEventType({
    type: 'directive.activated',
    schemaVersion: 1,
    payload: DirectiveActivatedPayloadSchema,
  }),
  defineEventType({
    type: 'directive.validity_changed',
    schemaVersion: 1,
    payload: DirectiveValidityChangedPayloadSchema,
  }),
  defineEventType({
    type: 'directive.expiring',
    schemaVersion: 1,
    payload: DirectiveExpiringPayloadSchema,
  }),
  defineEventType({
    type: 'directive.expired',
    schemaVersion: 1,
    payload: DirectiveExpiredPayloadSchema,
  }),
  defineEventType({
    type: 'directive.revoked',
    schemaVersion: 1,
    payload: DirectiveRevokedPayloadSchema,
  }),
  defineEventType({
    type: 'directive.suspended',
    schemaVersion: 1,
    payload: DirectiveSuspendedPayloadSchema,
  }),
  defineEventType({ type: 'idea.added', schemaVersion: 1, payload: IdeaAddedPayloadSchema }),
  defineEventType({ type: 'idea.grouped', schemaVersion: 1, payload: IdeaGroupedPayloadSchema }),
  defineEventType({
    type: 'idea.play_opened',
    schemaVersion: 1,
    payload: IdeaPlayOpenedPayloadSchema,
  }),
  defineEventType({
    type: 'idea.discarded',
    schemaVersion: 1,
    payload: IdeaDiscardedPayloadSchema,
  }),
  defineEventType({ type: 'idea.deferred', schemaVersion: 1, payload: IdeaDeferredPayloadSchema }),
  defineEventType({ type: 'idea.done', schemaVersion: 1, payload: IdeaDonePayloadSchema }),
  defineEventType({ type: 'idea.returned', schemaVersion: 1, payload: IdeaReturnedPayloadSchema }),
  defineEventType({
    type: 'idea.queue_held',
    schemaVersion: 1,
    payload: IdeaQueueHeldPayloadSchema,
  }),
  defineEventType({ type: 'profile.added', schemaVersion: 1, payload: ProfileAddedPayloadSchema }),
  defineEventType({
    type: 'profile.notice_accepted',
    schemaVersion: 1,
    payload: ProfileNoticeAcceptedPayloadSchema,
  }),
  defineEventType({
    type: 'profile.notice_shown',
    schemaVersion: 1,
    payload: ProfileNoticeShownPayloadSchema,
  }),
  defineEventType({
    type: 'profile.draining',
    schemaVersion: 1,
    payload: ProfileDrainingPayloadSchema,
  }),
  defineEventType({
    type: 'profile.drained',
    schemaVersion: 1,
    payload: ProfileDrainedPayloadSchema,
  }),
  defineEventType({
    type: 'profile.removed',
    schemaVersion: 1,
    payload: ProfileRemovedPayloadSchema,
  }),
  defineEventType({
    type: 'scenario.created',
    schemaVersion: 1,
    payload: ScenarioCreatedPayloadSchema,
  }),
  defineEventType({
    type: 'project.repo_initialized',
    schemaVersion: 1,
    payload: ProjectRepoInitializedPayloadSchema,
  }),
  defineEventType({
    type: 'scenario.attachment_added',
    schemaVersion: 1,
    payload: ScenarioAttachmentAddedPayloadSchema,
  }),
  defineEventType({
    type: 'scenario.director_slept',
    schemaVersion: 1,
    payload: ScenarioDirectorSleptPayloadSchema,
  }),
  defineEventType({
    type: 'scenario.director_woke',
    schemaVersion: 1,
    payload: ScenarioDirectorWokePayloadSchema,
  }),
  defineEventType({
    type: 'scenario.director_switched',
    schemaVersion: 1,
    payload: ScenarioDirectorSwitchedPayloadSchema,
  }),
  defineEventType({
    type: 'scenario.chat_transitioned',
    schemaVersion: 1,
    payload: ScenarioChatTransitionedPayloadSchema,
  }),
  defineEventType({
    type: 'scenario.system_message',
    schemaVersion: 1,
    payload: ScenarioSystemMessagePayloadSchema,
  }),
  defineEventType({ type: 'quota.updated', schemaVersion: 1, payload: QuotaUpdatedPayloadSchema }),
  defineEventType({
    type: 'quota.near_limit',
    schemaVersion: 1,
    payload: QuotaNearLimitPayloadSchema,
  }),
  defineEventType({
    type: 'quota.exhausted',
    schemaVersion: 1,
    payload: QuotaExhaustedPayloadSchema,
  }),
  defineEventType({
    type: 'quota.restored',
    schemaVersion: 1,
    payload: QuotaRestoredPayloadSchema,
  }),
  defineEventType({
    type: 'budget.restored',
    schemaVersion: 1,
    payload: BudgetRestoredPayloadSchema,
  }),
  defineEventType({
    type: 'budget.warning',
    schemaVersion: 1,
    payload: BudgetWarningPayloadSchema,
  }),
  defineEventType({
    type: 'budget.exceeded',
    schemaVersion: 1,
    payload: BudgetExceededPayloadSchema,
  }),
  defineEventType({
    type: 'budget.unknown_cost',
    schemaVersion: 1,
    payload: BudgetUnknownCostPayloadSchema,
  }),
  defineEventType({
    type: 'usage.recorded',
    schemaVersion: 1,
    payload: UsageRecordedPayloadSchema,
  }),
  defineEventType({
    type: 'executor.selected',
    schemaVersion: 2,
    payload: ExecutorSelectedPayloadSchema,
  }),
  defineEventType({
    type: 'scenario.director_waiting',
    schemaVersion: 1,
    payload: ScenarioDirectorWaitingPayloadSchema,
  }),
  defineEventType({
    type: 'scenario.director_resumed',
    schemaVersion: 1,
    payload: ScenarioDirectorResumedPayloadSchema,
  }),
  defineEventType({
    type: 'demand.waiting',
    schemaVersion: 1,
    payload: DemandWaitingPayloadSchema,
  }),
  defineEventType({
    type: 'demand.resumed',
    schemaVersion: 1,
    payload: DemandResumedPayloadSchema,
  }),
  defineEventType({
    type: 'wait.started',
    schemaVersion: 1,
    payload: WaitStartedPayloadSchema,
  }),
  defineEventType({
    type: 'wait.ended',
    schemaVersion: 1,
    payload: WaitEndedPayloadSchema,
  }),
  defineEventType({
    type: 'play.notice',
    schemaVersion: 1,
    payload: PlayNoticePayloadSchema,
  }),
  defineEventType({
    type: 'quota.probe_failed',
    schemaVersion: 1,
    payload: QuotaProbeFailedPayloadSchema,
  }),
  defineEventType({
    type: 'quota.signal_dropped',
    schemaVersion: 1,
    payload: QuotaSignalDroppedPayloadSchema,
  }),
  defineEventType({
    type: 'usage.notice',
    schemaVersion: 1,
    payload: UsageNoticePayloadSchema,
  }),
  defineEventType({
    type: 'profile.warning',
    schemaVersion: 1,
    payload: ProfileWarningPayloadSchema,
  }),
  defineEventType({
    type: 'profile.exec.started',
    schemaVersion: 1,
    payload: ProfileExecStartedPayloadSchema,
  }),
  defineEventType({
    type: 'profile.exec.ended',
    schemaVersion: 1,
    payload: ProfileExecEndedPayloadSchema,
  }),
  defineEventType({
    type: 'profile.shims.synced',
    schemaVersion: 1,
    payload: ProfileShimsSyncedPayloadSchema,
  }),
  defineEventType({
    type: 'profile.shims.rc_changed',
    schemaVersion: 1,
    payload: ProfileShimsRcChangedPayloadSchema,
  }),
  defineEventType({
    type: 'profile.login.started',
    schemaVersion: 1,
    payload: ProfileLoginStartedPayloadSchema,
  }),
  defineEventType({
    type: 'profile.login.completed',
    schemaVersion: 1,
    payload: ProfileLoginCompletedPayloadSchema,
  }),
  defineEventType({
    type: 'profile.login.failed',
    schemaVersion: 1,
    payload: ProfileLoginFailedPayloadSchema,
  }),
  defineEventType({
    type: 'profile.login.skipped',
    schemaVersion: 1,
    payload: ProfileLoginSkippedPayloadSchema,
  }),
  defineEventType({
    type: 'executor.changed',
    schemaVersion: 1,
    payload: ExecutorChangedPayloadSchema,
  }),
  defineEventType({
    type: 'executor.effort_changed',
    schemaVersion: 1,
    payload: ExecutorEffortChangedPayloadSchema,
  }),
  defineEventType({
    type: 'daemon.notice',
    schemaVersion: 1,
    payload: DaemonNoticePayloadSchema,
  }),
  defineEventType({
    type: 'recovery.notice',
    schemaVersion: 1,
    payload: RecoveryNoticePayloadSchema,
  }),
  defineEventType({
    type: 'scenario.notice',
    schemaVersion: 1,
    payload: ScenarioNoticePayloadSchema,
  }),
  defineEventType({
    type: 'telemetry.store_reset',
    schemaVersion: 1,
    payload: TelemetryStoreResetPayloadSchema,
  }),
  defineEventType({
    type: 'telemetry.receiver_started',
    schemaVersion: 1,
    payload: TelemetryReceiverStartedPayloadSchema,
  }),
  defineEventType({
    type: 'telemetry.batch_rejected',
    schemaVersion: 1,
    payload: TelemetryBatchRejectedPayloadSchema,
  }),
  defineEventType({
    type: 'telemetry.redacted',
    schemaVersion: 1,
    payload: TelemetryRedactedPayloadSchema,
  }),
  defineEventType({
    type: 'telemetry.export_failed',
    schemaVersion: 1,
    payload: TelemetryExportFailedPayloadSchema,
  }),
  defineEventType({
    type: 'telemetry.purged',
    schemaVersion: 1,
    payload: TelemetryPurgedPayloadSchema,
  }),
  defineEventType({
    type: 'api.started',
    schemaVersion: 1,
    payload: ApiStartedPayloadSchema,
  }),
  defineEventType({
    type: 'api.client_rejected',
    schemaVersion: 1,
    payload: ApiClientRejectedPayloadSchema,
  }),
  defineEventType({
    type: 'api.stream_lagged',
    schemaVersion: 1,
    payload: ApiStreamLaggedPayloadSchema,
  }),
  defineEventType({
    type: 'scenario.decision_answered',
    schemaVersion: 1,
    payload: ScenarioDecisionAnsweredPayloadSchema,
  }),
  defineEventType({
    type: 'config.edited',
    schemaVersion: 1,
    payload: ConfigEditedPayloadSchema,
  }),
  defineEventType({
    type: 'config.changed',
    schemaVersion: 1,
    payload: ConfigChangedPayloadSchema,
  }),
  defineEventType({
    type: 'prompt.queued',
    schemaVersion: 1,
    payload: PromptQueuedPayloadSchema,
  }),
  defineEventType({
    type: 'chat.director_reply',
    schemaVersion: 1,
    payload: ChatDirectorReplyPayloadSchema,
  }),
  defineEventType({
    type: 'chat.director_silent',
    schemaVersion: 1,
    payload: ChatDirectorSilentPayloadSchema,
  }),
  defineEventType({
    type: 'chat.ask',
    schemaVersion: 1,
    payload: ChatAskPayloadSchema,
  }),
  defineEventType({
    type: 'chat.ask_closed',
    schemaVersion: 1,
    payload: ChatAskClosedPayloadSchema,
  }),
  defineEventType({
    type: 'chat.message_deduplicated',
    schemaVersion: 1,
    payload: ChatMessageDeduplicatedPayloadSchema,
  }),
  defineEventType({
    type: 'chat.shell_command.started',
    schemaVersion: 1,
    payload: ShellCommandStartedPayloadSchema,
  }),
  defineEventType({
    type: 'chat.shell_command.finished',
    schemaVersion: 1,
    payload: ShellCommandFinishedPayloadSchema,
  }),
  defineEventType({
    type: 'direct.session.opened',
    schemaVersion: 1,
    payload: DirectSessionOpenedPayloadSchema,
  }),
  defineEventType({
    type: 'direct.session.message',
    schemaVersion: 1,
    payload: DirectSessionMessagePayloadSchema,
  }),
  defineEventType({
    type: 'direct.session.tool',
    schemaVersion: 1,
    payload: DirectSessionToolPayloadSchema,
  }),
  defineEventType({
    type: 'direct.session.permission',
    schemaVersion: 1,
    payload: DirectSessionPermissionPayloadSchema,
  }),
  defineEventType({
    type: 'direct.session.command',
    schemaVersion: 1,
    payload: DirectSessionCommandPayloadSchema,
  }),
  defineEventType({
    type: 'direct.session.turn_finished',
    schemaVersion: 1,
    payload: DirectSessionTurnFinishedPayloadSchema,
  }),
  defineEventType({
    type: 'direct.session.closed',
    schemaVersion: 1,
    payload: DirectSessionClosedPayloadSchema,
  }),
  defineEventType({
    type: 'direct.session.promoted',
    schemaVersion: 1,
    payload: DirectSessionPromotedPayloadSchema,
  }),
  defineEventType({
    type: 'direct.session.refused',
    schemaVersion: 1,
    payload: DirectSessionRefusedPayloadSchema,
  }),
  defineEventType({
    type: 'api.chat_closed',
    schemaVersion: 1,
    payload: ApiChatClosedPayloadSchema,
  }),
  defineEventType({
    type: 'api.chat_message_dropped',
    schemaVersion: 1,
    payload: ApiChatMessageDroppedPayloadSchema,
  }),
  defineEventType({
    type: 'layout.adjusted',
    schemaVersion: 1,
    payload: LayoutAdjustedPayloadSchema,
  }),
  defineEventType({
    type: 'layout.changed',
    schemaVersion: 1,
    payload: LayoutChangedPayloadSchema,
  }),
  defineEventType({ type: 'setup.started', schemaVersion: 1, payload: SetupStartedPayloadSchema }),
  defineEventType({ type: 'setup.step', schemaVersion: 1, payload: SetupStepPayloadSchema }),
  defineEventType({ type: 'setup.back', schemaVersion: 1, payload: SetupBackPayloadSchema }),
  defineEventType({
    type: 'setup.confirmed',
    schemaVersion: 1,
    payload: SetupConfirmedPayloadSchema,
  }),
  defineEventType({
    type: 'setup.cancelled',
    schemaVersion: 1,
    payload: SetupCancelledPayloadSchema,
  }),
  defineEventType({
    type: 'setup.preset_models_unavailable',
    schemaVersion: 1,
    payload: SetupPresetModelsUnavailablePayloadSchema,
  }),
  defineEventType({
    type: 'decision.created',
    schemaVersion: 1,
    payload: DecisionCreatedPayloadSchema,
  }),
  defineEventType({
    type: 'decision.answered',
    schemaVersion: 1,
    payload: DecisionAnsweredPayloadSchema,
  }),
  defineEventType({
    type: 'scenario.archived',
    schemaVersion: 1,
    payload: ScenarioArchivedPayloadSchema,
  }),
  defineEventType({
    type: 'demand.transitioned',
    schemaVersion: 1,
    payload: DemandTransitionedPayloadSchema,
  }),
  defineEventType({
    type: 'atif.exported',
    schemaVersion: 1,
    payload: AtifExportedPayloadSchema,
  }),
  defineEventType({
    type: 'atif.export_failed',
    schemaVersion: 1,
    payload: AtifExportFailedPayloadSchema,
  }),
  defineEventType({
    type: 'note.posted',
    schemaVersion: 1,
    payload: NotePostedPayloadSchema,
  }),
  defineEventType({
    type: 'collab.limit_reached',
    schemaVersion: 1,
    payload: CollabLimitReachedPayloadSchema,
  }),
  defineEventType({
    type: 'actor.question',
    schemaVersion: 1,
    payload: ActorQuestionPayloadSchema,
  }),
  defineEventType({
    type: 'actor.answer',
    schemaVersion: 1,
    payload: ActorAnswerPayloadSchema,
  }),
  defineEventType({
    type: 'actor.question_timeout',
    schemaVersion: 1,
    payload: ActorQuestionTimeoutPayloadSchema,
  }),
  defineEventType({
    type: 'supervision.signal',
    schemaVersion: 1,
    payload: SupervisionSignalPayloadSchema,
  }),
  defineEventType({
    type: 'supervision.warning',
    schemaVersion: 1,
    payload: SupervisionWarningPayloadSchema,
  }),
  defineEventType({
    type: 'supervision.redirect',
    schemaVersion: 1,
    payload: SupervisionRedirectPayloadSchema,
  }),
  defineEventType({
    type: 'supervision.broadcast',
    schemaVersion: 1,
    payload: SupervisionBroadcastPayloadSchema,
  }),
  defineEventType({
    type: 'supervision.status_requested',
    schemaVersion: 1,
    payload: SupervisionStatusRequestedPayloadSchema,
  }),
  defineEventType({
    type: 'supervision.limit_reached',
    schemaVersion: 1,
    payload: SupervisionLimitReachedPayloadSchema,
  }),
  defineEventType({
    type: 'plugin.installed',
    schemaVersion: 1,
    payload: PluginInstalledPayloadSchema,
  }),
  defineEventType({
    type: 'plugin.removed',
    schemaVersion: 1,
    payload: PluginRemovedPayloadSchema,
  }),
  defineEventType({
    type: 'plugin.enabled',
    schemaVersion: 1,
    payload: PluginEnabledPayloadSchema,
  }),
  defineEventType({
    type: 'plugin.disabled',
    schemaVersion: 1,
    payload: PluginDisabledPayloadSchema,
  }),
  defineEventType({
    type: 'plugin.server_started',
    schemaVersion: 1,
    payload: PluginServerStartedPayloadSchema,
  }),
  defineEventType({
    type: 'plugin.server_stopped',
    schemaVersion: 1,
    payload: PluginServerStoppedPayloadSchema,
  }),
  defineEventType({
    type: 'plugin.server_failed',
    schemaVersion: 1,
    payload: PluginServerFailedPayloadSchema,
  }),
  defineEventType({
    type: 'plugin.tool_rejected',
    schemaVersion: 1,
    payload: PluginToolRejectedPayloadSchema,
  }),
  defineEventType({
    type: 'plugin.event_rejected',
    schemaVersion: 1,
    payload: PluginEventRejectedPayloadSchema,
  }),
  defineEventType({
    type: 'plugin.secret_missing',
    schemaVersion: 1,
    payload: PluginSecretMissingPayloadSchema,
  }),
  defineEventType({
    type: 'plugin.panel_truncated',
    schemaVersion: 1,
    payload: PluginPanelTruncatedPayloadSchema,
  }),
  // Phase 11c, P7 (N349): the target a scenario picked has no secret, or is not one of the plugin.
  defineEventType({
    type: 'plugin.target_missing',
    schemaVersion: 1,
    payload: PluginTargetMissingPayloadSchema,
  }),
  defineEventType({
    type: 'daemon.update',
    schemaVersion: 1,
    payload: DaemonUpdatePayloadSchema,
  }),
  // The workflow engine at run time (docs/24 §6; plan of Phase 11b, P2).
  defineEventType({
    type: 'workflow.run.started',
    schemaVersion: 1,
    payload: WorkflowRunStartedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.step.started',
    schemaVersion: 1,
    payload: WorkflowStepStartedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.step.finished',
    schemaVersion: 1,
    payload: WorkflowStepFinishedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.run.finished',
    schemaVersion: 1,
    payload: WorkflowRunFinishedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.run.refused',
    schemaVersion: 1,
    payload: WorkflowRunRefusedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.snapshot_rejected',
    schemaVersion: 1,
    payload: WorkflowSnapshotRejectedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.migrated',
    schemaVersion: 1,
    payload: WorkflowMigratedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.migration_refused',
    schemaVersion: 1,
    payload: WorkflowMigrationRefusedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.play.cancelled',
    schemaVersion: 1,
    payload: WorkflowPlayCancelledPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.play.conductor_lost',
    schemaVersion: 1,
    payload: WorkflowPlayConductorLostPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.push.completed',
    schemaVersion: 1,
    payload: WorkflowPushCompletedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.push.refused',
    schemaVersion: 1,
    payload: WorkflowPushRefusedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.agent.output_invalid',
    schemaVersion: 1,
    payload: WorkflowAgentOutputInvalidPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.code.refused',
    schemaVersion: 1,
    payload: WorkflowCodeRefusedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.code.unconfined',
    schemaVersion: 1,
    payload: WorkflowCodeUnconfinedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.model.schema_invalid',
    schemaVersion: 1,
    payload: WorkflowModelSchemaInvalidPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.delivery.finished',
    schemaVersion: 1,
    payload: WorkflowDeliveryFinishedPayloadSchema,
  }),
  // The limits of a definition (Phase 9b, P5): a run that reached one is stopped.
  defineEventType({
    type: 'limits.exceeded',
    schemaVersion: 1,
    payload: LimitsExceededPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.notified',
    schemaVersion: 1,
    payload: WorkflowNotifiedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.binding.changed',
    schemaVersion: 1,
    payload: WorkflowBindingChangedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.budget_exhausted',
    schemaVersion: 1,
    payload: WorkflowBudgetExhaustedPayloadSchema,
  }),
  // The code host steps and the approval (docs/24 §4 and §9; plan of Phase 11b, P8).
  defineEventType({
    type: 'workflow.approval.requested',
    schemaVersion: 1,
    payload: WorkflowApprovalRequestedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.approval.resolved',
    schemaVersion: 1,
    payload: WorkflowApprovalResolvedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.write.refused',
    schemaVersion: 1,
    payload: WorkflowWriteRefusedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.untrusted.truncated',
    schemaVersion: 1,
    payload: WorkflowUntrustedTruncatedPayloadSchema,
  }),
  // The workflow library (docs/24 §7; plan of Phase 11b, P10e).
  defineEventType({
    type: 'workflow.library.changed',
    schemaVersion: 1,
    payload: WorkflowLibraryChangedPayloadSchema,
  }),
  // The bundles (Phase 11c, P5; they replace the `workflow.package.*` of Phase 11b, D1).
  defineEventType({
    type: 'bundle.installed',
    schemaVersion: 1,
    payload: BundleInstalledPayloadSchema,
  }),
  defineEventType({
    type: 'bundle.updated',
    schemaVersion: 1,
    payload: BundleUpdatedPayloadSchema,
  }),
  defineEventType({
    type: 'bundle.removed',
    schemaVersion: 1,
    payload: BundleRemovedPayloadSchema,
  }),
  defineEventType({
    type: 'bundle.rejected',
    schemaVersion: 1,
    payload: BundleRejectedPayloadSchema,
  }),
  defineEventType({
    type: 'bundle.signature_failed',
    schemaVersion: 1,
    payload: BundleSignatureFailedPayloadSchema,
  }),
  // The plugins a bundle brings (plan of Phase 11c, P6).
  defineEventType({
    type: 'bundle.plugin.installed',
    schemaVersion: 1,
    payload: BundlePluginInstalledPayloadSchema,
  }),
  defineEventType({
    type: 'bundle.plugin.hash_changed',
    schemaVersion: 1,
    payload: BundlePluginHashChangedPayloadSchema,
  }),
  // The triggers of the bindings and the poll loop (docs/24 §8; plan of Phase 11b, P6).
  defineEventType({
    type: 'workflow.trigger.fired',
    schemaVersion: 1,
    payload: WorkflowTriggerFiredPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.trigger.skipped',
    schemaVersion: 1,
    payload: WorkflowTriggerSkippedPayloadSchema,
  }),
  defineEventType({
    type: 'workflow.poll.failed',
    schemaVersion: 1,
    payload: WorkflowPollFailedPayloadSchema,
  }),
  // The role registry at run time (docs/28 D3; plan of Phase 11c, P2).
  defineEventType({
    type: 'role.registered',
    schemaVersion: 1,
    payload: RoleRegisteredPayloadSchema,
  }),
  defineEventType({
    type: 'role.rejected',
    schemaVersion: 1,
    payload: RoleRejectedPayloadSchema,
  }),
  // The behavior of the roles: the ceiling of the effect, the escalation, the config of a role
  // that left (plan of Phase 11c, P3).
  defineEventType({
    type: 'role.effect_denied',
    schemaVersion: 1,
    payload: RoleEffectDeniedPayloadSchema,
  }),
  defineEventType({
    type: 'role.escalation_requested',
    schemaVersion: 1,
    payload: RoleEscalationRequestedPayloadSchema,
  }),
  defineEventType({
    type: 'role.escalation_answered',
    schemaVersion: 1,
    payload: RoleEscalationAnsweredPayloadSchema,
  }),
  defineEventType({
    type: 'role.config_unknown',
    schemaVersion: 1,
    payload: RoleConfigUnknownPayloadSchema,
  }),
  // The layered configuration (docs/28; plan of Phase 11c, P11).
  defineEventType({
    type: 'config.preset.applied',
    schemaVersion: 1,
    payload: ConfigPresetAppliedPayloadSchema,
  }),
  defineEventType({
    type: 'config.layer.shadowed',
    schemaVersion: 1,
    payload: ConfigLayerShadowedPayloadSchema,
  }),
  defineEventType({
    type: 'config.layer.rejected',
    schemaVersion: 1,
    payload: ConfigLayerRejectedPayloadSchema,
  }),
  defineEventType({
    type: 'config.layer.remount_failed',
    schemaVersion: 1,
    payload: ConfigLayerRemountFailedPayloadSchema,
  }),
  // Keeping the machine awake while a scheduled workflow runs (docs/30; plan of Phase 9b, P4).
  defineEventType({
    type: 'schedule.keep_awake_started',
    schemaVersion: 1,
    payload: ScheduleKeepAwakeStartedPayloadSchema,
  }),
  defineEventType({
    type: 'schedule.keep_awake_released',
    schemaVersion: 1,
    payload: ScheduleKeepAwakeReleasedPayloadSchema,
  }),
  defineEventType({
    type: 'schedule.keep_awake_failed',
    schemaVersion: 1,
    payload: ScheduleKeepAwakeFailedPayloadSchema,
  }),
  // The sign-in of the web interface: code, cookie, refusals (plan of Phase 12, P4).
  defineEventType({
    type: 'web.session.opened',
    schemaVersion: 1,
    payload: WebSessionOpenedPayloadSchema,
  }),
  defineEventType({
    type: 'web.session.closed',
    schemaVersion: 1,
    payload: WebSessionClosedPayloadSchema,
  }),
  defineEventType({
    type: 'web.session.rejected',
    schemaVersion: 1,
    payload: WebSessionRejectedPayloadSchema,
  }),
  // The desktop app tells the daemon what happened to it by POST /v1/client-events (plan of Phase 13, P2).
  defineEventType({
    type: 'desktop.started',
    schemaVersion: 1,
    payload: DesktopStartedPayloadSchema,
  }),
  defineEventType({
    type: 'desktop.quit',
    schemaVersion: 1,
    payload: DesktopQuitPayloadSchema,
  }),
  defineEventType({
    type: 'desktop.closed_to_tray',
    schemaVersion: 1,
    payload: DesktopClosedToTrayPayloadSchema,
  }),
  defineEventType({
    type: 'desktop.no_service',
    schemaVersion: 1,
    payload: DesktopNoServicePayloadSchema,
  }),
  defineEventType({
    type: 'desktop.shortcut_unavailable',
    schemaVersion: 1,
    payload: DesktopShortcutUnavailablePayloadSchema,
  }),
  defineEventType({
    type: 'desktop.quick_chat.sent',
    schemaVersion: 1,
    payload: DesktopQuickChatSentPayloadSchema,
  }),
  defineEventType({
    type: 'desktop.quick_chat.rejected',
    schemaVersion: 1,
    payload: DesktopQuickChatRejectedPayloadSchema,
  }),
  defineEventType({
    type: 'desktop.deep_link.opened',
    schemaVersion: 1,
    payload: DesktopDeepLinkOpenedPayloadSchema,
  }),
  defineEventType({
    type: 'desktop.deep_link.rejected',
    schemaVersion: 1,
    payload: DesktopDeepLinkRejectedPayloadSchema,
  }),
  defineEventType({
    type: 'desktop.gpu_fallback',
    schemaVersion: 1,
    payload: DesktopGpuFallbackPayloadSchema,
  }),
  // Situations that the app only logged before; each is also an event (plan of Phase 13, P8b).
  defineEventType({
    type: 'desktop.tray_unavailable',
    schemaVersion: 1,
    payload: DesktopTrayUnavailablePayloadSchema,
  }),
  defineEventType({
    type: 'desktop.navigation_blocked',
    schemaVersion: 1,
    payload: DesktopNavigationBlockedPayloadSchema,
  }),
  defineEventType({
    type: 'desktop.config_unreadable',
    schemaVersion: 1,
    payload: DesktopConfigUnreadablePayloadSchema,
  }),
  defineEventType({
    type: 'desktop.event_stream_failed',
    schemaVersion: 1,
    payload: DesktopEventStreamFailedPayloadSchema,
  }),
  defineEventType({
    type: 'desktop.presence_unavailable',
    schemaVersion: 1,
    payload: DesktopPresenceUnavailablePayloadSchema,
  }),
  // The window "Sobre o OTheater" (plan of Phase 13, P12; [proposta]).
  defineEventType({
    type: 'desktop.about.rejected',
    schemaVersion: 1,
    payload: DesktopAboutRejectedPayloadSchema,
  }),
  defineEventType({
    type: 'desktop.about.load_failed',
    schemaVersion: 1,
    payload: DesktopAboutLoadFailedPayloadSchema,
  }),
  defineEventType({
    type: 'desktop.about.state_failed',
    schemaVersion: 1,
    payload: DesktopAboutStateFailedPayloadSchema,
  }),
  // Written by the daemon (not by the app): the update asks the open app to quit (plan of Phase 13, P8).
  defineEventType({
    type: 'desktop.update.quit_requested',
    schemaVersion: 1,
    payload: DesktopUpdateQuitRequestedPayloadSchema,
  }),
  // The remote API: the VPN and proxy modes, the certificate, the pairing and the devices (plan of Phase 12, P18a).
  defineEventType({
    type: 'api.remote.started',
    schemaVersion: 1,
    payload: ApiRemoteStartedPayloadSchema,
  }),
  defineEventType({
    type: 'api.remote.degraded',
    schemaVersion: 1,
    payload: ApiRemoteDegradedPayloadSchema,
  }),
  defineEventType({
    type: 'api.tls.generated',
    schemaVersion: 1,
    payload: ApiTlsGeneratedPayloadSchema,
  }),
  defineEventType({
    type: 'api.pair.issued',
    schemaVersion: 1,
    payload: ApiPairIssuedPayloadSchema,
  }),
  defineEventType({
    type: 'api.pair.completed',
    schemaVersion: 1,
    payload: ApiPairCompletedPayloadSchema,
  }),
  defineEventType({
    type: 'api.pair.rejected',
    schemaVersion: 1,
    payload: ApiPairRejectedPayloadSchema,
  }),
  defineEventType({
    type: 'api.pair.throttled',
    schemaVersion: 1,
    payload: ApiPairThrottledPayloadSchema,
  }),
  defineEventType({
    type: 'api.device.revoked',
    schemaVersion: 1,
    payload: ApiDeviceRevokedPayloadSchema,
  }),
  // The autodiscovery of the daemons on the tailnet (plan of Phase 12, P19).
  defineEventType({
    type: 'discovery.found',
    schemaVersion: 1,
    payload: DiscoveryFoundPayloadSchema,
  }),
  defineEventType({
    type: 'discovery.lost',
    schemaVersion: 1,
    payload: DiscoveryLostPayloadSchema,
  }),
  defineEventType({
    type: 'discovery.rejected',
    schemaVersion: 1,
    payload: DiscoveryRejectedPayloadSchema,
  }),
  defineEventType({
    type: 'discovery.unavailable',
    schemaVersion: 1,
    payload: DiscoveryUnavailablePayloadSchema,
  }),
  defineEventType({
    type: 'discovery.available',
    schemaVersion: 1,
    payload: DiscoveryAvailablePayloadSchema,
  }),
  // A scenario made from a template of a bundle (plan of Phase 11c, P8).
  defineEventType({
    type: 'scenario.template.applied',
    schemaVersion: 1,
    payload: ScenarioTemplateAppliedPayloadSchema,
  }),
  // The layered prompts (plan of Phase 11c, P4).
  defineEventType({
    type: 'prompt.layer_applied',
    schemaVersion: 1,
    payload: PromptLayerAppliedPayloadSchema,
  }),
  defineEventType({
    type: 'prompt.fallback',
    schemaVersion: 1,
    payload: PromptFallbackPayloadSchema,
  }),
  // The edition of a distribution, in data (plan of Phase 11c, P12).
  defineEventType({
    type: 'edition.loaded',
    schemaVersion: 1,
    payload: EditionLoadedPayloadSchema,
  }),
  defineEventType({
    type: 'edition.invalid',
    schemaVersion: 1,
    payload: EditionInvalidPayloadSchema,
  }),
  defineEventType({
    type: 'edition.preinstalled',
    schemaVersion: 1,
    payload: EditionPreinstalledPayloadSchema,
  }),
  defineEventType({
    type: 'edition.preinstall_failed',
    schemaVersion: 1,
    payload: EditionPreinstallFailedPayloadSchema,
  }),
  // The documents of a bundle (plan of Phase 11c, P10).
  defineEventType({
    type: 'bundle.docs.read',
    schemaVersion: 1,
    payload: BundleDocsReadPayloadSchema,
  }),
  defineEventType({
    type: 'bundle.docs.denied',
    schemaVersion: 1,
    payload: BundleDocsDeniedPayloadSchema,
  }),
  defineEventType({
    type: 'bundle.docs.limit_reached',
    schemaVersion: 1,
    payload: BundleDocsLimitReachedPayloadSchema,
  }),
  // The MCP server and the long calls (plan of Phase 11c, P13, N336).
  defineEventType({
    type: 'mcp.task.started',
    schemaVersion: 1,
    payload: McpTaskStartedPayloadSchema,
  }),
  defineEventType({
    type: 'mcp.task.input_required',
    schemaVersion: 1,
    payload: McpTaskInputRequiredPayloadSchema,
  }),
  defineEventType({
    type: 'mcp.task.finished',
    schemaVersion: 1,
    payload: McpTaskFinishedPayloadSchema,
  }),
  defineEventType({
    type: 'mcp.elicitation.answered',
    schemaVersion: 1,
    payload: McpElicitationAnsweredPayloadSchema,
  }),
  defineEventType({
    type: 'mcp.skills.digest_mismatch',
    schemaVersion: 1,
    payload: McpSkillsDigestMismatchPayloadSchema,
  }),
  // The drafts of the `bundle-author` workflow (plan of Phase 11c, P15).
  defineEventType({
    type: 'bundle.draft.created',
    schemaVersion: 1,
    payload: BundleDraftCreatedPayloadSchema,
  }),
  defineEventType({
    type: 'bundle.draft.invalid',
    schemaVersion: 1,
    payload: BundleDraftInvalidPayloadSchema,
  }),
  // A decision nobody answered (plan of Phase 9b, P7, N362).
  defineEventType({
    type: 'decision.unattended',
    schemaVersion: 1,
    payload: DecisionUnattendedPayloadSchema,
  }),
  // The wake-up trigger of the operating system (plan of Phase 9b, P9).
  defineEventType({
    type: 'schedule.os_trigger_set',
    schemaVersion: 1,
    payload: ScheduleOsTriggerSetPayloadSchema,
  }),
  defineEventType({
    type: 'schedule.os_trigger_failed',
    schemaVersion: 1,
    payload: ScheduleOsTriggerFailedPayloadSchema,
  }),
  // The request for the administrator of `ot service install` (plan of Phase 10b, P2).
  defineEventType({
    type: 'service.elevation_requested',
    schemaVersion: 1,
    payload: ServiceElevationRequestedPayloadSchema,
  }),
  defineEventType({
    type: 'service.elevation_failed',
    schemaVersion: 1,
    payload: ServiceElevationFailedPayloadSchema,
  }),
  // The real Windows service in the SCM (plan of Phase 12, P23c; N413).
  defineEventType({
    type: 'service.scm_installed',
    schemaVersion: 1,
    payload: ServiceScmInstalledPayloadSchema,
  }),
  defineEventType({
    type: 'service.scm_uninstalled',
    schemaVersion: 1,
    payload: ServiceScmUninstalledPayloadSchema,
  }),
  defineEventType({
    type: 'service.scm_password_changed',
    schemaVersion: 1,
    payload: ServiceScmPasswordChangedPayloadSchema,
  }),
  defineEventType({
    type: 'service.scm_fallback',
    schemaVersion: 1,
    payload: ServiceScmFallbackPayloadSchema,
  }),
  defineEventType({
    type: 'service.scm_warning',
    schemaVersion: 1,
    payload: ServiceScmWarningPayloadSchema,
  }),
  defineEventType({
    type: 'service.scm_failed',
    schemaVersion: 1,
    payload: ServiceScmFailedPayloadSchema,
  }),
  defineEventType({
    type: 'service.scm_host_event',
    schemaVersion: 1,
    payload: ServiceScmHostEventPayloadSchema,
  }),
  // The vault opened at the start of the daemon, and how (plan of Phase 10b, P3).
  defineEventType({
    type: 'vault.unlocked',
    schemaVersion: 1,
    payload: VaultUnlockedPayloadSchema,
  }),
  // The scheduler: what came of each moment of a schedule (plan of Phase 9b, P6).
  defineEventType({
    type: 'schedule.fired',
    schemaVersion: 1,
    payload: ScheduleFiredPayloadSchema,
  }),
  defineEventType({
    type: 'schedule.skipped',
    schemaVersion: 1,
    payload: ScheduleSkippedPayloadSchema,
  }),
  defineEventType({
    type: 'schedule.deferred',
    schemaVersion: 1,
    payload: ScheduleDeferredPayloadSchema,
  }),
  defineEventType({
    type: 'schedule.missed',
    schemaVersion: 1,
    payload: ScheduleMissedPayloadSchema,
  }),
  defineEventType({
    type: 'schedule.run_started',
    schemaVersion: 1,
    payload: ScheduleRunStartedPayloadSchema,
  }),
  defineEventType({
    type: 'schedule.run_finished',
    schemaVersion: 1,
    payload: ScheduleRunFinishedPayloadSchema,
  }),
  defineEventType({
    type: 'schedule.run_failed',
    schemaVersion: 1,
    payload: ScheduleRunFailedPayloadSchema,
  }),
  defineEventType({
    type: 'schedule.created',
    schemaVersion: 1,
    payload: ScheduleCreatedPayloadSchema,
  }),
  defineEventType({
    type: 'schedule.updated',
    schemaVersion: 1,
    payload: ScheduleUpdatedPayloadSchema,
  }),
  defineEventType({
    type: 'schedule.paused',
    schemaVersion: 1,
    payload: SchedulePausedPayloadSchema,
  }),
  defineEventType({
    type: 'schedule.resumed',
    schemaVersion: 1,
    payload: ScheduleResumedPayloadSchema,
  }),
  defineEventType({
    type: 'schedule.deleted',
    schemaVersion: 1,
    payload: ScheduleDeletedPayloadSchema,
  }),
] as const;

type DaemonEventDefinition = (typeof DAEMON_EVENT_DEFINITIONS)[number];

/** Registry of the daemon's own event types, derived from {@link DAEMON_EVENT_DEFINITIONS}. */
export const DAEMON_EVENT_TYPES = Object.fromEntries(
  DAEMON_EVENT_DEFINITIONS.map((definition) => [
    definition.type,
    { schemaVersion: definition.schemaVersion, payload: definition.payload },
  ]),
) as {
  readonly [D in DaemonEventDefinition as D['type']]: {
    readonly schemaVersion: number;
    readonly payload: D['payload'];
  };
};

/** The event registry of the daemon's own types. */
const DAEMON_EVENT_REGISTRY = createEventRegistry(DAEMON_EVENT_DEFINITIONS);

export type DaemonEventType = keyof typeof DAEMON_EVENT_TYPES;

export type DaemonEventPayloads = {
  [T in DaemonEventType]: z.infer<(typeof DAEMON_EVENT_TYPES)[T]['payload']>;
};

export type DaemonStartedPayload = DaemonEventPayloads['daemon.started'];
export type DaemonStoppedPayload = DaemonEventPayloads['daemon.stopped'];
export type DaemonBackupPayload = DaemonEventPayloads['daemon.backup'];
export type DaemonRecoveredPayload = DaemonEventPayloads['daemon.recovered'];
export type SessionOpenedPayload = DaemonEventPayloads['session.opened'];
export type SessionUpdatePayload = DaemonEventPayloads['session.update'];
export type SessionPromptFinishedPayload = DaemonEventPayloads['session.prompt_finished'];
export type SessionInterruptedPayload = DaemonEventPayloads['session.interrupted'];
export type SessionResumedPayload = DaemonEventPayloads['session.resumed'];
export type SessionHandoffPayload = DaemonEventPayloads['session.handoff'];
export type SessionHandoffFailedPayload = DaemonEventPayloads['session.handoff_failed'];
export type SessionProcessesLeftPayload = DaemonEventPayloads['session.processes_left'];
export type AttemptCheckpointFailedPayload = DaemonEventPayloads['attempt.checkpoint_failed'];
export type AttemptAbortedPayload = DaemonEventPayloads['attempt.aborted'];
export type AttemptResetWaitStartedPayload = DaemonEventPayloads['attempt.reset_wait_started'];
export type AttemptResetWaitEndedPayload = DaemonEventPayloads['attempt.reset_wait_ended'];
export type SessionCancelEscalatedPayload = DaemonEventPayloads['session.cancel_escalated'];
export type SessionTurnTimeoutPayload = DaemonEventPayloads['session.turn_timeout'];
export type SessionClosedPayload = DaemonEventPayloads['session.closed'];
export type PermissionAskedPayload = DaemonEventPayloads['permission.asked'];
export type PermissionAnsweredPayload = DaemonEventPayloads['permission.answered'];
export type PermissionRequestedPayload = DaemonEventPayloads['permission.requested'];
export type PermissionGrantedPayload = DaemonEventPayloads['permission.granted'];
export type PermissionDeniedPayload = DaemonEventPayloads['permission.denied'];
export type PermissionExpiredPayload = DaemonEventPayloads['permission.expired'];
export type AttemptCheckpointPayload = DaemonEventPayloads['attempt.checkpoint'];
export type AttemptSubmittedPayload = DaemonEventPayloads['attempt.submitted'];
export type AttemptSubmitFailedPayload = DaemonEventPayloads['attempt.submit_failed'];
export type AttemptPausedPayload = DaemonEventPayloads['attempt.paused'];
export type AttemptResumedPayload = DaemonEventPayloads['attempt.resumed'];
export type AttemptCancelledPayload = DaemonEventPayloads['attempt.cancelled'];
export type ToolCalledPayload = DaemonEventPayloads['tool.called'];
export type ToolFinishedPayload = DaemonEventPayloads['tool.finished'];
export type TerminalOutputEventPayload = DaemonEventPayloads['terminal.output'];
export type BrowserActionPayload = DaemonEventPayloads['browser.action'];
export type BrowserRefusedPayload = DaemonEventPayloads['browser.refused'];
export type BrowserApprovalPayload = DaemonEventPayloads['browser.approval'];
export type BrowserScreenStartedPayload = DaemonEventPayloads['browser.screen.started'];
export type BrowserScreenStoppedPayload = DaemonEventPayloads['browser.screen.stopped'];
export type BrowserScreenDeniedPayload = DaemonEventPayloads['browser.screen.denied'];
export type BrowserScreenDegradedPayload = DaemonEventPayloads['browser.screen.degraded'];
export type BrowserScreenSocketClosedPayload = DaemonEventPayloads['browser.screen.socket_closed'];
export type BrowserControlChangedPayload = DaemonEventPayloads['browser.control.changed'];
export type BrowserAnnotationAddedPayload = DaemonEventPayloads['browser.annotation.added'];
export type BrowserExtensionPairedPayload = DaemonEventPayloads['browser.extension.paired'];
export type BrowserExtensionConnectedPayload = DaemonEventPayloads['browser.extension.connected'];
export type BrowserExtensionDisconnectedPayload =
  DaemonEventPayloads['browser.extension.disconnected'];
export type BrowserExtensionStoppedPayload = DaemonEventPayloads['browser.extension.stopped'];
export type BrowserExtensionWaitTimeoutPayload =
  DaemonEventPayloads['browser.extension.wait_timeout'];
export type BrowserExtensionFallbackPayload = DaemonEventPayloads['browser.extension.fallback'];
export type BrowserExtensionRefusedPayload = DaemonEventPayloads['browser.extension.refused'];
export type BrowserExtensionDegradedPayload = DaemonEventPayloads['browser.extension.degraded'];
export type TerminalOpenedPayload = DaemonEventPayloads['terminal.opened'];
export type TerminalClosedPayload = DaemonEventPayloads['terminal.closed'];
export type TerminalDeniedPayload = DaemonEventPayloads['terminal.denied'];
export type TerminalToolUsedPayload = DaemonEventPayloads['terminal.tool_used'];
export type TerminalDegradedPayload = DaemonEventPayloads['terminal.degraded'];
export type TerminalSocketClosedPayload = DaemonEventPayloads['terminal.socket_closed'];
export type DictationStartedPayload = DaemonEventPayloads['dictation.started'];
export type DictationStoppedPayload = DaemonEventPayloads['dictation.stopped'];
export type DictationFailedPayload = DaemonEventPayloads['dictation.failed'];
export type DictationFallbackPayload = DaemonEventPayloads['dictation.fallback'];
export type FilesOpenedPayload = DaemonEventPayloads['files.opened'];
export type FilesSavedPayload = DaemonEventPayloads['files.saved'];
export type FilesShownPayload = DaemonEventPayloads['files.shown'];
export type FilesEditRefusedPayload = DaemonEventPayloads['files.edit_refused'];
export type WorkspaceIntegratedPayload = DaemonEventPayloads['workspace.integrated'];
export type WorkspaceIntegrationFailedPayload = DaemonEventPayloads['workspace.integration_failed'];
export type DeliveryCompletedPayload = DaemonEventPayloads['delivery.completed'];
export type DeliveryAppliedPayload = DaemonEventPayloads['delivery.applied'];
export type DeliveryApplyFailedPayload = DaemonEventPayloads['delivery.apply_failed'];
export type DeliveryUndonePayload = DaemonEventPayloads['delivery.undone'];
export type DeliveryUndoFailedPayload = DaemonEventPayloads['delivery.undo_failed'];
export type NotificationSentPayload = DaemonEventPayloads['notification.sent'];
export type NotificationFailedPayload = DaemonEventPayloads['notification.failed'];
export type TaskDefinitionSavedPayload = DaemonEventPayloads['task.definition.saved'];
export type TaskDefinitionPrunedPayload = DaemonEventPayloads['task.definition.pruned'];
export type TaskRehearsalFinishedPayload = DaemonEventPayloads['task.rehearsal.finished'];
export type TaskDraftProposedPayload = DaemonEventPayloads['task.draft.proposed'];
export type TaskDraftCancelledPayload = DaemonEventPayloads['task.draft.cancelled'];
export type TaskPromotionConfirmedPayload = DaemonEventPayloads['task.promotion.confirmed'];
export type TaskRunStartedPayload = DaemonEventPayloads['task.run.started'];
export type TaskRunFinishedPayload = DaemonEventPayloads['task.run.finished'];
export type TaskRunRefusedPayload = DaemonEventPayloads['task.run.refused'];
export type TaskRunArtifactMissingPayload = DaemonEventPayloads['task.run.artifact_missing'];
export type TaskRunPrunedPayload = DaemonEventPayloads['task.run.pruned'];
export type TaskStepFailedPayload = DaemonEventPayloads['task.step.failed'];
export type TaskStepJudgedPayload = DaemonEventPayloads['task.step.judged'];
export type DirectiveCreatedPayload = DaemonEventPayloads['directive.created'];
export type DirectiveActivatedPayload = DaemonEventPayloads['directive.activated'];
export type DirectiveValidityChangedPayload = DaemonEventPayloads['directive.validity_changed'];
export type DirectiveExpiringPayload = DaemonEventPayloads['directive.expiring'];
export type DirectiveExpiredPayload = DaemonEventPayloads['directive.expired'];
export type DirectiveRevokedPayload = DaemonEventPayloads['directive.revoked'];
export type DirectiveSuspendedPayload = DaemonEventPayloads['directive.suspended'];
export type IdeaAddedPayload = DaemonEventPayloads['idea.added'];
export type IdeaGroupedPayload = DaemonEventPayloads['idea.grouped'];
export type IdeaPlayOpenedPayload = DaemonEventPayloads['idea.play_opened'];
export type IdeaDiscardedPayload = DaemonEventPayloads['idea.discarded'];
export type IdeaDeferredPayload = DaemonEventPayloads['idea.deferred'];
export type IdeaDonePayload = DaemonEventPayloads['idea.done'];
export type IdeaReturnedPayload = DaemonEventPayloads['idea.returned'];
export type IdeaQueueHeldPayload = DaemonEventPayloads['idea.queue_held'];
export type ProfileAddedPayload = DaemonEventPayloads['profile.added'];
export type ProfileNoticeAcceptedPayload = DaemonEventPayloads['profile.notice_accepted'];
export type ProfileNoticeShownPayload = DaemonEventPayloads['profile.notice_shown'];
export type ProfileDrainingPayload = DaemonEventPayloads['profile.draining'];
export type ProfileDrainedPayload = DaemonEventPayloads['profile.drained'];
export type ProfileRemovedPayload = DaemonEventPayloads['profile.removed'];
export type ScenarioCreatedPayload = DaemonEventPayloads['scenario.created'];
export type ProjectRepoInitializedPayload = DaemonEventPayloads['project.repo_initialized'];
export type ScenarioAttachmentAddedPayload = DaemonEventPayloads['scenario.attachment_added'];
export type ScenarioDirectorSleptPayload = DaemonEventPayloads['scenario.director_slept'];
export type ScenarioDirectorWokePayload = DaemonEventPayloads['scenario.director_woke'];
export type ScenarioDirectorSwitchedPayload = DaemonEventPayloads['scenario.director_switched'];
export type ScenarioChatTransitionedPayload = DaemonEventPayloads['scenario.chat_transitioned'];
export type ScenarioSystemMessagePayload = DaemonEventPayloads['scenario.system_message'];
export type ScenarioRecoveryNotice = Extract<ScenarioSystemMessagePayload, { kind: 'recovery' }>;
export type ScenarioHandoffNotice = Extract<ScenarioSystemMessagePayload, { kind: 'handoff' }>;
export type ScenarioResetWaitNotice = Extract<ScenarioSystemMessagePayload, { kind: 'reset_wait' }>;
export type ScenarioDirectorFailoverNotice = Extract<
  ScenarioSystemMessagePayload,
  { kind: 'director_failover' }
>;
export type ScenarioDirectorSwitchNotice = Extract<
  ScenarioSystemMessagePayload,
  { kind: 'director_switch' }
>;
export type ScenarioDirectorAdmissionNotice = Extract<
  ScenarioSystemMessagePayload,
  { kind: 'director_admission' }
>;
export type ScenarioWorkflowBudgetNotice = Extract<
  ScenarioSystemMessagePayload,
  { kind: 'workflow_budget' }
>;
export type ScenarioNotificationNotice = Extract<
  ScenarioSystemMessagePayload,
  { kind: 'notification' }
>;
export type ScenarioSelectionWaitNotice = Extract<
  ScenarioSystemMessagePayload,
  { kind: 'selection_wait' }
>;
export type QuotaUpdatedPayload = DaemonEventPayloads['quota.updated'];
export type QuotaNearLimitPayload = DaemonEventPayloads['quota.near_limit'];
export type QuotaExhaustedPayload = DaemonEventPayloads['quota.exhausted'];
export type QuotaRestoredPayload = DaemonEventPayloads['quota.restored'];
export type BudgetRestoredPayload = DaemonEventPayloads['budget.restored'];
export type BudgetWarningPayload = DaemonEventPayloads['budget.warning'];
export type BudgetExceededPayload = DaemonEventPayloads['budget.exceeded'];
export type BudgetUnknownCostPayload = DaemonEventPayloads['budget.unknown_cost'];
export type UsageRecordedPayload = DaemonEventPayloads['usage.recorded'];
export type ExecutorSelectedPayload = DaemonEventPayloads['executor.selected'];
export type ScenarioDirectorWaitingPayload = DaemonEventPayloads['scenario.director_waiting'];
export type ScenarioDirectorResumedPayload = DaemonEventPayloads['scenario.director_resumed'];
export type DemandWaitingPayload = DaemonEventPayloads['demand.waiting'];
export type DemandResumedPayload = DaemonEventPayloads['demand.resumed'];
export type WaitStartedEventPayload = DaemonEventPayloads['wait.started'];
export type WaitEndedEventPayload = DaemonEventPayloads['wait.ended'];
export type PlayNoticePayload = DaemonEventPayloads['play.notice'];
export type QuotaProbeFailedPayload = DaemonEventPayloads['quota.probe_failed'];
export type QuotaSignalDroppedPayload = DaemonEventPayloads['quota.signal_dropped'];
export type UsageNoticePayload = DaemonEventPayloads['usage.notice'];
export type AtifExportedPayload = DaemonEventPayloads['atif.exported'];
export type AtifExportFailedPayload = DaemonEventPayloads['atif.export_failed'];
export type NotePostedPayload = DaemonEventPayloads['note.posted'];
export type CollabLimitReachedPayload = DaemonEventPayloads['collab.limit_reached'];
export type ActorQuestionPayload = DaemonEventPayloads['actor.question'];
export type ActorAnswerPayload = DaemonEventPayloads['actor.answer'];
export type ActorQuestionTimeoutPayload = DaemonEventPayloads['actor.question_timeout'];
export type SupervisionSignalPayload = DaemonEventPayloads['supervision.signal'];
export type SupervisionWarningPayload = DaemonEventPayloads['supervision.warning'];
export type SupervisionRedirectPayload = DaemonEventPayloads['supervision.redirect'];
export type SupervisionBroadcastPayload = DaemonEventPayloads['supervision.broadcast'];
export type SupervisionStatusRequestedPayload = DaemonEventPayloads['supervision.status_requested'];
export type SupervisionLimitReachedPayload = DaemonEventPayloads['supervision.limit_reached'];
export type WorkflowMigratedPayload = DaemonEventPayloads['workflow.migrated'];
export type WorkflowPlayCancelledPayload = DaemonEventPayloads['workflow.play.cancelled'];
export type WorkflowPlayConductorLostPayload = DaemonEventPayloads['workflow.play.conductor_lost'];
export type DeliveryHeldPayload = DaemonEventPayloads['delivery.held'];
export type WorkflowPushCompletedPayload = DaemonEventPayloads['workflow.push.completed'];
export type WorkflowPushRefusedPayload = DaemonEventPayloads['workflow.push.refused'];
export type WorkflowAgentOutputInvalidPayload =
  DaemonEventPayloads['workflow.agent.output_invalid'];
export type WorkflowCodeRefusedPayload = DaemonEventPayloads['workflow.code.refused'];
export type WorkflowCodeUnconfinedPayload = DaemonEventPayloads['workflow.code.unconfined'];
export type WorkflowModelSchemaInvalidPayload =
  DaemonEventPayloads['workflow.model.schema_invalid'];
export type WorkflowDeliveryFinishedPayload = DaemonEventPayloads['workflow.delivery.finished'];
export type LimitsExceededPayload = DaemonEventPayloads['limits.exceeded'];
export type WorkflowMigrationRefusedPayload = DaemonEventPayloads['workflow.migration_refused'];
export type WorkflowSnapshotRejectedPayload = DaemonEventPayloads['workflow.snapshot_rejected'];
export type WorkflowBindingChangedPayload = DaemonEventPayloads['workflow.binding.changed'];
export type WorkflowBudgetExhaustedPayload = DaemonEventPayloads['workflow.budget_exhausted'];
export type WorkflowApprovalRequestedPayload = DaemonEventPayloads['workflow.approval.requested'];
export type WorkflowApprovalResolvedPayload = DaemonEventPayloads['workflow.approval.resolved'];
export type WorkflowWriteRefusedPayload = DaemonEventPayloads['workflow.write.refused'];
export type WorkflowUntrustedTruncatedPayload = DaemonEventPayloads['workflow.untrusted.truncated'];
export type WorkflowLibraryChangedPayload = DaemonEventPayloads['workflow.library.changed'];
export type BundleInstalledPayload = DaemonEventPayloads['bundle.installed'];
export type BundleUpdatedPayload = DaemonEventPayloads['bundle.updated'];
export type BundleRemovedPayload = DaemonEventPayloads['bundle.removed'];
export type BundleRejectedPayload = DaemonEventPayloads['bundle.rejected'];
export type BundleSignatureFailedPayload = DaemonEventPayloads['bundle.signature_failed'];
export type BundleDraftCreatedPayload = DaemonEventPayloads['bundle.draft.created'];
export type BundleDraftInvalidPayload = DaemonEventPayloads['bundle.draft.invalid'];
export type BundlePluginInstalledPayload = DaemonEventPayloads['bundle.plugin.installed'];
export type BundlePluginHashChangedPayload = DaemonEventPayloads['bundle.plugin.hash_changed'];
export type WorkflowTriggerFiredPayload = DaemonEventPayloads['workflow.trigger.fired'];
export type WorkflowTriggerSkippedPayload = DaemonEventPayloads['workflow.trigger.skipped'];
export type WorkflowPollFailedPayload = DaemonEventPayloads['workflow.poll.failed'];
export type ProfileWarningPayload = DaemonEventPayloads['profile.warning'];
export type ProfileExecStartedPayload = DaemonEventPayloads['profile.exec.started'];
export type ProfileExecEndedPayload = DaemonEventPayloads['profile.exec.ended'];
export type ProfileShimsSyncedPayload = DaemonEventPayloads['profile.shims.synced'];
export type ProfileShimsRcChangedPayload = DaemonEventPayloads['profile.shims.rc_changed'];
export type ProfileLoginStartedPayload = DaemonEventPayloads['profile.login.started'];
export type ProfileLoginCompletedPayload = DaemonEventPayloads['profile.login.completed'];
export type ProfileLoginFailedPayload = DaemonEventPayloads['profile.login.failed'];
export type ProfileLoginSkippedPayload = DaemonEventPayloads['profile.login.skipped'];
export type ExecutorChangedPayload = DaemonEventPayloads['executor.changed'];
export type ExecutorEffortChangedPayload = DaemonEventPayloads['executor.effort_changed'];
export type DaemonNoticePayload = DaemonEventPayloads['daemon.notice'];
export type RecoveryNoticePayload = DaemonEventPayloads['recovery.notice'];
export type ScenarioNoticePayload = DaemonEventPayloads['scenario.notice'];
export type TelemetryStoreResetPayload = DaemonEventPayloads['telemetry.store_reset'];
export type TelemetryReceiverStartedPayload = DaemonEventPayloads['telemetry.receiver_started'];
export type TelemetryBatchRejectedPayload = DaemonEventPayloads['telemetry.batch_rejected'];
export type TelemetryRedactedPayload = DaemonEventPayloads['telemetry.redacted'];
export type TelemetryExportFailedPayload = DaemonEventPayloads['telemetry.export_failed'];
export type TelemetryPurgedPayload = DaemonEventPayloads['telemetry.purged'];
export type ApiStartedPayload = DaemonEventPayloads['api.started'];
export type ApiClientRejectedPayload = DaemonEventPayloads['api.client_rejected'];
export type ApiStreamLaggedPayload = DaemonEventPayloads['api.stream_lagged'];
export type ScenarioDecisionAnsweredPayload = DaemonEventPayloads['scenario.decision_answered'];
export type ConfigEditedPayload = DaemonEventPayloads['config.edited'];
export type ConfigChangedPayload = DaemonEventPayloads['config.changed'];
export type ConfigPresetAppliedPayload = DaemonEventPayloads['config.preset.applied'];
export type ConfigLayerShadowedPayload = DaemonEventPayloads['config.layer.shadowed'];
export type ConfigLayerRejectedPayload = DaemonEventPayloads['config.layer.rejected'];
export type ConfigLayerRemountFailedPayload = DaemonEventPayloads['config.layer.remount_failed'];
export type EditionLoadedPayload = DaemonEventPayloads['edition.loaded'];
export type EditionInvalidPayload = DaemonEventPayloads['edition.invalid'];
export type EditionPreinstalledPayload = DaemonEventPayloads['edition.preinstalled'];
export type EditionPreinstallFailedPayload = DaemonEventPayloads['edition.preinstall_failed'];
export type ScheduleKeepAwakeStartedPayload = DaemonEventPayloads['schedule.keep_awake_started'];
export type ScheduleKeepAwakeReleasedPayload = DaemonEventPayloads['schedule.keep_awake_released'];
export type ScheduleKeepAwakeFailedPayload = DaemonEventPayloads['schedule.keep_awake_failed'];
export type WebSessionOpenedPayload = DaemonEventPayloads['web.session.opened'];
export type WebSessionClosedPayload = DaemonEventPayloads['web.session.closed'];
export type WebSessionRejectedPayload = DaemonEventPayloads['web.session.rejected'];
export type DesktopStartedPayload = DaemonEventPayloads['desktop.started'];
export type DesktopQuitPayload = DaemonEventPayloads['desktop.quit'];
export type DesktopClosedToTrayPayload = DaemonEventPayloads['desktop.closed_to_tray'];
export type DesktopNoServicePayload = DaemonEventPayloads['desktop.no_service'];
export type DesktopShortcutUnavailablePayload = DaemonEventPayloads['desktop.shortcut_unavailable'];
export type DesktopQuickChatSentPayload = DaemonEventPayloads['desktop.quick_chat.sent'];
export type DesktopQuickChatRejectedPayload = DaemonEventPayloads['desktop.quick_chat.rejected'];
export type DesktopDeepLinkOpenedPayload = DaemonEventPayloads['desktop.deep_link.opened'];
export type DesktopDeepLinkRejectedPayload = DaemonEventPayloads['desktop.deep_link.rejected'];
export type DesktopGpuFallbackPayload = DaemonEventPayloads['desktop.gpu_fallback'];
export type DesktopTrayUnavailablePayload = DaemonEventPayloads['desktop.tray_unavailable'];
export type DesktopNavigationBlockedPayload = DaemonEventPayloads['desktop.navigation_blocked'];
export type DesktopConfigUnreadablePayload = DaemonEventPayloads['desktop.config_unreadable'];
export type DesktopEventStreamFailedPayload = DaemonEventPayloads['desktop.event_stream_failed'];
export type DesktopPresenceUnavailablePayload = DaemonEventPayloads['desktop.presence_unavailable'];
export type DesktopAboutRejectedPayload = DaemonEventPayloads['desktop.about.rejected'];
export type DesktopAboutLoadFailedPayload = DaemonEventPayloads['desktop.about.load_failed'];
export type DesktopAboutStateFailedPayload = DaemonEventPayloads['desktop.about.state_failed'];
export type DesktopUpdateQuitRequestedPayload =
  DaemonEventPayloads['desktop.update.quit_requested'];
export type ApiRemoteStartedPayload = DaemonEventPayloads['api.remote.started'];
export type ApiRemoteDegradedPayload = DaemonEventPayloads['api.remote.degraded'];
export type ApiTlsGeneratedPayload = DaemonEventPayloads['api.tls.generated'];
export type ApiPairIssuedPayload = DaemonEventPayloads['api.pair.issued'];
export type ApiPairCompletedPayload = DaemonEventPayloads['api.pair.completed'];
export type ApiPairRejectedPayload = DaemonEventPayloads['api.pair.rejected'];
export type ApiPairThrottledPayload = DaemonEventPayloads['api.pair.throttled'];
export type ApiDeviceRevokedPayload = DaemonEventPayloads['api.device.revoked'];
export type DiscoveryFoundPayload = DaemonEventPayloads['discovery.found'];
export type DiscoveryLostPayload = DaemonEventPayloads['discovery.lost'];
export type DiscoveryRejectedPayload = DaemonEventPayloads['discovery.rejected'];
export type DiscoveryUnavailablePayload = DaemonEventPayloads['discovery.unavailable'];
export type DiscoveryAvailablePayload = DaemonEventPayloads['discovery.available'];
export type PromptQueuedPayload = DaemonEventPayloads['prompt.queued'];
export type ChatDirectorReplyPayload = DaemonEventPayloads['chat.director_reply'];
export type ChatDirectorSilentPayload = DaemonEventPayloads['chat.director_silent'];
export type ChatAskPayload = DaemonEventPayloads['chat.ask'];
export type ChatAskClosedPayload = DaemonEventPayloads['chat.ask_closed'];
export type ChatMessageDeduplicatedPayload = DaemonEventPayloads['chat.message_deduplicated'];
export type ShellCommandStartedPayload = DaemonEventPayloads['chat.shell_command.started'];
export type ShellCommandFinishedPayload = DaemonEventPayloads['chat.shell_command.finished'];
export type DirectSessionOpenedPayload = DaemonEventPayloads['direct.session.opened'];
export type DirectSessionMessagePayload = DaemonEventPayloads['direct.session.message'];
export type DirectSessionToolPayload = DaemonEventPayloads['direct.session.tool'];
export type DirectSessionPermissionPayload = DaemonEventPayloads['direct.session.permission'];
export type DirectSessionCommandPayload = DaemonEventPayloads['direct.session.command'];
export type DirectSessionTurnFinishedPayload = DaemonEventPayloads['direct.session.turn_finished'];
export type DirectSessionClosedPayload = DaemonEventPayloads['direct.session.closed'];
export type DirectSessionPromotedPayload = DaemonEventPayloads['direct.session.promoted'];
export type DirectSessionRefusedPayload = DaemonEventPayloads['direct.session.refused'];
export type ApiChatClosedPayload = DaemonEventPayloads['api.chat_closed'];
export type ApiChatMessageDroppedPayload = DaemonEventPayloads['api.chat_message_dropped'];
export type LayoutAdjustedPayload = DaemonEventPayloads['layout.adjusted'];
export type LayoutChangedPayload = DaemonEventPayloads['layout.changed'];
export type SetupStartedPayload = DaemonEventPayloads['setup.started'];
export type SetupStepPayload = DaemonEventPayloads['setup.step'];
export type SetupBackPayload = DaemonEventPayloads['setup.back'];
export type SetupConfirmedPayload = DaemonEventPayloads['setup.confirmed'];
export type SetupCancelledPayload = DaemonEventPayloads['setup.cancelled'];
export type SetupPresetModelsUnavailablePayload =
  DaemonEventPayloads['setup.preset_models_unavailable'];
export type DecisionCreatedPayload = DaemonEventPayloads['decision.created'];
export type DecisionAnsweredPayload = DaemonEventPayloads['decision.answered'];
export type DecisionUnattendedPayload = DaemonEventPayloads['decision.unattended'];
export type ScenarioArchivedPayload = DaemonEventPayloads['scenario.archived'];
export type DemandTransitionedPayload = DaemonEventPayloads['demand.transitioned'];

export function isDaemonEventType(type: string): type is DaemonEventType {
  return Object.hasOwn(DAEMON_EVENT_TYPES, type);
}

/**
 * Checks `payload` against the registry entry of (`type`, `schemaVersion`) and returns the parsed
 * payload. Rejects with `InvalidInput` for an unknown type, a version the registry does not know
 * and a payload that fails its schema.
 */
export function validateEventPayload(
  type: string,
  schemaVersion: number,
  payload: unknown,
): DaemonEventPayloads[DaemonEventType] {
  if (!isDaemonEventType(type)) {
    throw new InvalidInput(`Unknown daemon event type: ${type}`);
  }
  return DAEMON_EVENT_REGISTRY.parseEvent(
    type,
    schemaVersion,
    payload,
  ) as DaemonEventPayloads[DaemonEventType];
}

/**
 * Builds the {@link NewEvent} of a daemon event: current `schemaVersion` of the type, payload
 * validated first. This is the way the daemon appends its own events.
 */
export function buildDaemonEvent<T extends DaemonEventType>(
  type: T,
  payload: DaemonEventPayloads[T],
): NewEvent {
  const entry = DAEMON_EVENT_TYPES[type];
  const checked = validateEventPayload(type, entry.schemaVersion, payload);
  return { type, schemaVersion: entry.schemaVersion, payload: toJsonRecord(checked) };
}

/** The parsed payloads hold only JSON values (strings, numbers, booleans, arrays, objects). */
function toJsonRecord(value: object): NewEvent['payload'] {
  return z.record(z.string(), z.json()).parse(value);
}
