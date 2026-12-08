// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import { isAbsolute, win32 as win32Path } from 'node:path';
import {
  COMMON_NAME,
  DEFAULT_DIRECTIVE_TIMEZONE,
  DEFAULT_ROTATE_ON_EXHAUSTION,
  DEFAULT_SUMMARY_MESSAGES,
  DEFAULT_SHELL_ALLOWLIST,
  DELIVERY_MODES,
  InvalidInput,
  NOTE_TEXT_MAX,
  NOTIFICATION_CHANNELS,
  isKnownTimezone,
  parseAllowEntry,
  ProjectCommandSchema,
  PROMPT_DERIVED_MODES,
  PROMPT_LAYER_KINDS,
  PROMPT_ON_MISSING_MODES,
  PROMPT_ORDER_MODES,
  roleIdSchema,
  ROTATE_ON_EXHAUSTION_MODES,
  SecretKeySchema,
  SHARED_CANCEL_MODES,
  TRUNCATE_MODES,
  WORKFLOW_ID_PATTERN,
} from '@otheater/core';
import { DEFAULT_UI_REGISTRY, resolveKeymap } from '@otheater/client';
import {
  BACKUP_CONTENTS,
  BundlePluginHashSettingSchema,
  DEFAULT_BUNDLE_PLUGIN_HASH,
  LAYOUT_STORES,
  LAYOUT_SYNCS,
  TERMINAL_OUTPUT_MODES,
  UiClipboardConfigSchema,
  UiChatConfigSchema,
  UiInputConfigSchema,
  UiKeyboardConfigSchema,
  AppKeymapConfigSchema,
  UiKeymapConfigSchema,
  UiLoginConfigSchema,
  UiMouseModeSchema,
  UiOverviewConfigSchema,
  UiRenderConfigSchema,
  UiRuntimeConfigSchema,
  UiNewProjectConfigSchema,
  UiAgendaConfigSchema,
  UiQuotaConfigSchema,
  UiSettingsTabConfigSchema,
  UiWorkflowsTabConfigSchema,
  WebAboutConfigSchema,
  WebDictationConfigSchema,
  WebRolesConfigSchema,
  WebSetupConfigSchema,
  WebSideChatConfigSchema,
  WebWorkflowsConfigSchema,
  UiAboutConfigSchema,
  UiSecurityConfigSchema,
  UiSetupConfigSchema,
  UiSidebarConfigSchema,
  UiThemeModeSchema,
  UiThemePreviewSchema,
  UiFocusBorderSchema,
  UiPaletteLayoutSchema,
  UiTuiLayoutConfigSchema,
  UiTrajectoriesConfigSchema,
  UiUsageConfigSchema,
  UiTuiMouseConfigSchema,
  UPDATE_CHANNELS,
  UPDATE_APPLY_WHEN,
  UPDATE_MANIFEST_EXPIRY_MODES,
  UPDATE_MODES,
  UPDATE_ROLLBACK_MODES,
  UPDATE_SOURCES,
  FILES_EDIT_MODES,
  FILES_EXTERNAL_MODES,
  WEB_TERMINAL_INPUT_MODES,
  FILES_LIMIT_MODES,
  FILES_MARKDOWN_MODES,
  FILES_PDF_PASSWORD_MODES,
  FILES_WRAP_MODES,
  FILES_ZOOM_MODES,
  SHOW_FILE_MODES,
  TERMINAL_ADAPTERS,
  TERMINAL_TOOL_MODES,
  DICTATION_ENGINE_MODES,
  DICTATION_FALLBACK_MODES,
  DESKTOP_QUICK_CHAT_MODES,
  DESKTOP_ABOUT_SPLASH_MODES,
  isKeyCombo,
} from '@otheater/protocol';
import { parse as parseYaml, YAMLParseError } from 'yaml';
import { z } from 'zod';
import {
  DEFAULT_TEMPORARY_CLEANUP_MODE,
  TEMPORARY_CLEANUP_MODES,
  TEMPORARY_MAX_AGE_MAX_MS,
  TEMPORARY_MAX_AGE_MIN_MS,
} from '@otheater/client/node';
import { PLUGIN_INSTALL_SOURCES } from './plugins/install-sources.js';
import {
  DEFAULT_KEEP_AWAKE_MODE,
  DEFAULT_KEEP_AWAKE_RELEASE_GRACE,
  DEFAULT_KEEP_AWAKE_STARTUP_CHECK,
  KEEP_AWAKE_MODES,
  KEEP_AWAKE_WAIT_MAX_MS,
} from './keep-awake/settings.js';
import {
  ELEVATION_TIMEOUT_MAX_MS,
  ELEVATION_TIMEOUT_MIN_MS,
  UPDATE_ELEVATION_MODES,
} from './updates/setup/settings.js';
import {
  FS_RETRY_MODES,
  FS_RETRY_TIMEOUT_MAX_MS,
  FS_RETRY_TIMEOUT_MIN_MS,
} from './updates/apply/fs-retry.js';
import {
  PLUGIN_APPROVAL_DETAIL_MODES,
  PLUGIN_EXTERNAL_WRITE_APPROVAL_MODES,
  PLUGIN_EXTERNAL_WRITE_MODES,
  PLUGIN_LOCAL_WRITE_MODES,
  PLUGIN_NETWORK_MODES,
} from './plugins/permissions.js';
import {
  ADMISSION_MODES,
  DEFAULT_ADMISSION,
  DEFAULT_SESSION_MB,
  FALLBACK_SESSION_MB,
  UNKNOWN_RAM_MODES,
  DIRECTOR_ADMISSION_MODES,
} from './execution/admission.js';
import { BUDGET_ON_CAP_CHANGE_MODES, BUDGET_UNKNOWN_COST_MODES } from './budget-config.js';
import {
  DIRECT_CONFIRM_MODES,
  DIRECT_IDLE_TIMEOUT_DEFAULT,
  DIRECT_ON_CLOSE_MODES,
  DIRECT_ORPHANS_MODES,
  DIRECT_READONLY_SANDBOX_MODES,
  DIRECT_WORKSPACES,
} from './direct/direct-config.js';
import {
  ASYNC_PERMISSION_MODES,
  PERMISSION_DEADLINE_DEFAULT,
} from './permissions/permissions-config.js';
import { AnalysisConfigSchema } from './analysis/analysis-config.js';
import { ChatUnansweredConfigSchema, UnattendedDecisionConfigSchema } from './unattended/config.js';
import { AtifConfigSchema } from './atif/atif-config.js';
import {
  COLLAB_ASK_DIRECTOR_MODES,
  COLLAB_ASK_DIRECTOR_ON_TIMEOUT,
} from './collab/ask-director-config.js';
import { COLLAB_NOTES_MODES } from './collab/notes-config.js';
import {
  SUPERVISION_DELIVERIES,
  SUPERVISION_MODES,
  SUPERVISION_SWITCHES,
} from './supervision/config.js';
import {
  WORKFLOW_LEGACY_SNAPSHOT_MODES,
  WORKFLOW_BUDGET_ON_EXHAUSTED_MODES,
  WORKFLOW_BUDGET_PERIODS,
  WORKFLOW_ON_BUSY,
  WORKFLOW_RUNNING_ON_CHANGE_MODES,
  WORKFLOW_BUILTIN_ON_CHANGE_MODES,
  WORKFLOW_PLAY_ENGINES,
  WORKFLOW_SIMULATE_APPROVALS,
  WORKFLOW_SIMULATE_MODES,
  WORKFLOW_SIMULATE_ON_LIMIT,
  WORKFLOWS_ALL_INSTALLED,
} from './workflows/config.js';
import {
  exportsOtlp,
  HEADER_NAME_PATTERN,
  SUPPORTED_OTLP_PROTOCOLS,
  TELEMETRY_EXPORT_FAILURE_MODES,
  TELEMETRY_EXPORT_MODES,
  TELEMETRY_OTLP_COMPRESSIONS,
  TELEMETRY_OTLP_PROTOCOLS,
  TELEMETRY_RETRY_BACKOFFS,
} from './telemetry/export-config.js';
import {
  LOG_ROTATE_MODES,
  TELEMETRY_RETENTION_GUARDS,
  TELEMETRY_RETENTION_MODES,
} from './telemetry/retention-config.js';
import { IdeasConfigSchema } from './ideas/settings.js';
import { PUBLIC_WRITES } from '@otheater/workflows';
import {
  DEFAULT_CODE_INTERPRETERS,
  WORKFLOW_AGENT_ON_INVALID_OUTPUT,
  WORKFLOW_APPROVAL_ON_TIMEOUT,
  WORKFLOW_CODE_ON_RESUME,
  WORKFLOW_CODE_UNCONFINED,
  WORKFLOW_MODEL_ON_INVALID_OUTPUT,
} from './workflows/runtime-config.js';
import {
  BUNDLE_ACTIVATE_MODES,
  BUNDLE_DOCS_ACCESS_MODES,
  BUNDLE_DOCS_SEARCH_MODES,
  BUNDLE_DOCS_UNTRUSTED_MODES,
  BUNDLE_PLUGIN_ENABLE_MODES,
  BUNDLE_PLUGIN_REFERENCES_MODES,
  BUNDLE_SIGNATURE_MODES,
  BUNDLE_SOURCES,
  BUNDLE_UNSIGNED_MODES,
  SSH_PUBLIC_KEY_PATTERN,
} from './bundles/config.js';
import {
  CONFIG_LAYER_NAMES,
  DEFAULT_CONFIG_LAYERS,
  DEFAULT_MAX_PRESETS,
  DEFAULT_PRESET_DENY,
  PRESET_APPLY_MODES,
  PRESET_APPROVAL_PATTERN,
} from './config-layers-keys.js';
import { EDITION_FILE_AUTO, EDITION_PREINSTALLED_MODES } from './edition-keys.js';
import {
  WORKFLOW_PLUGIN_EVENT_MODES,
  WORKFLOW_POLL_MAX_LIMIT,
  WORKFLOW_POLL_MIN_INTERVAL_MS,
  WORKFLOW_POLL_MODES,
  WORKFLOW_POLL_ON_ERROR_MODES,
  WORKFLOW_TRIGGER_AUTHOR_MODES,
} from './workflows/triggers/config.js';
import {
  REQUIRE_APPROVAL_NONE,
  WORKFLOW_COMMENT_MARKER_MODES,
  WORKFLOW_HELD_SUMMARY_MODES,
  WORKFLOW_UNTRUSTED_TEXT_MODES,
} from './workflows/security-config.js';
import { DEFAULT_FAULT_PLAN_FILE, FAULT_INJECT_MODES } from './chaos/faults.js';
import {
  DEFAULT_DISK_CHECK_EVERY,
  DEFAULT_DISK_MIN_FREE,
  DISK_NOTIFY_MODES,
  DISK_ON_FULL_MODES,
} from './disk/settings.js';
import { withProfileEntries } from './profile-entries-config.js';
import {
  ExecutorsConfigSchema,
  ModelsConfigSchema,
  SelectionConfigSchema,
} from './role-executors-config.js';
import { FlowsConfigSchema, ScenarioConfigSchema, scenarioFlowProblem } from './flows-config.js';
import { SCHEDULE_LIMIT_COMBINE_MODES } from './workflows/limits.js';
import { RolesConfigSchema } from './role-policy-config.js';
import {
  APP_TERMINAL_MODES,
  SHELL_COMMAND_MODES,
  SHELL_CONTEXT_MODES,
  SHELL_TIMEOUT_DEFAULT,
  SNIPPET_KEEP_MODES,
} from './shell-config.js';

/** `setup.role_lists`: what the setup assistant writes of the lists of the roles. */
export const SETUP_ROLE_LIST_MODES = ['explicit', 'preset'] as const;
/** `setup.unenforced_prompt` (N334): the assistant asks about `security.unenforced` (`ask`) or never does (`never`). */
export const SETUP_UNENFORCED_PROMPT_MODES = ['ask', 'never'] as const;
export type SetupUnenforcedPromptMode = (typeof SETUP_UNENFORCED_PROMPT_MODES)[number];
export type SetupRoleListMode = (typeof SETUP_ROLE_LIST_MODES)[number];
/** `setup.preset_match` (N333): how a model name of a preset finds a model a catalog lists. */
export const PRESET_MATCH_MODES = ['newest', 'exact'] as const;
export type PresetMatchMode = (typeof PRESET_MATCH_MODES)[number];

/** [proposta] What the logon service does when the daemon exits (`service.restart`, Phase 10, P3). */
export const SERVICE_RESTART_MODES = ['on_failure', 'always', 'never'] as const;
/**
 * [proposta] When the service starts (`service.autostart`, Phase 10, P3; `boot` added in Phase 10b,
 * P2: the service starts when the machine starts, with nobody logged in; architecture 5.21).
 */
export const SERVICE_AUTOSTART_MODES = ['logon', 'boot', 'manual'] as const;
/**
 * `service.elevate` (Phase 10b, P2; docs/31, D5): what `ot service install` does when a step needs
 * the administrator. `run` asks for it (polkit, `sudo`, UAC); `print` only prints the command.
 */
export const SERVICE_ELEVATE_MODES = ['run', 'print'] as const;
/** `service.windows_logon` (Phase 10b, P2; N369): how the boot task of Windows logs the user on. */
export const SERVICE_WINDOWS_LOGON_MODES = ['s4u', 'password'] as const;
/**
 * `service.windows_mode` (Phase 12, P23c; N413; [proposta]): what runs the daemon at boot on Windows
 * (`service.autostart: boot`, the install "for all users"). `auto` (default) uses the real service
 * of the SCM when `ot-service-host.exe` is there and the password of the account can be had (the
 * variable of `service.windows_scm_password_env`, or a terminal), and the boot task of P2b when not
 * (`service.scm_fallback`); `scm` uses the service or fails; `task` keeps the boot task of P2b.
 * The logon task of "only for me" is not touched by it.
 */
export const SERVICE_WINDOWS_MODES = ['auto', 'task', 'scm'] as const;
/** `service.windows_scm_start` (Phase 12, P23c; [proposta]): when the SCM starts the service. */
export const SERVICE_SCM_START_MODES = ['delayed', 'immediate'] as const;
/** `service.linux_scope` (Phase 10b, P2; N370): where the boot service lives on Linux. */
export const SERVICE_LINUX_SCOPE_MODES = ['user_linger', 'system'] as const;
/** `service.macos_scope` (Phase 10b, P2; N370): where the boot service lives on macOS. */
export const SERVICE_MACOS_SCOPE_MODES = ['launch_daemon', 'launch_agent'] as const;
/**
 * `service.unattended_subscriptions` (Phase 10b, P2; N373): whether a daemon with nobody logged in
 * may run subscription profiles. `allow` (the owner's default), `require_ack` (the install in
 * `boot` mode asks for an acknowledgement), `api_only` (only `api` profiles run without a session).
 */
export const SERVICE_UNATTENDED_SUBSCRIPTIONS_MODES = ['allow', 'require_ack', 'api_only'] as const;
/** [proposta] Whether the Windows task shows a console window (`service.console`, Phase 10, P3). */
export const SERVICE_CONSOLE_MODES = ['hidden', 'visible'] as const;
/** [proposta] What `ot tui` does when no daemon is running (`tui.start_daemon`, Phase 10, P3). */
export const TUI_START_DAEMON_MODES = ['service', 'child', 'off'] as const;
export type TuiStartDaemonMode = (typeof TUI_START_DAEMON_MODES)[number];

/**
 * How the wake-up trigger of the operating system is kept (`schedule.os_trigger`, Phase 9b, P9,
 * N358): `next_due` one trigger, moved to the next moment of any schedule; `per_task` one trigger
 * for each active schedule; `off` none (the daemon is the only one that fires, so a computer that
 * sleeps or a daemon that is down misses the moment).
 */
export const SCHEDULE_OS_TRIGGER_MODES = ['next_due', 'per_task', 'off'] as const;
export type ScheduleOsTriggerMode = (typeof SCHEDULE_OS_TRIGGER_MODES)[number];

/**
 * The presets of the scheduler (`schedule.preset`, Phase 9b, P6, N13): one row fills the window of the
 * missed run, the quota deadline and the wait of the unattended decision at once; an individual key
 * overrides only its own value. The table is in `scheduler/policy.ts`.
 */
export const SCHEDULE_PRESET_NAMES = ['balanced', 'conservative', 'relaxed'] as const;
export type SchedulePresetName = (typeof SCHEDULE_PRESET_NAMES)[number];
/** What a missed moment does (`schedule.missed.mode`): once, never, or every moment missed. */
export const SCHEDULE_MISSED_MODES = ['run_once', 'skip', 'run_all'] as const;
export type ScheduleMissedMode = (typeof SCHEDULE_MISSED_MODES)[number];
/** What a moment does when the last run of the same schedule is still going (`schedule.overlap`). */
export const SCHEDULE_OVERLAP_MODES = ['skip', 'queue', 'replace'] as const;
export type ScheduleOverlapMode = (typeof SCHEDULE_OVERLAP_MODES)[number];

/** How long a number of time units lasts, for `30m`, `2h`... */
const UNIT_MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

const DURATION_PATTERN = /^(\d+)(ms|s|m|h|d)$/;

/** `"30m"` to milliseconds. Returns `undefined` when the text is not `<integer><ms|s|m|h|d>`. */
export function parseDuration(text: string): number | undefined {
  const match = DURATION_PATTERN.exec(text.trim());
  if (match === null) return undefined;
  const unit = match[2] as keyof typeof UNIT_MS;
  return Number(match[1]) * UNIT_MS[unit];
}

/** A duration written as text (`30m`, `2h`, `45s`, `1d`, `500ms`); the parsed value is milliseconds. */
export const DurationSchema = z.string().transform((text, ctx) => {
  const ms = parseDuration(text);
  if (ms === undefined || ms <= 0) {
    ctx.addIssue({ code: 'custom', message: 'expected a duration such as 30m, 2h, 45s or 1d' });
    return z.NEVER;
  }
  return ms;
});

const SIZE_PATTERN = /^(\d+)\s*(B|KB|MB|GB)$/i;
const SIZE_UNIT_BYTES = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 } as const;

/** `"50MB"` to bytes (binary multiples), or `undefined` when the text is not `<integer><B|KB|MB|GB>`. */
export function parseSize(text: string): number | undefined {
  const [, amount, unit] = SIZE_PATTERN.exec(text.trim()) ?? [];
  if (amount === undefined || unit === undefined) return undefined;
  return Number(amount) * SIZE_UNIT_BYTES[unit.toLowerCase() as keyof typeof SIZE_UNIT_BYTES];
}

/** A size written as text (`50MB`, `512KB`, `1GB`); the parsed value is bytes. Zero is allowed. */
export const SizeSchema = z.string().transform((text, ctx) => {
  const bytes = parseSize(text);
  if (bytes === undefined) {
    ctx.addIssue({ code: 'custom', message: 'expected a size such as 512KB, 50MB or 1GB' });
    return z.NEVER;
  }
  return bytes;
});

const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** `"03:00"` as hour and minute, or `undefined` when it is not `HH:MM` (24 hours). */
export function parseTimeOfDay(text: string): { hour: number; minute: number } | undefined {
  const match = TIME_OF_DAY_PATTERN.exec(text);
  if (match === null) return undefined;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

/** A local time of day, `HH:MM`. YAML 1.2 keeps `"03:00"` a string, so no sexagesimal surprise. */
export const TimeOfDaySchema = z
  .string()
  .refine(
    (text) => parseTimeOfDay(text) !== undefined,
    'expected a time of day as HH:MM (24 hours)',
  );

export const BACKUP_WHEN = ['daily_after', 'on_idle', 'manual'] as const;
export const BACKUP_RETENTION = ['days', 'copies'] as const;
export const BACKUP_METHOD_NAMES = ['online_api', 'vacuum_into'] as const;
export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace'] as const;
export const LOG_DESTINATIONS = ['file', 'stderr', 'both'] as const;
export const LOCALE_SETTINGS = ['auto', 'en', 'pt-BR'] as const;
export const STORE_ADAPTER_IDS = ['sqlite'] as const;
/**
 * `adapters.vault`. `keyring`: the system keyring (Credential Manager, Keychain, Secret Service);
 * `encrypted-file`: `vault.enc` under a master password; `auto` (N323; [proposta]): the keyring when
 * the system has one, the encrypted file when it has none (a notice and the event `daemon.notice
 * vault_fallback` say so). The default stays `keyring`.
 */
export const VAULT_ADAPTER_IDS = ['keyring', 'encrypted-file', 'auto'] as const;

/**
 * `vault.unlock` (Phase 10b, P3; docs/31, D8; architecture 5.21, item 17 of section 12): where the
 * daemon gets the master password of the `encrypted-file` vault. `service_credential` (default)
 * asks first the credential the system keeps for the service (`systemd-creds`, DPAPI of the user,
 * Keychain of the system; sealed by `ot vault seal`) and, when there is none or it does not open
 * the vault, goes on to the prompt of the terminal; `prompt` never asks the system.
 */
export const VAULT_UNLOCK_MODES = ['service_credential', 'prompt'] as const;
export type VaultUnlockMode = (typeof VAULT_UNLOCK_MODES)[number];

/**
 * `vault.seal_key` (Phase 10b, P3a; [proposta]): which key `systemd-creds` seals the password
 * with on Linux. `auto` (default) follows the service: `host` (the host key; the unit of
 * `service.linux_scope: system` opens it with `LoadCredentialEncrypted=`) when the service is the
 * system's, `user` (`systemd-creds encrypt --user`, systemd 256 or newer) otherwise; the other
 * two force one. Only the Linux adapter reads it.
 */
export const VAULT_SEAL_KEY_MODES = ['auto', 'user', 'host'] as const;
export type VaultSealKeyMode = (typeof VAULT_SEAL_KEY_MODES)[number];

/**
 * `vault.blob_acl` (Phase 10b, P3b; [proposta]): who may read the file of the sealed password on
 * Windows (the DPAPI blob). `user_only` (default) replaces the whole DACL of the file by one entry, the
 * user with full control and no inheritance; `inherit` keeps the rights of the data folder (the way
 * out if the replacement fails). The DPAPI ties the content to the user either way. Only the Windows adapter reads it.
 */
export const VAULT_BLOB_ACL_MODES = ['user_only', 'inherit'] as const;
export type VaultBlobAclMode = (typeof VAULT_BLOB_ACL_MODES)[number];

/**
 * `vault.keychain_access` (Phase 10b, P3c; [proposta]): who may read the password that `ot vault
 * seal` puts in the System Keychain of macOS without a prompt. `security_tool` (default) trusts
 * only `/usr/bin/security`, the program the daemon runs to read it; `any` trusts any program. Only
 * the macOS adapter reads it.
 */
export const VAULT_KEYCHAIN_ACCESS_MODES = ['security_tool', 'any'] as const;
export type VaultKeychainAccessMode = (typeof VAULT_KEYCHAIN_ACCESS_MODES)[number];
export const CLOCK_ADAPTER_IDS = ['system'] as const;
export const PROMPT_ADAPTER_IDS = ['files'] as const;
/**
 * The code host the plays deliver to (Phase 11, P13, N289). `auto`: GitHub when the remote of the
 * repository is on github.com and `gh` has a credential, no host otherwise; `github`: always the
 * GitHub adapter; `none`: no host (the delivery ends in a local record, a warning and an event);
 * `fake`: a host in memory, for the tests that run the whole daemon. [proposta]
 */
export const CODE_HOST_ADAPTER_IDS = ['auto', 'github', 'none', 'fake'] as const;

/**
 * Where the issues are read and commented on (Phase 11b, P7, N313). `same_as_code_host`: on GitHub
 * where the code host of the repository is GitHub (with `adapters.code_host: auto`, per
 * repository), nowhere otherwise (the `none` and `fake` code hosts have no tracker); `github`:
 * always the GitHub adapter; `none`: no tracker (the steps that need issues report it). [proposta]
 */
export const ISSUE_TRACKER_ADAPTER_IDS = ['same_as_code_host', 'github', 'none'] as const;
export const OPENCODE_PROCESS_MODELS = ['per_profile', 'per_session'] as const;
/**
 * `mcp.long_calls` (Phase 11c, P13, N336): what a long MCP call does. `block` (default): the call
 * holds the HTTP request open until the answer, as it always did; `task`: it becomes an MCP task
 * (`io.modelcontextprotocol/tasks`) the client polls; `auto`: a task only when the client declares
 * the extension in the `_meta` of the call, `block` otherwise.
 */
export const MCP_LONG_CALLS_MODES = ['block', 'task', 'auto'] as const;
/**
 * `bundle_author.delivery` (Phase 11c, P15, D13): where the `bundle-author` workflow puts the
 * bundle it drafted. `folder` (default) writes it into `bundle_author.output_dir`; `pr` opens a
 * pull request in the repository of the bundle, after the approval of the push. Nothing is ever
 * installed or signed by the workflow.
 */
export const BUNDLE_AUTHOR_DELIVERY_MODES = ['folder', 'pr'] as const;
export type BundleAuthorDeliveryMode = (typeof BUNDLE_AUTHOR_DELIVERY_MODES)[number];
/** `bundle_author.generate_plugin_code`: `on` (default) lets the workflow write the code of a plugin too, `off` only data. [proposta] */
export const BUNDLE_AUTHOR_PLUGIN_CODE_MODES = ['on', 'off'] as const;
export type BundleAuthorPluginCodeMode = (typeof BUNDLE_AUTHOR_PLUGIN_CODE_MODES)[number];
/**
 * `mcp.skills` (Phase 11c, P13, N336): `off` (default) or `role_prompts`: the OTheater puts the
 * role prompt the bundle brings into the role prompt of the Executor (the clients do not load the
 * MCP skills by themselves, P1 spike).
 */
export const MCP_SKILLS_MODES = ['off', 'role_prompts'] as const;
/**
 * `mcp.elicitation` (Phase 11c, P13, N336; [proposta] the key and its default): what a plugin server
 * that asks for input (`elicitation/create`) gets. `off` (default, as it always was): the OTheater
 * does not declare the capability, so the server is not asked to wait for anyone; `producer`: it
 * declares it and the question goes to the Producer's approval queue, never to the client.
 */
export const MCP_ELICITATION_MODES = ['off', 'producer'] as const;
/**
 * `mcp.progress.mode` (#563) [proposta]: what the framework MCP server sends while a tool call
 * lasts. `auto` (default): `notifications/progress` when the call carries a `progressToken`, a
 * `notifications/message` otherwise; `progress`: only with a `progressToken`; `off`: nothing.
 */
export const MCP_PROGRESS_MODES = ['auto', 'progress', 'off'] as const;
export const RESUME_PRESET_NAMES = ['balanced', 'patient', 'agile'] as const;

/**
 * `resume.package.summarize` (N126, decided 2026-11-18): who writes the long summary of the
 * continuation package. `deterministic` (default) builds it from the events and spends no quota;
 * `director_model` also asks the cheap model of the Director through a port, and the deterministic
 * summary stays in the package as the source of truth.
 */
export const PACKAGE_SUMMARIZE_MODES = ['deterministic', 'director_model'] as const;
/** [proposta] (P18) How much of the diff of the worktree the package carries. */
/**
 * [proposta] (P19) `resume.quota_wait_deadline`: whether the wait for a reset counts against the time
 * limit of the demand (`limits.demand_timeout`): `pause` stops the clock of the demand while the
 * attempt waits (the wait is not work); `count` lets the deadline run, so a long wait ends as a timeout.
 */
export const QUOTA_WAIT_DEADLINE_MODES = ['pause', 'count'] as const;
/**
 * [proposta] (P19) `resume.quota_wait_counts`: whether the native resume after a wait for the reset
 * counts in `resume.max_resumes`: `resume` counts it (a quota that comes and goes is bounded);
 * `free` does not (only a handoff or a stuck agent ends the loop). It never costs an attempt of the demand.
 */
export const QUOTA_WAIT_COUNTS_MODES = ['resume', 'free'] as const;
/**
 * [proposta] (P19) `resume.quota_wait_missed`: what follows a wait that ended with no word that the
 * profile came back (the reset did not come in time, `resume.quota_wait_grace` included): `handoff`
 * passes the baton, `park` leaves the attempt parked for a decision.
 */
export const QUOTA_WAIT_MISSED_MODES = ['handoff', 'park'] as const;
/**
 * [proposta] (P21b, N152) `resume.on_profile_removed`: what an attempt does when the profile of its
 * session is removed (cause `profile_removed`, architecture 5.16): `handoff` passes the baton to the
 * next Executor of the role (no attempt of the demand spent, outside `resume.max_resumes`); `park`
 * leaves the attempt `interrupted`, with `needsDecision`, for the Director to decide.
 */
export const ON_PROFILE_REMOVED_MODES = ['handoff', 'park'] as const;
/**
 * `resume.on_restart` (N307, decided 2026-11-25: default `native`): what the daemon does at start with an attempt of a live play that
 * was running when the previous daemon stopped (architecture 5.21). `native` keeps it for its play:
 * when the play runs the stage or the demand again, the same attempt is resumed by reloading its
 * conversation (`session/load`) in the same profile, with no new attempt; when that profile cannot
 * take it (or the conversation is gone) it falls back to `handoff`. `handoff` parks it at once as
 * `interrupted` and the play opens the next attempt (the behaviour before this key).
 */
export const ON_RESTART_MODES = ['native', 'handoff'] as const;
/**
 * `resume.when_unstarted` (N307, decided 2026-11-25: default `prompt`): what a native resume after a restart sends when the reloaded
 * conversation never started the task (the daemon died between `session.opened` and the
 * `session/prompt`, so the log of the attempt has no work of the client: no message, thought,
 * plan or tool call). `prompt` sends the task of the attempt again; `continue` sends
 * `resume.continue_prompt` as for any other resume.
 */
export const WHEN_UNSTARTED_MODES = ['prompt', 'continue'] as const;
export const PACKAGE_DIFF_MODES = ['full', 'stat', 'none'] as const;
/**
 * [proposta] (P18) What the handoff does in a role of short output (Reviewer, Screenwriter,
 * Critic): `redo` gives the work again to the new Executor with the partial notes; `continue`
 * treats it like any other role.
 */
export const PACKAGE_SHORT_OUTPUT_MODES = ['redo', 'continue'] as const;
/**
 * [proposta] `quota.probe.delivery`: how the `QuotaService` takes the readings of a probe. `both`
 * (default) watches the probes that can push and also polls `read` on a timer; `push` only
 * watches (a probe without `watch` is not used); `poll` only calls `read` on a timer.
 */
export const QUOTA_PROBE_DELIVERY_MODES = ['both', 'push', 'poll'] as const;
/**
 * `scenarios.director_failover` (P20, [proposta]): what the daemon does when the session of the
 * Director fails. `next` (default): a quota, a spending cap, a provider error or a drop opens a
 * new session with the next Executor; `quota_only`: only the first two causes; `off`: nothing.
 */
export const DIRECTOR_FAILOVER_MODES = ['next', 'quota_only', 'off'] as const;
export type DirectorFailoverMode = (typeof DIRECTOR_FAILOVER_MODES)[number];
/**
 * `scenarios.consultant_web` (issue #563, N418, [proposta]): whether the consultant of the chat gets
 * the native tool `web` (the web search and fetch of its client). `native` (default) adds it to the
 * policy of the role; `policy` leaves the policy as the layers settle it (`roles.consultant.policy`
 * and the scenario); `off` takes it out. The other roles never get it from here.
 */
export const CONSULTANT_WEB_MODES = ['native', 'policy', 'off'] as const;
export type ConsultantWebMode = (typeof CONSULTANT_WEB_MODES)[number];
/**
 * `scenarios.chat_trajectory` (issue #568, N419; default chosen by the owner): what the Director
 * writes to the log of its turns, so the Trajectories tab shows the chat as it shows a play (the
 * entry "Chat"). `full` (default) writes every update of its session (messages, thoughts, tool
 * calls, plan) and the end of each turn; `tools` writes only the tool calls and the end of each
 * turn; `off` writes none of them, as before. With `full` and `tools` the framework tools the
 * Director calls (`tool.*`) also land in the trajectory of the chat. The sessions of the other roles
 * the Director calls (consultations, ideas, agents of a workflow) run with the scenario as their
 * play, so they are in that trajectory whatever the mode.
 */
export const CHAT_TRAJECTORY_MODES = ['full', 'tools', 'off'] as const;
export type ChatTrajectoryMode = (typeof CHAT_TRAJECTORY_MODES)[number];
/**
 * `events.tool_diff` (issue #570, part 4, N423) [proposta]: the diffs of the edit tools the clients
 * report (the ACP `diff` content), as the unified diff lines of the `diffs` of a `tool_call` in the
 * `session.update` events. `truncated` (default) keeps at most `events.tool_diff_max_lines` lines of
 * one call and says how many it left out; `full` keeps all; `off` keeps none. The lines are masked
 * as the output of a terminal is, in every mode.
 */
export const TOOL_DIFF_MODES = ['truncated', 'full', 'off'] as const;
export type ToolDiffMode = (typeof TOOL_DIFF_MODES)[number];
/**
 * `scenarios.director_switch.in_turn` (P14, N242, [proposta]): what a manual switch of the Director
 * does when the Director is in the middle of a turn. `wait` (default): the switch waits for the
 * turn to end; `interrupt`: the turn is interrupted (as `/stop` does) and the switch happens now.
 */
export const DIRECTOR_SWITCH_IN_TURN_MODES = ['wait', 'interrupt'] as const;
export type DirectorSwitchInTurnMode = (typeof DIRECTOR_SWITCH_IN_TURN_MODES)[number];
/**
 * `scenarios.open.director` (issue #533, [proposta]): whether opening a scenario waits for its
 * Director. `background` (default): the opening answers when the scenario exists, and the Director
 * opens by itself (its failure or its wait for an Executor reach the chat as events); `wait`: the
 * answer comes only when the Director session is open (the behaviour before #533), which can pass
 * the 30 s the HTTP client waits when the client starts slowly.
 */
export const SCENARIO_OPEN_DIRECTOR_MODES = ['background', 'wait'] as const;
export type ScenarioOpenDirectorMode = (typeof SCENARIO_OPEN_DIRECTOR_MODES)[number];

/**
 * [proposta] `quota.minimax.mode` (P8): `off` (default) makes no call; `token_plan` reads the
 * remaining quota of the MiniMax Token Plan with the key of the profile (`GET /v1/token_plan/remains`).
 */
export const QUOTA_MINIMAX_MODES = ['off', 'token_plan'] as const;
/**
 * [proposta] `quota.minimax.usage_count_means`: what `current_*_usage_count` of the Token Plan
 * answer counts. Third-party notes [S] suggest what is LEFT (`remaining`, default); the real
 * meaning depends on the owner's key [N].
 */
export const QUOTA_MINIMAX_USAGE_COUNT_MEANS = ['remaining', 'used'] as const;
/**
 * `quota.opencode.mode` (P8; P25, N156). `auto` (default): a profile that declares
 * `profiles.<id>.codex_link` is read as `codex_link`, every other one as `ledger`. `codex_link`:
 * only the linked profiles have a reading, the 5h and 7d windows of the probe of Codex for the
 * Codex profile of the same ChatGPT account (the daemon reads no credential for it). `ledger`:
 * the usage of the sessions the daemon runs (the tokens of the answer of each prompt, or else the
 * growth of the context use) and their cost, compared with `limit_tokens` and `limit_usd`, for
 * every profile. [proposta] `off` keeps the probe without a reading, as before P8. In every mode
 * the 429 `subscription_sharing_*usage_limit_exceeded` is an exhausted quota.
 */
export const QUOTA_OPENCODE_MODES = ['auto', 'codex_link', 'ledger', 'off'] as const;
/**
 * [proposta] `quota.track` (2026-11-26): which accounts the quota service reads. `always` (default,
 * the owner's choice "Ao subir e ao cadastrar"): every active or draining subscription
 * (`token_plan`) is read from the start of the daemon, and a new one as soon as it is registered;
 * `on_session`: an account is read only once a session of it opens (the behaviour before this key,
 * apart from the OpenCode profiles, which are always tracked at the start).
 */
export const QUOTA_TRACK_MODES = ['always', 'on_session'] as const;
export type QuotaTrackMode = (typeof QUOTA_TRACK_MODES)[number];
/**
 * [proposta] `usage.subscription_display` (architecture 5.6, P10): what the screens show for a
 * subscription profile. `quota_and_equivalent` (default) shows the quota and, beside it, the API
 * equivalent; `quota` shows only the quota; `prorated` divides the `monthly_price_usd` of the plan
 * by the use of the month.
 */
export const USAGE_SUBSCRIPTION_DISPLAY_MODES = [
  'quota_and_equivalent',
  'quota',
  'prorated',
] as const;
/**
 * [proposta] `usage.cost_source` (5.6, P10): where the cost of a turn comes from.
 * `client_then_pricing` (default) takes the cost the client reports and prices the tokens with the
 * `pricing` table when it reports none; `pricing_table` always prices the tokens; `provider_billing`
 * would read the usage API of the provider ([a confirmar por provedor]): it is accepted here, but
 * no adapter exists yet, so the service works as `client_then_pricing` and says so in the log.
 */
export const USAGE_COST_SOURCE_MODES = [
  'client_then_pricing',
  'pricing_table',
  'provider_billing',
] as const;
/**
 * [proposta] `usage.ccusage.command_mode` (P12, N118): how the `ccusage` executable is found.
 * `explicit` (default) takes `command` as an absolute path and looks nowhere else; `path` takes
 * `command` (default `ccusage`) as a name to search in `PATH`, which the owner has to choose.
 */
export const USAGE_CCUSAGE_COMMAND_MODES = ['explicit', 'path'] as const;
/** [proposta] `usage.ccusage.pricing`: `offline` (default) never lets the tool call the network. */
export const USAGE_CCUSAGE_PRICING_MODES = ['offline', 'online'] as const;
/**
 * [proposta] `usage.ccusage.compare`: what is set against the `UsageService`. `tokens` (default)
 * compares input plus output tokens; `tokens_and_cost` also compares the cost, when both sides know it.
 */
export const USAGE_CCUSAGE_COMPARE_MODES = ['tokens', 'tokens_and_cost'] as const;

/** `usage.api_gateway` (5.6): a gateway that meters the API traffic. Off in v1; no other mode yet. */
export const USAGE_API_GATEWAY_MODES = ['off'] as const;

/** The clients the daemon can run attempts with (the keys of `clients`). */
export const CLIENT_IDS = ['claude-code', 'codex', 'opencode'] as const;
export type ClientId = (typeof CLIENT_IDS)[number];
/**
 * `clients.adapters.install` (P13, N254 revised) [proposta]: what the daemon does when the official
 * client is on `PATH` and its ACP adapter is not installed under `<dataDir>/adapters/`.
 * `auto` installs it without asking (with a warning and an event); `ask` shows what is missing and
 * installs after a yes (`ot init`, the Settings tab); `command` only through `ot adapters install`;
 * `off` never installs.
 */
export const ADAPTER_INSTALL_MODES = ['auto', 'ask', 'command', 'off'] as const;
export type AdapterInstallMode = (typeof ADAPTER_INSTALL_MODES)[number];
/**
 * `clients.detection.path` (P18, N321) [proposta]: the `PATH` the daemon searches for the clients
 * and gives them. `merge` (default) is the `PATH` the daemon got, and on Windows also the `Path` of
 * the registry (the user's and the machine's), so a client installed after the session of the
 * daemon began is found without a new logon; elsewhere it is the same as `process`. `process` is
 * only the `PATH` the daemon got.
 */
export const CLIENT_PATH_MODES = ['merge', 'process'] as const;
export type ClientPathMode = (typeof CLIENT_PATH_MODES)[number];
/**
 * `clients.detection.redetect` (P18, N321) [proposta]: when the daemon looks for the clients again
 * without a restart. `auto` (default): each time the setup assistant opens, before an account is
 * added and when asked (`POST /v1/setup/redetect`, the R key of the assistant). `manual`: only when
 * asked. A client found is added to the pool; one that is gone stays until the next start.
 */
export const CLIENT_REDETECT_MODES = ['auto', 'manual'] as const;
export type ClientRedetectMode = (typeof CLIENT_REDETECT_MODES)[number];
/** `clients.adapters.registry` default: where the pinned tarballs are downloaded from. */
export const DEFAULT_ADAPTER_REGISTRY = 'https://registry.npmjs.org';
/** `clients.adapters.redirect_max` default. */
export const DEFAULT_ADAPTER_REDIRECT_MAX = 3;
/** `clients.adapters.tar_max_entries` default. */
export const DEFAULT_ADAPTER_TAR_MAX_ENTRIES = 20_000;
/** `clients.adapters.redirect_hosts`: a bare host name, no scheme, port, path or wildcard. */
const HostnameSchema = z
  .string()
  .regex(
    /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/u,
    'expected a lower-case host name (no scheme, port, path or wildcard)',
  );
/** `clients.<id>.adapter`: `managed` (the one OTheater installs) or `path` (the one found in `PATH`); else an absolute path. */
export const ADAPTER_SOURCES = ['managed', 'path'] as const;

/**
 * Values of the keys that mirror an adapter's own list. The daemon imports adapters only in
 * `compose.ts`, so the lists are repeated here; `compose.test.ts` checks them against the adapters.
 */
export const CLIENT_ENV_INHERIT = ['minimal', 'none', 'all'] as const;
/**
 * `clients.<id>.version_source` (N63): where the version of a client comes from.
 * `auto` reads the `package.json` of the installed package and lets the `initialize` confirm or
 * correct it; `package_json` only reads the file; `initialize` only takes what the client says;
 * `config` takes only `client_version`. A `client_version` that is written wins in every mode.
 */
export const CLIENT_VERSION_SOURCES = ['auto', 'package_json', 'initialize', 'config'] as const;
export type ClientVersionSourceMode = (typeof CLIENT_VERSION_SOURCES)[number];
export const CLAUDE_SETTING_SOURCES = ['none', 'project', 'user'] as const;
/**
 * `clients.claude-code.utilization_unit` (N123): how the `utilization` of a `rate_limit_event`
 * is read. `ignore` (default) reads no number, `fraction` and `percent` fix the unit, and `auto`
 * takes 0..1 as a fraction and above 1 as a percentage and records the unit it saw. A value
 * outside 0..100 is refused with the reason in every mode.
 */
export const CLAUDE_UTILIZATION_UNITS = ['ignore', 'fraction', 'percent', 'auto'] as const;
/**
 * `clients.claude-code.quota_statusline` (P6): `file` (default) installs, in the `settings.json`
 * of each profile, a statusline command that keeps the quota windows in a file of the profile
 * directory, and the quota probe reads it; `off` installs nothing (and removes our own command),
 * so the probe has no reading and the profile stays `unknown` until a signal arrives.
 */
export const CLAUDE_QUOTA_STATUSLINES = ['file', 'off'] as const;
/**
 * `clients.claude-code.statusline_shell` (#565) [proposta]: how the statusline command is quoted.
 * `auto` (default) quotes for Windows on Windows and for `sh` elsewhere; `posix` and `windows` fix
 * it. The Windows form (double quotes, forward slashes) reads the same in `cmd.exe` and Git Bash.
 */
export const CLAUDE_STATUSLINE_SHELLS = ['auto', 'posix', 'windows'] as const;
export const CLAUDE_ACCOUNT_ENV = ['strip', 'keep'] as const;
export const CLAUDE_MODEL_CATALOG_SOURCES = ['session', 'reserve', 'session_or_reserve'] as const;
/**
 * `clients.claude-code.mcp_timeouts` (#563) [proposta]: the deadlines Claude Code gives an MCP tool
 * call of the daemon, such as a long `consult`. `set` (default) passes `tool` as `MCP_TOOL_TIMEOUT`
 * and `idle` as `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT` (`0` turns the idle deadline off; it never
 * exceeds `tool`); `keep` passes nothing and the client keeps its own (5 minutes of silence over
 * HTTP [S]). A variable in `env` or `env_allow` wins over the key.
 */
export const CLAUDE_MCP_TIMEOUT_MODES = ['set', 'keep'] as const;
export const CODEX_PROCESS_MODELS = ['multi-session', 'process-per-session'] as const;
/**
 * [proposta] Where the Codex model list comes from: `session` opens a session of the profile
 * without a prompt and reads its config options; `none` reads nothing (`models.list` rejects).
 */
export const CODEX_MODEL_CATALOG_SOURCES = ['session', 'none'] as const;

/**
 * [proposta] `clients.codex.quota.watch`: `off` reads the rate limits with one short `codex
 * app-server` per read (the default: one resident app-server costs about 114 MB, Phase 0 [V]); `resident`
 * keeps one per watched profile and takes its `account/rateLimits/updated` as well.
 */
export const CODEX_QUOTA_WATCH_MODES = ['off', 'resident'] as const;

export const CODEX_CREDENTIALS_STORES = ['file', 'keyring', 'auto'] as const;
export const CODEX_APPROVAL_POLICIES = ['on-request', 'untrusted'] as const;
/**
 * `clients.codex.inner_sandbox` (N129, owner's decision of 2026-11-18). What Codex does with its own
 * sandbox when layer 3 (`srt`) wraps it: `keep` (default; the client keeps `workspace-write`, whose
 * sandbox does not start inside the confinement, so its native shell fails and the roles with a shell
 * use the shells of the daemon), `full_access_when_wrapped` (with layer 3 on, Codex opens with no
 * sandbox of its own and `srt` is the only `os` layer), `nested` (with layer 3 on, `srt` lets this
 * client make user namespaces and Codex keeps its sandbox; the write denies of `srt` get weaker for
 * its process). Without layer 3 the last two behave as `keep`.
 */
export const CODEX_INNER_SANDBOX_MODES = ['keep', 'full_access_when_wrapped', 'nested'] as const;
/** Modes the adapter never selects (`agent` hands the escalation to a reviewer, `agent-full-access` asks nothing). */
export const CODEX_VETOED_MODES = ['agent', 'agent-full-access'] as const;
export const OPENCODE_ISOLATED_HOMES = ['data', 'config', 'state', 'cache'] as const;
export const OPENCODE_PROJECT_CONFIG = ['disabled', 'enabled'] as const;
export const OPENCODE_READ_ONLY_MODES = ['none', 'plan'] as const;
export const UNENFORCED_MODES = ['refuse', 'warn', 'allow'] as const;
/**
 * [proposta, N287] `security.attachment_roots.mode`: `list` (default) takes an attachment by `path`
 * only from the folders of the list; `any` takes any readable file (the old behaviour).
 */
export const ATTACHMENT_ROOT_MODES = ['list', 'any'] as const;
/** An absolute path (POSIX, drive or UNC) or one that starts at the home folder (`~`, `~/...`). */
const ABSOLUTE_OR_HOME_PATH = /^(~([\\/]|$)|\/|[A-Za-z]:[\\/]|\\\\)/;
/** [proposta, N287] The folders `security.attachment_roots` adds by itself in `list` mode. */
export const ATTACHMENT_ROOT_DEFAULTS = ['project', 'worktrees', 'documents', 'downloads'] as const;
/** [proposta, N290] `shell.node_inline`: `deny` (default) refuses `node -e`, `-p`, `-r`, `--import`...; `allow` lets them run. */
export const SHELL_NODE_INLINE_MODES = ['deny', 'allow'] as const;
/** [proposta, N280] `shell.http_get.block_private`: `on` (default) refuses private, loopback, link-local and metadata addresses. */
export const SHELL_HTTP_PRIVATE_MODES = ['on', 'off'] as const;
/** [proposta, N461] `api.chat.client_id_dedupe`: `on` (default) drops a repeated `clientId` of a chat message; `off` takes every message. */
export const CHAT_CLIENT_ID_DEDUPE_MODES = ['on', 'off'] as const;
/** `security.catalog_probe`: whether the session that only reads a catalog skips `unenforced`. */
export const CATALOG_PROBE_MODES = ['allow', 'refuse'] as const;
/**
 * `security.catalog_probe_log`: how often the daemon writes the `catalog_probe_exempt` warning.
 * `once`: once per client and adapter version in each run of the daemon; `every`: at every
 * catalog read; `off`: never.
 */
export const CATALOG_PROBE_LOG_MODES = ['once', 'every', 'off'] as const;
/**
 * [proposta] `notices.*`: whether a notice that a client gives the daemon is also a `daemon.notice`
 * (Phase 10b, P2d). `event` (default): it is, as every situation that only went to the log; `off`: the
 * event is not written and the log line stays.
 */
export const NOTICE_MODES = ['event', 'off'] as const;
/**
 * `web.serve` (Phase 12, P4, N388, owner, 2026-12-01): `daemon` (default) serves the build of the web
 * interface on the port of the API (same origin, no CORS); `off` serves nothing and the API is exactly
 * what it was (no cookie, no `/v1/web/*` route).
 */
export const WEB_SERVE_MODES = ['daemon', 'off'] as const;
/**
 * `web.open` (Phase 12, P4) [proposta]: what `ot web` does with the address that carries the one-use
 * code. `auto` (default) opens the browser of the system (and prints the address only if it cannot);
 * `print` only prints it; `off` turns the command off: it asks for no code and says so (a machine
 * where no one should get into the web interface from the terminal).
 */
export const WEB_OPEN_MODES = ['auto', 'print', 'off'] as const;
export const CONFORMANCE_MODES = ['on_version_change', 'every_start', 'off'] as const;
/**
 * `sandbox.mode` (architecture 5.8, layer 3): `runtime` confines the clients and the commands of
 * the daemon with the OS mechanism (bubblewrap on Linux, Seatbelt on macOS) where an adapter
 * exists; `off` turns layer 3 off, and then `security.unenforced` decides what happens to the
 * fields that only layer 3 guarantees (`writeScope`, `network`).
 */
export const SANDBOX_MODES = ['runtime', 'off'] as const;
/**
 * `sandbox.mcp_bridge` (N115, N161): how a confined client reaches the MCP server of the daemon,
 * which listens on the loopback of the host (a sandbox on Linux has its own loopback, and Seatbelt
 * on macOS refuses the loopback of the host with `EPERM`).
 *
 * - `proxy` (Linux): a listener inside the sandbox on the same port forwards to the host over the
 *   proxy of the sandbox library (TCP only, the Unix-socket filter stays on).
 * - `unix` (macOS): the server also listens on a Unix socket in a folder of the daemon, which
 *   Seatbelt lets the client connect to (and nothing else of that kind); the client gets the server
 *   as a stdio process, a shim that carries each message over that socket.
 * - `auto` (default): `unix` on macOS, `proxy` elsewhere.
 * - `off`: no bridge, only the `localhost:<port>` domain rule, which a client that honours
 *   `NO_PROXY` cannot use.
 */
/** `api.token`: how long the API token lives (P3 of docs/17). */
export const API_TOKEN_MODES = ['persistent', 'per_start'] as const;
export type ApiTokenMode = (typeof API_TOKEN_MODES)[number];

/**
 * `api.remote`: where the API listens beyond the loopback (Phase 12, P18a; N165, N168, N396). `off`
 * (default): the loopback only. `vpn`: also on the address of the VPN interface, with TLS of its own.
 * `proxy`: still the loopback only, behind a reverse proxy that ends the TLS.
 */
export const API_REMOTE_MODES = ['off', 'vpn', 'proxy'] as const;
export type ApiRemoteMode = (typeof API_REMOTE_MODES)[number];

/**
 * `api.proxy.forwarded_proto` [proposta]: `require` (default) refuses a request that came through the
 * proxy without `X-Forwarded-Proto: https` (the proxy would be handing the API over plain HTTP);
 * `ignore` skips that check, for a proxy that cannot send the header.
 */
export const API_PROXY_FORWARDED_PROTO_MODES = ['require', 'ignore'] as const;
export type ApiProxyForwardedProtoMode = (typeof API_PROXY_FORWARDED_PROTO_MODES)[number];

/**
 * `api.remote_owner_token` [proposta]: `refuse` (default) turns away the owner token (the one in
 * `api-token`) on the VPN address and behind the proxy, where only the token of a paired device is
 * taken, so a device that leaks its token is revoked alone and the owner token never travels; `accept`
 * lets the owner token in on those addresses too.
 */
export const API_REMOTE_OWNER_TOKEN_MODES = ['refuse', 'accept'] as const;
export type ApiRemoteOwnerTokenMode = (typeof API_REMOTE_OWNER_TOKEN_MODES)[number];

/**
 * `api.remote_device_scope` (Phase 12, P21a; N396, N439) [proposta]: how far the token of a paired device
 * reaches, by the scope each route declares (`ApiRouteScope`). `use` (default) lets it use the daemon
 * (read state, chat, demands, answers to permission questions); `operate` adds what acts on the machine
 * (terminal, `/` commands, writing a file, actions of plugins, the browser screen); `full` adds the
 * administration (configuration, stopping and updating the daemon, setup, plugins, accounts). The
 * routes of the owner (pairing, devices, token, web session) answer to no device in any mode.
 */
export const API_REMOTE_DEVICE_SCOPES = ['use', 'operate', 'full'] as const;
export type ApiRemoteDeviceScope = (typeof API_REMOTE_DEVICE_SCOPES)[number];

/**
 * `api.pair.throttle` (Phase 12, P21c, A5; N439) [proposta]: `window` (default) counts the failed
 * redeems of a pairing code (of a device, of the web and of the extension, all in one count) and, past
 * `api.pair.throttle_max` of them in the last `api.pair.throttle_window`, answers 429 `rate_limited`
 * with `Retry-After` to every redeem until the window has room again; `off` leaves only the limit per
 * code (`api.pair.max_attempts`).
 */
export const API_PAIR_THROTTLE_MODES = ['window', 'off'] as const;
export type ApiPairThrottleMode = (typeof API_PAIR_THROTTLE_MODES)[number];

/**
 * `api.proxy.listener` (Phase 12, P21a; N396, N439) [proposta]: where the reverse proxy reaches the API.
 * `dedicated` (default) opens a second loopback port only for the proxy: whatever arrives there is the
 * `proxy` channel, with no header to inspect, and a request that carries proxy headers (or the public
 * `Host`) on the main port is refused, so a local process cannot pass for a device by forging them.
 * `shared` keeps the proxy on the main port, told apart by the `X-Forwarded-*` headers.
 */
export const API_PROXY_LISTENER_MODES = ['dedicated', 'shared'] as const;
export type ApiProxyListenerMode = (typeof API_PROXY_LISTENER_MODES)[number];

/**
 * `discovery.mode` (Phase 12, P19; N381) [proposta]: `off` (default) looks for no other daemon;
 * `tailnet` asks the local Tailscale which nodes are on the network and probes the online ones.
 */
export const DISCOVERY_MODES = ['off', 'tailnet'] as const;
export type DiscoveryMode = (typeof DISCOVERY_MODES)[number];

/**
 * `discovery.owner` [proposta]: `same_user` (default) lists only the nodes of the same Tailscale user as
 * this one (the `UserID` of the peer equals the one of `Self`, so no `whois` call is needed); `any`
 * lists every online node of the tailnet, shared ones included.
 */
export const DISCOVERY_OWNER_MODES = ['same_user', 'any'] as const;
export type DiscoveryOwnerMode = (typeof DISCOVERY_OWNER_MODES)[number];

/**
 * `discovery.beacon` [proposta]: whether this daemon answers the probe of another one
 * (`GET /v1/discovery/beacon`, no token, on the VPN address only). `auto` (default) answers only while
 * `discovery.mode` is `tailnet`, so a daemon that does not look for others is not looked for either;
 * `on` answers always; `off` never.
 */
export const DISCOVERY_BEACON_MODES = ['auto', 'on', 'off'] as const;
export type DiscoveryBeaconMode = (typeof DISCOVERY_BEACON_MODES)[number];

/** A Tailscale tag as the LocalAPI writes it: `tag:` and a name. */
const TAILSCALE_TAG_PATTERN = /^tag:[A-Za-z][A-Za-z0-9-]{0,62}$/;

/** A host name or an address of the VPN as a `Host` header names it (no port, no scheme, no path). */
const VPN_HOST_PATTERN = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;

/** The name of a network interface: what `os.networkInterfaces()` calls it (spaces allowed, as on Windows). */
// eslint-disable-next-line no-control-regex -- the point is to refuse control characters
const INTERFACE_NAME_PATTERN = /^[^\u0000-\u001f\u007f/\\]{1,64}$/;

/** True for the text of an origin as a browser writes it: scheme, host, optional port, no path. */
function isOriginText(text: string): boolean {
  try {
    const url = new URL(text);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === text;
  } catch {
    return false;
  }
}

/** What `appKeymapErrors` takes: `app.keymap` as parsed. */
interface AppKeymapInput {
  readonly preset: string;
  readonly overrides: Readonly<Record<string, string | readonly string[]>>;
}

/**
 * The errors of `app.keymap` (Phase 13, P3b): the keymap of the app is valid when it resolves on
 * the web and on the desktop. An override counts on each surface the action is on: an action of
 * the web only (`scenarios.rename`) is checked on the web, one of the desktop only (`window.zoomIn`)
 * on the desktop, and one on both (`app.quit` is on the terminal and the desktop; the tabs are on
 * both) on both. An id that is on neither surface is an unknown action. A problem only the desktop
 * has carries `(surface: desktop)` in its message; the one both share is told once. Pure.
 */
function appKeymapErrors(keymap: AppKeymapInput): readonly { actionId: string; message: string }[] {
  const idsOf = (surface: 'web' | 'desktop') =>
    new Set(
      DEFAULT_UI_REGISTRY.entries
        .filter((entry) => entry.surfaces.includes(surface))
        .map((e) => e.id),
    );
  const onWeb = idsOf('web');
  const onDesktop = idsOf('desktop');
  const forWeb: Record<string, string | readonly string[]> = {};
  const forDesktop: Record<string, string | readonly string[]> = {};
  for (const [actionId, value] of Object.entries(keymap.overrides)) {
    // An id on neither surface goes to the web, which says it is not an action of the registry.
    if (onWeb.has(actionId) || !onDesktop.has(actionId)) forWeb[actionId] = value;
    if (onDesktop.has(actionId)) forDesktop[actionId] = value;
  }
  const errors: { actionId: string; message: string }[] = [];
  const told = new Set<string>();
  for (const surface of ['web', 'desktop'] as const) {
    const result = resolveKeymap(DEFAULT_UI_REGISTRY, {
      surface,
      preset: keymap.preset,
      overrides: surface === 'web' ? forWeb : forDesktop,
    });
    if (result.ok) continue;
    for (const error of result.errors) {
      const key = `${error.actionId}\u0000${error.message}`;
      if (told.has(key)) continue;
      told.add(key);
      errors.push({
        // A repeat is told on the action of the owner's override, not on the preset's one it hit.
        actionId:
          error.actionId in keymap.overrides || error.otherActionId === undefined
            ? error.actionId
            : error.otherActionId,
        message: surface === 'web' ? error.message : `${error.message} (surface: desktop)`,
      });
    }
  }
  return errors;
}

export const SANDBOX_MCP_BRIDGE_MODES = ['auto', 'proxy', 'unix', 'off'] as const;
export type SandboxMcpBridgeMode = (typeof SANDBOX_MCP_BRIDGE_MODES)[number];

/** The bridge `sandbox.mcp_bridge` stands for on this platform; `auto` resolved. Pure. */
export function resolveMcpBridge(
  mode: SandboxMcpBridgeMode,
  platform: NodeJS.Platform,
): Exclude<SandboxMcpBridgeMode, 'auto'> {
  if (mode === 'auto') return platform === 'darwin' ? 'unix' : 'proxy';
  if (mode === 'unix' && platform !== 'darwin') {
    throw new InvalidInput(
      'sandbox.mcp_bridge: unix works on macOS only (the sandbox of Linux blocks Unix sockets, N115); use proxy or auto',
    );
  }
  return mode;
}

/** `plugins.panel.max_bytes` (Phase 9, P10, [proposta]): a size above zero, or `off` (no limit, `null`). */
const PluginPanelMaxBytesSchema = z.union([
  z.literal('off').transform(() => null),
  SizeSchema.refine((bytes) => bytes > 0, 'expected a size above zero, or off'),
]);

/** `plugins.events` (Phase 9, P8, [proposta]): whether the events a plugin publishes are written. */
export const PLUGIN_EVENT_MODES = ['declared', 'off'] as const;
export type PluginEventMode = (typeof PLUGIN_EVENT_MODES)[number];

/**
 * `plugins.event_rate` (N243 item 67, [proposta]): `off`, or the most events and refusals one plugin
 * may send in one project in one window. A fixed window that starts at the first event; what comes
 * after `max` is dropped until the window ends.
 */
const PluginEventRateSchema = z.union([
  z.literal('off').transform(() => null),
  z.strictObject({
    max: z.int().min(1).max(1_000_000).default(100),
    window: DurationSchema.prefault('10s'),
  }),
]);

/**
 * `plugins.project_dir` (Phase 9, [proposta]): whether the process of a plugin is told the folder of
 * its project in `OTHEATER_PROJECT_DIR`.
 */
export const PLUGIN_PROJECT_DIR_MODES = ['scenario', 'off'] as const;
export type PluginProjectDirMode = (typeof PLUGIN_PROJECT_DIR_MODES)[number];

/**
 * What a target of a plugin with no secret in the vault does (`plugins.targets.on_missing`; Phase
 * 11c, P7, N349; the modes are [proposta]): `fail` (default) keeps the server from starting, with
 * `plugin.target_missing`; `ask` asks the Producer whether to run it with the secrets of
 * `plugins.targets.default` instead (and `fail` when nobody answers yes).
 */
export const PLUGIN_TARGET_ON_MISSING_MODES = ['fail', 'ask'] as const;
export type PluginTargetOnMissing = (typeof PLUGIN_TARGET_ON_MISSING_MODES)[number];

/**
 * `events.unknown_type` (owner's decision N80, 2026-11-17): what `append` does with an event
 * whose type is not in the event registry or whose payload fails its schema. `reject` throws
 * and stores nothing; `warn` stores it and logs a warning.
 */
export const EVENT_UNKNOWN_TYPE_MODES = ['reject', 'warn'] as const;
export type EventUnknownTypeMode = (typeof EVENT_UNKNOWN_TYPE_MODES)[number];

/**
 * The `resume.preset` table of architecture 5.16 (decision N14): one row fills every value at once,
 * and an individual key overrides only its own value. `transient_backoff` does not change with the
 * preset ([proposta] in 5.16).
 */
export const RESUME_PRESETS = {
  balanced: {
    max_resumes: 5,
    max_free_resumes: 3,
    quota_wait_max: 30 * 60_000,
    checkpoint_every: 10 * 60_000,
    no_event_for: 10 * 60_000,
    same_error_times: 3,
  },
  patient: {
    max_resumes: 8,
    max_free_resumes: 3,
    quota_wait_max: 2 * 3_600_000,
    checkpoint_every: 15 * 60_000,
    no_event_for: 20 * 60_000,
    same_error_times: 5,
  },
  agile: {
    max_resumes: 3,
    max_free_resumes: 3,
    quota_wait_max: 10 * 60_000,
    checkpoint_every: 5 * 60_000,
    no_event_for: 5 * 60_000,
    same_error_times: 2,
  },
} as const;

export const LIMIT_PRESET_NAMES = ['moderate', 'economical', 'persistent'] as const;
export type LimitPresetName = (typeof LIMIT_PRESET_NAMES)[number];

/** The counters and timeouts of `limits` (architecture 5.4), as the pipeline reads them. */
export interface PlayLimits {
  readonly plan_reviews: number;
  readonly critic_rejections: number;
  readonly attempts_per_demand: number;
  readonly script_validations: number;
  readonly script_vetoes: number;
  readonly script_returns: number;
  readonly structural_restarts: number;
  readonly submit_retries: number;
  /** Milliseconds. */
  readonly demand_timeout: number;
  /** Milliseconds. */
  readonly demand_timeout_max: number;
}

/**
 * What `limits.on_turn_timeout` does when a turn of a session outlives `limits.turn_timeout`
 * (N184, [proposta]): `cancel` (default) cancels the session and ends the attempt as `timed_out`
 * with the cause `turn_timeout`, `notice` only writes the event `session.turn_timeout` and lets the
 * turn go on (the deadline of the attempt stays the cut), `off` turns the limit off.
 */
export const TURN_TIMEOUT_MODES = ['cancel', 'notice', 'off'] as const;
export type TurnTimeoutMode = (typeof TURN_TIMEOUT_MODES)[number];

/**
 * What `pause.mode` does with the work in flight when a play is paused (N176, owner, 2026-11-20):
 * `drain` (default) lets the running stage or Actor finish and opens nothing new; `interrupt`
 * interrupts the running attempts with the cause `paused`, saving the checkpoint, and they resume
 * where they stopped. The request of the pause may name its own mode.
 */
export const PAUSE_MODES = ['drain', 'interrupt'] as const;
export type PauseMode = (typeof PAUSE_MODES)[number];

/**
 * The resolved `limits` of the configuration: the values plus the name of the preset and the
 * limit of a single turn (N184), which is no counter of the pipeline and so is not in `PlayLimits`.
 */
export interface ResolvedLimits extends PlayLimits {
  readonly preset: LimitPresetName;
  /** Milliseconds: how long one turn (one prompt of a session) may take. */
  readonly turn_timeout: number;
  readonly on_turn_timeout: TurnTimeoutMode;
}

/**
 * `limits.turn_timeout` by preset, in milliseconds (N184). [proposta] Each one is below the
 * `demand_timeout` of its preset: the turn limit cuts a turn that does not end, the demand limit
 * cuts the demand as a whole.
 */
export const TURN_TIMEOUT_PRESETS: Readonly<Record<LimitPresetName, number>> = {
  moderate: 15 * 60_000,
  economical: 10 * 60_000,
  persistent: 25 * 60_000,
};

/**
 * The three presets of `limits` (architecture 5.4, table "Predefinição"; `submit_retries` is the
 * N79 column). A preset fills every value at once and an individual key overrides only its own.
 */
export const LIMIT_PRESETS: Readonly<Record<LimitPresetName, PlayLimits>> = {
  moderate: {
    plan_reviews: 2,
    critic_rejections: 2,
    attempts_per_demand: 3,
    script_validations: 3,
    script_vetoes: 2,
    script_returns: 2,
    structural_restarts: 1,
    submit_retries: 2,
    demand_timeout: 30 * 60_000,
    demand_timeout_max: 2 * 3_600_000,
  },
  economical: {
    plan_reviews: 1,
    critic_rejections: 1,
    attempts_per_demand: 2,
    script_validations: 2,
    script_vetoes: 1,
    script_returns: 1,
    structural_restarts: 0,
    submit_retries: 1,
    demand_timeout: 20 * 60_000,
    demand_timeout_max: 3_600_000,
  },
  persistent: {
    plan_reviews: 3,
    critic_rejections: 3,
    attempts_per_demand: 4,
    script_validations: 4,
    script_vetoes: 3,
    script_returns: 3,
    structural_restarts: 2,
    submit_retries: 3,
    demand_timeout: 45 * 60_000,
    demand_timeout_max: 3 * 3_600_000,
  },
};

/** Fills the keys the user did not write from the preset. */
function resolveLimits(
  limits: { preset: LimitPresetName } & { [K in keyof PlayLimits]?: number | undefined } & {
    turn_timeout?: number | undefined;
    on_turn_timeout: TurnTimeoutMode;
  },
): ResolvedLimits {
  const preset = LIMIT_PRESETS[limits.preset];
  const demandTimeout = limits.demand_timeout ?? preset.demand_timeout;
  return {
    preset: limits.preset,
    plan_reviews: limits.plan_reviews ?? preset.plan_reviews,
    critic_rejections: limits.critic_rejections ?? preset.critic_rejections,
    attempts_per_demand: limits.attempts_per_demand ?? preset.attempts_per_demand,
    script_validations: limits.script_validations ?? preset.script_validations,
    script_vetoes: limits.script_vetoes ?? preset.script_vetoes,
    script_returns: limits.script_returns ?? preset.script_returns,
    structural_restarts: limits.structural_restarts ?? preset.structural_restarts,
    submit_retries: limits.submit_retries ?? preset.submit_retries,
    demand_timeout: limits.demand_timeout ?? preset.demand_timeout,
    demand_timeout_max: limits.demand_timeout_max ?? preset.demand_timeout_max,
    // A preset value never goes above the demand limit the user wrote; a value the user wrote is
    // checked against it by the schema.
    turn_timeout:
      limits.turn_timeout ?? Math.min(TURN_TIMEOUT_PRESETS[limits.preset], demandTimeout),
    on_turn_timeout: limits.on_turn_timeout,
  };
}

export const VERIFY_MODES = ['run', 'skip'] as const;
export type VerifyMode = (typeof VERIFY_MODES)[number];

/**
 * What a rebase of a dependent onto the new branch of a redone dependency does when it
 * conflicts (architecture 5.5, N82). `redo`: a new attempt of the dependent from the new
 * dependency branch, with the old diff in the Actor's context (default); `script_failure`: the
 * conflict is a script failure; `resolve_attempt`: an attempt only to resolve the conflict.
 */
export const REBASE_CONFLICT_MODES = ['redo', 'script_failure', 'resolve_attempt'] as const;
export type RebaseConflictMode = (typeof REBASE_CONFLICT_MODES)[number];

/**
 * What the delivery does when the project's base moved while the play ran (N83). `update`: merge
 * the base into the integration and run `verify` again (default); `deliver_and_warn`: open the PR
 * with the conflicts listed; `ask`: the Producer chooses (with nobody watching it is `update`).
 */
export const BASE_DRIFT_MODES = ['update', 'deliver_and_warn', 'ask'] as const;
export type BaseDriftMode = (typeof BASE_DRIFT_MODES)[number];

/**
 * [proposta] What the daemon does when the Producer leaves while the question of
 * `delivery.mode: ask` waits (N89, P9). `pr` (default, the safe side): once the chat is no longer
 * present the play goes on with the PR; `wait`: it keeps waiting for the Producer to come back
 * (until `delivery.ask.timeout`, if there is one).
 */
export const DELIVERY_ASK_LEAVE_MODES = ['pr', 'wait'] as const;
export type DeliveryAskLeaveMode = (typeof DELIVERY_ASK_LEAVE_MODES)[number];

/**
 * [proposta] `delivery.applied_change.approval` (Phase 11c, P9, D4): whether the Producer approves
 * every apply of a delivery by a tool of a plugin (`always`, default) or only the first one at each
 * target, with the yes remembered for the next ones (`first_per_target`).
 */
export const APPLIED_CHANGE_APPROVAL_MODES = ['always', 'first_per_target'] as const;
export type AppliedChangeApprovalMode = (typeof APPLIED_CHANGE_APPROVAL_MODES)[number];

/**
 * `delivery.applied_change.undo` (Phase 11c, P9, D4): `offer` (default) offers the undo of a change
 * on the API when the plugin declares an undo tool; `off` offers none.
 */
export const APPLIED_CHANGE_UNDO_MODES = ['offer', 'off'] as const;
export type AppliedChangeUndoMode = (typeof APPLIED_CHANGE_UNDO_MODES)[number];

/**
 * `profiles.same_provider_notice` (Phase 5, P2; N127 decided the drain keys on 2026-11-18, this one stays
 * [proposta]; N377, 2026-11-30: the notice no longer asks for an acceptance by default). When
 * registering a second subscription profile of the same provider the tool only warns and goes on
 * ("the tool allowing it is not the person doing it"): `once` (default) warns on the first extra
 * subscription of each provider, makes the profile with no acceptance and records on it that the
 * notice was shown (`noticeAcceptedAt`, which since N377 means "notice recorded", the column is the
 * same); a later profile of that provider is not warned again; `always` warns on every such profile
 * and makes it with no acceptance; `require` is the behaviour before N377: nothing is made until the
 * Producer accepts the notice (`needs_notice`, then `acceptNotice`), the acceptance being what is
 * recorded on the profile, and it asks once per provider, like `once`; `off` never warns. An API
 * profile never triggers it, in any mode. Every notice shown is also the event
 * `profile.notice_shown` (or `profile.notice_accepted` with `require`).
 */
export const SAME_PROVIDER_NOTICE_MODES = ['once', 'always', 'require', 'off'] as const;
export type SameProviderNoticeMode = (typeof SAME_PROVIDER_NOTICE_MODES)[number];

/**
 * `profiles.terms_url` (N377, 2026-11-30, [proposta]): the link to the terms of a provider that the
 * same-provider notice carries, by provider id (lower case). A provider not listed has no link, and
 * the notice then says to read the terms of the provider. The built-in ones are the page of the
 * Anthropic consumer terms (consulted on 2026-11-30 for docs/07 [S]) and the OpenAI terms of use
 * ([N]: the page was not opened); there is none for the OpenCode providers. OTheater does not say
 * what the terms allow: the link is for the person to read them.
 */
export const DEFAULT_PROVIDER_TERMS_URLS: Readonly<Record<string, string>> = {
  anthropic: 'https://www.anthropic.com/legal/consumer-terms',
  openai: 'https://openai.com/policies/terms-of-use',
};

/**
 * `profiles.exec.env_inherit` (P28a, N159) [proposta]: the environment `ot profile exec` gives the
 * official CLI. `terminal` (default) is the environment of the person's terminal, without what the
 * adapter says points at another account or profile (`ProfileCli.unsetEnv`), plus the variables of
 * the profile and, for an API profile, its key from the vault. `client` starts instead from the
 * minimal environment the daemon gives an Executor (`clients.*.env` included), the strict mode.
 */
export const PROFILE_EXEC_ENV_INHERIT_MODES = ['terminal', 'client'] as const;
export type ProfileExecEnvInheritMode = (typeof PROFILE_EXEC_ENV_INHERIT_MODES)[number];

/**
 * `profiles.shims.mode` (P28b, N159; owner, 2026-11-19, [proposta] for the modes): the commands by
 * profile in `<data>/bin`. `auto` (default) writes and removes them as profiles are added and removed;
 * `manual` writes them only on `ot profile shims sync`; `off` writes none (the ones already there
 * stay until a sync in another mode).
 */
export const PROFILE_SHIMS_MODES = ['auto', 'manual', 'off'] as const;
export type ProfileShimsMode = (typeof PROFILE_SHIMS_MODES)[number];

/**
 * `profiles.add.login` (2026-11-22; owner's request, [proposta] for the name and the modes): what
 * adding a subscription account (`token_plan`) does about its login, so the account is ready at
 * once. `ask` (default) asks "log in now?" after the account is made (the terminal interface and
 * `ot profile add` in a terminal); `auto` logs in straight away; `off` never offers it (the login
 * stays a step of its own: `L` in the tab Settings, `ot profile exec <id> login`). An API account,
 * and an account that already has a login, are outside the rule. `ot profile add --login` and
 * `--no-login` override the mode for that one command.
 */
export const PROFILE_ADD_LOGIN_MODES = ['ask', 'auto', 'off'] as const;
export type ProfileAddLoginMode = (typeof PROFILE_ADD_LOGIN_MODES)[number];

/** `profiles.shims.prefix`: empty by default (owner, N159); letters, digits, `.`, `_` and `-`. */
export const SHIM_PREFIX = /^[A-Za-z0-9._-]*$/;

/** A common name of `ot profile exec`, or a client id: lower case, digits and `-`. */
const CommonNameSchema = z.string().regex(COMMON_NAME, 'expected lower case, digits and -');

/** `profiles.commands` and `profiles.options`: by common name, then by client id, the tokens. */
const commonWordsSchema = (minTokens: number) =>
  z
    .record(CommonNameSchema, z.record(CommonNameSchema, z.array(z.string().min(1)).min(minTokens)))
    .default({});

/**
 * `profiles.drain.on_timeout` (Phase 5, P2 and P21; N127, decided 2026-11-18: default `handoff`).
 * What happens to the sessions still running when `profiles.drain.timeout` ends: `handoff` takes
 * them off the profile and passes the baton (P18) to the next Executor of the role, so the demand
 * is not lost; `wait` keeps the profile `draining` until they end; `force` stops them (their
 * attempts stay `awaiting_resume`) and ends the client processes of the profile.
 */
export const DRAIN_ON_TIMEOUT_MODES = ['handoff', 'wait', 'force'] as const;
export type DrainOnTimeoutMode = (typeof DRAIN_ON_TIMEOUT_MODES)[number];

/**
 * [proposta] (P21b, N153) `profiles.drain.director`: what a drain does with the Director (and the
 * consultant) whose session stands on the profile that leaves: `failover` moves the Director to the
 * next Executor of its list (the failover of P20, cause `profile_removed`) and closes the standing
 * session of the consultant, so the removal is not held; `wait` is the behaviour before P21b: the
 * session holds its lease and the removal waits for it (`Conflict`, until it sleeps or `force`).
 */
export const DRAIN_DIRECTOR_MODES = ['failover', 'wait'] as const;
export type DrainDirectorMode = (typeof DRAIN_DIRECTOR_MODES)[number];

/**
 * `profiles.drain.removed_dir` (Phase 5, P2 and P21; N127, decided 2026-11-18: default `delete`).
 * What removal does with the directory of the profile, after the logout: `delete` removes it;
 * `keep_backup` moves it to `<data>/profiles/.removed/<client>-<name>-<epoch>` instead of deleting.
 * Either way only a directory inside `<data>/profiles` is touched.
 */
export const REMOVED_DIR_MODES = ['delete', 'keep_backup'] as const;
export type RemovedDirMode = (typeof REMOVED_DIR_MODES)[number];

/**
 * What the daemon does with the conventions of a repository the Producer imports (architecture
 * 5.20; P7). `ask` (default): it detects them and asks the Producer to confirm or correct them,
 * in the chat, until they do; `detect`: it detects them and uses them as they are, without asking;
 * `off`: it detects nothing and a delivery follows no convention of the project.
 */
export const CONVENTIONS_MODES = ['ask', 'detect', 'off'] as const;
export type ConventionsMode = (typeof CONVENTIONS_MODES)[number];

/**
 * `projects.init.mode` [proposta] (N332): what the daemon does when the Producer opens a project on a
 * folder that has files and no git repository. `ask` (default): it refuses with `invalid_input`
 * (`details.reason: 'needs_init'`) and the client asks the Producer to choose; `commit_all`:
 * `git init` and a first commit with every file (the `.gitignore` is respected); `empty_commit`:
 * `git init` and an empty first commit (the files stay out of the index); `refuse`: it never
 * initializes a repository in a folder with files.
 */
export const INIT_MODES = ['ask', 'commit_all', 'empty_commit', 'refuse'] as const;
export type InitMode = (typeof INIT_MODES)[number];

/**
 * `projects.init.empty_mode` [proposta] (N332): what the daemon does when the Producer opens a project
 * on an empty folder or one that does not exist, with no `init` and no `newProject` in the request
 * (an explicit `init` or `newProject` always wins). `ask` (default): it refuses with `invalid_input`
 * (`details.reason: 'needs_init'`, `details.state: 'empty' | 'missing'`) and the client asks the
 * Producer to choose; `software`: it acts as if `newProject: true` came (the structure of the
 * project profile `projects.init.profile`, the official `software` by default; P8); `empty_repo`: it acts as if `init: 'empty_repo'` came (`git init` and an empty
 * first commit); `refuse`: it refuses, as it did before N332.
 */
export const EMPTY_INIT_MODES = ['ask', 'software', 'empty_repo', 'refuse'] as const;
export type EmptyInitMode = (typeof EMPTY_INIT_MODES)[number];

/**
 * `scenarios.templates.roles` [proposta] (Phase 11c, P8): what creating a scenario from a template
 * does when a role the template cites is not in the role registry. `strict` (default): it refuses
 * (`invalid_input`), nothing is created; `ignore`: the scenario is created and the unknown role is
 * left in the `roles` of the event `scenario.template.applied`.
 */
export const SCENARIO_TEMPLATE_ROLE_MODES = ['strict', 'ignore'] as const;
export type ScenarioTemplateRoleMode = (typeof SCENARIO_TEMPLATE_ROLE_MODES)[number];

/**
 * Does a delivery keep a changelog? (N100, architecture 5.20.) `always` (default): every delivery
 * adds its entry, creating `CHANGELOG.md` in Keep a Changelog format when the repository has none;
 * `auto`: only when the repository has one or the project is new; `never`: it does not touch it.
 * A scenario overrides it with `delivery.changelog` in its `config_override`.
 */
export const CHANGELOG_MODES = ['auto', 'always', 'never'] as const;
export type ChangelogMode = (typeof CHANGELOG_MODES)[number];

/**
 * What a new script does with the demands the old one had already done (N84).
 * `keep_unchanged`: the demands the Scriptwriter marks as unchanged (and that the daemon finds
 * equal) stay approved (default); `redo_all`: everything is redone; `from_previous`: the demands
 * start from the branch of their old attempt.
 */
export const RESCRIPT_REUSE_MODES = ['keep_unchanged', 'redo_all', 'from_previous'] as const;
export type RescriptReuseMode = (typeof RESCRIPT_REUSE_MODES)[number];

/**
 * `recovery.notice` [proposta]: when the reconciliation of a start-up tells the chat of a scenario
 * (architecture 5.21, step 8). `always` (default): every scenario it touched, a clean restart that
 * only took plays up again included; `unclean_only`: only when something was settled by a verifier
 * or waits for the Producer (an effect nobody could check, a play that could not be restored);
 * `off`: no event and no message.
 */
export const RECOVERY_NOTICE_MODES = ['always', 'unclean_only', 'off'] as const;
export type RecoveryNoticeMode = (typeof RECOVERY_NOTICE_MODES)[number];

/**
 * `notification.os` [proposta] (Phase 9b, P3): when the `os` channel of the `Notifier` shows a
 * notification of the operating system. `when_graphical` (default): only when the daemon finds a
 * graphical session (on Linux, `DISPLAY`, `WAYLAND_DISPLAY` or `DBUS_SESSION_BUS_ADDRESS`); without
 * one the channel is skipped with `notification.failed` and `reason: no_session`; `always`: tries
 * with no check; `off`: the channel is never used, whatever `notification.channels` says.
 */
export const NOTIFICATION_OS_MODES = ['when_graphical', 'always', 'off'] as const;
export type NotificationOsMode = (typeof NOTIFICATION_OS_MODES)[number];

/**
 * `tasks.definition_versions.mode` [proposta] (Phase 9b, P8; architecture 5.20): how many saved
 * versions of the definition of a task stay in its folder. `all` (default): every one, the way a
 * task that is audited wants it; `last_n`: the newest `tasks.definition_versions.keep`. The active
 * version and a version a run still open was born in are never thrown away.
 */
export const TASK_DEFINITION_VERSION_MODES = ['all', 'last_n'] as const;
export type TaskDefinitionVersionMode = (typeof TASK_DEFINITION_VERSION_MODES)[number];

/**
 * `tasks.runs.older` [proposta] (Phase 9b, P8): what becomes of the runs past `tasks.runs.keep_full`.
 * `artifact_and_record` (default, the architecture): the folder keeps the artifact and the record
 * of the run and loses the rest (inputs, logs, intermediate files); `record_only`: only the record;
 * `delete`: the whole folder.
 */
export const TASK_RUN_OLDER_MODES = ['artifact_and_record', 'record_only', 'delete'] as const;
export type TaskRunOlderMode = (typeof TASK_RUN_OLDER_MODES)[number];

/**
 * `tasks.rehearsal` [proposta] (Phase 9b, P8): the rehearsal of `task.define`, the short piece of
 * 5.20 (the definition run by the engine over the fake agent, with nothing delivered). `advisory`
 * (default): it runs before the draft is shown and its result goes with the draft, a failed one
 * included; `required`: a rehearsal that does not end `done` refuses the draft; `off`: no rehearsal.
 */
export const TASK_REHEARSAL_MODES = ['advisory', 'required', 'off'] as const;
export type TaskRehearsalMode = (typeof TASK_REHEARSAL_MODES)[number];

/**
 * `tasks.step_failed.mode` [proposta] (Phase 9b, P14): what the daemon does when a `code` step of a
 * task run fails. `director` (default): it opens the judgment point `task_step_failed` and wakes the
 * Director of the task (retry the run, fix the definition through `task.define`, or stop);
 * `record_only`: it only writes the event `task.step.failed` and the run stays `failed`, for a
 * task whose failures a person reads in the Agenda.
 */
export const TASK_STEP_FAILED_MODES = ['director', 'record_only'] as const;
export type TaskStepFailedMode = (typeof TASK_STEP_FAILED_MODES)[number];

/**
 * `recovery.orphans` [proposta] (Phase 11, P3): what the start-up does with a client process that a
 * dead daemon left alive (architecture 5.21, step 2). `kill` (default, what the code did before it
 * was a key): end its tree, found by the pid and start instant of its `sessions` row or by the launch
 * marker the row put in its environment; `report`: leave it and say so (`recovery.notice`
 * `orphan_left`), to inspect a hung client while debugging.
 */
export const RECOVERY_ORPHAN_MODES = ['kill', 'report'] as const;
export type RecoveryOrphanMode = (typeof RECOVERY_ORPHAN_MODES)[number];

/**
 * Who counts as watching a play (decision of P15a, [proposta]; renamed in N175, 2026-11-20, from
 * `poll` with no alias: the old name is an invalid value). `connected` (default): an `ot chat`
 * connected to the scenario of the play, that is, with its chat WebSocket open, or that polled it
 * within `chat.presence_window`; `always`: someone is always
 * there (the Producer is trusted to answer); `never`: nobody is, so `delivery.base_drift: ask`
 * acts as `update`.
 */
export const CHAT_PRESENCE_MODES = ['connected', 'always', 'never'] as const;
export type ChatPresenceMode = (typeof CHAT_PRESENCE_MODES)[number];

/**
 * `chat.silent_turn` (N183, decision of the owner of 2026-11-20): what the chat gets when a turn of
 * the Director ends without any text (a real OpenCode round opened a play with the framework tool
 * and said nothing [V]; why the model stayed silent is not confirmed [N]). `notice` (default): the
 * daemon keeps a short reply generated from the tools the turn called (and the play it opened), marked
 * `generated: true` in `chat.director_reply`, so the Producer is never left without an answer;
 * `none`: nothing reaches the chat. In both modes the situation is the event `chat.director_silent`.
 * A turn that failed is not a silent turn: it keeps its `[error]` reply.
 */
export const SILENT_TURN_MODES = ['notice', 'none'] as const;
export type SilentTurnMode = (typeof SILENT_TURN_MODES)[number];

/**
 * `chat.slash_commands` (Phase 7, P3; architecture 5.13): `on` sends a line that starts with `/` to
 * the registry of commands of the daemon (an unknown one is refused); `off` keeps the old
 * behaviour, the line goes to the Director as typed.
 */
export const SLASH_COMMAND_MODES = ['on', 'off'] as const;
export type SlashCommandMode = (typeof SLASH_COMMAND_MODES)[number];

/**
 * `chat.client_commands` (P3): the `/` commands of the client of the Director (`/claude:compact`).
 * `on`: all of those the client announced; `off`: none; `allowlist`: only those in
 * `chat.client_commands_allow`.
 */
export const CLIENT_COMMAND_MODES = ['on', 'off', 'allowlist'] as const;
export type ClientCommandMode = (typeof CLIENT_COMMAND_MODES)[number];

/** `chat.slash_confirm` (P3): `always` asks before a command that marks itself as asking; `never` runs it at once. */
export const SLASH_CONFIRM_MODES = ['always', 'never'] as const;
export type SlashConfirmMode = (typeof SLASH_CONFIRM_MODES)[number];

/**
 * `chat.slash_access` (P3): what the `/` commands may do. `full`: all of them; `read_only`: only the
 * ones that read (the registry marks each as `read` or `write`), the others are refused with
 * `forbidden`.
 */
export const SLASH_ACCESS_MODES = ['full', 'read_only'] as const;
export type SlashAccessMode = (typeof SLASH_ACCESS_MODES)[number];

/**
 * The templates for the Director (`/plan fix the login`): the name of the command and the text the
 * Producer's words follow. [proposta] They are prompts, so they are in English like every prompt of
 * the daemon (5.22); the Producer's own templates go in `chat.slash_templates`.
 */
export const DEFAULT_SLASH_TEMPLATES: Readonly<Record<string, string>> = {
  plan: 'Make a plan, without changing anything yet, for: ',
  explain: 'Explain: ',
  review: 'Review the work done so far and tell me what is missing: ',
};

/**
 * `tools.shell_allowlist.mode` (N97): which programs `restricted_shell` runs. `list` (default):
 * the entries of `tools.shell_allowlist.list`; `profile`: only the commands of the project
 * conventions (`scenarios.conventions`); `any`: any program of the PATH (the sandbox, P4, is the
 * only container). The argv rules and the confinement of the paths apply in all three.
 */
export const SHELL_ALLOWLIST_MODES = ['list', 'profile', 'any'] as const;
export type ShellAllowlistMode = (typeof SHELL_ALLOWLIST_MODES)[number];

/** The tools that can count toward `tools.heavy_concurrency` (`tools.heavy_commands`). [proposta] */
export const HEAVY_TOOL_NAMES = ['restricted_shell', 'run_tests', 'install_deps'] as const;
export type HeavyToolName = (typeof HEAVY_TOOL_NAMES)[number];

/**
 * `tools.http.redirects`: what `http_get` does with a 3xx answer. `refuse` (default):
 * the answer is the redirect itself, nothing is followed (default, owner decision of
 * 2026-11-17); `follow_allowed`: it follows a redirect
 * only while the target is also in the role's `network.allow` (at most 5 hops).
 */
export const HTTP_REDIRECT_MODES = ['refuse', 'follow_allowed'] as const;
export type HttpRedirectMode = (typeof HTTP_REDIRECT_MODES)[number];

/**
 * `tools.effects.mode` [proposta] (P22, architecture 5.16 and 5.21): whether the commands that
 * change the worktree write their "before" and "after" in `side_effects`. `record` (default): they
 * do, so a resume finds what was done; `off`: they do not (what the three tools did before P22).
 */
export const EFFECT_RECORD_MODES = ['record', 'off'] as const;
export type EffectRecordMode = (typeof EFFECT_RECORD_MODES)[number];

/**
 * `tools.effects.replay` [proposta]: what `install_deps` does when the same call comes again (the
 * same command over the same dependency files) and the earlier run finished. `same_inputs`
 * (default, as 5.16 says): the recorded result is returned and nothing runs; `never`: it runs
 * again, as a new step. A run that failed or timed out is never replayed.
 */
export const EFFECT_REPLAY_MODES = ['same_inputs', 'never'] as const;
export type EffectReplayMode = (typeof EFFECT_REPLAY_MODES)[number];

/**
 * `tools.effects.open_command` [proposta]: what a command with a "before" and no "after" (the
 * daemon died in the middle of it) becomes. `rerun_safe` (default): `install_deps` and
 * `run_tests` run from the command of the project and converge, so their verifier answers "not
 * done" and the next call runs again; `restricted_shell` has no verifier, so it stays ambiguous
 * and the Producer decides; `ask`: all three stay ambiguous for the Producer.
 */
export const EFFECT_OPEN_COMMAND_MODES = ['rerun_safe', 'ask'] as const;
export type EffectOpenCommandMode = (typeof EFFECT_OPEN_COMMAND_MODES)[number];

/**
 * The files whose content says whether an install is still current (`tools.effects.
 * fingerprint_files`). [proposta] The manifests and lockfiles of the usual ecosystems.
 */
export const DEFAULT_FINGERPRINT_FILES = [
  'package.json',
  'pnpm-lock.yaml',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'pyproject.toml',
  'poetry.lock',
  'uv.lock',
  'requirements.txt',
  'Cargo.toml',
  'Cargo.lock',
  'go.mod',
  'go.sum',
  'Gemfile',
  'Gemfile.lock',
  'composer.json',
  'composer.lock',
] as const;

/** A command of the project (`tools.commands.*`): a line, split without a shell, or an argv. Same schema as `scenarios.conventions.commands`. */
export const ToolCommandSchema = ProjectCommandSchema;
export type ToolCommand = z.infer<typeof ToolCommandSchema>;

export const AllowlistEntrySchema = z
  .string()
  .min(1)
  .refine((entry) => {
    try {
      parseAllowEntry(entry);
      return true;
    } catch {
      return false;
    }
  }, 'expected a bare program name and optional leading words, such as "git status"');

/**
 * `tools` (architecture 5.8, N97 and N98): the work tools of the Executors. The scenario and the
 * project can override every key (`resolveToolSettings`).
 */
export const ToolsConfigSchema = z
  .strictObject({
    /** N97: which programs `restricted_shell` runs. */
    shell_allowlist: z
      .strictObject({
        mode: z.enum(SHELL_ALLOWLIST_MODES).default('list'),
        /** The entries of mode `list`: a program and, optionally, the words that must follow it. */
        list: z.array(AllowlistEntrySchema).default([...DEFAULT_SHELL_ALLOWLIST]),
      })
      .prefault({}),
    /** N98: the longest a command runs; at the end the process tree is killed. */
    timeout_ms: z.int().min(1).default(600_000),
    /** N98: the most bytes of stdout, of stderr or of a body that go back to the Executor. */
    output_max_bytes: z.int().min(1).default(65_536),
    /** [proposta] Which part of a long output is kept: `head`, `tail` or `head_tail` (default). */
    truncate: z.enum(TRUNCATE_MODES).default('head_tail'),
    /** N98: how many heavy commands run at once; the others wait their turn. */
    heavy_concurrency: z.int().min(1).default(1),
    /** [proposta] The tools that count as heavy. */
    heavy_commands: z.array(z.enum(HEAVY_TOOL_NAMES)).default(['run_tests', 'install_deps']),
    /**
     * [proposta] The commands `run_tests` and `install_deps` run when the conventions of the
     * project (`scenarios.conventions`) say none. Never from the model.
     */
    commands: z
      .strictObject({
        test: ToolCommandSchema.optional(),
        install: ToolCommandSchema.optional(),
      })
      .prefault({}),
    /**
     * [proposta] The environment a command starts from, as `clients.*.env_inherit`: `minimal`
     * (default: PATH, HOME, locale, proxy), `none` or `all`. Global only: a scenario cannot widen
     * it. The credentials of the clients are not in the minimal list.
     */
    env_inherit: z.enum(['minimal', 'none', 'all']).default('minimal'),
    /** [proposta] Names added to the environment of a command (`env_inherit`: `minimal` or `none`). */
    env_allow: z.array(z.string().min(1)).default([]),
    /**
     * [proposta] P22: the "before" and "after" of the commands in `side_effects` (5.16 and 5.21),
     * the replay of `install_deps` and what an interrupted command becomes.
     */
    effects: z
      .strictObject({
        mode: z.enum(EFFECT_RECORD_MODES).default('record'),
        replay: z.enum(EFFECT_REPLAY_MODES).default('same_inputs'),
        open_command: z.enum(EFFECT_OPEN_COMMAND_MODES).default('rerun_safe'),
        /** Paths inside the worktree whose content is part of the call of `install_deps`. */
        fingerprint_files: z
          .array(
            z
              .string()
              .min(1)
              .refine(
                (path) =>
                  !path.startsWith('/') &&
                  !path.startsWith('\\') &&
                  !/^[A-Za-z]:/.test(path) &&
                  !path.split(/[\\/]/).includes('..'),
                'expected a path inside the worktree',
              ),
          )
          .default([...DEFAULT_FINGERPRINT_FILES]),
      })
      .prefault({}),
    /** [proposta] `http_get`: the time limit of a request and what a redirect does. */
    http: z
      .strictObject({
        timeout_ms: z.int().min(1).default(30_000),
        redirects: z.enum(HTTP_REDIRECT_MODES).default('refuse'),
      })
      .prefault({}),
  })
  .prefault({});
export type ToolsConfig = z.infer<typeof ToolsConfigSchema>;

export const BROWSER_PROFILE_CONFIG_MODES = [
  'extension',
  'import',
  'shared',
  'per_scenario',
] as const;
export const BROWSER_FALLBACK_MODES = ['shared', 'wait', 'fail'] as const;
export const BROWSER_DOMAIN_MODES = ['any', 'allowlist'] as const;
export const BROWSER_LOCAL_URL_MODES = ['allow', 'deny'] as const;
export const BROWSER_FILE_URL_MODES = ['except_secrets', 'any', 'scenario', 'deny'] as const;
export const BROWSER_WRITE_APPROVAL_MODES = ['never', 'per_domain', 'always'] as const;
export const BROWSER_SCREENSHOT_MODES = ['writes', 'all', 'none'] as const;
export const BROWSER_SCREEN_CONFIG_MODES = ['off', 'view', 'control'] as const;
export const BROWSER_CONTROL_AGENT_MODES = ['refuse', 'wait'] as const;
export const BROWSER_APPROVAL_CHANNEL_MODES = ['auto', 'permission', 'prompt'] as const;
export const BROWSER_INDICATE_MODES = ['off', 'on'] as const;
export const BROWSER_TAB_MODES = ['group', 'any'] as const;
export const BROWSER_EXTENSION_MODES = ['on', 'off'] as const;
/**
 * `browser.extension.verify_daemon` (P21b, N439): `challenge` makes the daemon refuse an extension
 * that did not first check, with the key of its pairing, that it talks to this daemon; `off` accepts
 * an extension that does not do the challenge (one paired before P21b).
 */
export const BROWSER_EXTENSION_VERIFY_MODES = ['challenge', 'off'] as const;
export type BrowserExtensionVerifyMode = (typeof BROWSER_EXTENSION_VERIFY_MODES)[number];
export type BrowserApprovalChannelMode = (typeof BROWSER_APPROVAL_CHANNEL_MODES)[number];
export type BrowserFileUrlMode = (typeof BROWSER_FILE_URL_MODES)[number];
export type BrowserWriteApprovalMode = (typeof BROWSER_WRITE_APPROVAL_MODES)[number];

/**
 * `browser` (architecture 5.19, N40): the browser of the agent without the screen. The defaults
 * are the ones the owner chose (N40: no restrictions); a project or a scenario overrides the
 * keys of `BrowserOverrideSchema` (browser/settings.ts). Keys marked [proposta] are choices of
 * Phase 4 the architecture leaves open.
 */
export const BrowserConfigSchema = z
  .strictObject({
    /**
     * N40: `extension` (default) is the Producer's own browser, an adapter of Phase 12; until then
     * it falls to `fallback`. `import` [proposta] stays refused (`profile_unavailable`): reading the
     * cookies of a real profile means the system's keyring, and the owner has not decided it (P16 part 2).
     * `shared` is one profile of OTheater for every scenario, `per_scenario` one for each.
     */
    profile: z.enum(BROWSER_PROFILE_CONFIG_MODES).default('extension'),
    /** [proposta] What `profile: extension` does while no extension is connected. */
    fallback: z.enum(BROWSER_FALLBACK_MODES).default('shared'),
    /** N40: `any` (default) or `allowlist`, the `network.allow` of the role, as `http_get`. */
    domains: z.enum(BROWSER_DOMAIN_MODES).default('any'),
    /** [proposta] Hosts refused in every `domains` mode, as `network.allow` writes them. */
    blocked_domains: z.array(z.string().min(1)).default([]),
    /** N40: `localhost`, `127.0.0.1`, `[::1]` and `*.localhost`, any port. */
    local_urls: z.enum(BROWSER_LOCAL_URL_MODES).default('allow'),
    /** N40: what `file://` may reach. The daemon enforces it, not the browser. */
    file_urls: z.enum(BROWSER_FILE_URL_MODES).default('except_secrets'),
    /** N40: `never` (default), `per_domain` or `always`; the Producer answers in the chat. */
    write_approval: z.enum(BROWSER_WRITE_APPROVAL_MODES).default('never'),
    /**
     * [proposta] Where the question of `write_approval` goes (Phase 12, P16 part 2). `prompt` is the
     * chat's queue of prompts (as before); `permission` is the asynchronous permission queue of P15
     * (`permissions.async: on`, with the `permission.*` events, the card and the notification), and
     * without it the call is `approval_unavailable`; `auto` (default) uses the permission queue
     * when `permissions.async` is `on` and the chat's queue otherwise. Global only: it is where the
     * owner answers, not what the agent may do.
     */
    approval_channel: z.enum(BROWSER_APPROVAL_CHANNEL_MODES).default('auto'),
    /** [proposta] Which actions leave a screenshot with their `browser.action` event. */
    action_screenshots: z.enum(BROWSER_SCREENSHOT_MODES).default('writes'),
    /** [proposta] The most characters `browser_read` returns, for the text and for the tree. */
    read_max_chars: z.int().min(1).default(32_768),
    /** [proposta] The longest a page action (open, click, fill...) waits. Global only. */
    timeout_ms: z.int().min(1).default(30_000),
    /** [proposta] RAM admission (5.9): no browser starts below this much free memory. Global only. */
    min_free_memory_mb: z.int().min(0).default(1024),
    /** [proposta] The most browsers at once (only `per_scenario` has more than one). Global only. */
    max_instances: z.int().min(1).default(2),
    /** [proposta] `false` starts Chromium with `--no-sandbox`: only where the sandbox cannot run. Global only. */
    sandbox: z.boolean().default(true),
    /** [proposta] The Chromium executable; unset, the one playwright-core finds in its cache. Global only. */
    executable_path: z.string().min(1).optional(),
    /**
     * [proposta] A scenario whose browser has not been used for this long is closed (its page, and
     * the browser with it when it was the last one); `0` never closes. Global only.
     */
    idle_close_ms: z.int().min(0).default(600_000),
    /**
     * [proposta] The browser on the screen of the Producer (Phase 12, P16). Global only: it is the
     * owner's machine and screen, not what the agent may do. `mode`: `off` shows nothing, `view`
     * shows the page and the Producer cannot touch it, `control` (default) also lets the Producer
     * take the mouse and the keyboard. The rest is the screencast (CDP `Page.startScreencast`):
     * JPEG `quality`, one frame in `every_nth_frame`, frames no bigger than `max_width` x
     * `max_height`; `max_viewers` sockets per scenario (`0` is no limit).
     */
    screen: z
      .strictObject({
        mode: z.enum(BROWSER_SCREEN_CONFIG_MODES).default('control'),
        quality: z.int().min(1).max(100).default(60),
        every_nth_frame: z.int().min(1).default(2),
        max_width: z.int().min(1).default(1280),
        max_height: z.int().min(1).default(720),
        max_viewers: z.int().min(0).default(4),
        /** A socket with this many bytes still waiting is skipped: the frame is dropped, not queued. */
        busy_bytes: z.int().min(0).default(262_144),
        /** A socket with this many bytes waiting is too slow and is closed. */
        slow_bytes: z.int().min(1).default(4_194_304),
        /** How often the address and the title of the page are looked at while someone watches. */
        page_poll_ms: z.int().min(100).default(1000),
      })
      .prefault({}),
    /**
     * [proposta] The "Indicar" mode of the screen (Phase 12, P16 part 2). Global only: it reads the
     * page for the Producer, it is not something the agent does. `mode`: `on` (default) lets the
     * Producer point at an element and the daemon resolves it without clicking it; `off` refuses
     * (`indicate_off`). The text and the HTML of the element are cut at `max_text_chars` and
     * `max_html_chars` (at most 2000 and 8000). `hover_min_ms` is the least time between two hovers
     * of one socket (`0` no limit); a hover that arrives while the last is still being resolved is
     * dropped, a pick never is.
     */
    indicate: z
      .strictObject({
        mode: z.enum(BROWSER_INDICATE_MODES).default('on'),
        max_text_chars: z.int().min(0).max(2000).default(300),
        max_html_chars: z.int().min(0).max(8000).default(1200),
        hover_min_ms: z.int().min(0).default(80),
      })
      .prefault({}),
    /**
     * [proposta] Who holds the page when the Producer takes control (P16). `idle_release_ms`: the
     * control goes back to the agent after this long without an input (`0` never). While the
     * Producer holds it, the agent's writes (`open`, `click`, `fill`, `press_key`) are `refuse`d
     * (`producer_in_control`, default) or `wait`ed for up to `wait_ms`, then refused. The agent's
     * reads and screenshots are not held. A project or a scenario may override `agent_while_producer`
     * and `wait_ms`; `idle_release_ms` is global only.
     */
    control: z
      .strictObject({
        idle_release_ms: z.int().min(0).default(120_000),
        agent_while_producer: z.enum(BROWSER_CONTROL_AGENT_MODES).default('refuse'),
        wait_ms: z.int().min(0).default(30_000),
      })
      .prefault({}),
    /**
     * [proposta] Which tabs of the Producer's browser the agent may drive when `profile` is
     * `extension` (Phase 12, P17). `group` (default): only the tab group named after the scenario,
     * which the extension creates; `any`: also the tabs the Producer shares with the agent through
     * the extension. Global only: `any` widens what the agent reaches, so a scenario cannot ask for it.
     */
    tabs: z.enum(BROWSER_TAB_MODES).default('group'),
    /**
     * [proposta] The browser extension of the Producer (Phase 12, P17). Global only. `mode`: `on`
     * (default) mounts the three routes the extension calls and lets it connect; `off` mounts none
     * (the `extension` profile then finds no extension, as with none paired). `wait_timeout`:
     * how long a browser tool waits for an extension to connect when `fallback` is `wait`, in ms
     * (`0` refuses at once); `command_timeout`: the longest an extension may take to answer a
     * command, in ms; `max_sockets` and `max_devices`: how many extensions may be connected and
     * paired at once; `heartbeat`: the ping of the socket, in ms; `touch_hold`: how long the agent's
     * writes wait after the Producer touched the tab, in ms (`0` never holds); `max_result`: the
     * largest answer an extension may send to one command (a screenshot, a tree), in bytes;
     * `max_frame` (N438, [proposta], global only): the most characters of base64 a frame of the
     * Producer's mirror may have (the daemon sends it to the extension in `ready`; a bigger frame is
     * dropped with `frame_too_big`). The ceiling stays below the 1 MiB cut of a message of the link.
     * `verify_daemon` (P21b, N439, [proposta]): `challenge` (default) makes the extension prove, before
     * it sends its token, that the daemon is the one that paired it (an HMAC over a nonce, with a key
     * made at the pairing), and the daemon refuses a ticket to an extension that skipped the proof;
     * `off` accepts the extension without the proof (paired before P21b). `allowed_ids` (P21b, N439,
     * [proposta]): the ids (`chrome-extension://<id>`) that may call the extension routes. Empty
     * accepts any id at the pairing and pins that id to the device: its token then works only from
     * the `Origin` it was paired with, until it is paired again.
     */
    extension: z
      .strictObject({
        mode: z.enum(BROWSER_EXTENSION_MODES).default('on'),
        wait_timeout: z.int().min(0).default(60_000),
        command_timeout: z.int().min(1).default(30_000),
        max_sockets: z.int().min(1).default(2),
        max_devices: z.int().min(1).default(8),
        max_result: z.int().min(1).default(16_777_216),
        max_frame: z.int().min(1024).max(1_000_000).default(700_000),
        heartbeat: z.int().min(1).default(15_000),
        touch_hold: z.int().min(0).default(5_000),
        verify_daemon: z.enum(BROWSER_EXTENSION_VERIFY_MODES).default('challenge'),
        allowed_ids: z
          .array(z.string().regex(/^[a-z0-9]{1,64}$/, 'an extension id (lower-case letters)'))
          .default([]),
      })
      .prefault({}),
    /**
     * [proposta] An alias of `security.secret_paths` (same `add`/`remove`, same list: the Sandbox and
     * `browser_open` share it, 5.19). Write it in one place: both with entries is refused. Global only.
     */
    secret_paths: z
      .strictObject({
        add: z.array(z.string().min(1)).default([]),
        remove: z.array(z.string().min(1)).default([]),
      })
      .prefault({}),
  })
  .prefault({});
export type BrowserConfig = z.infer<typeof BrowserConfigSchema>;

/**
 * How the daemon starts the process of an Executor on Windows (Phase 10, P2; architecture 5.9,
 * N58): `auto` uses the Job Object launcher (`ot-job-launcher.exe`) when it finds the file, and
 * without it falls to `off` with a notice (as it was before the adapter existed: no attempts and
 * no browser tools); `job_object` refuses to start without the launcher; `off` never uses it.
 */
export const WINDOWS_LAUNCHER_MODES = ['auto', 'job_object', 'off'] as const;
export type WindowsLauncherMode = (typeof WINDOWS_LAUNCHER_MODES)[number];

/**
 * What the Windows launcher does with a `.cmd` shim of npm (`codex-acp.cmd`), which the launcher
 * itself refuses: `resolve` reads the shim and runs `node.exe <script>` in its place; `refuse`
 * fails with a clear error naming the shim.
 */
export const WINDOWS_SHIM_MODES = ['resolve', 'refuse'] as const;
export type WindowsShimMode = (typeof WINDOWS_SHIM_MODES)[number];

/**
 * `processes` (Phase 10, P2). Only Windows reads it: Linux and macOS always use the process group.
 * Every key is [proposta]. Needs a restart.
 */
export const ProcessesConfigSchema = z
  .strictObject({
    /** The Job Object launcher on Windows: `auto` (default), `job_object` or `off`. */
    windows_launcher: z.enum(WINDOWS_LAUNCHER_MODES).default('auto'),
    /**
     * Absolute path of `ot-job-launcher.exe`. Unset, the daemon looks beside its own executable
     * (where the installer puts both) and then in `native/job-launcher/target/{release,debug}` of
     * the checkout it runs from. When set, only this path is tried.
     */
    windows_launcher_path: z
      .string()
      .min(1)
      .refine((path) => win32Path.isAbsolute(path), 'expected an absolute Windows path')
      .optional(),
    /** The `.cmd` shims of npm on Windows: `resolve` (default) or `refuse`. */
    windows_shims: z.enum(WINDOWS_SHIM_MODES).default('resolve'),
  })
  .prefault({});
export type ProcessesConfig = z.infer<typeof ProcessesConfigSchema>;

/** An Executor as `orchestration.executor` and `orchestration.roles.<role>` write it. */
export const PlayExecutorSchema = z.strictObject({
  client: z.string().min(1),
  profile: z.string().min(1),
  model: z.string().min(1),
  effort: z.string().min(1).optional(),
  mode: z.string().min(1).optional(),
});
export type PlayExecutor = z.infer<typeof PlayExecutorSchema>;

/** `all` (one step for the whole database) or a page count per step, an integer >= 1. */
export const PagesPerStepSchema = z.union([z.literal('all'), z.int().min(1)]);

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const PriceRatesConfigSchema = z.strictObject({
  input_per_mtok: z.number().min(0),
  output_per_mtok: z.number().min(0),
  cache_read_per_mtok: z.number().min(0).optional(),
  cache_write_per_mtok: z.number().min(0).optional(),
});

/** One entry of `pricing` (architecture 5.6): the price of a model in US$ per million tokens. */
export const ModelPriceConfigSchema = PriceRatesConfigSchema.extend({
  cached_in_input: z.boolean().optional(),
  long_context: PriceRatesConfigSchema.extend({ over_tokens: z.int().min(1) }).optional(),
});
export type ModelPriceConfig = z.infer<typeof ModelPriceConfigSchema>;

/**
 * `command` of a client: the executable (a name looked up in `PATH`, or a path) and its arguments.
 * Without `args` the client's own default applies (`acp` for OpenCode, none for the others).
 */
const ClientCommandSchema = z.strictObject({
  cmd: z.string().min(1),
  args: z.array(z.string()).optional(),
});

/**
 * `clients.<id>.adapter` of the clients that have a managed ACP adapter (P13): `managed` (default;
 * the adapter OTheater installs under `<dataDir>/adapters/`, falling back to `PATH` with a warning
 * when it is off or failed), `path` (the one found in `PATH`), or an absolute path to the adapter's
 * executable. `command` still wins over all three.
 */
const ClientAdapterSourceSchema = z
  .string()
  .min(1)
  .refine(
    (value) =>
      (ADAPTER_SOURCES as readonly string[]).includes(value) ||
      isAbsolute(value) ||
      win32Path.isAbsolute(value),
    { message: 'expected "managed", "path" or an absolute path' },
  );

/**
 * `clients.adapters` (P13, N254 revised): how the ACP adapters (`claude-agent-acp`, `codex-acp`) get
 * installed. It lives beside the clients, which is why it is not a client id.
 */
export const ClientAdaptersSchema = z.strictObject({
  install: z.enum(ADAPTER_INSTALL_MODES).default('auto'),
  /** The npm registry the pinned tarballs come from (never `resolved` of the lock). */
  registry: z.url().default(DEFAULT_ADAPTER_REGISTRY),
  /**
   * [proposta] Host names a tarball download may be redirected to, besides the registry's own host
   * (which is always allowed). Default none: the npm registry serves its tarballs itself, so a
   * redirect to another host is refused. A mirror that hands the files to a CDN lists the CDN here.
   * Every hop must still be `https` (or `http` on the loopback), and the `sha512` of the lock is
   * checked at the end whatever the path was.
   */
  redirect_hosts: z.array(HostnameSchema).default([]),
  /** [proposta] Most redirects one download follows. Default 3. `0` refuses every redirect. */
  redirect_max: z.number().int().min(0).max(10).default(DEFAULT_ADAPTER_REDIRECT_MAX),
  /**
   * [proposta] Most entries (files, directories and the rest) one tarball may hold. Default 20000;
   * a tarball with more is refused as `archive` before anything is written. `0` is not a mode: the
   * smallest limit is 1.
   */
  tar_max_entries: z.number().int().min(1).max(1_000_000).default(DEFAULT_ADAPTER_TAR_MAX_ENTRIES),
});

/**
 * Keys every client has. [proposta] names, `clients.<id>.*` (architecture 5.2).
 *
 * - `enabled`: `auto` turns the client on when its `command` is set or the default executable is
 *   found in `PATH` (a search in code that never runs the binary); `true` and `false` decide.
 * - `client_version`: the version of the client, written by the user. It wins over every other
 *   source. The daemon never runs the client to learn it; it goes into the adapter version (the key
 *   of the conformance cache). Left as `unknown`, `version_source` decides where it comes from.
 * - `version_source`: `auto` (default; the `package.json` of the installed package, then the
 *   `initialize` of the first session confirms or corrects it), `package_json`, `initialize` or
 *   `config` (only `client_version`). N63.
 * - `version_packages`: the names the `package.json` search accepts; default is the ACP adapter of
 *   the client (`@agentclientprotocol/claude-agent-acp`, `@agentclientprotocol/codex-acp`) or the
 *   client itself (`opencode-ai`), the program whose `initialize` gives the version.
 * - `env_inherit`: what of the daemon's own environment reaches the client: `minimal` (the
 *   variables a program needs to run, plus proxy and certificate ones), `none` or `all`. `all`
 *   passes every variable of the daemon, secrets included; it is there for who wants it, not a default.
 * - `env_allow`: names to add from the daemon's environment on top of `env_inherit`.
 * - `env`: literal variables, applied last. Not for secrets: the config file is plain text.
 */
const clientCommon = {
  enabled: z.union([z.literal('auto'), z.boolean()]).default('auto'),
  client_version: z.string().min(1).default('unknown'),
  version_source: z.enum(CLIENT_VERSION_SOURCES).default('auto'),
  version_packages: z.array(z.string().min(1)).min(1).optional(),
  env_inherit: z.enum(CLIENT_ENV_INHERIT).default('minimal'),
  env_allow: z.array(z.string().regex(ENV_NAME, 'expected a variable name')).default([]),
  env: z.record(z.string().regex(ENV_NAME, 'expected a variable name'), z.string()).default({}),
};

/** `clients.claude-code` (keys of `ClaudeCodeAdapterOptions`). */
export const ClaudeCodeClientSchema = z.strictObject({
  ...clientCommon,
  /** Default `claude-agent-acp`. */
  command: ClientCommandSchema.optional(),
  adapter: ClientAdapterSourceSchema.default('managed'),
  setting_sources: z.enum(CLAUDE_SETTING_SOURCES).default('none'),
  utilization_unit: z.enum(CLAUDE_UTILIZATION_UNITS).default('ignore'),
  quota_statusline: z.enum(CLAUDE_QUOTA_STATUSLINES).default('file'),
  statusline_shell: z.enum(CLAUDE_STATUSLINE_SHELLS).default('auto'),
  account_env: z.enum(CLAUDE_ACCOUNT_ENV).default('strip'),
  model_catalog: z.enum(CLAUDE_MODEL_CATALOG_SOURCES).default('session_or_reserve'),
  model_catalog_cache: DurationSchema.or(z.literal(0)).prefault('5m'),
  mcp_timeouts: z
    .strictObject({
      mode: z.enum(CLAUDE_MCP_TIMEOUT_MODES).default('set'),
      tool: DurationSchema.prefault('30m'),
      idle: DurationSchema.or(z.literal(0)).prefault('10m'),
    })
    .prefault({}),
});

/** `clients.codex` (keys of `CodexAdapterOptions`). */
export const CodexClientSchema = z.strictObject({
  ...clientCommon,
  /** Default `codex-acp`. */
  command: ClientCommandSchema.optional(),
  adapter: ClientAdapterSourceSchema.default('managed'),
  process_model: z.enum(CODEX_PROCESS_MODELS).default('multi-session'),
  initial_mode: z.string().min(1).default('workspace-write'),
  modes: z.array(z.string().min(1)).min(1).default(['read-only', 'workspace-write']),
  credentials_store: z.enum(CODEX_CREDENTIALS_STORES).default('file'),
  approval_policy: z.enum(CODEX_APPROVAL_POLICIES).default('on-request'),
  inner_sandbox: z.enum(CODEX_INNER_SANDBOX_MODES).default('keep'),
  suggested_effort: z.string().min(1).default('high'),
  model_catalog: z.enum(CODEX_MODEL_CATALOG_SOURCES).default('session'),
  /**
   * [proposta] The quota probe (architecture 5.6): `command` starts the app-server (default `codex
   * app-server`), `timeout` ends a read that does not answer, `watch` is `off` or `resident`, and
   * `windows` is the list of window names the probe promises to report (default none: the ones the
   * account has).
   */
  quota: z
    .strictObject({
      command: ClientCommandSchema.optional(),
      timeout: DurationSchema.prefault('15s'),
      watch: z.enum(CODEX_QUOTA_WATCH_MODES).default('off'),
      windows: z.array(z.string().min(1)).default([]),
    })
    .prefault({}),
});

/** `pool.<client>.session_mb`: the cost of a session in MB, or `auto`. */
const SessionMbSchema = z.union([z.literal('auto'), z.int().min(1)]);

/**
 * `pool.<client>`: what the pool decides for one client alone. `sessions_per_process` (`K`) has a
 * default of its own only where a real measurement justified one (N74, owner's decision,
 * 2026-11-16: Codex 6, OpenCode 4); a client without one (Claude Code) inherits the global
 * `pool.sessions_per_process`.
 */
export const PoolClientSchema = z.strictObject({
  /** `K` of this client; absent: `pool.sessions_per_process`. */
  sessions_per_process: z.int().min(1).optional(),
  /**
   * [proposta] What one session of this client costs in MB, for the RAM admission
   * (`pool.admission.mode: ram | ram_and_quota`, 5.9): a number, or `auto` (the pool measures the
   * process tree of the client and keeps the largest share it saw). Each client has a default of
   * its own, taken from the measurement of N74 (2026-11-16, PSS per session after a prompt, rounded up).
   */
  session_mb: SessionMbSchema.default(FALLBACK_SESSION_MB),
});

/** `pool.claude-code`: `session_mb` defaults to 320 (N74 measured 313.6 MB). */
export const PoolClaudeCodeSchema = PoolClientSchema.extend({
  session_mb: SessionMbSchema.default(DEFAULT_SESSION_MB['claude-code']),
});

/** `pool.codex`: `K` defaults to 6 (N74, measured on 2026-11-16); `session_mb` to 150 (N74: 150.1 MB). */
export const PoolCodexSchema = PoolClientSchema.extend({
  sessions_per_process: z.int().min(1).default(6),
  session_mb: SessionMbSchema.default(DEFAULT_SESSION_MB.codex),
});

/** `clients.opencode` (keys of `OpenCodeAdapterOptions`; `pool.opencode.process_model` is under `pool`). */
export const OpenCodeClientSchema = z.strictObject({
  ...clientCommon,
  /** Default `opencode acp`. */
  command: ClientCommandSchema.optional(),
  /**
   * The homes moved into the profile. `state` is in the default (Phase 4 [V]): the client takes
   * locks there before it reaches an MCP server, and the sandbox keeps the user's own read-only.
   */
  isolation: z.array(z.enum(OPENCODE_ISOLATED_HOMES)).default(['data', 'config', 'state']),
  /** The `opencode.json` of the profile: an object, `null` for no file, absent for the adapter's default. */
  profile_config: z.record(z.string(), z.unknown()).nullable().optional(),
  shell_keys: z.array(z.string().min(1)).min(1).default(['bash']),
  /** Tools that change only the session (its to-do list): `allow` for every role; `[]` sends them to `ask`. */
  internal_tools: z.array(z.string().min(1)).default(['todowrite', 'todoread']),
  project_config: z.enum(OPENCODE_PROJECT_CONFIG).default('disabled'),
  read_only_mode: z.enum(OPENCODE_READ_ONLY_MODES).default('none'),
  /** How long `opencode models` is reused (`models_cache`); `0` reads every time. */
  models_cache: DurationSchema.or(z.literal(0)).prefault('1m'),
  suggest: z
    .strictObject({
      effort_preference: z.array(z.string().min(1)).min(1).default(['medium', 'low', 'high']),
    })
    .prefault({}),
  /** A context window below this is reported by `validate`; absent: not checked. */
  min_context_window: z.int().min(1).optional(),
  context_severity: z.enum(['warning', 'error']).default('warning'),
  /** The permission probe (architecture 5.2): the model it runs with (absent: the client's own) and how long it waits. */
  permission_probe: z
    .strictObject({
      model: z.string().min(1).optional(),
      timeout: DurationSchema.prefault('2m'),
    })
    .prefault({}),
  /** Longest wait for a profile turn (the file of a session being written). */
  slot_timeout: DurationSchema.prefault('30s'),
});

/** A section whose keys belong to an adapter: `compose.ts` validates it with the adapter's schema. */
const AdapterSection = z.record(z.string(), z.unknown());

/** A duration, or `off` (no deadline: `null` once parsed). */
const OffOrDurationSchema = z.union([z.literal('off').transform(() => null), DurationSchema]);

const ShellCommandSectionSchema = z.strictObject({
  mode: z.enum(SHELL_COMMAND_MODES).default('on'),
  timeout: OffOrDurationSchema.prefault(SHELL_TIMEOUT_DEFAULT),
  context: z.enum(SHELL_CONTEXT_MODES).default('auto'),
  /** [proposta] How many `!` commands of one scenario may run at once. */
  max_running: z.int().min(1).default(4),
});

/**
 * `chat.shell_command` is `on` | `off` (the scalar) or a section with `mode`, `timeout` and
 * `context`; both normalise to the section, so `chat.shell_command: off` and
 * `chat.shell_command.timeout: 30s` are each valid on their own.
 */
const ShellCommandConfigSchema = z
  .union([
    z.enum(SHELL_COMMAND_MODES).transform((mode) => ShellCommandSectionSchema.parse({ mode })),
    ShellCommandSectionSchema,
  ])
  .prefault({});

const TerminalConfigSchema = z
  .strictObject({
    snippet: z
      .strictObject({
        max_lines: z.int().min(1).default(200),
        keep: z.enum(SNIPPET_KEEP_MODES).default('tail'),
      })
      .prefault({}),
    log_max_size: SizeSchema.refine((bytes) => bytes > 0, 'expected a size above zero').prefault(
      '16MB',
    ),
    /**
     * The interactive terminal of the panel and the terminal tools of the Actors (architecture
     * section 10; plan of Phase 12, P13a), [proposta] all of it.
     * - `adapter`: how a shell runs. `pipe` (the only one): a child process with pipes, no
     *   pseudo-terminal. See `TERMINAL_ADAPTERS`.
     * - `max_sessions` (4): the sessions of one scenario that may run at once.
     * - `buffer_size` (256KB): the recent output each session keeps, for a client that comes back
     *   and for `terminal_read`. Older output is dropped.
     * - `keep_exited` (8): the ended sessions the daemon keeps listed and readable.
     * - `shell` (empty): the program and arguments of a session, such as `["/bin/sh"]`. Empty is
     *   `/bin/sh` on Linux and macOS, `cmd.exe /d /q` on Windows.
     * - `run_wait` (30s): how long `terminal_run` waits for its command before it answers with what
     *   was printed so far (the command goes on; `terminal_read` reads the rest).
     * - `run_timeout` (10m, `off` for none): the command of a `terminal_run` is ended at this limit.
     * - `output_max` (32KB): the most that `terminal_read` and `terminal_run` return at once.
     */
    session: z
      .strictObject({
        adapter: z.enum(TERMINAL_ADAPTERS).default('pipe'),
        max_sessions: z.int().min(1).default(4),
        buffer_size: SizeSchema.refine((bytes) => bytes > 0, 'expected a size above zero').prefault(
          '256KB',
        ),
        keep_exited: z.int().min(0).default(8),
        shell: z.array(z.string().min(1)).default([]),
        run_wait: DurationSchema.prefault('30s'),
        run_timeout: OffOrDurationSchema.prefault('10m'),
        output_max: SizeSchema.refine((bytes) => bytes > 0, 'expected a size above zero').prefault(
          '32KB',
        ),
      })
      .prefault({}),
  })
  .prefault({});

/** [proposta] The direct session with an Actor (P19, N44, N190): see `direct/direct-config.ts`. */
const DirectSessionConfigSchema = z
  .strictObject({
    workspace: z.enum(DIRECT_WORKSPACES).default('worktree'),
    confirm_scenario: z.enum(DIRECT_CONFIRM_MODES).default('ask'),
    max_open: z.int().min(1).default(3),
    on_close: z.enum(DIRECT_ON_CLOSE_MODES).default('keep'),
    history_max: z.int().min(1).default(200),
    closed_kept: z.int().min(0).default(10),
    idle_timeout: OffOrDurationSchema.prefault(DIRECT_IDLE_TIMEOUT_DEFAULT),
    orphans: z.enum(DIRECT_ORPHANS_MODES).default('on_close'),
    readonly_sandbox: z.enum(DIRECT_READONLY_SANDBOX_MODES).default('sandbox'),
  })
  .prefault({});

/** [proposta] The asynchronous approval of permissions (Phase 12, P15, N390): see `permissions/permissions-config.ts`. */
const PermissionsConfigSchema = z
  .strictObject({
    async: z.enum(ASYNC_PERMISSION_MODES).default('off'),
    deadline: OffOrDurationSchema.prefault(PERMISSION_DEADLINE_DEFAULT),
  })
  .prefault({});

/** `telemetry.enabled`, `telemetry.clients.<client>` and `telemetry.clients.<client>.<option>`: on or off. */
export const TELEMETRY_SWITCH_MODES = ['on', 'off'] as const;
/**
 * `telemetry.daemon_spans.waits` (Phase 8, P4, P15; [proposta]): whether the daemon makes the
 * `otheater.wait` spans. `all`: every wait the log tells (quota, executor selection, tool
 * semaphore, and the prompt queue and the pool past `events.wait_threshold`, P15); `off`: none.
 * Every span is made from the log, so a recreated base gets them all again.
 */
export const TELEMETRY_DAEMON_WAITS_MODES = ['all', 'off'] as const;
/**
 * `events.wait_threshold` (Phase 8, P15, N222 (a); [proposta]): how long a wait of the prompt queue
 * or of the pool must last to be told in the log (`wait.started`, `wait.ended`). A duration (default
 * `1s`); `always`: every wait that began, even one that ended at once; `off`: none. Parsed to
 * milliseconds, `0` for `always` and `null` for `off`.
 */
export const EVENT_WAIT_THRESHOLD_ALWAYS = 'always';
/** `telemetry.synchronous` (`PRAGMA synchronous` of the telemetry base only; the `Store` stays full). */
export const TELEMETRY_SYNCHRONOUS_MODES = ['normal', 'full'] as const;
/** `backup.telemetry`: whether the backup carries the telemetry file. */
export const BACKUP_TELEMETRY_MODES = ['exclude', 'include'] as const;

/** `telemetry.redaction`: `default` also redacts the content (prompts, answers, tool arguments and output); `full` keeps it. */
export const TELEMETRY_REDACTION_MODES = ['default', 'full'] as const;

/**
 * `telemetry.vault_warning` (N331; [proposta]): how a vault the telemetry redaction cannot read is
 * told. `on_change` (default): one warning, again only when the reason changes, and an info line
 * when it reads again; `every`: a warning at each refresh (every 30 s); `off`: the debug log only.
 */
export const TELEMETRY_VAULT_WARNING_MODES = ['on_change', 'every', 'off'] as const;
export type TelemetryVaultWarningMode = (typeof TELEMETRY_VAULT_WARNING_MODES)[number];

/** `telemetry.receiver.reparent` (Phase 9, P1; [proposta]): `session` puts the clients' spans under the daemon's tree; `off` keeps them in their own traces. */
export const TELEMETRY_REPARENT_MODES = ['session', 'off'] as const;
export type TelemetryReparentMode = (typeof TELEMETRY_REPARENT_MODES)[number];

const TelemetrySwitch = z.enum(TELEMETRY_SWITCH_MODES);

/**
 * One entry of `telemetry.clients.<client>`: `on` or `off` (shorthand for `enabled`), or an object
 * with `enabled` and the options of that client. After parsing it is always the object. [proposta]
 */
function telemetryClient<Shape extends z.ZodRawShape>(options: Shape) {
  return z
    .preprocess(
      (value) => (typeof value === 'string' ? { enabled: value } : value),
      z.strictObject({ enabled: TelemetrySwitch.default('on'), ...options }),
    )
    .prefault({});
}

/**
 * `telemetry.otlp` (Phase 8, P7; N70, N211): where the daemon sends what the telemetry base holds
 * when `telemetry.export` is `otlp` or `both`. `endpoint`, `protocol` and `headers` are the keys of
 * the architecture (5.11); the rest is [proposta].
 * - `endpoint`: the base URL of an OTLP/HTTP receiver; the exporter posts to `/v1/traces`,
 *   `/v1/metrics` and `/v1/logs` under it. `null` is only valid while the export is not OTLP.
 * - `protocol`: `http/json` (N211, code of our own). `http/protobuf` and `grpc` are future modes and
 *   the config refuses them with that message, so no value parses and then does nothing.
 * - `headers`: header name to the **key of a secret in the vault**; the value is read when a request
 *   is sent and never kept in the config, the log or an event. Over `http://` to a host that is not
 *   loopback, headers are refused (they would cross the network in clear text).
 * - `compression`: `none` or `gzip`; `timeout`: per request; `interval`: how often the exporter
 *   looks for what is new; `batch`: records per request (per signal);
 *   `signals.<signal>`: `on` or `off` for traces, metrics and logs.
 * - `retry`: after a failed request it tries again `retries` times, waiting `initial` and then, with
 *   `backoff: exponential`, double each time up to `max` (`fixed` waits `initial` every time).
 * - `on_failure`: `drop` (default) or `hold`, see {@link TELEMETRY_EXPORT_FAILURE_MODES};
 *   `failure_report`: the window in which the failures are told once, in `telemetry.export_failed`.
 */
const TelemetryOtlpConfigSchema = z
  .strictObject({
    endpoint: z
      .url({ protocol: /^https?$/u, message: 'expected an http or https URL' })
      .nullable()
      .default(null),
    protocol: z
      .enum(TELEMETRY_OTLP_PROTOCOLS)
      .refine((protocol) => SUPPORTED_OTLP_PROTOCOLS.includes(protocol), {
        message:
          'only http/json exists for now; http/protobuf and grpc are future modes of telemetry.otlp.protocol (N211)',
      })
      .default('http/json'),
    headers: z
      .record(
        z.string().regex(HEADER_NAME_PATTERN, 'expected an HTTP header name'),
        SecretKeySchema,
      )
      .default({}),
    compression: z.enum(TELEMETRY_OTLP_COMPRESSIONS).default('none'),
    timeout: DurationSchema.prefault('10s'),
    interval: DurationSchema.prefault('10s'),
    batch: z.int().min(1).max(10_000).default(500),
    signals: z
      .strictObject({
        traces: TelemetrySwitch.default('on'),
        metrics: TelemetrySwitch.default('on'),
        logs: TelemetrySwitch.default('on'),
      })
      .prefault({}),
    retry: z
      .strictObject({
        retries: z.int().min(0).max(10).default(3),
        backoff: z.enum(TELEMETRY_RETRY_BACKOFFS).default('exponential'),
        initial: DurationSchema.prefault('1s'),
        max: DurationSchema.prefault('30s'),
      })
      .prefault({}),
    on_failure: z.enum(TELEMETRY_EXPORT_FAILURE_MODES).default('drop'),
    failure_report: DurationSchema.prefault('1m'),
  })
  .prefault({});

/**
 * `telemetry.prometheus` (P7; N218): `cache_ttl` is how long `GET /metrics` reuses what it
 * computed from the usage records, so a scrape every few seconds does not read the table each time.
 * [proposta]
 */
const TelemetryPrometheusConfigSchema = z
  .strictObject({ cache_ttl: DurationSchema.prefault('5s') })
  .prefault({});

/** True for a host that is this machine: the only one `http://` may reach with headers. */
export function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '[::1]' ||
    /^127\.\d+\.\d+\.\d+$/u.test(hostname)
  );
}

/**
 * `telemetry.retention` (Phase 8, P8; N216 (a)): how long the raw telemetry stays in the telemetry
 * base, and how big the base may get. The store and its event log are not touched (N216 (a)), and
 * the daily aggregates keep their own retention (`analysis.retention.days`). [proposta] Names and
 * modes, except `days` (30) and `max_mb` (1024), which are in the plan.
 *
 * - `mode` (default `daily`): when the purge runs, see {@link TELEMETRY_RETENTION_MODES}.
 * - `interval` (default `24h`): the time between two passes of `daily`.
 * - `days` (default 30): records older than this go; `0` keeps them whatever their age.
 * - `max_mb` (default 1024): the data in the base may not pass this size; the oldest go first;
 *   `0` sets no cap. A base that stays over it is compacted (the file is rewritten) so the disk
 *   is really freed.
 * - `guard` (default `rollups`): see {@link TELEMETRY_RETENTION_GUARDS}.
 */
const TelemetryRetentionSchema = z
  .strictObject({
    mode: z.enum(TELEMETRY_RETENTION_MODES).default('daily'),
    interval: DurationSchema.prefault('24h'),
    days: z.int().min(0).max(36_500).default(30),
    max_mb: z.int().min(0).max(1_048_576).default(1024),
    guard: z.enum(TELEMETRY_RETENTION_GUARDS).default('rollups'),
  })
  .prefault({});

/**
 * The telemetry of the clients (architecture 5.11, N54; Phase 8, P1). Owns the whole block; P2 added
 * `receiver.*` and `redaction` after these keys. Every key is [proposta] except where the plan names it.
 */
const TelemetryConfigSchema = z
  .strictObject({
    /** `off`: no telemetry base is opened and nothing is received or kept. */
    enabled: TelemetrySwitch.default('on'),
    /** The telemetry base, in the data folder (or absolute). Apart from `store.sqlite` (N54). */
    file: z.string().min(1).default('telemetry.sqlite'),
    /** `normal` (default): a power cut may lose the last commits, never corrupts. */
    synchronous: z.enum(TELEMETRY_SYNCHRONOUS_MODES).default('normal'),
    write: z
      .strictObject({
        /** Records per transaction; a queue that reaches it is written at once. */
        batch: z.int().min(1).max(100_000).default(500),
        /** Records the queue holds; when full the oldest are dropped and counted. */
        queue_max: z.int().min(1).max(10_000_000).default(20_000),
        /** A queue that did not fill up is written after this long. */
        flush_interval: DurationSchema.prefault('1s'),
        /** With no base, how long to wait before trying to open it again. */
        retry_after: DurationSchema.prefault('1m'),
      })
      .prefault({}),
    /**
     * Which clients send telemetry to the daemon (P3 turns them on at launch). Each accepts `on` or
     * `off`, or an object with `enabled` and its options:
     * - `claude-code.traces`: also ask for the traces (beta); default `off`;
     * - `claude-code.metrics_interval`: how often Claude Code exports its metrics, a duration
     *   (default `5s`) or `client` (its own default, 60 s). A session ends with a SIGTERM, so what
     *   was not exported by then is lost; with 60 s a short session sends no metric. [proposta]
     * - `opencode.ai_spans`: `experimental.openTelemetry` for the AI spans (N213); default `off`.
     */
    clients: z
      .strictObject({
        'claude-code': telemetryClient({
          traces: TelemetrySwitch.default('off'),
          metrics_interval: z.union([z.literal('client'), DurationSchema]).prefault('5s'),
        }),
        codex: telemetryClient({}),
        opencode: telemetryClient({ ai_spans: TelemetrySwitch.default('off') }),
      })
      .prefault({}),
    /**
     * The OTLP/HTTP receiver of the daemon (P2, N211 to N213), loopback only, JSON only. [proposta]
     * - `port`: `auto` (a free port, each boot) or a fixed one;
     * - `max_body`: the largest body (after gunzip) a batch may have; a larger one is a 413;
     * - `reparent` (Phase 9, P1, N230 (2); [proposta]): `session` (default) puts the spans of a
     *   client under the span of their session (or attempt) in the daemon's trace, so there is one
     *   tree; the trace and the parent the client used stay in `otheater.client.trace_id` and
     *   `otheater.client.parent_span_id`. A span of a session the daemon does not know is left as it
     *   came. `off`: every span stays in the trace of its client, tied by attribute only. It hangs
     *   from the spans of `telemetry.daemon_spans`: with those `off` there is no parent to find.
     */
    receiver: z
      .strictObject({
        port: z.union([z.literal('auto'), z.int().min(1024).max(65535)]).default('auto'),
        max_body: SizeSchema.refine((bytes) => bytes > 0, 'expected a size above zero').prefault(
          '8MB',
        ),
        reparent: z.enum(TELEMETRY_REPARENT_MODES).default('session'),
      })
      .prefault({}),
    /**
     * What the receiver keeps of the content (P2, N212). `default`: the identity and secrets are
     * always removed, and so is the content (prompts, answers, tool arguments and output), kept as
     * size and hash. `full`: the content stays; the identity and secrets are still removed.
     */
    redaction: z.enum(TELEMETRY_REDACTION_MODES).default('default'),
    /**
     * How a vault the redaction cannot read (a locked one) is told (N331): see
     * {@link TELEMETRY_VAULT_WARNING_MODES}. Default `on_change`. [proposta]
     */
    vault_warning: z.enum(TELEMETRY_VAULT_WARNING_MODES).default('on_change'),
    /**
     * The spans of the daemon itself (P4; N214 (a)): the play, its stages, the attempts, the
     * sessions, the tool calls and the waits, made by reading the event log with a cursor of their
     * own. `on` or `off`, or an object with `enabled` and `waits` ({@link TELEMETRY_DAEMON_WAITS_MODES}).
     * Default `on`. [proposta]
     */
    daemon_spans: telemetryClient({ waits: z.enum(TELEMETRY_DAEMON_WAITS_MODES).default('all') }),
    /**
     * What leaves the daemon (P7, N70): `off` (default: nothing leaves, `/metrics` answers 404),
     * `otlp` (the exporter of `telemetry.otlp`), `prometheus` (`GET /metrics`) or `both`.
     */
    export: z.enum(TELEMETRY_EXPORT_MODES).default('off'),
    otlp: TelemetryOtlpConfigSchema,
    prometheus: TelemetryPrometheusConfigSchema,
    /** How long the raw telemetry stays and how big the base may get (P8, N216 (a)). */
    retention: TelemetryRetentionSchema,
  })
  .superRefine((telemetry, ctx) => {
    const { endpoint, headers } = telemetry.otlp;
    if (exportsOtlp(telemetry.export) && endpoint === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['otlp', 'endpoint'],
        message: 'telemetry.otlp.endpoint is required when telemetry.export is otlp or both',
      });
    }
    // The exporter reads the telemetry base: with telemetry off there is nothing to send [proposta].
    if (exportsOtlp(telemetry.export) && telemetry.enabled === 'off') {
      ctx.addIssue({
        code: 'custom',
        path: ['export'],
        message:
          'telemetry.export otlp or both needs telemetry.enabled on: the exporter reads the telemetry base',
      });
    }
    if (
      endpoint !== null &&
      Object.keys(headers).length > 0 &&
      new URL(endpoint).protocol === 'http:' &&
      !isLoopbackHost(new URL(endpoint).hostname)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['otlp', 'headers'],
        message:
          'telemetry.otlp.headers over http:// to a host that is not this machine would cross the network in clear text; use https://',
      });
    }
  })
  .prefault({});

/** The shortest `updates.check_interval`: a search is one call to the origin (GitHub limits them). */
export const UPDATES_MIN_CHECK_INTERVAL_MS = 5 * 60_000;

/**
 * `updates` (Phase 10, P7; architecture 5.21, N73). The search for a new version of OTheater and,
 * its application (P8). Every key is global (the file of the daemon; a project
 * has no say in how the daemon updates itself) and is read when the daemon starts. [proposta] The
 * names and the defaults of the keys below, except the modes and the channels, which the
 * architecture names.
 *
 * - `mode` (default `auto`): `auto` downloads, checks and applies at the moment `apply_when` says;
 *   `notify` downloads and checks, and leaves the version ready for the Producer to apply
 *   (`POST /v1/updates/apply`); `check` only says a new version exists (it downloads nothing);
 *   `off` never looks. A daemon that is not the own executable (a checkout run by Node) acts as
 *   `check`.
 * - `channel` (default `stable`): `stable` reads the latest release; `beta` reads the newest
 *   prerelease. A manifest of another channel is refused.
 * - `source` (default `github`): `github` reads the releases of the public repository, with no
 *   credential; `url` reads `<url>/manifest.json`, `<url>/manifest.json.sig` and the files of the
 *   manifest from a base address of your own (a mirror, a test server).
 * - `url`: the base address for `source: url`. Required there; `https://`, or `http://` only on the
 *   loopback; no user, no password, no query.
 * - `check_interval` (default `6h`): the time between two searches; `off` searches only when asked
 *   (`POST /v1/updates/check`) and once at start. Not shorter than 5 minutes.
 * - `apply_when` (P8; default `idle`): the moment a version that is ready is put in place.
 *   `idle` waits for no attempt to be running (and holds new work back meanwhile); `park` stops
 *   the daemon the clean way at once, the sessions go `awaiting_resume` and come back by
 *   `session/load` (it is a restart of the daemon, so it spends no attempt); `next_start` leaves
 *   it ready and applies at the next start of the daemon.
 * - `max_wait` (P8; default `24h`): in `idle`, how long to wait for a quiet moment. After it the
 *   daemon asks the Producer, in the global chat, to `park` and apply or to wait longer.
 * - `rollback` (P8; default `auto`): `auto` takes the previous version back when the new one does
 *   not start or does not hold; `off` leaves the state as it is and only warns.
 * - `backup_before_migration` (P8; default `true`): when the manifest announces a store or
 *   telemetry schema newer than the daemon's, make a backup first (the rollback restores it).
 *   `false` skips it.
 * - `manifest_expiry` (Phase 11, P8a; default `enforce`): what to do with the `expires` of the signed
 *   manifest (the release tool writes it; the validity is `manifestValidityDays` of the release
 *   config). `enforce` refuses an expired manifest (`bad_manifest`) and accepts one with no
 *   `expires` (a release made before the field) with a notice, `update_no_expiry`; `require`
 *   refuses one with no `expires` too; `off` ignores it. Only a manifest that would be acted on
 *   is checked, so a daemon that is up to date does not complain when the latest release ages.
 * - `health_timeout` (P8; default `60s`): how long the applier waits for the new daemon to answer
 *   `GET /v1/health`; then it watches 30 s more without a drop.
 * - `elevation` (Phase 12, P23b; N413; [proposta] default `prompt`): only for an install for all users on
 *   Windows (`InstallScope` `all`), whose update runs the new setup.exe as the administrator (UAC).
 *   `auto` asks for the UAC when the version is applied by itself (`updates.mode: auto`), the
 *   dialog showing up when `apply_when` says; `prompt` asks only when the Producer asks
 *   (`POST /v1/updates/apply`), and before that only tells (`update_needs_elevation`); `never`
 *   never asks (the new setup is run by hand). An install only for me, and every other system,
 *   do not read it: no UAC, the executable is swapped as before.
 * - `elevation_timeout` (P23b; default `2m`): how long to wait for the person to answer the UAC.
 *   [proposta] Between 10s and 30m. After it nothing is done and the version stays ready
 *   (`daemon.update` `failed`, reason `elevation_failed`).
 * - `apply` (N305): how the applier treats a file the system refuses for a moment (Windows holds
 *   a file while the antivirus or the indexer looks at it: `EPERM`, `EBUSY`, `EACCES`). A group
 *   of its own, as the decision names the keys; the keys above are flat.
 *   - `apply.fs_retry` (default `auto`): `auto` repeats the refused call only on Windows;
 *     `always` repeats on every system; `off` never repeats (the first refusal is the failure).
 *   - `apply.fs_retry_timeout` (default `15s`): how long one call may keep trying. [proposta]
 *     Between 1s and 5m. After it the applier gives up with `swap_failed` and goes back to the
 *     previous version by itself; the next check tries again.
 *   The daemon writes both in the journal of the swap, and the applier reads them from there.
 *
 * The public key that checks the manifest is not a key here: it is embedded in the executable
 * (`tools/release/keys/update-public-key.pem`), so that a changed file cannot choose who signs.
 */
export const UpdatesConfigSchema = z
  .strictObject({
    mode: z.enum(UPDATE_MODES).default('auto'),
    channel: z.enum(UPDATE_CHANNELS).default('stable'),
    source: z.enum(UPDATE_SOURCES).default('github'),
    url: z.string().min(1).max(2048).optional(),
    check_interval: z
      .union([z.literal('off'), DurationSchema])
      .transform((value) => (value === 'off' ? null : value))
      .refine((value) => value === null || value >= UPDATES_MIN_CHECK_INTERVAL_MS, {
        message: 'the shortest interval is 5m (one search is one call to the origin)',
      })
      .prefault('6h'),
    apply_when: z.enum(UPDATE_APPLY_WHEN).default('idle'),
    max_wait: DurationSchema.refine((value) => value >= 1000, {
      message: 'the shortest max_wait is 1s',
    }).prefault('24h'),
    rollback: z.enum(UPDATE_ROLLBACK_MODES).default('auto'),
    backup_before_migration: z.boolean().default(true),
    manifest_expiry: z.enum(UPDATE_MANIFEST_EXPIRY_MODES).default('enforce'),
    health_timeout: DurationSchema.refine((value) => value >= 1000, {
      message: 'the shortest health_timeout is 1s',
    }).prefault('60s'),
    elevation: z.enum(UPDATE_ELEVATION_MODES).default('prompt'),
    elevation_timeout: DurationSchema.refine(
      (value) => value >= ELEVATION_TIMEOUT_MIN_MS && value <= ELEVATION_TIMEOUT_MAX_MS,
      { message: 'updates.elevation_timeout must be between 10s and 30m' },
    ).prefault('2m'),
    apply: z
      .strictObject({
        fs_retry: z.enum(FS_RETRY_MODES).default('auto'),
        fs_retry_timeout: DurationSchema.refine(
          (value) => value >= FS_RETRY_TIMEOUT_MIN_MS && value <= FS_RETRY_TIMEOUT_MAX_MS,
          { message: 'updates.apply.fs_retry_timeout must be between 1s and 5m' },
        ).prefault('15s'),
      })
      .prefault({}),
  })
  .superRefine((value, ctx) => {
    if (value.source === 'url' && value.url === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['url'],
        message: 'updates.source "url" needs updates.url',
      });
    }
    if (value.url === undefined) return;
    let parsed: URL | undefined;
    try {
      parsed = new URL(value.url);
    } catch {
      parsed = undefined;
    }
    const secure =
      parsed !== undefined &&
      (parsed.protocol === 'https:' ||
        (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)));
    if (
      parsed === undefined ||
      !secure ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.search !== '' ||
      parsed.hash !== ''
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['url'],
        message:
          'updates.url must be https:// (http:// only on the loopback), with no user, password, query or fragment',
      });
    }
  });
export type UpdatesConfig = z.output<typeof UpdatesConfigSchema>;

/**
 * `<data>/config.yaml` (architecture 5.18 and 5.21; decision N51 for the retention keys). Every
 * section is optional and every key has a default, so a missing file means the defaults. Strict at
 * every level: a misspelled key is an error that names its path, not a silent default.
 *
 * Durations are written as text and held as milliseconds after parsing (`backup.idle`).
 */
export const DaemonConfigSchema = z
  .strictObject({
    adapters: z
      .strictObject({
        store: z.enum(STORE_ADAPTER_IDS).default('sqlite'),
        vault: z.enum(VAULT_ADAPTER_IDS).default('keyring'),
        clock: z.enum(CLOCK_ADAPTER_IDS).default('system'),
        prompts: z.enum(PROMPT_ADAPTER_IDS).default('files'),
        code_host: z.enum(CODE_HOST_ADAPTER_IDS).default('auto'),
        issue_tracker: z.enum(ISSUE_TRACKER_ADAPTER_IDS).default('same_as_code_host'),
      })
      .prefault({}),
    /** `SqliteStoreConfigSchema` without `path` (the path is `<data>/store.sqlite`). */
    store: AdapterSection.prefault({}),
    /**
     * Config of the chosen vault adapter (keyring: service, linuxStore; encrypted-file: path, scrypt)
     * and `unlock` (Phase 10b, P3), which is the daemon's and not the adapter's: see
     * {@link VAULT_UNLOCK_MODES}. `seal_key` (P3a), `blob_acl` (P3b) and `keychain_access` (P3c) are
     * the daemon's too: see {@link VAULT_SEAL_KEY_MODES}, {@link VAULT_BLOB_ACL_MODES} and
     * {@link VAULT_KEYCHAIN_ACCESS_MODES}. The composition takes them out before the adapter reads the
     * rest.
     */
    vault: z
      .looseObject({
        unlock: z.enum(VAULT_UNLOCK_MODES).default('service_credential'),
        seal_key: z.enum(VAULT_SEAL_KEY_MODES).default('auto'),
        keychain_access: z.enum(VAULT_KEYCHAIN_ACCESS_MODES).default('security_tool'),
        blob_acl: z.enum(VAULT_BLOB_ACL_MODES).default('user_only'),
      })
      .prefault({}),
    /**
     * Config of the chosen prompt source (files: `directory`, a folder with one `<role>.md` per role;
     * without it the versioned `prompts/` folder of the repository is used). [proposta]
     *
     * The layers of the prompts (Phase 11c, P4; the keys of docs/28). `directory` is the USER layer
     * now: a `<role>.md` in it replaces the prompt of that role only, not the whole folder.
     * - `layers`: the layers that count, from the one that yields to the one that wins (the last);
     *   one that is left out is not read (default `[builtin, bundle, user]`);
     * - `derived.mode`: what the prompt of a derived role (`extends`) does with its parent's:
     *   `extend` (default) appends to it, `replace` swaps it;
     * - `on_missing`: a role that has no prompt of its own takes its parent's (`fallback_to_parent`,
     *   default) or stops the start (`fail`);
     * - `bundle.official_roles` [proposta]: `allow` (default) lets a bundle bring a prompt for one of
     *   the 7 official roles (the install asks for the `prompt_override` effect); `deny` refuses it.
     */
    prompts: z
      .looseObject({
        layers: z
          .array(z.enum(PROMPT_LAYER_KINDS))
          .min(1)
          .refine((list) => new Set(list).size === list.length, {
            message: 'a layer may be listed once',
          })
          .default(['builtin', 'bundle', 'user']),
        derived: z
          .strictObject({ mode: z.enum(PROMPT_DERIVED_MODES).default('extend') })
          .prefault({}),
        on_missing: z.enum(PROMPT_ON_MISSING_MODES).default('fallback_to_parent'),
        bundle: z
          .strictObject({ official_roles: z.enum(['allow', 'deny']).default('allow') })
          .prefault({}),
      })
      .prefault({}),
    /**
     * Config of the GitHub code host (`GithubCodeHostConfigSchema`: `ghBinary`, `gitBinary`,
     * `timeoutMs`, `inheritEnv`, `env`) and `token_secret`, the vault key of the token handed to
     * `gh` as `GH_TOKEN` (default `code-host/github/token`; without it in the vault `gh` uses its own
     * login). [proposta]
     */
    code_host: AdapterSection.prefault({}),
    /** The telemetry of the clients and its own base (architecture 5.11, N54). */
    telemetry: TelemetryConfigSchema,
    backup: z
      .strictObject({
        when: z.enum(BACKUP_WHEN).default('daily_after'),
        after: TimeOfDaySchema.default('03:00'),
        idle: DurationSchema.prefault('30m'),
        /** Relative to the data directory, or absolute. */
        dir: z.string().min(1).default('backups'),
        retention: z.enum(BACKUP_RETENTION).default('days'),
        keep_days: z.number().positive().default(2),
        copies: z.int().min(1).default(7),
        content: z.enum(BACKUP_CONTENTS).default('without_runs'),
        /**
         * `exclude` (default): the telemetry file is left out of the backup (it is a mirror that is
         * cheap to lose, and it grows). `include`: a consistent copy goes in as `telemetry.sqlite`. [proposta]
         */
        telemetry: z.enum(BACKUP_TELEMETRY_MODES).default('exclude'),
        method: z.enum(BACKUP_METHOD_NAMES).default('online_api'),
        /**
         * `online_api` only (ignored with `vacuum_into`): pages copied per `sqlite3_backup_step`.
         * `all` copies everything in one step. WARNING: a number >= 1 lets the event loop breathe
         * between steps, but SQLite restarts the copy at every commit, so with a writer active in
         * the same process steps of 100 or 1000 pages timed out (`Transient`) in 21 of 24 runs.
         */
        pages_per_step: PagesPerStepSchema.default('all'),
      })
      .prefault({}),
    /**
     * Pools of Executor processes per `(client, profile)` (architecture 5.2). `sessions_per_process`
     * is the `K` of the text and `idle` its `idleMs`; the other keys are [proposta]. Each client has
     * a section of its own (`pool.claude-code`, `pool.codex`, `pool.opencode`); a key absent there
     * inherits the global one, except `sessions_per_process` of Codex (6) and OpenCode (4), which
     * have their own defaults (N74, owner's decision after a real measurement, 2026-11-16).
     */
    pool: z
      .strictObject({
        /**
         * `K`: sessions per adapter process, for the clients that share one (`multi-session`). Only
         * applies to a client with no default of its own (today Claude Code, which is
         * `process-per-session`, so `K` changes nothing there); Codex and OpenCode have theirs (N74).
         */
        sessions_per_process: z.int().min(1).default(4),
        /**
         * Admission semaphore: sessions running at once, counted per session and not per process.
         * N378 (owner's decision, 2026-11-30): the default is `unlimited`, so the limit is the memory
         * of the machine (`admission.mode: ram`); a number is a ceiling, as before (it was 4). With
         * `unlimited`, the sessions of subscription and API-key profiles live together with no count.
         */
        max_sessions: z.union([z.literal('unlimited'), z.int().min(1)]).default('unlimited'),
        /** A process with no session for this long is closed (`idleMs`). */
        idle: DurationSchema.prefault('2m'),
        /**
         * N64: what cancelling a session does to a process that runs other sessions too. `escalate`
         * ends the process only when the client did not honour `session/cancel` within the grace;
         * `always_kill` ends it on every cancel; `release` only gives the slot back.
         */
        shared_cancel: z.enum(SHARED_CANCEL_MODES).default('escalate'),
        /**
         * The admission of sessions (architecture 5.9, P4). `mode`: `ram` (default since N378, owner's
         * decision of 2026-11-30: admit while there is free RAM; also `max_sessions` if it is a number,
         * and the slots of a local instance), `slots` (the behaviour before P4: only `max_sessions` and
         * the slots) or `ram_and_quota` (also the quota hook). Every key here is [proposta] (see N118
         * to N129), the default mode apart, which is the owner's (N378).
         */
        admission: z
          .strictObject({
            mode: z.enum(ADMISSION_MODES).default(DEFAULT_ADMISSION.mode),
            /** RAM that must stay free after a session is admitted (N417: 1024 MB by default). */
            min_free_mb: z.int().min(0).default(DEFAULT_ADMISSION.minFreeMb),
            /** How often a waiting session looks again at RAM and quota. */
            recheck: DurationSchema.prefault('5s'),
            /** What a machine that cannot tell its free RAM means: `admit` (as `slots`) or `wait`. */
            unknown_ram: z.enum(UNKNOWN_RAM_MODES).default(DEFAULT_ADMISSION.unknownRam),
            /**
             * N378 [proposta]: the safety net of `max_sessions: unlimited`. It is the ceiling of
             * sessions at once when nothing else limits the pool: mode `slots`, or the free RAM
             * cannot be read and `unknown_ram` is `admit`. A number in `max_sessions` is never
             * overridden by it. Each use is told (`daemon.notice`, kinds `admission_ram_unknown` and
             * `admission_unbounded`).
             */
            fallback_max_sessions: z.int().min(1).default(DEFAULT_ADMISSION.fallbackMaxSessions),
            /**
             * N417 (owner's decision, 2026-12-02, issue #562): the Director's session and the RAM
             * rule. `admit` (default) lets it in whatever the free RAM; `wait` holds it like an
             * Actor's. Either way a wait of the Director is told in the chat and the log.
             */
            director: z.enum(DIRECTOR_ADMISSION_MODES).default(DEFAULT_ADMISSION.director),
          })
          .prefault({}),
        /** `K` of Claude Code alone; no default of its own (inherits the global key, 4). */
        'claude-code': PoolClaudeCodeSchema.prefault({}),
        /** `K` of Codex alone; default 6 (N74, real measurement of 2026-11-16). */
        codex: PoolCodexSchema.prefault({}),
        /**
         * N56 (5.2): how OpenCode shares its processes (the adapter wiring reads `process_model`; the
         * pool follows the adapter's `processModel`), and `K` of OpenCode alone (default 4, explicit:
         * N74, real measurement of 2026-11-16).
         */
        opencode: PoolClientSchema.extend({
          sessions_per_process: z.int().min(1).default(4),
          session_mb: SessionMbSchema.default(DEFAULT_SESSION_MB.opencode),
          process_model: z.enum(OPENCODE_PROCESS_MODELS).default('per_profile'),
        }).prefault({}),
      })
      .prefault({}),
    /**
     * The framework MCP server (architecture 5.3), Streamable HTTP on 127.0.0.1 only. `port: auto`
     * (N81, owner's decision) takes a free port at every start and the real URL is given to the
     * sessions; a number (1024 to 65535) fixes it.
     */
    mcp: z
      .strictObject({
        port: z.union([z.literal('auto'), z.int().min(1024).max(65535)]).default('auto'),
        /**
         * What a long call (`ask_director`, a plugin tool call) does (Phase 11c, P13, N336, the
         * owner's decision of 2026-11-29): `block` (default) holds the request; `task` makes it an
         * MCP task (`io.modelcontextprotocol/tasks`), with the `taskId` in the registry snapshot and
         * `input_required` taken to the Producer's approval; `auto` is a task only when the client
         * declares the extension in the `_meta` of the call.
         */
        long_calls: z.enum(MCP_LONG_CALLS_MODES).default('block'),
        /**
         * `off` (default) or `role_prompts`: the OTheater puts the role prompt of the bundle (or
         * the skill it brings) into the role prompt, checking the digest of the bundle approval.
         */
        skills: z.enum(MCP_SKILLS_MODES).default('off'),
        /** `off` (default) or `producer`: the plugin elicitation goes through the Producer's approval queue. */
        elicitation: z.enum(MCP_ELICITATION_MODES).default('off'),
        /**
         * #563 [proposta]: while a tool call lasts, the server tells the client it is alive every
         * `interval` (see `MCP_PROGRESS_MODES`), so a client that drops a silent HTTP call (Claude
         * Code: a fixed fetch timeout and an idle timeout [S]) keeps a long `consult`.
         */
        progress: z
          .strictObject({
            mode: z.enum(MCP_PROGRESS_MODES).default('auto'),
            interval: DurationSchema.prefault('15s'),
          })
          .prefault({}),
        /**
         * The MCP tasks (`mcp.long_calls` other than `block`). [proposta] `ttl`: how long a task
         * stays readable after it began (the client's `tasks/get` after it answers `not found`);
         * `poll_interval`: the pause the server asks the client to leave between two `tasks/get`.
         */
        task: z
          .strictObject({
            ttl: DurationSchema.prefault('1h'),
            poll_interval: DurationSchema.prefault('2s'),
          })
          .prefault({}),
      })
      .prefault({}),
    /**
     * The conversation between Executors (N308; plan of Phase 11b, P13). Every key is [proposta].
     * `notes` is the notes board of a play (option 1): `post_note` and `read_notes` of the Actor.
     * - `mode`: which notes an Actor may read. `play` (default): every demand of the play; `deps`:
     *   only the demands it depends on and the ones that depend on it, in the DAG of the script;
     *   `off`: the two tools are neither listed nor callable.
     * - `max_per_actor`: the notes one demand may post in a play, over all its attempts.
     * - `max_chars`: the longest note (at most {@link NOTE_TEXT_MAX}, the cap of the tool's schema).
     *
     * `ask_director` is the question of an Actor to the Director (option 2; plan of Phase 11b,
     * P15): the tool `ask_director` of the Actor and `answer_actor`, `relay_question` of the Director.
     * - `mode`: `answer` (default): the Director answers from what it knows; `relay`: the Director
     *   may also hand the question to the Actor that owns the information, through the channel of
     *   the supervision; `off`: the three tools are neither listed nor callable.
     * - `timeout`: how long the call waits for the answer (default `10m`).
     * - `on_timeout`: `blocked` (default) ends the attempt as a `blocked` Actor would; `continue`
     *   gives the Actor "no answer" and it goes on.
     * - `max_per_demand`: the questions one demand may ask, over all its attempts.
     */
    collab: z
      .strictObject({
        notes: z
          .strictObject({
            mode: z.enum(COLLAB_NOTES_MODES).default('play'),
            max_per_actor: z.int().min(1).max(1000).default(20),
            max_chars: z.int().min(1).max(NOTE_TEXT_MAX).default(2000),
          })
          .prefault({}),
        ask_director: z
          .strictObject({
            mode: z.enum(COLLAB_ASK_DIRECTOR_MODES).default('answer'),
            timeout: DurationSchema.prefault('10m'),
            on_timeout: z.enum(COLLAB_ASK_DIRECTOR_ON_TIMEOUT).default('blocked'),
            max_per_demand: z.int().min(1).max(100).default(3),
          })
          .prefault({}),
      })
      .prefault({}),
    /**
     * The Director's supervision of the Actors at work (N309, D8; plan of Phase 11b, P14). Every
     * key is [proposta], except the default mode `warn` and the channel `tool_reply` (N309, N317).
     * - `mode`: how far the Director may go. `warn` (default): a signal calls the Director, who may
     *   warn; `log`: only the `supervision.signal` event; `redirect`: as `warn`, plus the Director
     *   may cancel the attempt to relaunch it with the warning; `off`: no watching and no tools.
     * - `delivery`: how the message reaches the Actor. `tool_reply` (default): in the reply of the
     *   next MCP tool it calls; `next_turn`: the same, from its next turn on; `relaunch`: cancel
     *   and relaunch with the message in the prompt.
     * - `triggers`: each signal on or off. `test_loop` is the number of failures in a row of the
     *   same test (2 to 100) or `off`; `budget_fraction` is the fraction of the demand's time
     *   already spent (0.05 to 1) or `off`.
     * - `max_warnings_per_demand`: how many times the Director is called for one demand.
     * - `director_budget`: the share of the steps of the play the Director's supervision turns
     *   may cost (0 to 1; at least one call is always allowed unless it is 0).
     * - `broadcast`, `status_request`: the extras, each with its own switch.
     */
    supervision: z
      .strictObject({
        mode: z.enum(SUPERVISION_MODES).default('warn'),
        delivery: z.enum(SUPERVISION_DELIVERIES).default('tool_reply'),
        triggers: z
          .strictObject({
            outside_demand: z.enum(SUPERVISION_SWITCHES).default('on'),
            contract_changed: z.enum(SUPERVISION_SWITCHES).default('on'),
            test_loop: z.union([z.literal('off'), z.int().min(2).max(100)]).default(3),
            budget_fraction: z.union([z.literal('off'), z.number().min(0.05).max(1)]).default(0.8),
          })
          .prefault({}),
        max_warnings_per_demand: z.int().min(0).max(100).default(3),
        director_budget: z.number().min(0).max(1).default(0.1),
        broadcast: z.enum(SUPERVISION_SWITCHES).default('on'),
        status_request: z.enum(SUPERVISION_SWITCHES).default('on'),
      })
      .prefault({}),
    /**
     * The workflow library and the bindings of the scenarios (docs/24 section 7 and 12, N296; Phase
     * 11b, P5; the keys are described at `WorkflowsSettings`). `budget.period` is [proposta].
     * `legacy_snapshot` (P3, [proposta]): `reject` (default) or `cancel` a play saved by the
     * hand-written machine (1.x); see `WorkflowsSettings`.
     * `running_on_change` (P4, N295, [proposta] the name of the second mode): `pin` (default) keeps a
     * run in the version it was born in; `migrate_at_safe_point` asks the migration of the open runs
     * when a new version is activated; see `WorkflowsSettings`.
     * `play.engine` (Phase 12, P20, N338, [proposta]): `play_runner` (default) is the `PlayRunner`
     * alone; `workflow_runtime` also runs the conductor of each play on the generic engine (see
     * `WORKFLOW_PLAY_ENGINES`). Read at start-up.
     * `builtin.on_change` (P10e, [proposta]): `replace` (default) puts the new content of a ready
     * workflow (`builtin`) in the version the library already has, at start-up, keeping its state
     * and unless a live run was born in it; `keep` leaves the saved one. See `WorkflowsSettings`.
     * `simulate` (P10b, [proposta]; `max_steps` is the plan's): the walk of `ot flow simulate`.
     * `max_steps` (default 200) is how many nodes a simulation visits at most; `on_limit`:
     * `truncate` (default) ends it there and says so, `fail` makes the limit an error.
     * `simulate.mode` (P10f-c, [proposta]): `dry` (default) walks the edges without running a step;
     * `fake_agent` runs the definition through the engine in a throwaway environment, with a fake
     * agent for every Executor and a code host that only records. `simulate.approvals` (P10f-c,
     * [proposta]): how `fake_agent` answers the questions to the Producer, `approve_all` (default)
     * or `deny_all`.
     * `runtime` (P2, every key [proposta]) holds the defaults of the generic step types; a node's
     * own `timeout` or `on_timeout` wins.
     * - `runtime.wait_event.poll`: how often the log is read while a `wait_event` waits for its event.
     * - `runtime.approval.timeout`: the deadline of an `approval` that names none; `off` (default)
     *   waits for ever.
     * - `runtime.approval.on_timeout`: `stop` (default) ends the run as cancelled when the deadline
     *   passes; `reject` gives `approved: false` and lets the edges decide.
     * - `runtime.call_tool.timeout`: the deadline of a `call_tool` that names none; `off` (default)
     *   leaves it to `plugins.call_timeout`.
     * - `runtime.agent.timeout` (P10f-a): the deadline of an `agent` that names none (default `30m`);
     *   `off` waits for the agent. At the deadline the step fails with `agent_timeout`.
     * - `runtime.agent.on_invalid_output` (P10f-a): `retry_once` (default) asks the agent once more,
     *   telling it what was wrong with an answer outside the schema; `fail` ends the step at once.
     *   Both write `workflow.agent.output_invalid`.
     * - `runtime.code.timeout` (Phase 9b, P2, [proposta]): the deadline of a `code` that names none
     *   (default `10m`); `off` has none. At the deadline the process tree is killed and the step
     *   fails with `code_timeout`.
     * - `runtime.code.output_max_bytes` (P2): how much of stdout and of stderr a `code` keeps, each
     *   (default `1MB`); the output says `truncated`.
     * - `runtime.code.on_resume` (P2): `rerun` (default) runs the script again when the daemon
     *   stopped in the middle of it and the journal cannot say whether it ended (the script gets the
     *   same `OT_IDEMPOTENCY_KEY`); `fail` ends the step with `effect_ambiguous`. A script that
     *   ended is never run again.
     * - `runtime.code.unconfined` (P2): `allow` (default) runs the script with no sandbox when the
     *   daemon has none, as the local tools do, and writes `workflow.code.unconfined`; `refuse`
     *   does not run it and writes `workflow.code.refused`.
     * - `runtime.code.interpreters` (P2): the program (and leading arguments) of each script
     *   extension (default `.js`, `.mjs`: `node`; `.sh`: `sh`; `.py`: `python3`). Another extension
     *   is refused. A value replaces the whole map.
     * - `runtime.model.timeout` (P2): the deadline of a `model` that names none (default `10m`);
     *   `off` waits for the role.
     * - `runtime.model.on_invalid_output` (P2): `retry_once` (default) asks the role once more,
     *   telling it what was wrong with an answer outside the JSON Schema; `fail` ends the step at
     *   once. Both write `workflow.model.schema_invalid`.
     * - `runtime.delivery.timeout` (P2): the deadline of a `delivery` that names none; `off`
     *   (default) leaves it to `plugins.call_timeout`.
     * `triggers` (P6, D3, D6; the keys are described in `workflows/triggers/config.ts`; `authors`,
     * `authors_list`, `plugin_events` and `poll.mode`, `.interval` and `.on_error` are the plan's,
     * `poll.backoff_max`, `poll.limit` and `event_poll` are [proposta]):
     * - `triggers.authors`: `allowlist` (default), `collaborators` or `any`; `triggers.authors_list`
     *   holds the logins of the `allowlist`.
     * - `triggers.plugin_events`: `declared` (default) or `off`.
     * - `triggers.poll.mode`: `loop` (default) or `off`; `poll.interval` (`5m`, at least `1m`);
     *   `poll.on_error`: `backoff` (default) or `pause_binding`.
     * - `triggers.event_poll`: how often the log is read for the event triggers (`2s`), or `off`.
     */
    workflows: z
      .strictObject({
        default: z.string().regex(WORKFLOW_ID_PATTERN).default('play'),
        allowed: z
          .union([
            z.literal(WORKFLOWS_ALL_INSTALLED),
            z.array(z.string().regex(WORKFLOW_ID_PATTERN)).min(1),
          ])
          .default(WORKFLOWS_ALL_INSTALLED),
        budget: z
          .strictObject({
            on_exhausted: z.enum(WORKFLOW_BUDGET_ON_EXHAUSTED_MODES).default('pause'),
            period: z.enum(WORKFLOW_BUDGET_PERIODS).default('day'),
          })
          .prefault({}),
        binding: z
          .strictObject({
            concurrency: z.int().min(1).max(100).default(1),
            on_busy: z.enum(WORKFLOW_ON_BUSY).default('queue'),
          })
          .prefault({}),
        legacy_snapshot: z.enum(WORKFLOW_LEGACY_SNAPSHOT_MODES).default('reject'),
        running_on_change: z.enum(WORKFLOW_RUNNING_ON_CHANGE_MODES).default('pin'),
        play: z
          .strictObject({
            engine: z.enum(WORKFLOW_PLAY_ENGINES).default('play_runner'),
          })
          .prefault({}),
        builtin: z
          .strictObject({
            on_change: z.enum(WORKFLOW_BUILTIN_ON_CHANGE_MODES).default('replace'),
          })
          .prefault({}),
        simulate: z
          .strictObject({
            max_steps: z.int().min(1).max(100_000).default(200),
            on_limit: z.enum(WORKFLOW_SIMULATE_ON_LIMIT).default('truncate'),
            mode: z.enum(WORKFLOW_SIMULATE_MODES).default('dry'),
            approvals: z.enum(WORKFLOW_SIMULATE_APPROVALS).default('approve_all'),
          })
          .prefault({}),
        runtime: z
          .strictObject({
            wait_event: z.strictObject({ poll: DurationSchema.prefault('2s') }).prefault({}),
            approval: z
              .strictObject({
                timeout: OffOrDurationSchema.prefault('off'),
                on_timeout: z.enum(WORKFLOW_APPROVAL_ON_TIMEOUT).default('stop'),
              })
              .prefault({}),
            call_tool: z
              .strictObject({ timeout: OffOrDurationSchema.prefault('off') })
              .prefault({}),
            agent: z
              .strictObject({
                timeout: OffOrDurationSchema.prefault('30m'),
                on_invalid_output: z.enum(WORKFLOW_AGENT_ON_INVALID_OUTPUT).default('retry_once'),
              })
              .prefault({}),
            code: z
              .strictObject({
                timeout: OffOrDurationSchema.prefault('10m'),
                output_max_bytes: SizeSchema.refine(
                  (bytes) => bytes > 0,
                  'expected a size above zero',
                ).prefault('1MB'),
                on_resume: z.enum(WORKFLOW_CODE_ON_RESUME).default('rerun'),
                unconfined: z.enum(WORKFLOW_CODE_UNCONFINED).default('allow'),
                interpreters: z
                  .record(
                    z.string().regex(/^\.[a-z0-9]{1,10}$/, 'an extension such as .js'),
                    z.array(z.string().min(1)).min(1).max(8),
                  )
                  .default({ ...DEFAULT_CODE_INTERPRETERS } as Record<string, string[]>),
              })
              .prefault({}),
            model: z
              .strictObject({
                timeout: OffOrDurationSchema.prefault('10m'),
                on_invalid_output: z.enum(WORKFLOW_MODEL_ON_INVALID_OUTPUT).default('retry_once'),
              })
              .prefault({}),
            delivery: z.strictObject({ timeout: OffOrDurationSchema.prefault('off') }).prefault({}),
          })
          .prefault({}),
        triggers: z
          .strictObject({
            authors: z.enum(WORKFLOW_TRIGGER_AUTHOR_MODES).default('allowlist'),
            authors_list: z
              .array(z.string().regex(/^\S{1,100}$/, 'a login has no spaces'))
              .max(500)
              .default([]),
            plugin_events: z.enum(WORKFLOW_PLUGIN_EVENT_MODES).default('declared'),
            poll: z
              .strictObject({
                mode: z.enum(WORKFLOW_POLL_MODES).default('loop'),
                interval: DurationSchema.refine((value) => value >= WORKFLOW_POLL_MIN_INTERVAL_MS, {
                  message: 'the shortest interval is 1m (every look is a call to the code host)',
                }).prefault('5m'),
                on_error: z.enum(WORKFLOW_POLL_ON_ERROR_MODES).default('backoff'),
                backoff_max: DurationSchema.refine((value) => value >= 1000, {
                  message: 'the shortest backoff_max is 1s',
                }).prefault('1h'),
                limit: z.int().min(1).max(WORKFLOW_POLL_MAX_LIMIT).default(30),
              })
              .prefault({}),
            event_poll: OffOrDurationSchema.refine((value) => value === null || value >= 100, {
              message: 'the shortest event_poll is 100ms',
            }).prefault('2s'),
          })
          .prefault({}),
        /**
         * The security of the code host steps (docs/24 section 9; Phase 11b, P8; see
         * `workflows/security-config.ts`). `require_approval` is the key of docs/24 section 12;
         * `untrusted_text` and `untrusted_max_chars` are [proposta].
         * - `require_approval`: the public writes that need an `approval` first: `[push, comment,
         *   label]` (default), `none`, or a list of those.
         * - `untrusted_text`: `mark_and_truncate` (default) marks the external text as not trusted
         *   and cuts it to `untrusted_max_chars`; `mark` only marks it.
         */
        security: z
          .strictObject({
            require_approval: z
              .union([z.literal(REQUIRE_APPROVAL_NONE), z.array(z.enum(PUBLIC_WRITES)).min(1)])
              .default(() => [...PUBLIC_WRITES]),
            untrusted_text: z.enum(WORKFLOW_UNTRUSTED_TEXT_MODES).default('mark_and_truncate'),
            untrusted_max_chars: z.int().min(200).max(1_000_000).default(20_000),
          })
          .prefault({}),
        /**
         * The code host steps (Phase 11b, P8; [proposta]). `comment_marker`: `on` (default) ends the
         * body of a comment with a hidden marker holding the idempotency key, so a restart can find
         * the comment and not post it twice; `off` posts the body as it is. `pr_branch_max_attempts`
         * (P10f-b; default 3): the fixes a `push_play` with `target: pr_branch` may push to one pull
         * request. `held_summary` (P10f-b): `stat` (default) adds the diff stat to a delivery held
         * before the push; `none` does not.
         */
        codehost: z
          .strictObject({
            comment_marker: z.enum(WORKFLOW_COMMENT_MARKER_MODES).default('on'),
            pr_branch_max_attempts: z.int().min(1).max(20).default(3),
            held_summary: z.enum(WORKFLOW_HELD_SUMMARY_MODES).default('stat'),
          })
          .prefault({}),
      })
      .prefault({}),
    /**
     * The layers of the effective configuration (Phase 11c, P11; `config-layers.ts`). `layers` is
     * the order, from the weakest to the strongest, of `defaults` (the defaults of the schema),
     * `edition`, `bundle` (the presets of the enabled bundles) and `user` (this file). Default
     * `[defaults, edition, bundle, user]`; a layer left out of the list does not count. `defaults`
     * (when listed) comes first and `user` is always listed. Read from the edition and this file
     * only: no preset can change it.
     */
    config: z
      .strictObject({
        layers: z
          .array(z.enum(CONFIG_LAYER_NAMES))
          .min(1)
          .superRefine((layers, context) => {
            if (new Set(layers).size !== layers.length) {
              context.addIssue({ code: 'custom', message: 'a layer is listed only once' });
            }
            if (!layers.includes('user')) {
              context.addIssue({ code: 'custom', message: 'the layer user must be listed' });
            }
            if (layers.includes('defaults') && layers[0] !== 'defaults') {
              context.addIssue({ code: 'custom', message: 'defaults, when listed, comes first' });
            }
          })
          .default([...DEFAULT_CONFIG_LAYERS]),
      })
      .prefault({}),
    /**
     * The edition (Phase 11c, P12, D5/N343; `edition.ts`): a distribution of OTheater in data only,
     * an `edition.yaml` with a name, the colours of the brand, bundles to pre-install and a
     * fragment of configuration (the `edition` layer of `config.layers`). Read from the user's
     * `config.yaml` only: the edition cannot set these keys.
     * - `file` [proposta]: `auto` (default) reads the file named by `OT_EDITION_FILE`, else
     *   `<data>/edition.yaml`, else the `edition.yaml` next to the executable; `off` reads no
     *   edition; anything else is the path of the file (a relative one starts at the data folder).
     * - `preinstalled.enable`: `ask` (default, owner, 2026-11-28) installs the bundles the edition
     *   lists at the first start and leaves them disabled until the user turns them on; `off`
     *   installs none.
     */
    edition: z
      .strictObject({
        file: z.string().min(1).max(1024).default(EDITION_FILE_AUTO),
        preinstalled: z
          .strictObject({
            enable: z.enum(EDITION_PREINSTALLED_MODES).default('ask'),
          })
          .prefault({}),
      })
      .prefault({}),
    /**
     * The bundles (Phase 11c, P5; they replace the `workflows.packages` of Phase 11b, with no
     * compatibility; the keys of `packages` are described in `bundles/config.ts`). `sources`,
     * `signature`, `trusted_keys` and `unsigned` are the plan's, the rest is [proposta].
     * - `packages.sources`: `file`, `git` or a list of both (default both).
     * - `packages.signature`: `verify_if_present` (default), `require` or `off`.
     * - `packages.trusted_keys`: the public keys (`ssh-ed25519 AAAA...`) whose signatures verify.
     * - `packages.unsigned`: `confirm` (default) or `reject` for a bundle that is not verified.
     * - `packages.activate`: `when_none` (default), `always` or `never`.
     * - `packages.fetch_timeout`, `packages.verify_timeout`, `packages.max_files` (500),
     *   `packages.max_bytes` (`50MB`) and `packages.ssh_keygen` (`auto`, or the path of the program).
     * - `sections.workflows.max_workflows`: how many workflows one bundle may bring (default 50).
     * - `sections.roles.max_roles` (P3, [proposta]): how many roles one bundle may bring (default 20).
     * - `presets.apply` (Phase 11c, P11): what happens to the presets of an enabled bundle: `ask`
     *   (default, owner, 2026-11-28; waits for `ot config apply`, which adds the preset to
     *   `presets.approved`), `on_enable` or `off`. `presets.approved` [proposta] lists
     *   `<bundle>/<preset>@<version>`; `presets.deny` [proposta] lists the sections a preset cannot
     *   set (default `security`, `sandbox`, `shell`, `api`...; `bundles` and `config` never can).
     * - `sections.presets.max_presets` [proposta]: how many presets one bundle may bring (default 20).
     * - `sections.scenarios.max_templates` and `max_profiles` (P8, [proposta]): how many scenario
     *   templates and how many project profiles one bundle may bring (default 50 and 20).
     * - `sections.prompts.max_prompts` and `max_prompt_bytes` [proposta]: how many prompts one bundle
     *   may bring (default 50) and the size of each (`64KB`).
     * - `sections.docs.max_docs` (P10, [proposta]): how many documents one bundle may bring (default 200).
     * - `docs` (P10, N327 and D10): the documents of a bundle. `access`: `declared_roles` (default),
     *   `all_roles` or `off`; `search`: `lexical` (default) or `off`; `max_read_chars` (20000) and
     *   `max_results` (10) cut what one call returns; `max_file_bytes` (`1MB`) is the size of a
     *   document; `untrusted_text`: `mark_and_truncate` (default) or `mark`.
     * - `plugins.references` (P6): `pinned` (default) lets a bundle cite a plugin by a commit or an
     *   exact version, `off` allows only the plugins embedded in the bundle.
     * - `plugins.enable` (P6): `ask` (default) leaves each project to turn an installed plugin on,
     *   `on_install` turns it on in every known project when the bundle is approved.
     */
    bundles: z
      .strictObject({
        packages: z
          .strictObject({
            sources: z
              .union([
                z.enum(BUNDLE_SOURCES).transform((one) => [one]),
                z.array(z.enum(BUNDLE_SOURCES)).min(1),
              ])
              .transform((list) => [...new Set(list)])
              .default(['file', 'git']),
            signature: z.enum(BUNDLE_SIGNATURE_MODES).default('verify_if_present'),
            trusted_keys: z.array(z.string().regex(SSH_PUBLIC_KEY_PATTERN)).max(64).default([]),
            unsigned: z.enum(BUNDLE_UNSIGNED_MODES).default('confirm'),
            activate: z.enum(BUNDLE_ACTIVATE_MODES).default('when_none'),
            fetch_timeout: DurationSchema.prefault('2m'),
            verify_timeout: DurationSchema.prefault('15s'),
            max_files: z.int().min(1).max(10_000).default(500),
            max_bytes: SizeSchema.refine(
              (bytes) => bytes > 0,
              'expected a size above zero',
            ).prefault('50MB'),
            ssh_keygen: z.string().min(1).default('auto'),
          })
          .prefault({}),
        sections: z
          .strictObject({
            workflows: z
              .strictObject({
                max_workflows: z.int().min(1).max(500).default(50),
              })
              .prefault({}),
            roles: z
              .strictObject({
                max_roles: z.int().min(1).max(200).default(20),
              })
              .prefault({}),
            presets: z
              .strictObject({
                max_presets: z.int().min(1).max(200).default(DEFAULT_MAX_PRESETS),
              })
              .prefault({}),
            scenarios: z
              .strictObject({
                max_templates: z.int().min(1).max(500).default(50),
                max_profiles: z.int().min(1).max(100).default(20),
              })
              .prefault({}),
            prompts: z
              .strictObject({
                max_prompts: z.int().min(1).max(500).default(50),
                max_prompt_bytes: SizeSchema.refine(
                  (bytes) => bytes > 0,
                  'expected a size above zero',
                ).prefault('64KB'),
              })
              .prefault({}),
            docs: z
              .strictObject({
                max_docs: z.int().min(1).max(5000).default(200),
              })
              .prefault({}),
          })
          .prefault({}),
        docs: z
          .strictObject({
            access: z.enum(BUNDLE_DOCS_ACCESS_MODES).default('declared_roles'),
            search: z.enum(BUNDLE_DOCS_SEARCH_MODES).default('lexical'),
            max_read_chars: z.int().min(100).max(1_000_000).default(20_000),
            max_results: z.int().min(1).max(200).default(10),
            max_file_bytes: SizeSchema.refine(
              (bytes) => bytes > 0,
              'expected a size above zero',
            ).prefault('1MB'),
            untrusted_text: z.enum(BUNDLE_DOCS_UNTRUSTED_MODES).default('mark_and_truncate'),
          })
          .prefault({}),
        presets: z
          .strictObject({
            apply: z.enum(PRESET_APPLY_MODES).default('ask'),
            approved: z.array(z.string().regex(PRESET_APPROVAL_PATTERN)).max(500).default([]),
            deny: z
              .array(z.string().min(1))
              .max(100)
              .default([...DEFAULT_PRESET_DENY]),
          })
          .prefault({}),
        plugins: z
          .strictObject({
            references: z.enum(BUNDLE_PLUGIN_REFERENCES_MODES).default('pinned'),
            enable: z.enum(BUNDLE_PLUGIN_ENABLE_MODES).default('ask'),
          })
          .prefault({}),
      })
      .prefault({}),
    /**
     * The `bundle-author` workflow (Phase 11c, P15, D13). The keys are [proposta] but for `delivery`.
     * - `delivery`: `folder` (default) writes the draft into `output_dir`; `pr` opens a pull request
     *   in the repository of the bundle (the push needs the approval of the Producer).
     * - `generate_plugin_code`: `on` (default) lets the workflow write the code of a plugin
     *   (a minimal MCP server with `@otheater/sdk`) beside the data; `off` writes only data.
     * - `output_dir`: `auto` (default) is `<data>/bundle-drafts`; or a folder. One folder per draft
     *   inside it, named `<bundle id>-<version>`.
     */
    bundle_author: z
      .strictObject({
        delivery: z.enum(BUNDLE_AUTHOR_DELIVERY_MODES).default('folder'),
        generate_plugin_code: z.enum(BUNDLE_AUTHOR_PLUGIN_CODE_MODES).default('on'),
        output_dir: z.string().min(1).default('auto'),
      })
      .prefault({}),
    /**
     * The processes of the plugins and the calls to them (architecture 5.14; Phase 9, P5). A plugin
     * is an MCP server that runs outside the daemon, one process per plugin and project (N238).
     * Every key here is [proposta]. `install` holds the keys of `ot plugin install` (P4).
     * - `idle_timeout`: how long a process with no call lives; `off` keeps it until the daemon stops.
     * - `max_restarts`: failures in a row (a start that fails, or a process that dies) after which
     *   the process stays stopped until the Producer starts it again; `0` stops it at the first one.
     * - `call_timeout`: the deadline of one call to a tool of a plugin; past it the call ends with a
     *   tool error and the request is cancelled in the server.
     * - `start_timeout`: how long the start of a process (spawn, handshake and `tools/list`) may take.
     * - `restart_backoff`: the wait before a process that failed is started again, doubling from
     *   `initial` up to `max`.
     * - `http`: `loopback` (default) lets a manifest with `server.type: http` connect to its
     *   address, which the manifest already confines to the loopback, with no authentication;
     *   `off` refuses those plugins (only `stdio` runs).
     */
    plugins: z
      .strictObject({
        idle_timeout: OffOrDurationSchema.prefault('10m'),
        max_restarts: z.int().min(0).max(100).default(3),
        call_timeout: DurationSchema.prefault('60s'),
        start_timeout: DurationSchema.prefault('30s'),
        restart_backoff: z
          .strictObject({
            initial: DurationSchema.prefault('1s'),
            max: DurationSchema.prefault('1m'),
          })
          .prefault({}),
        http: z.enum(['loopback', 'off']).default('loopback'),
        /**
         * What the effects of a plugin tool need of the policy of the role (N237, P6; every key and
         * mode is [proposta]). A manifest only lists the roles and the effect of a tool; it never
         * opens what the policy of the role closes, so the Critic, which only reads, gets no tool
         * that writes (see `plugins/permissions.ts`).
         * - `local_write`: `writes` (default) needs `edit` or `write` in the `native_tools` of the
         *   role; `shells` needs `native_shell: shells`; `deny` gives it to no role.
         * - `network`: `network_allow` (default) needs a domain in the `network.allow` of the
         *   role; `any` gives it to every role the manifest lists; `deny` to none.
         * - `external_write`: `writes` (default) needs a role that writes; `deny` to none.
         * - `external_write_approval`: `ask` (default) asks the Producer at every call of a tool
         *   with `external_write`, whatever the manifest says; `manifest` asks only where the
         *   manifest has `requires_producer_approval: true` (that one always asks).
         * - `approval_detail`: what the card of the approval shows of the arguments: `keys`
         *   (default) their names only, `values` the JSON, cut at 300 characters.
         */
        permissions: z
          .strictObject({
            local_write: z.enum(PLUGIN_LOCAL_WRITE_MODES).default('writes'),
            network: z.enum(PLUGIN_NETWORK_MODES).default('network_allow'),
            external_write: z.enum(PLUGIN_EXTERNAL_WRITE_MODES).default('writes'),
            external_write_approval: z.enum(PLUGIN_EXTERNAL_WRITE_APPROVAL_MODES).default('ask'),
            approval_detail: z.enum(PLUGIN_APPROVAL_DETAIL_MODES).default('keys'),
          })
          .prefault({}),
        /**
         * The events a plugin publishes (P8; `plugin.<id>.<name>`, [proposta]). `declared` (default):
         * the daemon writes the events whose name the manifest lists, and refuses the others with a
         * notice and `plugin.event_rejected`; `off`: the plugin publishes nothing (every event it
         * sends is refused the same way, so the Producer sees it). `event_max_bytes` is the biggest
         * payload, in bytes of its JSON text (default 16 KB); a bigger one is refused.
         */
        events: z.enum(PLUGIN_EVENT_MODES).default('declared'),
        event_max_bytes: z.int().min(1).max(1_048_576).default(16_384),
        /**
         * How fast a plugin may send events (N243 item 67, [proposta]). A plugin is code the daemon
         * does not trust, and every event it sends, or is refused, is a line in the log and a row in
         * the event log; a plugin in a loop would fill both. `max` (default 100): the most events
         * **and refusals** of one plugin in one project per `window` (default `10s`, a fixed window
         * that starts at the first event), so a plugin may burst 100 and keep up 10 a second, which a
         * plugin that tells a build or a deploy finished never needs, and a loop passes in the first
         * second. What comes after the limit is dropped, counted in `otheater_plugin_events_dropped_total`
         * (by plugin), and, once the window ends, said with one warning and one
         * `plugin.event_rejected` (`reason: rate_limited`, with the count dropped); not one per event.
         * `off`: no limit (the size of each payload is still `event_max_bytes`).
         */
        event_rate: PluginEventRateSchema.prefault({}),
        /**
         * The folder of the project the process of a plugin works on (N238 (a): one process per
         * plugin and project), handed in `OTHEATER_PROJECT_DIR` and read by
         * `pluginProjectDirectory()` of `@otheater/sdk/plugin`. `scenario` (default): the `folder`
         * of the scenario, when it is an absolute path; `off`: the variable is not set, and the SDK
         * falls back to the `cwd` of the process (the folder of the plugin). [proposta]
         */
        project_dir: z.enum(PLUGIN_PROJECT_DIR_MODES).default('scenario'),
        /**
         * The targets of a plugin that declares `targets` in its manifest (Phase 11c, P7, N349): the
         * secrets are kept per target in the vault (`plugin/<id>/<target>/<NAME>`) and a scenario or a
         * task picks one in `plugins.<id>.target` of its `configOverride`. `default` (default
         * `default`): the target of a scenario that picks none. `on_missing`: `fail` (default) or
         * `ask`, see `PLUGIN_TARGET_ON_MISSING_MODES`. A plugin with no `targets` is not touched by
         * these keys. [proposta] for the modes.
         */
        targets: z
          .strictObject({
            default: z
              .string()
              .regex(
                /^[a-z][a-z0-9_-]{0,63}$/,
                'must be lowercase letters, digits, "_" or "-", and start with a letter',
              )
              .default('default'),
            on_missing: z.enum(PLUGIN_TARGET_ON_MISSING_MODES).default('fail'),
          })
          .prefault({}),
        /**
         * The data of the panel of a plugin (P10, [proposta]). The daemon calls the `source` tools of
         * the blocks and sends what they answer to the interface; a plugin that answers too much
         * must not weigh down the daemon or the screen. `max_rows` (default 200): the most rows (items
         * of the list, entries of a metrics object) of a block; the rest is cut. `max_bytes` (default
         * `1MB`, or `off`): the most bytes of the JSON of one block, tested after `max_rows`. A cut
         * block comes with `truncated` in the answer, a warning in the log and
         * `plugin.panel_truncated`; it never fails.
         */
        panel: z
          .strictObject({
            max_rows: z.int().min(1).max(100_000).default(200),
            max_bytes: PluginPanelMaxBytesSchema.prefault('1MB'),
          })
          .prefault({}),
        install: z
          .strictObject({
            /**
             * Where `ot plugin install` may take a plugin from (N236; [proposta] for the key). `path`:
             * a local folder (kept where it is, only the path and the hash of `plugin.yaml` are
             * stored); `npm`: `npm:<pkg>@<version>`, installed with `--ignore-scripts`; `git`:
             * `git:<url>#<ref>`, cloned without hooks and pinned to the commit. Take a mode out of the
             * list to refuse it; `[]` refuses every install (what is installed keeps working).
             */
            sources: z
              .array(z.enum(PLUGIN_INSTALL_SOURCES))
              .refine((list) => new Set(list).size === list.length, {
                message: 'each source can be listed once',
              })
              .default([...PLUGIN_INSTALL_SOURCES]),
            /** The longest an `npm` or `git` command of an install may run before it is stopped ([proposta]). */
            timeout: DurationSchema.prefault('5m'),
            /**
             * How `npm` is started, with no shell ([proposta]). `auto` (default): `npm` from PATH;
             * on Windows, the `node` of the daemon on the `npm-cli.js` next to it, because Node
             * will not start `npm.cmd` with no shell. Or the path of an `npm-cli.js` (run on the
             * daemon's `node`) or of an npm program.
             */
            npm: z.string().trim().min(1).default('auto'),
          })
          .prefault({}),
      })
      .prefault({}),
    /**
     * The single prompt queue of the Director (architecture 5.4; P7). `order`: `producer_first`
     * (default) delivers the Producer's message ahead of the notices of the daemon, `fifo` delivers
     * by arrival only. `summary_messages` is how many of the last messages the state summary lists
     * (a new Director session, or one waking up, reads it).
     */
    prompt_queue: z
      .strictObject({
        order: z.enum(PROMPT_ORDER_MODES).default('producer_first'),
        summary_messages: z.int().min(0).default(DEFAULT_SUMMARY_MESSAGES),
      })
      .prefault({}),
    /**
     * Limits of the pipeline (architecture 5.4). Resolved: the preset is already applied, and an
     * individual key overrides only its own value.
     */
    limits: z
      .strictObject({
        preset: z.enum(LIMIT_PRESET_NAMES).default('moderate'),
        /** `Np`: plan rejections that go back to PLANNING; one more goes to the Producer. */
        plan_reviews: z.int().min(0).optional(),
        /** `Nc`: Critic rejections before the failure becomes structural. */
        critic_rejections: z.int().min(0).optional(),
        /** Attempts per demand, the first one included. */
        attempts_per_demand: z.int().min(1).optional(),
        script_validations: z.int().min(0).optional(),
        script_vetoes: z.int().min(0).optional(),
        script_returns: z.int().min(0).optional(),
        structural_restarts: z.int().min(0).optional(),
        /** Invalid `submit*` outputs handed back to the Executor before the failure (N79). */
        submit_retries: z.int().min(0).optional(),
        /** When the plan does not set `timeoutMin` for the demand. */
        demand_timeout: DurationSchema.optional(),
        /** Ceiling of what the plan may ask for. */
        demand_timeout_max: DurationSchema.optional(),
        /**
         * [proposta] (N184) How long one turn (one prompt of a session, from its start) may take,
         * never above `demand_timeout`. Absent: the preset (moderate 15m, economical 10m,
         * persistent 25m). What happens when it runs out is `on_turn_timeout`.
         */
        turn_timeout: DurationSchema.optional(),
        /** [proposta] (N184) `cancel` (default), `notice` or `off`; see `TURN_TIMEOUT_MODES`. */
        on_turn_timeout: z.enum(TURN_TIMEOUT_MODES).default('cancel'),
      })
      .prefault({})
      .refine(
        (limits) =>
          limits.turn_timeout === undefined ||
          limits.turn_timeout <=
            (limits.demand_timeout ?? LIMIT_PRESETS[limits.preset].demand_timeout),
        { message: 'turn_timeout must not exceed demand_timeout', path: ['turn_timeout'] },
      )
      .transform(resolveLimits)
      .refine((limits) => limits.demand_timeout <= limits.demand_timeout_max, {
        message: 'demand_timeout must not exceed demand_timeout_max',
        path: ['demand_timeout'],
      }),
    /** Pausing a play (architecture 5.12; N176, owner, 2026-11-20). */
    pause: z
      .strictObject({
        /** `drain` (default) or `interrupt`; see {@link PAUSE_MODES}. */
        mode: z.enum(PAUSE_MODES).default('drain'),
      })
      .prefault({}),
    /**
     * How a play runs (architecture 5.4; P8). [proposta] Until the executor catalog and the role
     * presets exist (`roles.preset`, 5.7), the Executor of each role is a key here:
     * - `executor`: the Executor every role without its own entry uses (`client` is the id of a
     *   client adapter, `profile` the name of a profile of it). Absent: a play cannot start its
     *   stages and says so (the daemon never picks an account for the user);
     * - `roles`: an Executor per role, which wins over `executor`;
     * - `verify`: `run` (default) runs the `verify` steps of a demand in its worktree when the
     *   attempt ends; `skip` takes them as passed (a test rig, or a project whose checks run in CI).
     */
    orchestration: z
      .strictObject({
        executor: PlayExecutorSchema.optional(),
        roles: z.record(z.string().min(1), PlayExecutorSchema).default({}),
        verify: z.enum(VERIFY_MODES).default('run'),
      })
      .prefault({}),
    /**
     * The tool policy of each role: `roles.<role>.policy` (architecture 5.2 and 5.8; Phase 4, P1,
     * N99). Absent: the default policy of the role. A project and a scenario override it through
     * their `configOverride`. See `role-policy-config.ts`.
     */
    roles: RolesConfigSchema.prefault({}),
    /**
     * The flows of the configuration (architecture 5.4 and 5.18; Phase 9, P12; N133, N241):
     * `flows.<id>` is the official `play` with the optional steps (`plan_review`, `critique`) on or
     * off and the limits of each step; `scenario.flow` picks the one a new play runs (default: the
     * official `play`; a scenario overrides it in its `configOverride`). [proposta] The names of
     * the keys. See `flows-config.ts`.
     */
    flows: FlowsConfigSchema.prefault({}),
    scenario: ScenarioConfigSchema.prefault({}),
    /**
     * The Executors and how they join the roles (architecture 5.7; Phase 5, P13): `executors.<id>`
     * (`<model>-<effort>@<client>/<profile>`), `cross_client` (`api_only` default | `off` | `any`)
     * and `on_register` (`ask` default | `preset_only` | `none`). The lists of the roles are under
     * `roles`. See `role-executors-config.ts`; the pipeline reads them from P16.
     */
    executors: ExecutorsConfigSchema.prefault({}),
    /**
     * How the daemon picks among the Executors of a role (architecture 5.7; Phase 5, P15):
     * `strategy` (`ordered` default | `most_headroom` | `round_robin`, N130), `cross_check`
     * (`prefer_other_provider` default | `require_other_provider` | `other_model` | `off`) and,
     * [proposta], `unknown_quota` (`allow` | `skip`), `near_limit` (`keep_order` | `last` | `skip`),
     * `retry_diversity` (`rotate` | `forward_only` | `off`) and `context_reserve`. See
     * `role-executors-config.ts`; the pipeline reads them from P16.
     */
    selection: SelectionConfigSchema.prefault({}),
    /**
     * The tier of a model, optional, on one scale for every provider: `models.<model>.tier`
     * (`small` | `medium` | `large` | `frontier`; N150). Feeds the "stronger model" step of
     * `selection.same_provider_fallback`. See `role-executors-config.ts`.
     */
    models: ModelsConfigSchema.prefault({}),
    /**
     * The chat of the Producer with the Director (architecture 5.3 and 5.4; N78, P8). `history` is
     * how many replies of the Director the channel keeps in memory per scenario. (The loopback
     * channel and its `channel` key are gone since P8 of docs/17: `ot chat` uses the API.)
     * `presence` and `presence_window` say when a play counts as watched (`delivery.base_drift: ask`).
     * `silent_turn` (N183) is what the chat gets when a turn of the Director ends without text.
     */
    chat: z
      .strictObject({
        history: z.int().min(1).default(200),
        /**
         * The rule of a question nobody answers (architecture 5.3, N30; Phase 9b, P7, N362): see
         * `unattended/config.ts`. A directive can change it per scenario (`chat.unanswered`).
         */
        unanswered: ChatUnansweredConfigSchema,
        /** [proposta] Who counts as watching a play: see {@link CHAT_PRESENCE_MODES}. */
        presence: z.enum(CHAT_PRESENCE_MODES).default('connected'),
        /** [proposta] How long after its last poll an `ot chat` still counts as present (`presence: connected`). */
        presence_window: DurationSchema.prefault('30s'),
        /** [proposta] A turn of the Director with no text: see {@link SILENT_TURN_MODES}. */
        silent_turn: z.enum(SILENT_TURN_MODES).default('notice'),
        /** [proposta: on] The `/` commands go to the registry of the daemon: see {@link SLASH_COMMAND_MODES}. */
        slash_commands: z.enum(SLASH_COMMAND_MODES).default('on'),
        /** [proposta: on] The commands of the client of the Director: see {@link CLIENT_COMMAND_MODES}. */
        client_commands: z.enum(CLIENT_COMMAND_MODES).default('on'),
        /**
         * [proposta] The commands `client_commands: allowlist` lets through, with the prefix
         * (`claude:compact`) or without the slash. (A key `client_commands.allow` is not possible:
         * `client_commands` is a value, and a YAML key cannot be a value and a map.)
         */
        client_commands_allow: z.array(z.string().min(1)).default([]),
        /** [proposta: always] A command that asks for a confirmation (`/cancel`): see {@link SLASH_CONFIRM_MODES}. */
        slash_confirm: z.enum(SLASH_CONFIRM_MODES).default('always'),
        /** [proposta: 20] How many events `/logs` shows when it is given no number. */
        slash_logs_lines: z.int().min(1).max(500).default(20),
        /** [proposta: full] What the `/` commands may do: see {@link SLASH_ACCESS_MODES}. */
        slash_access: z.enum(SLASH_ACCESS_MODES).default('full'),
        /**
         * [proposta] The templates for the Director: name (without the slash) to the text that
         * goes before what the Producer types. A name that is a command of the daemon is ignored.
         */
        slash_templates: z
          .record(z.string().regex(/^[a-z][a-z0-9_-]*$/), z.string().min(1))
          .default({ ...DEFAULT_SLASH_TEMPLATES }),
        /**
         * [proposta] The `!` command of the Producer (N43, N187): `on` | `off` or a section with
         * `mode`, `timeout` (a duration or `off`; default 5m) and `context` (`auto` | `ask` | `never`).
         * See `shell-config.ts`.
         */
        shell_command: ShellCommandConfigSchema,
      })
      .prefault({}),
    /** [proposta] Where the `!` command of the Producer runs (architecture 5.13): see `shell-config.ts`. */
    app: z
      .strictObject({
        terminal: z.enum(APP_TERMINAL_MODES).default('sandbox'),
        /**
         * The links `otheater://scenario/<id>` (plan of Phase 13, P6 and P7; [proposta]). `on`
         * (default): the desktop app opens the link the system gives it, and "copy link" in the app
         * copies one; the installer (P7) registers the scheme. `off`: the app refuses every link
         * (the event `desktop.deep_link.rejected` says `disabled`) and "copy link" copies the web
         * address. The daemon only keeps the key and serves it in `GET /v1/config`; the app and the
         * web read it.
         */
        deep_link: z.enum(['on', 'off']).default('on'),
        /**
         * The quick chat of the desktop app (plan of Phase 13, P6c; N459; [proposta] the names and
         * the defaults). Both keys need a restart of the app (they are not hot). The daemon only
         * keeps them and serves them in `GET /v1/config`; the app and the web read them.
         * - `shortcut` [proposta: `Ctrl+Alt+K`]: the global shortcut that shows or hides the window.
         *   A combination of the grammar of the keymap (`Ctrl+Alt+K`, `Cmd+Shift+Space`) or `off`;
         *   with `off` the tray item still opens the window. Any other text is refused.
         * - `target` [proposta: `new_chat`]: where the message goes. `new_chat`: a new generic chat;
         *   `last_scenario`: the scenario the person used last; `ask`: the window asks every time.
         */
        quick_chat: z
          .strictObject({
            shortcut: z
              .string()
              .trim()
              .refine((value) => value.toLowerCase() === 'off' || isKeyCombo(value), {
                message: 'must be `off` or a key combination such as `Ctrl+Alt+K`',
              })
              .transform((value) => (value.toLowerCase() === 'off' ? 'off' : value))
              .default('Ctrl+Alt+K'),
            target: z.enum(DESKTOP_QUICK_CHAT_MODES).default('new_chat'),
          })
          .prefault({}),
        /**
         * The Arquivos panel: the files of the worktree of a demand (architecture section 10, N376;
         * plan of Phase 12, P12b).
         * - `edit`: when the Producer may save a file. `idle_only` (default, the architecture's):
         *   only while no Actor works on the demand; `always`: at any time, and the save says when
         *   the file changed on disk; `off`: read-only. See `FILES_EDIT_MODES`.
         * - `max_size` [proposta: 8MB]: the largest file the read sends whole. A text file over it
         *   comes cut at it and read-only; a binary file over it is refused (413).
         * - `hidden` [proposta: `.git`]: names (a file or a folder, at any depth) the routes do not
         *   list, read or save: for the Producer they are not there.
         * - `external`, `limits`, `pdf_passwords`, `markdown`, `wrap`, `zoom` [proposta; the
         *   defaults of N407, P12c]: how the viewers of the panel behave (see
         *   `FILES_EXTERNAL_MODES` and the next ones in the protocol). The daemon only keeps them
         *   and serves them in `GET /v1/config`; the web reads them.
         */
        files: z
          .strictObject({
            edit: z.enum(FILES_EDIT_MODES).default('idle_only'),
            max_size: SizeSchema.prefault('8MB'),
            hidden: z.array(z.string().min(1).max(255)).default(['.git']),
            external: z.enum(FILES_EXTERNAL_MODES).default('frame'),
            limits: z.enum(FILES_LIMIT_MODES).default('standard'),
            pdf_passwords: z.enum(FILES_PDF_PASSWORD_MODES).default('session'),
            markdown: z.enum(FILES_MARKDOWN_MODES).default('formatted'),
            wrap: z.enum(FILES_WRAP_MODES).default('off'),
            zoom: z.enum(FILES_ZOOM_MODES).default('auto'),
          })
          .prefault({}),
        /**
         * The keymap of the web and of the desktop (architecture 5.13, N39; P10 of docs/32): the
         * preset (`claude`, the default [proposta]; `agents`; `classic`) and the shortcuts the owner
         * changes. As `ui.keymap`, the registry of `@otheater/client` checks the ids and refuses a
         * repeated shortcut, so the daemon does not start with a keymap the web cannot use. An
         * override of an action of the web or of the desktop (`window.zoomIn`, `app.quit`; Phase 13,
         * P3b) is accepted, and one that repeats a shortcut on either surface the action is on is
         * refused (the message names `desktop` when the repeat is only there). An override a browser
         * keeps for itself is not refused: the web warns about it.
         */
        keymap: AppKeymapConfigSchema.superRefine((keymap, ctx) => {
          for (const error of appKeymapErrors(keymap))
            ctx.addIssue({
              code: 'custom',
              path: ['overrides', error.actionId],
              message: error.message,
            });
        }).prefault({}),
        /**
         * The dictation of the composer (architecture 5.13; plan of Phase 12, P14). The audio never
         * goes to a daemon log, and OTheater does not ship the binary or the model.
         * - `engine` (owner, 2026-12-04): `auto` (default) is local first: whisper.cpp when
         *   `local.binary` and `local.model` are set and present, else the browser (Web Speech API),
         *   with a warning that the audio leaves the machine; `local` and `browser` use only that
         *   one; `off` has no dictation.
         * - `fallback` [proposta]: what `auto` does with no local engine. `warn` (default) goes to
         *   the browser; `deny` never leaves the machine (the button shows the error).
         * - `language` [proposta]: a BCP 47 tag (`pt-BR`, `en`), or `auto` (default) for the
         *   language of the interface.
         * - `max_duration` [proposta: 2m]: the longest dictation; the web stops it there.
         * - `local.binary` / `local.model`: the paths of `whisper-cli` and of the ggml model.
         *   `local.threads` [proposta: 4], `local.timeout` [proposta: 60s] for one transcription,
         *   `local.partial_interval` [proposta: 2s, or `off`]: how often the web asks for a partial
         *   text while it records.
         */
        dictation: z
          .strictObject({
            engine: z.enum(DICTATION_ENGINE_MODES).default('auto'),
            fallback: z.enum(DICTATION_FALLBACK_MODES).default('warn'),
            language: z.string().min(1).max(32).default('auto'),
            max_duration: DurationSchema.prefault('2m'),
            local: z
              .strictObject({
                binary: z.string().min(1).max(4096).optional(),
                model: z.string().min(1).max(4096).optional(),
                threads: z.int().min(1).max(64).default(4),
                timeout: DurationSchema.prefault('60s'),
                partial_interval: OffOrDurationSchema.prefault('2s'),
              })
              .prefault({}),
          })
          .prefault({}),
        /**
         * The desktop app (plan of Phase 13, P5; docs/33), [proposta] all of it. The daemon only
         * keeps the keys and serves them in `GET /v1/config`; the app (`packages/desktop`) reads
         * them. The modes are listed there too (`core/settings.ts`), and the app falls back to the
         * default on a value it does not know.
         * - `close` (default `tray`): what closing the window does. `tray` hides it and keeps the
         *   app in the tray; `quit` ends the app.
         * - `start` (default `manual`): `login` starts the app at the logon of the system (the
         *   installer, P7, does the registration; this key only says it).
         * - `instance` (default `single`): `single` brings the running app to the front when a second
         *   one starts; `multi` allows several.
         * - `no_service` (default `assistant`): what the app does when the daemon does not answer.
         *   `assistant` offers to run the setup assistant (`ot init`); `message` only explains it
         *   and shows the command.
         * - `zoom` (default `remember`): `remember` keeps the zoom of the window between runs;
         *   `reset` opens at 100%.
         * - `gpu` (default `auto`): `off` turns the hardware acceleration off (a machine whose
         *   graphics driver breaks the window).
         * - `update_restart` (default `idle`): when the app restarts to apply an update (P8): `idle`
         *   waits for the app to be idle, `ask` asks first, `next_start` waits for the next start.
         *   Read at the moment of each update (hot, like `security.unenforced`): a change applies to
         *   the next update with no restart of the daemon.
         * - `update_quit_timeout` [proposta: 60s; 5s to 30m]: how long the update waits for the app to
         *   leave after it asked (`idle`), counted from the request.
         * - `update_ask_timeout` [proposta: 5m; 10s to 1h]: the same wait when the person is asked
         *   (`ask`); no answer in that time is "no", and the swap waits for the app to be closed.
         * - `update_poll` [proposta: 500ms; 100ms to 10s]: how often the update looks at whether the
         *   app is gone (its presence file).
         * - `about.splash` [proposta] (P12 of Phase 13; default `first_run`): whether the app opens the
         *   screen "Sobre o OTheater" by itself while it opens. `first_run` does it on the first opening
         *   on this machine (the app keeps that in its own state file), `off` never, `always` at every
         *   opening. The item "Sobre o OTheater" of the menu and of the tray works in the three.
         * - `about.splash_min` (N463, owner's decision; default `2500ms`, that is 2.5s; `0` to `10s`): the
         *   least time the splash stays on screen, even when the main window loads sooner, so the curtain
         *   is seen. `0` closes it as soon as the main window loads. Read when the app starts (a
         *   restart of the app applies a change, like `about.splash`). The parser takes whole numbers
         *   only (`2500ms`, `3s`), so the default is written in milliseconds.
         */
        desktop: z
          .strictObject({
            close: z.enum(['tray', 'quit']).default('tray'),
            start: z.enum(['manual', 'login']).default('manual'),
            instance: z.enum(['single', 'multi']).default('single'),
            no_service: z.enum(['assistant', 'message']).default('assistant'),
            zoom: z.enum(['remember', 'reset']).default('remember'),
            gpu: z.enum(['auto', 'off']).default('auto'),
            update_restart: z.enum(['idle', 'ask', 'next_start']).default('idle'),
            update_quit_timeout: DurationSchema.refine(
              (value) => value >= 5_000 && value <= 1_800_000,
              {
                message: 'app.desktop.update_quit_timeout must be between 5s and 30m',
              },
            ).prefault('60s'),
            update_ask_timeout: DurationSchema.refine(
              (value) => value >= 10_000 && value <= 3_600_000,
              { message: 'app.desktop.update_ask_timeout must be between 10s and 1h' },
            ).prefault('5m'),
            update_poll: DurationSchema.refine((value) => value >= 100 && value <= 10_000, {
              message: 'app.desktop.update_poll must be between 100ms and 10s',
            }).prefault('500ms'),
            about: z
              .strictObject({
                splash: z.enum(DESKTOP_ABOUT_SPLASH_MODES).default('first_run'),
                splash_min: z
                  .union([
                    z.literal(0),
                    // Like DurationSchema, but a written zero (`0s`, `0ms`) is allowed too.
                    z.string().transform((text, ctx) => {
                      const ms = parseDuration(text);
                      if (ms === undefined) {
                        ctx.addIssue({
                          code: 'custom',
                          message: 'expected a duration such as 2500ms, 3s or 0',
                        });
                        return z.NEVER;
                      }
                      return ms;
                    }),
                  ])
                  .refine((value) => value <= 10_000, {
                    message: 'app.desktop.about.splash_min must be between 0 and 10s',
                  })
                  .prefault('2500ms'),
              })
              .prefault({}),
          })
          .prefault({}),
      })
      .prefault({}),
    /**
     * What the Actors may do toward the Producer's interface (architecture section 10, N376; plan
     * of Phase 12, P12b). `show_file`: what the `show_file` tool does. `auto` (default, the
     * architecture's): shows the file with no question; `ask` [proposta]: asks the Producer first;
     * `off` [proposta]: the tool is refused. See `SHOW_FILE_MODES`.
     * `terminal_tools` (P13a): what the tools `terminal_list`, `terminal_read` and `terminal_run`
     * do. `ask` (default, the architecture's): the Actor lists and reads the terminals of its
     * scenario, and each command it runs asks the Producer first; `read` [proposta]: it lists and
     * reads, and cannot run; `auto` [proposta]: it runs with no question (under `app.terminal:
     * host` every command still asks); `off` [proposta]: none of the three tools is listed. See
     * `TERMINAL_TOOL_MODES`.
     */
    actors: z
      .strictObject({
        show_file: z.enum(SHOW_FILE_MODES).default('auto'),
        terminal_tools: z.enum(TERMINAL_TOOL_MODES).default('ask'),
      })
      .prefault({}),
    /** [proposta] The snippet and the log of a `!` command (architecture 5.19): see `shell-config.ts`. */
    terminal: TerminalConfigSchema,
    /** [proposta] The direct session with an Actor (architecture 5.20): see `direct/direct-config.ts`. */
    direct_session: DirectSessionConfigSchema,
    /** [proposta] The asynchronous approval of permissions (Phase 12, P15, N390): see `permissions/permissions-config.ts`. */
    permissions: PermissionsConfigSchema,
    /** [proposta] The ATIF export of the trajectories (architecture 5.11, N219): see `atif/atif-config.ts`. */
    atif: AtifConfigSchema,
    /** [proposta] The analysis of the system (architecture 5.11, N55 and N217): see `analysis/analysis-config.ts`. */
    analysis: AnalysisConfigSchema,
    /** What the start-up does after a crash or a restart (architecture 5.21). */
    recovery: z
      .strictObject({
        notice: z.enum(RECOVERY_NOTICE_MODES).default('always'),
        orphans: z.enum(RECOVERY_ORPHAN_MODES).default('kill'),
      })
      .prefault({}),
    /**
     * The `Notifier` port (Phase 9b, P3; architecture 5.15 and 5.18), [proposta] all of it.
     * `channels`: where a notification goes (`chat`, `os`, `plugin`; all by default; a channel
     * listed twice counts once). `os`: see {@link NOTIFICATION_OS_MODES}. `timeout`: how long a
     * channel has to deliver before it is given up as `timeout` (`10s`).
     */
    notification: z
      .strictObject({
        channels: z
          .array(z.enum(NOTIFICATION_CHANNELS))
          .default([...NOTIFICATION_CHANNELS])
          .transform((list) => [...new Set(list)]),
        os: z.enum(NOTIFICATION_OS_MODES).default('when_graphical'),
        timeout: DurationSchema.prefault('10s'),
      })
      .prefault({}),
    /**
     * The tasks on the workflow engine (Phase 9b, P8; architecture 5.20, D1/N356), [proposta] all
     * of it. `definition_versions`: how many saved versions of a definition stay (see
     * {@link TASK_DEFINITION_VERSION_MODES}; `keep` counts when the mode is `last_n`). `runs`: how
     * many runs stay whole (`keep_full`, 30) and what the older ones become (`older`, see
     * {@link TASK_RUN_OLDER_MODES}); `settle_poll` is how often the daemon looks at an open run to
     * write its record when it ends. `rehearsal`: see {@link TASK_REHEARSAL_MODES}.
     */
    tasks: z
      .strictObject({
        definition_versions: z
          .strictObject({
            mode: z.enum(TASK_DEFINITION_VERSION_MODES).default('all'),
            keep: z.int().min(1).default(10),
          })
          .prefault({}),
        runs: z
          .strictObject({
            keep_full: z.int().min(0).default(30),
            older: z.enum(TASK_RUN_OLDER_MODES).default('artifact_and_record'),
            settle_poll: DurationSchema.prefault('2s'),
          })
          .prefault({}),
        rehearsal: z.enum(TASK_REHEARSAL_MODES).default('advisory'),
        /**
         * [proposta] (Phase 9b, P14) A `code` step that fails ends the run `failed` (the engine has
         * no pause) and, by `mode` (see {@link TASK_STEP_FAILED_MODES}), wakes the Director.
         * `wake_after`: how many runs in a row must fail at the same node before it is woken (1:
         * the first failure). `max_retries`: how many times the Director may answer `retry` for
         * one streak of failures; past it, only `fix_definition` and `stop` are taken.
         */
        step_failed: z
          .strictObject({
            mode: z.enum(TASK_STEP_FAILED_MODES).default('director'),
            wake_after: z.int().min(1).default(1),
            max_retries: z.int().min(0).default(2),
          })
          .prefault({}),
      })
      .prefault({}),
    /** Retries and checkpoints (architecture 5.16). Resolved: the preset is already applied. */
    resume: z
      .strictObject({
        preset: z.enum(RESUME_PRESET_NAMES).default('balanced'),
        max_resumes: z.int().min(0).optional(),
        /**
         * [proposta] Resumes of a session that fell with another session's cancel
         * (`pool.shared_cancel`) that do not count in `max_resumes`, per attempt. Past this many, the
         * resume counts like any other drop. `0`: none is free. Decided by the owner, 2026-11-16.
         */
        max_free_resumes: z.int().min(0).optional(),
        quota_wait_max: DurationSchema.optional(),
        checkpoint_every: DurationSchema.optional(),
        /** [proposta] Completed edit tool calls that make one batch (a checkpoint follows each batch). */
        checkpoint_edit_batch: z.int().min(1).default(3),
        stuck: z
          .strictObject({
            no_event_for: DurationSchema.optional(),
            same_error_times: z.int().min(1).optional(),
          })
          .prefault({}),
        transient_backoff: z.array(DurationSchema).prefault(['30s', '2m', '10m']),
        /**
         * [proposta] (P17) What follows the last step of `transient_backoff`: `last` keeps waiting
         * the last step until `max_resumes` (the behaviour before P17); `handoff` passes the baton
         * (the literal reading of architecture 5.16).
         */
        transient_exhausted: z.enum(['last', 'handoff']).default('last'),
        /**
         * [proposta] (P17) When a drop of the client process counts as an attempt of the demand:
         * `repeat` (5.16: not the first time, yes if it repeats), `never` or `always`.
         */
        client_crash_counts: z.enum(['repeat', 'never', 'always']).default('repeat'),
        /**
         * [proposta] (P19) How long after the reset the attempt keeps waiting for `quota.restored`
         * before it looks at the profile itself (a hook that was missed): then it resumes if the profile
         * is back and goes by `quota_wait_missed` if not.
         */
        quota_wait_grace: DurationSchema.prefault('1m'),
        /** [proposta] (P19) See {@link QUOTA_WAIT_DEADLINE_MODES}. */
        quota_wait_deadline: z.enum(QUOTA_WAIT_DEADLINE_MODES).default('pause'),
        /** [proposta] (P19) See {@link QUOTA_WAIT_COUNTS_MODES}. */
        quota_wait_counts: z.enum(QUOTA_WAIT_COUNTS_MODES).default('resume'),
        /** [proposta] (P19) See {@link QUOTA_WAIT_MISSED_MODES}. */
        quota_wait_missed: z.enum(QUOTA_WAIT_MISSED_MODES).default('handoff'),
        /** [proposta] (P21b, N152) See {@link ON_PROFILE_REMOVED_MODES}. */
        on_profile_removed: z.enum(ON_PROFILE_REMOVED_MODES).default('handoff'),
        /** N307 (decided): see {@link ON_RESTART_MODES}. */
        on_restart: z.enum(ON_RESTART_MODES).default('native'),
        /** N307 (decided): see {@link WHEN_UNSTARTED_MODES}. */
        when_unstarted: z.enum(WHEN_UNSTARTED_MODES).default('prompt'),
        /** [proposta] What the Executor is told when a conversation is reloaded. */
        continue_prompt: z
          .string()
          .min(1)
          .default('Continue the task from where you stopped. Do not start over.'),
        /** The continuation package of a handoff (architecture 5.16, Phase 5, P18). */
        package: z
          .strictObject({
            /** N126 (decided): see {@link PACKAGE_SUMMARIZE_MODES}. */
            summarize: z.enum(PACKAGE_SUMMARIZE_MODES).default('deterministic'),
            /**
             * [proposta] Largest size of the package text, in characters (about four per token).
             * Past it the package gives up detail in a fixed order (the diff text, then the long
             * lists); the demand, the orders and the instruction stay.
             */
            max_chars: z.int().min(2000).default(48_000),
            /** [proposta] How much of the diff goes in: see {@link PACKAGE_DIFF_MODES}. */
            diff: z.enum(PACKAGE_DIFF_MODES).default('stat'),
            /** [proposta] Largest size of the diff text, with `diff: full`. */
            diff_max_chars: z.int().min(0).default(12_000),
            /** [proposta] Roles of short output; see {@link PACKAGE_SHORT_OUTPUT_MODES}. */
            short_output_roles: z
              .array(roleIdSchema())
              .default(['reviewer', 'scriptwriter', 'critic']),
            /** [proposta] What the handoff does in those roles. */
            short_output: z.enum(PACKAGE_SHORT_OUTPUT_MODES).default('redo'),
          })
          .prefault({}),
      })
      .prefault({})
      .transform((resume) => {
        const preset = RESUME_PRESETS[resume.preset];
        return {
          preset: resume.preset,
          max_resumes: resume.max_resumes ?? preset.max_resumes,
          max_free_resumes: resume.max_free_resumes ?? preset.max_free_resumes,
          quota_wait_max: resume.quota_wait_max ?? preset.quota_wait_max,
          checkpoint_every: resume.checkpoint_every ?? preset.checkpoint_every,
          checkpoint_edit_batch: resume.checkpoint_edit_batch,
          stuck: {
            no_event_for: resume.stuck.no_event_for ?? preset.no_event_for,
            same_error_times: resume.stuck.same_error_times ?? preset.same_error_times,
          },
          transient_backoff: resume.transient_backoff,
          transient_exhausted: resume.transient_exhausted,
          client_crash_counts: resume.client_crash_counts,
          quota_wait_grace: resume.quota_wait_grace,
          quota_wait_deadline: resume.quota_wait_deadline,
          quota_wait_counts: resume.quota_wait_counts,
          quota_wait_missed: resume.quota_wait_missed,
          on_profile_removed: resume.on_profile_removed,
          on_restart: resume.on_restart,
          when_unstarted: resume.when_unstarted,
          continue_prompt: resume.continue_prompt,
          package: resume.package,
        };
      }),
    /**
     * The clients that run attempts (architecture 5.2). Each one is built from its section by the
     * product's `ClientFactory`, in `compose.ts`.
     */
    clients: z
      .strictObject({
        adapters: ClientAdaptersSchema.prefault({}),
        /** How the clients are found (P18, N321); see `CLIENT_PATH_MODES` and `CLIENT_REDETECT_MODES`. */
        detection: z
          .strictObject({
            path: z.enum(CLIENT_PATH_MODES).default('merge'),
            redetect: z.enum(CLIENT_REDETECT_MODES).default('auto'),
          })
          .prefault({}),
        'claude-code': ClaudeCodeClientSchema.prefault({}),
        codex: CodexClientSchema.prefault({}),
        opencode: OpenCodeClientSchema.prefault({}),
      })
      .prefault({}),
    /**
     * `security` (architecture 5.2): how many layers must guarantee each field of a policy, and what
     * happens when they do not. `writeScope` and `network` are guaranteed only by layer 3 (the
     * Sandbox, `sandbox.mode`): where it does not run (`sandbox.mode: off`, Windows, a kernel that
     * forbids it) the defaults refuse sessions with those fields; `unenforced: warn` lets them run.
     */
    security: z
      .strictObject({
        min_layers: z
          .strictObject({
            default: z.int().min(0).default(1),
            nativeTools: z.int().min(0).optional(),
            nativeShell: z.int().min(0).optional(),
            mcpServers: z.int().min(0).optional(),
            mcpTools: z.int().min(0).optional(),
            onAsk: z.int().min(0).optional(),
            bypass: z.int().min(0).optional(),
            writeScope: z.int().min(0).optional(),
            network: z.int().min(0).optional(),
          })
          .prefault({}),
        unenforced: z.enum(UNENFORCED_MODES).default('refuse'),
        /**
         * [proposta] `allow` (default): the session opened only to read a client's model catalog
         * (no prompt, never runs a turn) is exempt from `unenforced`; `refuse`: it goes through the
         * same check as a work session. Decided by the owner, 2026-11-16.
         */
        catalog_probe: z.enum(CATALOG_PROBE_MODES).default('allow'),
        /**
         * [proposta] How the daemon logs the `catalog_probe_exempt` warning the adapters emit at
         * every catalog read: `once` (default) per client and adapter version in each run, `every`
         * or `off`. Other warnings are always logged. Decided by the owner, 2026-11-16 (N69).
         */
        catalog_probe_log: z.enum(CATALOG_PROBE_LOG_MODES).default('once'),
        conformance: z.enum(CONFORMANCE_MODES).default('on_version_change'),
        /**
         * The paths an Executor cannot READ (architecture 5.19): the defaults (`~/.ssh`, the profiles
         * of the clients, `<data>`, `.env`...) plus `add`, minus `remove`. One list for the Sandbox and
         * for `browser_open`; `browser.secret_paths` is an alias of it [proposta]. An entry is `~/...`,
         * `<data>/...`, an absolute path or a bare name (`.env`) that matches in any folder.
         */
        secret_paths: z
          .strictObject({
            add: z.array(z.string().min(1)).default([]),
            remove: z.array(z.string().min(1)).default([]),
          })
          .prefault({}),
        /**
         * Where an attachment taken BY PATH (`/attach`, `addAttachment` with `path`) may come from
         * (N287, owner, 2026-11-23). `list` (default): only from the roots; `any`: any readable file.
         * In `list` mode the roots are `defaults` (the project, the worktrees of its plays, the Documents
         * folder and the Downloads folder of the user, resolved for the platform) plus `add`. The path is
         * resolved with `realpath` before the check, so a symlink out of a root does not pass. An attachment
         * sent as content (`data`) has no path and is not subject to this.
         */
        attachment_roots: z
          .strictObject({
            mode: z.enum(ATTACHMENT_ROOT_MODES).default('list'),
            defaults: z
              .array(z.enum(ATTACHMENT_ROOT_DEFAULTS))
              .default([...ATTACHMENT_ROOT_DEFAULTS]),
            /** Absolute folders (or `~/...`) the user adds to the roots. */
            add: z
              .array(
                z
                  .string()
                  .regex(
                    ABSOLUTE_OR_HOME_PATH,
                    'must be an absolute path (/..., C:\\..., \\\\server\\share) or start with ~',
                  ),
              )
              .default([]),
          })
          .prefault({}),
      })
      .prefault({}),
    /**
     * `notices` (Phase 10b, P2d) [proposta]: the notices a client gives the daemon that are also a
     * `daemon.notice`. `client_login_expiring` is the warning of Claude Code that its login will
     * expire: `event` (default) writes the event, with the date and nothing of the account; `off`
     * writes none and the log line stays.
     */
    notices: z
      .strictObject({
        client_login_expiring: z.enum(NOTICE_MODES).default('event'),
      })
      .prefault({}),
    /**
     * `web` (Phase 12, P4, D4/N388): the daemon serves the web interface and signs it in with a
     * one-use code and a cookie. `serve` is the decision of the owner (`daemon` | `off`); the rest is
     * [proposta]: `open` is what `ot web` does with the address (`auto` | `print` | `off`);
     * `dist_dir` is the folder of the build of the interface (absolute or `~/...`; unset: the
     * `dist` of `packages/web` found from the checkout, or the `web` folder beside the binary);
     * `session.ttl` is the life of the cookie (default `12h`), `session.code_ttl` the life of the
     * one-use code (default `60s`) and `session.max` how many sessions are open at once (default 8;
     * the oldest ends when a new one would pass it). `web` is in `bundles.presets.deny`.
     * `terminal.input` (N414, owner, 2026-12-02) is how the keys of the Terminal tab reach the
     * session (`auto` | `line` | `raw`, see `WEB_TERMINAL_INPUT_MODES`); the daemon only keeps it
     * and serves it in `GET /v1/config`, and the web reads it.
     * `workflows.editor` (P15b, N393): `sync` (default) | `graph` | `yaml`, how the graph and the YAML of
     * the Workflows tab edit the same workflow (see `WEB_WORKFLOWS_EDITOR_MODES`).
     * `workflows.graph_fit` (P21e, N441): `mockup` (default) | `fit`, how the graph sits in its box
     * (natural size from the corner, or shrunk to fit; see `WEB_WORKFLOWS_GRAPH_FIT_MODES`);
     * `workflows.graph_max_height` (P21e): the tallest the box of the graph grows, in pixels (default 430,
     * from 120 to 2000).
     * `setup.git_init` (P9b, [proposta]): `ask` (default) | `always` | `never`, what the new-project dialog
     * does with a folder that has no git (see `WEB_SETUP_GIT_INIT_MODES`); `setup.first_run` (`auto` | `manual`),
     * whether the web opens the setup assistant by itself on a first run; `setup.project` (N442, [proposta]):
     * `optional` (default) | `required`, whether the step "Projeto" of the assistant has the button Pular (skip the project). `side_chat.dock` (`auto` |
     * `tab` | `off`) and `side_chat.context` (`active_tab` | `none`) are the keys of the side chat.
     * `about.curtain` (P12 of Phase 13, [proposta]): `auto` (default) | `once` | `off`, the curtain of the
     * screen "Sobre o OTheater" (see `WEB_ABOUT_CURTAIN_MODES`); this is the `web` section because the
     * screen is a web page, which the desktop app also loads in its own small window.
     */
    web: z
      .strictObject({
        serve: z.enum(WEB_SERVE_MODES).default('daemon'),
        open: z.enum(WEB_OPEN_MODES).default('auto'),
        dist_dir: z
          .string()
          .regex(
            ABSOLUTE_OR_HOME_PATH,
            'must be an absolute path (/..., C:\\..., \\\\server\\share) or start with ~',
          )
          .optional(),
        session: z
          .strictObject({
            ttl: DurationSchema.prefault('12h'),
            code_ttl: DurationSchema.prefault('60s'),
            max: z.number().int().min(1).max(256).default(8),
          })
          .prefault({}),
        terminal: z
          .strictObject({
            input: z.enum(WEB_TERMINAL_INPUT_MODES).default('auto'),
          })
          .prefault({}),
        workflows: WebWorkflowsConfigSchema.prefault({}),
        dictation: WebDictationConfigSchema.prefault({}),
        setup: WebSetupConfigSchema.prefault({}),
        roles: WebRolesConfigSchema.prefault({}),
        side_chat: WebSideChatConfigSchema.prefault({}),
        about: WebAboutConfigSchema.prefault({}),
      })
      .prefault({}),
    /**
     * The shell tools of the Actors (`run_command` and the like, `http_get`), global only: a scenario or
     * a project cannot widen these, so they are not under `tools` (which scenarios override).
     */
    shell: z
      .strictObject({
        /**
         * N290 (owner, 2026-11-23): `deny` (default) refuses the flags of `node` that run code the argv does
         * not show (`-e`, `--eval`, `-p`, `--print`, `-r`, `--require`, `--import`, `--input-type`, in the
         * `--flag=value` and glued forms too); `allow` lets them run. Either way `node` and the project
         * scripts still depend on the sandbox (docs/09).
         */
        node_inline: z.enum(SHELL_NODE_INLINE_MODES).default('deny'),
        http_get: z
          .strictObject({
            /**
             * [proposta] `on` (default): `http_get` resolves the host and refuses it when an address is
             * loopback, private, link-local or the cloud metadata address (169.254.169.254), and does the
             * same at every redirect. `off`: only the allowlist of hosts counts.
             */
            block_private: z.enum(SHELL_HTTP_PRIVATE_MODES).default('on'),
          })
          .prefault({}),
      })
      .prefault({}),
    /**
     * Layer 3 of the permissions (architecture 5.8). [proposta] `mode`: `runtime` (default) where an
     * adapter exists (Linux, macOS), `off` otherwise or by choice. `extra_write_paths`: absolute
     * folders a confined client or command may write besides the worktree, its own profile folder and
     * the temporary folder (for example the git folder of the repository). `extra_domains`: domains a
     * confined client may reach besides the `network.allow` of the role and the ones of its provider.
     */
    sandbox: z
      .strictObject({
        mode: z.enum(SANDBOX_MODES).default('runtime'),
        extra_write_paths: z
          .array(z.string().min(1).startsWith('/', 'expected an absolute path'))
          .default([]),
        extra_domains: z.array(z.string().min(1)).default([]),
        /** [proposta, N115, N161] `auto` (default): `unix` on macOS, `proxy` elsewhere; `off`: no bridge. */
        mcp_bridge: z.enum(SANDBOX_MCP_BRIDGE_MODES).default('auto'),
      })
      .prefault({}),
    tools: ToolsConfigSchema,
    browser: BrowserConfigSchema,
    /** How the processes of the Executors are started (Phase 10, P2). */
    processes: ProcessesConfigSchema,
    /**
     * The API of the daemon (architecture 5.12; Phase 6, P3 of docs/17). [proposta] The names and
     * the defaults below. The API always binds `127.0.0.1` and always asks for the token.
     */
    api: z
      .strictObject({
        /** `auto` (default): the system picks a free port (tests, several daemons); or a fixed port. */
        port: z.union([z.literal('auto'), z.int().min(1024).max(65535)]).default('auto'),
        /**
         * `persistent` (default): `api-token` in the data folder is reused across starts (a client
         * keeps working over a restart). `per_start`: a new token at each start.
         */
        token: z.enum(API_TOKEN_MODES).default('persistent'),
        /**
         * `off` (default): loopback only. `vpn` (N168): the API also listens on the address of the VPN
         * interface (`vpn_interface`), over TLS with a certificate of the daemon whose fingerprint a
         * device pins. `proxy` (N396): behind a reverse proxy that ends the TLS (`proxy`). If the remote
         * side cannot start the daemon goes on with the loopback only and says why (`api.remote.degraded`).
         */
        remote: z.enum(API_REMOTE_MODES).default('off'),
        /**
         * `auto` (default): the first interface that looks like a VPN (`tailscale0`, `wg0`, `utun`, ...),
         * read at each start; or the name of one interface (`tailscale0`). [proposta] An interface that
         * does not exist is not a fallback to another one: the remote side stays down.
         */
        vpn_interface: z
          .string()
          .refine((name) => name === 'auto' || INTERFACE_NAME_PATTERN.test(name), {
            message: 'expected auto or the name of a network interface (such as tailscale0)',
          })
          .default('auto'),
        vpn: z
          .strictObject({
            /**
             * [proposta: 7443] The port of the VPN address, fixed so a paired device keeps finding the
             * daemon after a restart; `auto` lets the system pick (then the pairing code carries it).
             */
            port: z.union([z.literal('auto'), z.int().min(1024).max(65535)]).default(7443),
            /**
             * [proposta] Other names the VPN address answers to (the MagicDNS name, say). They are
             * accepted in `Host` and put in the certificate; the address of the interface always is.
             */
            hosts: z
              .array(
                z.string().refine((host) => VPN_HOST_PATTERN.test(host), {
                  message: 'expected a host name or an address, with no port or scheme',
                }),
              )
              .default([]),
            /**
             * [proposta: 3650d] How long the certificate the daemon makes is valid. The device pins the
             * fingerprint, not the date, so a long life only avoids a surprise: a new certificate means
             * pairing again.
             */
            cert_validity: DurationSchema.prefault('3650d'),
          })
          .prefault({}),
        proxy: z
          .strictObject({
            /**
             * The address the proxy answers on, as an origin (`https://ot.example.com`). Needed by
             * `api.remote: proxy`: it is the `Host` the daemon accepts from the proxy and the address
             * the pairing code hands to a device. Only `https`.
             */
            public_url: z
              .string()
              .refine((text) => isOriginText(text) && text.startsWith('https://'), {
                message: 'expected an https origin such as https://ot.example.com (no path)',
              })
              .optional(),
            /** [proposta] `require` (default) or `ignore`: see `API_PROXY_FORWARDED_PROTO_MODES`. */
            forwarded_proto: z.enum(API_PROXY_FORWARDED_PROTO_MODES).default('require'),
            /**
             * [proposta: auto] The loopback port the proxy calls with `listener: dedicated`; `auto` lets
             * the system pick (announced like `api.port`); or a fixed port the proxy is set to.
             */
            port: z.union([z.literal('auto'), z.int().min(1024).max(65535)]).default('auto'),
            /** [proposta] `dedicated` (default) or `shared`: see `API_PROXY_LISTENER_MODES`. */
            listener: z.enum(API_PROXY_LISTENER_MODES).default('dedicated'),
          })
          .prefault({}),
        pair: z
          .strictObject({
            /** [proposta: 2m] How long a pairing code (`ot pair`) is good for. */
            ttl: DurationSchema.prefault('2m'),
            /**
             * [proposta: 5] Wrong tries a code takes before it is burned: the next one needs a new code
             * (six digits are a million tries, so the limit is what makes guessing hopeless).
             */
            max_attempts: z.int().min(1).max(20).default(5),
            /** [proposta: 16] Devices paired at once; past it a pairing is refused until one is revoked. */
            max_devices: z.int().min(1).max(256).default(16),
            /** [proposta] `window` (default) or `off`: see `API_PAIR_THROTTLE_MODES`. */
            throttle: z.enum(API_PAIR_THROTTLE_MODES).default('window'),
            /**
             * [proposta: 10] Failed redeems, of every pairing together, the window takes before it
             * answers 429. One code takes 5 wrong tries before it burns, so 10 leaves room for two
             * honest mistakes of the owner and still caps a guess at 10 a minute for the whole daemon
             * (a code lives 2 minutes, so a guess has at most ~20 tries of 10^6).
             */
            throttle_max: z.int().min(1).max(1000).default(10),
            /** [proposta: 1m] The window that `throttle_max` counts in. */
            throttle_window: DurationSchema.prefault('1m'),
          })
          .prefault({}),
        /** [proposta] `refuse` (default) or `accept`: see `API_REMOTE_OWNER_TOKEN_MODES`. */
        remote_owner_token: z.enum(API_REMOTE_OWNER_TOKEN_MODES).default('refuse'),
        /** [proposta] `use` (default), `operate` or `full`: see `API_REMOTE_DEVICE_SCOPES`. */
        remote_device_scope: z.enum(API_REMOTE_DEVICE_SCOPES).default('use'),
        /**
         * [proposta: 90d] A paired device whose token was not used for this long is refused and
         * removed (event `api.device.revoked` with `reason: idle`), so a lost phone that nobody
         * revoked stops being a key. `off` keeps a device until the owner revokes it. A device that
         * was paired before the key counts from the first read of the list.
         */
        remote_device_idle_expiry: OffOrDurationSchema.prefault('90d'),
        cors: z
          .strictObject({
            /**
             * Origins (`https://app.example`, no path, no `*`) a browser page may call the API from.
             * Empty (default): no `Access-Control-Allow-*` header is ever sent.
             */
            origins: z
              .array(
                z.string().refine(isOriginText, {
                  message: 'expected an origin such as https://app.example (scheme, host, port)',
                }),
              )
              .default([]),
          })
          .prefault({}),
        /** [proposta: 1 MiB] The largest request body the API reads; a bigger one is `payload_too_large`. */
        max_body_bytes: z.int().min(1).default(1_048_576),
        rejection_events: z
          .strictObject({
            /**
             * [proposta: 10s] At most one `api.client_rejected` event per reason (`token`, `host`,
             * `origin`) in this window, so a scan cannot flood the log of events; the event counts
             * what it held back. Every rejection is still a line in the daemon log.
             */
            every: DurationSchema.prefault('10s'),
          })
          .prefault({}),
        sse: z
          .strictObject({
            /**
             * [proposta: 1000] Live events one subscriber of the event hub may leave unseen before it
             * stops counting them and catches up from the log (`daemon/src/events/event-hub.ts`).
             */
            buffer_events: z.int().min(1).default(1000),
            /**
             * [proposta: 15s] Period of the comment line (`: heartbeat`) an idle event stream writes,
             * so a proxy or a client can tell a live stream from a dead one. `0` turns it off.
             */
            heartbeat: DurationSchema.or(z.literal(0)).prefault('15s'),
            /** [proposta: 2s] The `retry:` field the stream opens with: how long a client waits to reconnect. */
            retry: DurationSchema.prefault('2s'),
            /**
             * [proposta: 32] Event streams open at once. Past it `GET /v1/events` answers 503
             * `unavailable` with `Retry-After`.
             */
            max_streams: z.int().min(1).default(32),
            lagged_events: z
              .strictObject({
                /**
                 * [proposta: 10s] At most one `api.stream_lagged` event per reason in this window,
                 * so a stuck client cannot flood the log; the event counts what it held back.
                 */
                every: DurationSchema.prefault('10s'),
              })
              .prefault({}),
          })
          .prefault({}),
        /**
         * [proposta: 24h] How long the daemon remembers the answer of a command that came with an
         * `Idempotency-Key` (P6 of docs/17): a repeat with the same key and the same body inside
         * the window gets the first answer back and does not act again. `0` keeps nothing, so no
         * command is deduplicated. The memory is the daemon's own and does not survive a restart.
         */
        idempotency_ttl: DurationSchema.or(z.literal(0)).prefault('24h'),
        /**
         * [proposta: 10000] Answers (kept and running) the idempotency memory holds. Past it the oldest
         * answers are dropped, so a client that keeps sending new keys cannot grow the memory of the daemon.
         */
        idempotency_max_entries: z.int().min(1).default(10_000),
        /**
         * [proposta: 64] The deepest nesting of arrays and objects a JSON body may have (REST body and chat
         * message). A deeper one is `400 invalid_input`, never a stack overflow of the parser.
         */
        max_json_depth: z.int().min(1).default(64),
        chat: z
          .strictObject({
            /** [proposta: 30s] How long a chat ticket (`POST /v1/chat-tickets`) is good for, and no longer. */
            ticket_ttl: DurationSchema.prefault('30s'),
            /**
             * [proposta: 64] Chat tickets (`POST /v1/chat-tickets`) that may be waiting at once. Past it the
             * expired ones are dropped and, if it is still full, the request is `503 unavailable`.
             */
            max_tickets: z.int().min(1).default(64),
            /** [proposta: 32] Chat sockets open at once (and tickets taken but not yet open). Past it the upgrade is `503 unavailable`. */
            max_sockets: z.int().min(1).default(32),
            /**
             * [proposta: 256] Messages a chat socket may have received and not yet handled. A client that
             * floods past it has the socket closed with `protocol_error`.
             */
            max_queued_messages: z.int().min(1).default(256),
            /**
             * [proposta: 30s] Interval of the protocol ping of the chat socket; a socket that did not
             * answer the previous ping with a pong by the next one is closed (`no_pong`).
             */
            heartbeat: DurationSchema.prefault('30s'),
            /** [proposta: 2s] After the daemon sends a close frame, how long it waits for the client before it ends the socket. */
            close_grace: DurationSchema.prefault('2s'),
            /** [proposta: 1 MiB] The largest message the chat socket takes from the client; a bigger one ends the socket (code 1009). */
            max_message_bytes: z.int().min(1).default(1_048_576),
            /**
             * [proposta: 60] Pongs the daemon may owe a client that floods it with pings (`maxPendingAutoPongs`
             * of `ws` 8.23.0, which ends the socket past it).
             */
            max_pending_pongs: z.int().min(1).default(60),
            /**
             * [proposta: 1s] How often the chat socket looks at what is not an event (`waits` and
             * `busy` come from the state of the scenario, not from the log) and sends it if it changed.
             */
            state_interval: DurationSchema.prefault('1s'),
            /**
             * [proposta: 250ms] How long the socket waits, after it opens, for the first message of the
             * client before it starts sending: a client with a cursor says `resume` first, and what the
             * daemon sent before that would come twice. A client with no cursor gets the current state
             * after this wait.
             */
            resume_window: DurationSchema.prefault('250ms'),
            /**
             * [proposta: on] N461: a chat message that comes with a `clientId` the daemon already took for
             * the scenario (the quick chat sends it again, on a new socket, after a timeout) is not queued
             * a second time: the client gets `message_accepted` again and the daemon writes one
             * `chat.message_deduplicated`. `off` takes every message. Needs a restart.
             */
            client_id_dedupe: z.enum(CHAT_CLIENT_ID_DEDUPE_MODES).default('on'),
            /**
             * [proposta: 10m] N461: how long the daemon remembers a `clientId` it took, for the scenario. After
             * it, the same id is taken as a new message. The memory is the daemon's own and does not survive a
             * restart. Needs a restart.
             */
            client_id_window: DurationSchema.prefault('10m'),
            /**
             * [proposta: 1000] N461: `clientId`s the daemon remembers at once, over all the scenarios. Past it
             * the oldest are forgotten first, so a client that keeps sending new ids cannot grow the memory.
             */
            client_id_max: z.int().min(1).default(1000),
          })
          .prefault({}),
      })
      .refine((api) => api.remote !== 'proxy' || api.proxy.public_url !== undefined, {
        path: ['proxy', 'public_url'],
        message: 'api.remote proxy needs api.proxy.public_url (the address the proxy answers on)',
      })
      .prefault({}),
    /**
     * Autodiscovery of the daemons on the tailnet (Phase 12, P19; N381). [proposta] The names and the
     * defaults. Off by default: the daemon does not touch the LocalAPI of Tailscale nor probe anyone.
     * Finding a daemon is not trusting it: a client still pairs (`ot pair`) before it keeps it.
     */
    discovery: z
      .strictObject({
        mode: z.enum(DISCOVERY_MODES).default('off'),
        owner: z.enum(DISCOVERY_OWNER_MODES).default('same_user'),
        /**
         * Tailscale tags (`tag:otheater`) that limit the probe: when the list is not empty only a node
         * that carries one of them is probed (a tagged node has no user, so `owner` does not apply to
         * it). Empty (default): every node `owner` lets in.
         */
        tags: z
          .array(
            z.string().refine((tag) => TAILSCALE_TAG_PATTERN.test(tag), {
              message: 'expected a Tailscale tag such as tag:otheater',
            }),
          )
          .default([]),
        /** [proposta: 60s, at least 5s] How often the nodes are listed and probed again. */
        interval: DurationSchema.refine((ms) => ms >= 5000, {
          message: 'discovery.interval must be at least 5s',
        }).prefault('60s'),
        /**
         * `auto` (default): the socket of the LocalAPI of the system (`/var/run/tailscale/tailscaled.sock`
         * on Linux, `/var/run/tailscaled.socket` on macOS, the named pipe on Windows); or a path.
         */
        socket: z
          .string()
          .min(1)
          .max(512)
          // eslint-disable-next-line no-control-regex -- the point is to refuse control characters
          .refine((text) => !/[\u0000-\u001f\u007f]/.test(text), {
            message: 'expected auto or the path of the socket',
          })
          .default('auto'),
        /**
         * `auto` (default): the port of this daemon's own VPN listener (`api.vpn.port`, 7443), on the
         * idea that the daemons of one person are set up alike; or the port the other daemons listen on.
         */
        port: z.union([z.literal('auto'), z.int().min(1).max(65535)]).default('auto'),
        beacon: z.enum(DISCOVERY_BEACON_MODES).default('auto'),
        /** [proposta: 3s] How long the LocalAPI, and each probe, may take to answer. */
        timeout: DurationSchema.prefault('3s'),
        /** [proposta: 8] Nodes probed at the same time. */
        concurrency: z.int().min(1).max(64).default(8),
      })
      .prefault({}),
    events: z
      .strictObject({
        /** N80: `reject` (default) refuses an unknown type or an invalid payload; `warn` stores it and logs. */
        unknown_type: z.enum(EVENT_UNKNOWN_TYPE_MODES).default('reject'),
        /**
         * P11 of Phase 8 (N200 item 3) [proposta]: the live output of the terminal of the Actor.
         * `truncated` (default) writes `terminal.output` events up to `terminal_output_max` of each
         * terminal and marks the cut; `on` writes all of it; `off` writes none and the client is not
         * asked to send it (`_meta.terminal_output_delta` is left out of `initialize`). The shapes of a
         * credential are masked in every mode.
         */
        terminal_output: z.enum(TERMINAL_OUTPUT_MODES).default('truncated'),
        /** P11 [proposta]: the most output of one terminal that `terminal_output: truncated` keeps. */
        terminal_output_max: SizeSchema.refine(
          (bytes) => bytes > 0,
          'expected a size above zero',
        ).prefault('64KB'),
        /** #570 part 4 (N423) [proposta]: the diffs of the edit tools in `session.update`. */
        tool_diff: z.enum(TOOL_DIFF_MODES).default('truncated'),
        /** #570 part 4 (N423) [proposta]: the most diff lines of one tool call `tool_diff: truncated` keeps. */
        tool_diff_max_lines: z.int().min(1).max(100_000).default(200),
        /**
         * P15 of Phase 8 (N222 (a)) [proposta]: a wait of the prompt queue or of the session pool that
         * lasts this long is written as `wait.started` and `wait.ended` (the spans `otheater.wait` are
         * made from them). `always` writes every wait that began; `off` writes none.
         */
        wait_threshold: z
          .union([
            z.literal('off').transform(() => null),
            z.literal(EVENT_WAIT_THRESHOLD_ALWAYS).transform(() => 0),
            DurationSchema,
          ])
          .prefault('1s'),
      })
      .prefault({}),
    /**
     * Orders of the Producer (architecture 5.17). [proposta] Names and modes: `timezone` is the zone
     * a validity is read in when the order does not say one (architecture default
     * `America/Sao_Paulo`); `expiring_notice` is how long before the end the `directive.expiring`
     * notice is written (architecture default 24 hours; `0` turns the notice off).
     */
    directives: z
      .strictObject({
        timezone: z
          .string()
          .min(1)
          .refine(isKnownTimezone, 'expected an IANA time zone such as America/Sao_Paulo')
          .default(DEFAULT_DIRECTIVE_TIMEZONE),
        expiring_notice: DurationSchema.or(z.literal(0)).prefault('24h'),
      })
      .prefault({}),
    /**
     * Scenarios and the `chat` flow (architecture 5.20). `director_idle_after` is how long a Director
     * stays idle before it sleeps (architecture default 15 minutes; `0` = never sleeps).
     * `attachment_max_size` is the limit of an attachment copied into the data directory
     * (architecture default 50 MB; `0` = no limit; a reference to a file is not copied, so it is not
     * limited). [proposta] `attachment_read_max` is how much of an attachment `read_attachment`
     * returns in one call; `consultant_alternatives` are the Executors tried after the consultant's
     * own when the first cannot take the attachments (an image needs a client that accepts images).
     * [proposta] `consultant_writes` (P10, N86) is what becomes of the files the consultant wrote in
     * its worktree of the chat folder: `merge` (default) puts them in the folder, after the check
     * that each stays inside it; `keep` leaves them on a branch `play/<scenario>/attempts/consult-<n>/1` for
     * the Producer to read; `discard` drops them (the consultant only answers).
     * [proposta] `consultant_web` (issue #563, N418) is whether the consultant gets the web search and
     * fetch of its client: `native` (default), `policy` or `off` (see {@link CONSULTANT_WEB_MODES}).
     * `chat_trajectory` (issue #568, N419) is what the Director writes of its turns for the
     * trajectory of the chat: `full` (default), `tools` or `off` (see {@link CHAT_TRAJECTORY_MODES}).
     * [proposta] `director_failover` (P20) is what the daemon does when the session of the
     * Director fails: `next` (default) opens a new session with the next Executor of the `director`
     * role when the cause is a quota or a spending cap (`quota_exhausted`, `spend_cap`), a provider
     * error or a drop (`transient`, `client_crash`); `quota_only` does it for the first two causes
     * only; `off` keeps the old behaviour (the queue stops until the next prompt tries again).
     * [proposta] `director_switch.in_turn` (P14, N242) is what a manual switch of the Director
     * (`/director`, the TUI footer) does when the Director is in a turn: `wait` (default) or `interrupt`.
     * [proposta] `open.director` (issue #533) is whether opening a scenario waits for the session of
     * its Director: `background` (default) answers as soon as the scenario exists, `wait` answers
     * when the Director is open (see {@link SCENARIO_OPEN_DIRECTOR_MODES}).
     * [proposta] `templates.roles` (Phase 11c, P8) is what creating a scenario from a template does
     * when a role it cites is not in the role registry (the bundle may have been installed before
     * the role was, or the role was removed): `strict` (default) refuses the creation, `ignore`
     * creates the scenario anyway (see {@link SCENARIO_TEMPLATE_ROLE_MODES}).
     */
    scenarios: z
      .strictObject({
        director_idle_after: DurationSchema.or(z.literal(0)).prefault('15m'),
        attachment_max_size: SizeSchema.or(z.literal(0)).prefault('50MB'),
        attachment_read_max: SizeSchema.prefault('8MB'),
        consultant_alternatives: z.array(PlayExecutorSchema).default([]),
        consultant_writes: z.enum(['merge', 'keep', 'discard']).prefault('merge'),
        consultant_web: z.enum(CONSULTANT_WEB_MODES).prefault('native'),
        chat_trajectory: z.enum(CHAT_TRAJECTORY_MODES).prefault('full'),
        director_failover: z.enum(DIRECTOR_FAILOVER_MODES).prefault('next'),
        director_switch: z
          .strictObject({
            in_turn: z.enum(DIRECTOR_SWITCH_IN_TURN_MODES).prefault('wait'),
          })
          .prefault({}),
        open: z
          .strictObject({
            director: z.enum(SCENARIO_OPEN_DIRECTOR_MODES).prefault('background'),
          })
          .prefault({}),
        templates: z
          .strictObject({
            roles: z.enum(SCENARIO_TEMPLATE_ROLE_MODES).default('strict'),
          })
          .prefault({}),
      })
      .prefault({}),
    /**
     * The idea queue of the scenario (architecture 5.20, N91): `drain` (`auto`, `manual`; `scheduled`
     * is refused until the scheduler exists), `grouping_approval` (`ask`, `auto`), `max_per_play`
     * and `parallel_plays`. A scenario overrides each key with `configOverride` (`ideas.drain`...).
     */
    ideas: IdeasConfigSchema.prefault({}),
    /**
     * Delivery policy (architecture 5.5, owner's decision N5). `mode` is the global value; the
     * override per project, play and scheduled task is the rule registry's `delivery.mode`.
     * `allow_direct_merge` is the project's permission: without it `direct_merge` and `ask` become
     * `pr`. Default: open the PR and stop.
     */
    delivery: z
      .strictObject({
        mode: z.enum(DELIVERY_MODES).default('pr'),
        allow_direct_merge: z.boolean().default(false),
        base_drift: z.enum(BASE_DRIFT_MODES).default('update'),
        changelog: z.enum(CHANGELOG_MODES).default('always'),
        /**
         * [proposta] The question of `mode: ask` (N89, P9). `timeout`: how long the Producer has to
         * answer (`10m`); `0` waits with no limit. When it runs out, the play goes on with the PR.
         * `on_leave`: see {@link DELIVERY_ASK_LEAVE_MODES}.
         */
        ask: z
          .strictObject({
            timeout: z.union([z.literal(0), DurationSchema]).prefault('10m'),
            on_leave: z.enum(DELIVERY_ASK_LEAVE_MODES).default('pr'),
          })
          .prefault({}),
        /**
         * The delivery by a tool of a plugin, `mode: applied_change` (Phase 11c, P9, D4; the keys and
         * the defaults are the owner's, N342). `approval`: see {@link APPLIED_CHANGE_APPROVAL_MODES}.
         * `undo`: see {@link APPLIED_CHANGE_UNDO_MODES}. `receipt_retention`: how long the receipt of
         * a change stays on offer (a longer ago one is neither listed nor undone; `90d`).
         */
        applied_change: z
          .strictObject({
            approval: z.enum(APPLIED_CHANGE_APPROVAL_MODES).default('always'),
            undo: z.enum(APPLIED_CHANGE_UNDO_MODES).default('offer'),
            receipt_retention: DurationSchema.prefault('90d'),
          })
          .prefault({}),
      })
      .prefault({}),
    /**
     * Projects (architecture 5.20, profile `software`; P7). `conventions` is what happens to the
     * conventions of an imported repository: see {@link CONVENTIONS_MODES}.
     */
    project: z
      .strictObject({
        conventions: z.enum(CONVENTIONS_MODES).default('ask'),
      })
      .prefault({}),
    /**
     * Where the Producer opens projects (N332) [proposta]. `init` is what happens to a folder with
     * no git repository: `mode` for a folder with files ({@link INIT_MODES}), `empty_mode` for an
     * empty or missing one ({@link EMPTY_INIT_MODES}); `message` is the subject of the first commit
     * it makes. [proposta] (P8) `profile` is the project profile of the registry that a new project
     * is made with when the request names none: `empty_mode: software` and `newProject` use it
     * (default `software`, the official one; a bundle's is `<bundle>/<id>`).
     */
    projects: z
      .strictObject({
        init: z
          .strictObject({
            mode: z.enum(INIT_MODES).default('ask'),
            empty_mode: z.enum(EMPTY_INIT_MODES).default('ask'),
            profile: z
              .string()
              .regex(/^(?:[a-z][a-z0-9_-]{0,63}\/)?[a-z][a-z0-9_-]{0,63}$/)
              .default('software'),
            message: z.string().min(1).default('chore: initial commit'),
          })
          .prefault({}),
      })
      .prefault({}),
    /** Integration of the demands (architecture 5.5): the rebase of the dependents (N82). */
    integration: z
      .strictObject({
        rebase_conflict: z.enum(REBASE_CONFLICT_MODES).default('redo'),
      })
      .prefault({}),
    /** A new script of a play that already did some work (architecture 5.5, N84). */
    rescript: z
      .strictObject({
        reuse: z.enum(RESCRIPT_REUSE_MODES).default('keep_unchanged'),
      })
      .prefault({}),
    /**
     * Profiles (architecture 5.6; Phase 5, P2). The drain defaults follow N127, decided by the
     * owner on 2026-11-18; `same_provider_notice` and `api_key_env` are [proposta];
     * `rotate_on_exhaustion` is N157 (owner, 2026-11-18; P26). Any other key is
     * a profile (`opencode/local`) with its block: `budget`, the spending cap of an API profile
     * (P11, see `budget-config.ts`), and `local`, the local model server of 5.9, which the cadastro
     * of an OpenCode Executor with a local model writes (P14).
     */
    profiles: withProfileEntries(
      z.strictObject({
        same_provider_notice: z.enum(SAME_PROVIDER_NOTICE_MODES).default('once'),
        /**
         * N377 (2026-11-30, [proposta]): the link to the terms of each provider that the notice of a
         * second subscription carries, by provider id. A provider listed here replaces the built-in
         * one (see {@link DEFAULT_PROVIDER_TERMS_URLS}); `profiles.terms_url.<provider>: ''` is not
         * valid, to drop a link choose `same_provider_notice: off`.
         */
        terms_url: z
          .record(
            z.string().min(1),
            z.string().regex(/^https?:\/\/\S+$/, 'expected an http(s) URL'),
          )
          .transform((urls) => ({
            ...DEFAULT_PROVIDER_TERMS_URLS,
            ...Object.fromEntries(
              Object.entries(urls).map(([provider, url]) => [provider.toLowerCase(), url]),
            ),
          }))
          .prefault({}),
        drain: z
          .strictObject({
            /** How long a drain waits for the running sessions before `on_timeout` applies. */
            timeout: DurationSchema.or(z.literal(0)).prefault('10m'),
            on_timeout: z.enum(DRAIN_ON_TIMEOUT_MODES).default('handoff'),
            removed_dir: z.enum(REMOVED_DIR_MODES).default('delete'),
            /** [proposta] (P21b, N153) See {@link DRAIN_DIRECTOR_MODES}. */
            director: z.enum(DRAIN_DIRECTOR_MODES).default('failover'),
          })
          .prefault({}),
        /**
         * The environment variable that carries the API key of a provider into the Executor process
         * of an API profile, by provider id. A provider not listed uses its built-in name
         * (`anthropic` -> `ANTHROPIC_API_KEY`, `openai` -> `OPENAI_API_KEY`, `minimax` ->
         * `MINIMAX_API_KEY`, anything else `<PROVIDER>_API_KEY`).
         */
        api_key_env: z
          .record(z.string().min(1), z.string().regex(ENV_NAME, 'expected a variable name'))
          .default({}),
        /**
         * N157 (owner, 2026-11-18; P26): whether a subscription profile of a provider that ran out
         * passes the work to another subscription account of the same provider, by provider id
         * (`off` | `on`). With `off`, the selection (P15), the baton (P18) and the failover of the
         * Director (P20) wait for the reset or go to another provider; with `on`, the work rotates
         * and a `daemon.notice` `account_rotated` says so. Default `openai: off` (the terms of
         * OpenAI forbid rotating accounts to dodge the limits; risk R21), every other provider
         * `on`. API profiles and the spending cap are outside the rule.
         */
        rotate_on_exhaustion: z
          .record(z.string().min(1), z.enum(ROTATE_ON_EXHAUSTION_MODES))
          .transform((modes) => ({
            ...DEFAULT_ROTATE_ON_EXHAUSTION,
            ...Object.fromEntries(
              Object.entries(modes).map(([provider, mode]) => [provider.toLowerCase(), mode]),
            ),
          }))
          .prefault({}),
        /**
         * The common commands and options of `ot profile exec` and of the commands by profile
         * (P28a, N159; owner, 2026-11-19), added or rewritten by client: `commands.<name>.<client>`
         * and `options.<name>.<client>` are the tokens of that client (`commands.review.codex:
         * [review]`). The built-in ones are `login`, `logout`, `status`, `run` and `--model`; a
         * name configured here is common for every client, and one that has no tokens for it is
         * refused there. An option takes one value, which goes after its tokens.
         */
        commands: commonWordsSchema(0),
        options: commonWordsSchema(1),
        /** The login that goes with a new subscription account. See {@link PROFILE_ADD_LOGIN_MODES}. */
        add: z
          .strictObject({
            login: z.enum(PROFILE_ADD_LOGIN_MODES).default('ask'),
          })
          .prefault({}),
        /** `ot profile exec` (P28a). See {@link PROFILE_EXEC_ENV_INHERIT_MODES}. */
        exec: z
          .strictObject({
            env_inherit: z.enum(PROFILE_EXEC_ENV_INHERIT_MODES).default('terminal'),
          })
          .prefault({}),
        /**
         * The commands by profile (P28b, N159; owner, 2026-11-19): `<prefix><client>-<profile>` in
         * `<data>/bin`. A name some other program already has in `PATH` is not created (warning
         * `shim_conflict`). See {@link PROFILE_SHIMS_MODES}.
         */
        shims: z
          .strictObject({
            prefix: z
              .string()
              .max(32)
              .regex(SHIM_PREFIX, 'expected letters, digits, ., _ or -')
              .default(''),
            mode: z.enum(PROFILE_SHIMS_MODES).default('auto'),
          })
          .prefault({}),
      }),
      [
        'same_provider_notice',
        'terms_url',
        'drain',
        'api_key_env',
        'rotate_on_exhaustion',
        'commands',
        'options',
        'add',
        'exec',
        'shims',
      ],
    ).prefault({}),
    /**
     * The spending cap, for every profile and Executor that has one (architecture 5.6; P11).
     * [proposta] `timezone` is the zone whose midnight and day 1 turn the period (the daemon's own;
     * default `America/Sao_Paulo`, as `directives.timezone`); `unknown_cost` is what a turn of
     * unknown cost does to the cap (see {@link BUDGET_UNKNOWN_COST_MODES}); `ask_timeout` is how
     * long `on_exceeded: ask` waits for the Producer before it becomes `skip`; `on_cap_change`
     * (P11b) is whether a cap that was raised or removed lets an exhausted profile go at once.
     */
    budget: z
      .strictObject({
        timezone: z
          .string()
          .min(1)
          .refine(isKnownTimezone, 'expected an IANA time zone such as America/Sao_Paulo')
          .default(DEFAULT_DIRECTIVE_TIMEZONE),
        unknown_cost: z.enum(BUDGET_UNKNOWN_COST_MODES).default('ignore'),
        on_cap_change: z.enum(BUDGET_ON_CAP_CHANGE_MODES).default('release'),
        ask_timeout: DurationSchema.prefault('10m'),
      })
      .prefault({}),
    /**
     * The quota of each profile (architecture 5.6; P5). [proposta] `near_limit_at` is the fraction
     * of a window from which a profile is `near_limit` (architecture default 0.8). `stale_after` is
     * how old a reading may be and still authorize a route (a reading older than this makes the
     * state `unknown`; default 10 minutes). `probe.delivery` is how the service takes the probes of
     * the clients: see {@link QUOTA_PROBE_DELIVERY_MODES}; `probe.poll_every` is the gap between two
     * `read` calls where polling is on. The defaults follow N123, decided by the owner on
     * 2026-11-18.
     *
     * `track` ([proposta], 2026-11-26): see {@link QUOTA_TRACK_MODES}.
     *
     * `recheck_every` (P9, architecture 5.6, "Consulta sem horário de reset"): how long a profile
     * that is exhausted with no known end waits before the daemon looks at it again, using only
     * signals that never call the model. `15m` by default; `off` never looks again (the profile
     * stays exhausted until a reading or a limit error says otherwise). A profile with no such
     * signal goes from `exhausted` to `unknown` when the interval passes.
     */
    quota: z
      .strictObject({
        track: z.enum(QUOTA_TRACK_MODES).default('always'),
        near_limit_at: z.number().gt(0).max(1).default(0.8),
        stale_after: DurationSchema.prefault('10m'),
        probe: z
          .strictObject({
            delivery: z.enum(QUOTA_PROBE_DELIVERY_MODES).default('both'),
            poll_every: DurationSchema.prefault('5m'),
          })
          .prefault({}),
        recheck_every: z
          .union([z.literal('off'), DurationSchema])
          .transform((value) => (value === 'off' ? null : value))
          .prefault('15m'),
        /**
         * [proposta] (P8) The MiniMax Token Plan probe, a call the DAEMON makes with the key of the
         * profile. Default `off`: no call leaves the machine until the owner turns it on.
         * `base_url` and `allow_hosts` are the daemon network policy for this call (https only;
         * `http` only for a loopback host); `timeout` is the deadline of the call.
         */
        minimax: z
          .strictObject({
            mode: z.enum(QUOTA_MINIMAX_MODES).default('off'),
            base_url: z.url().default('https://api.minimax.io'),
            allow_hosts: z.array(z.string().min(1)).default(['api.minimax.io', 'www.minimax.io']),
            timeout: DurationSchema.prefault('10s'),
            usage_count_means: z.enum(QUOTA_MINIMAX_USAGE_COUNT_MEANS).default('remaining'),
          })
          .prefault({}),
        /**
         * [proposta] (P8) The OpenCode probe: local accounting of the usage events of the sessions
         * the daemon runs, over a rolling `window`. A limit left `null` is not measured; with both
         * `null` the ledger has nothing to compare with and gives no reading.
         */
        opencode: z
          .strictObject({
            mode: z.enum(QUOTA_OPENCODE_MODES).default('auto'),
            window: DurationSchema.prefault('5h'),
            limit_tokens: z.int().positive().nullable().default(null),
            limit_usd: z.number().positive().nullable().default(null),
          })
          .prefault({}),
      })
      .prefault({}),
    /**
     * Consumption and cost in money (architecture 5.6; P10). `monthly_price_usd` is the monthly
     * price of the plan of a subscription profile, by profile id (`<client>/<profile>`), which the
     * `prorated` display divides by the use of the month [proposta]: the architecture puts it "in
     * the profile", and `profiles.<id>` does not exist as a block yet (P11 brings it with the cap).
     */
    usage: z
      .strictObject({
        subscription_display: z
          .enum(USAGE_SUBSCRIPTION_DISPLAY_MODES)
          .default('quota_and_equivalent'),
        cost_source: z.enum(USAGE_COST_SOURCE_MODES).default('client_then_pricing'),
        api_gateway: z.enum(USAGE_API_GATEWAY_MODES).default('off'),
        monthly_price_usd: z.record(z.string().min(1), z.number().gt(0)).default({}),
        /**
         * The `ccusage` check (P12, N118: version 20.0.48 as a CLI of level C, a separate process the
         * owner installs). Off by default. When on, it reads each profile directory of the three
         * clients with the directory variables always set (never the logs of the owner's own
         * clients) and sets the figures against the `UsageService`; a gap above `tolerance` is a
         * warning and a `usage.notice`. Everything here is [proposta].
         */
        ccusage: z
          .strictObject({
            enabled: z.boolean().default(false),
            command_mode: z.enum(USAGE_CCUSAGE_COMMAND_MODES).default('explicit'),
            /** An absolute path (`explicit`) or a name (`path`, default `ccusage`). */
            command: z.string().min(1).optional(),
            /** The version `--version` must print; another one keeps the check off. */
            version: z
              .string()
              .regex(/^\d+\.\d+\.\d+$/, 'expected a version such as 20.0.48')
              .default('20.0.48'),
            timeout: DurationSchema.prefault('30s'),
            pricing: z.enum(USAGE_CCUSAGE_PRICING_MODES).default('offline'),
            compare: z.enum(USAGE_CCUSAGE_COMPARE_MODES).default('tokens'),
            /** The gap, as a fraction of the larger figure, above which the two disagree. */
            tolerance: z.number().min(0).max(1).default(0.1),
            /** A gap below these floors is never a divergence (a day with two turns). */
            min_tokens: z.int().min(0).default(1000),
            min_usd: z.number().min(0).default(0.5),
            /** How often the profiles are compared; `0` compares once, at start-up. */
            interval: DurationSchema.or(z.literal(0)).prefault('1h'),
            /** How many days back (UTC, today included) each comparison reaches. */
            window_days: z.int().min(1).max(90).default(7),
          })
          .refine(
            (c) =>
              !c.enabled ||
              c.command_mode === 'path' ||
              (c.command !== undefined && isAbsolute(c.command)),
            {
              path: ['command'],
              message:
                'usage.ccusage.command must be an absolute path when command_mode is explicit',
            },
          )
          .refine((c) => c.command_mode === 'explicit' || !/[\\/]/.test(c.command ?? ''), {
            path: ['command'],
            message: 'usage.ccusage.command must be a bare name when command_mode is path',
          })
          .prefault({}),
      })
      .prefault({}),
    /**
     * The price of a model, in US$ per million tokens, by model id: it adds to or replaces the
     * entry of the table that ships with the version (architecture 5.6, `pricing`). A model with
     * no entry in either has an unknown cost, never US$ 0. `cached_in_input` says the client counts
     * the cached tokens inside the input (OpenAI); `long_context` is a second card for a prompt
     * above `over_tokens` [proposta].
     */
    pricing: z.record(z.string().min(1), ModelPriceConfigSchema).default({}),
    ui: z
      .strictObject({
        locale: z.enum(LOCALE_SETTINGS).default('auto'),
        /**
         * What `ot` does with no command (Phase 7, P8; owner's choice of 2026-11-20): `tui` opens
         * the terminal interface when the input and the output are a terminal, `help` always shows
         * the usage, as before. Without a terminal it is the usage in either mode.
         */
        bare_command: z.enum(['tui', 'help']).default('tui'),
        /**
         * The width of `ot --help` (N325): `readable` (the default; the terminal's, capped at 100
         * columns), `terminal` (the whole width) or a number of columns (at least 40).
         * [proposta] The modes and the cap.
         */
        help_width: z
          .union([z.enum(['readable', 'terminal']), z.number().int().min(40).max(1000)])
          .default('readable'),
        /**
         * How much of the manifest hash of each plugin the preview of a bundle shows, in `ot bundle`
         * and in the tab Bundles (Phase 11c, P16d [proposta]): `short` (the default; the first 12
         * characters), `full` (the whole hash), `off` (none) or a number of characters (8 to 64).
         * The API and `--json` always carry the whole hash.
         */
        bundle_plugin_hash: BundlePluginHashSettingSchema.default(DEFAULT_BUNDLE_PLUGIN_HASH),
        /**
         * The layout preferences of the interfaces (architecture 5.13, N170; P12 of docs/17). The
         * daemon keeps them either way; these keys are what a client reads (`GET /v1/config`) to
         * know where to keep its own.
         */
        layout: z
          .strictObject({
            /**
             * Where a client keeps its layout: `daemon` (the record of its interface in the daemon,
             * by REST, so another client of the same user finds it) or `local` (a file in the
             * configuration folder of the client).
             */
            store: z.enum(LAYOUT_STORES).default('daemon'),
            /**
             * [proposta: 300ms] How long a client waits after the last change of its layout before it
             * writes it, so dragging the edge of the chat does not write once per column.
             */
            write_delay: DurationSchema.prefault('300ms'),
            /**
             * [proposta] How a client follows a layout another client changed (N174, 2026-11-20):
             * `live` applies the `layout.changed` event as it arrives; `on_open` reads the record
             * only when the screen opens. The daemon writes the event in both modes (it is also a
             * fact of the log, for hooks and plugins); the key is what a client reads. With
             * `store: local` the daemon keeps no record, so no event exists and the key is idle.
             */
            sync: z.enum(LAYOUT_SYNCS).default('live'),
          })
          .prefault({}),
        /**
         * The keymap of the terminal (architecture 5.13, N35; P7 of docs/18): the preset, and the
         * shortcuts the owner changes. The registry of `@otheater/client` checks the ids and refuses
         * a repeated shortcut, so the daemon does not start with a keymap the interface cannot use.
         */
        keymap: UiKeymapConfigSchema.superRefine((keymap, ctx) => {
          const result = resolveKeymap(DEFAULT_UI_REGISTRY, {
            preset: keymap.preset,
            overrides: keymap.overrides,
          });
          if (result.ok) return;
          for (const error of result.errors)
            ctx.addIssue({
              code: 'custom',
              path: ['overrides', error.actionId],
              message: error.message,
            });
        }).prefault({}),
        /** How the terminal interface copies text (N36). */
        clipboard: UiClipboardConfigSchema.prefault({}),
        /** The mouse of the terminal interface (N34): `full`, `wheel` or `off`. */
        mouse: UiMouseModeSchema.default('full'),
        /** The colours of the terminal interface: `otheater` (the palette of the mockup) or `terminal`. */
        theme: UiThemeModeSchema.default('otheater'),
        /** The theme picker shows the row under the cursor at once (`live`) or only on Enter (`off`) (accepted by the owner on 2026-12-01, N409). */
        themePreview: UiThemePreviewSchema.default('live'),
        /** The border of the area that has the focus: `thick` (the mockup's) or `round` (accepted by the owner on 2026-12-01, N409). */
        focusBorder: UiFocusBorderSchema.default('thick'),
        /** The command palette by sections (`sections`) or in one list (`flat`) (accepted by the owner on 2026-12-01, N409). */
        paletteLayout: UiPaletteLayoutSchema.default('sections'),
        /** The rendering of the terminal interface (N37). */
        render: UiRenderConfigSchema.prefault({}),
        /** The Node runtime of the terminal interface (N37). */
        runtime: UiRuntimeConfigSchema.prefault({}),
        /** The keyboard protocol the terminal interface asks for (Shift+Enter, kitty). */
        keyboard: UiKeyboardConfigSchema.prefault({}),
        /** The measures and steps of the screen of the terminal interface (P9 of docs/18). */
        tuiLayout: UiTuiLayoutConfigSchema.prefault({}),
        /** The text box of the terminal interface (N35): paste, history, editor and image. */
        input: UiInputConfigSchema.prefault({}),
        /** The Trajectories tab of the terminal interface (P14 of docs/18). */
        trajectories: UiTrajectoriesConfigSchema.prefault({}),
        /** The chat of the terminal interface (P12): queue, suggestions, decisions and Esc. */
        chat: UiChatConfigSchema.prefault({}),
        /** The Overview tab: confirmation, recent events (P13 of docs/18). */
        overview: UiOverviewConfigSchema.prefault({}),
        /** The Usage tab: how the totals are split (P13 of docs/18). */
        usage: UiUsageConfigSchema.prefault({}),
        /** The wheel step and the copy limit of the mouse of the terminal interface (P11). */
        tuiMouse: UiTuiMouseConfigSchema.prefault({}),
        /** Whether the terminal interface opens the setup assistant on its own (P17). */
        setup: UiSetupConfigSchema.prefault({}),
        /** [proposta] (N334) The fixed warning about the missing layer 3: `on` (default) or `off`. */
        security: UiSecurityConfigSchema.prefault({}),
        /** [proposta] (N404) The "Sobre o OTheater" window and the splash: `splash`, `art`, `color` and `splashSeconds`. */
        about: UiAboutConfigSchema.prefault({}),
        /** What the prompt of "new project" starts with (P22 of docs/18). */
        newProject: UiNewProjectConfigSchema.prefault({}),
        /** The finished plays in the side bar of the terminal interface (P11 of docs/19). */
        sidebar: UiSidebarConfigSchema.prefault({}),
        /** Whether the sign-in panel opens the address in the browser: `auto`, `key` or `off`. */
        login: UiLoginConfigSchema.prefault({}),
        /** How the tab Settings draws its sections: Limits folded or open, the roles on one line or whole. */
        settingsTab: UiSettingsTabConfigSchema.prefault({}),
        /** [proposta] (P11 of Phase 11b) The tab Workflows: when it validates, whether it confirms to activate, the indent. */
        workflowsTab: UiWorkflowsTabConfigSchema.prefault({}),
        /** [proposta] (P12 of Phase 9b) The tab Agenda: how many runs the history lists and whether pause and run now ask first. */
        agenda: UiAgendaConfigSchema.prefault({}),
        /** [proposta] (N330) The quota of the subscriptions as what is left (`remaining`) or as the use (`used`). */
        quota: UiQuotaConfigSchema.prefault({}),
      })
      .prefault({}),
    /**
     * The setup assistant (architecture 5.7, N121; P4 of docs/18). [proposta] Both keys are what
     * the assistant proposes; the Producer changes them in the `executors` step or by hand later.
     */
    setup: z
      .strictObject({
        /**
         * The cap the `executors` step proposes for an API account that got an Executor and was
         * given no cap (5.6: an API account should always have one). A step may answer a cap of its
         * own, or `null` in both fields for "no cap".
         */
        suggested_budget: z
          .strictObject({
            daily_usd: z.number().gt(0).default(20),
            monthly_usd: z.number().gt(0).default(200),
          })
          .prefault({}),
        /**
         * What `confirm` writes of the lists of the roles: `explicit` writes `roles.<role>.executors`
         * for every role (what the Producer saw at the review stays as it is even if the preset
         * changes later); `preset` writes only `roles.preset` and the Executors, and the lists keep
         * following the preset.
         */
        role_lists: z.enum(SETUP_ROLE_LIST_MODES).default('explicit'),
        /**
         * [proposta] (N333) How a model name of the preset (`codex-sol`) finds the model the
         * catalog of the account lists: `newest` takes an id equal to the family, else the newest
         * id with the family as a word (`gpt-6.2-sol`); `exact` only the equal id. The table
         * `executors.aliases` comes first in both.
         */
        preset_match: z.enum(PRESET_MATCH_MODES).default('newest'),
        /**
         * [proposta] (N334, 2026-11-26) What the assistant does when layer 3 (the sandbox) is
         * missing and `security.unenforced` is `refuse`, a combination in which the Director does
         * not open: `ask` (default) adds the step `security` to the first run, which explains the
         * risk and asks whether to write `security.unenforced: warn`; `never` does not ask (the
         * review still says the Director will not open here).
         */
        unenforced_prompt: z.enum(SETUP_UNENFORCED_PROMPT_MODES).default('ask'),
      })
      .prefault({}),
    /**
     * The logon service of the daemon (`ot service`; Phase 10, P3; architecture 5.21, 10). [proposta]
     * - `restart`: `on_failure` (default) starts the daemon again when it exits with an error, `always`
     *   also when it exits cleanly, `never` leaves it stopped. The Windows Task Scheduler has no
     *   restart after a clean exit, so there `always` behaves as `on_failure` (the install says so);
     *   on macOS, `autostart: manual` writes no restart rule.
     * - `autostart`: `logon` (default) registers the service and turns its trigger on; `manual`
     *   registers it without the trigger (`ot service start` or `ot tui` starts it).
     * - `console`: only on Windows. `hidden` (default) runs the daemon without a console window;
     *   `visible` runs it directly, so the window shows (and the daemon stops if it is closed).
     * It is read by `ot service install`: a change applies at the next install.
     *
     * The service without a login (Phase 10b, P2; docs/31; architecture 5.21). [proposta] the keys:
     * - `autostart: boot` starts the service when the machine starts, with nobody logged in. The
     *   backends of each system arrive in the steps P2a to P2c: until then `ot service install`
     *   refuses `boot`.
     * - `elevate`: `run` (default, the owner's choice, D5) asks for the administrator when the
     *   install needs it (`pkexec` or `sudo`, UAC, `sudo` or the dialog of `osascript`); `print`
     *   only prints the command to run and ends with its own exit code.
     * - `elevate_timeout`: how long the request for the administrator waits for the answer of the
     *   person (default `2m`). Past it the request fails (`service.elevation_failed`).
     * - `windows_logon` (N369): `s4u` (default) logs the task on without a stored password;
     *   `password` asks for the Windows password once and hands it to the Task Scheduler.
     * - The real service of Windows (Phase 12, P23c; N413; [proposta]; read by `ot service install`
     *   with `autostart: boot`): `windows_mode` (`auto` default, `task`, `scm`: see
     *   {@link SERVICE_WINDOWS_MODES}); `windows_scm_host_path` (the absolute path of
     *   `ot-service-host.exe`; unset, beside `ot.exe`, then in `native/windows-service-host/target`
     *   of the checkout; set, only this path is tried); `windows_scm_password_env` (the NAME of the
     *   variable that holds the password of the account for an install with no terminal; default
     *   `OT_SERVICE_PASSWORD`; the password is never a key, an argument or a line of a log);
     *   `windows_scm_start` (`delayed` default, or `immediate`); `windows_scm_stop_timeout` (how long
     *   the service waits for the daemon after `POST /v1/daemon/stop` before ending it, `30s`,
     *   from `1s` to `5m`).
     * - `linux_scope` (N370): `user_linger` (default) keeps the `systemd --user` unit and turns
     *   `linger` on; `system` writes a unit in `/etc/systemd/system` with `User=`.
     * - `macos_scope` (N370): `launch_daemon` (default) writes a LaunchDaemon with `UserName`;
     *   `launch_agent` keeps the LaunchAgent, which comes up with the login. [proposta] The scope
     *   changes nothing while `autostart` is not `boot`: the service is the user's own then.
     * - `unattended_subscriptions` (N373): see {@link SERVICE_UNATTENDED_SUBSCRIPTIONS_MODES}.
     *   [proposta] Read at the install in `boot` mode (the acknowledgement of `require_ack`) and by
     *   the daemon that came up with no session (the profile filter of `api_only`); with `allow`
     *   (default) nothing changes. Only the key is here: the behavior of the two other modes is the
     *   follow-up of docs/31 (D12).
     */
    service: z
      .strictObject({
        restart: z.enum(SERVICE_RESTART_MODES).default('on_failure'),
        autostart: z.enum(SERVICE_AUTOSTART_MODES).default('logon'),
        console: z.enum(SERVICE_CONSOLE_MODES).default('hidden'),
        elevate: z.enum(SERVICE_ELEVATE_MODES).default('run'),
        elevate_timeout: DurationSchema.prefault('2m'),
        windows_logon: z.enum(SERVICE_WINDOWS_LOGON_MODES).default('s4u'),
        windows_mode: z.enum(SERVICE_WINDOWS_MODES).default('auto'),
        windows_scm_host_path: z
          .string()
          .min(1)
          .refine((path) => win32Path.isAbsolute(path), 'expected an absolute Windows path')
          .optional(),
        windows_scm_password_env: z
          .string()
          .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'expected the name of an environment variable')
          .default('OT_SERVICE_PASSWORD'),
        windows_scm_start: z.enum(SERVICE_SCM_START_MODES).default('delayed'),
        windows_scm_stop_timeout: DurationSchema.refine(
          (ms) => ms >= 1_000 && ms <= 300_000,
          'expected a duration from 1s to 5m',
        ).prefault('30s'),
        linux_scope: z.enum(SERVICE_LINUX_SCOPE_MODES).default('user_linger'),
        macos_scope: z.enum(SERVICE_MACOS_SCOPE_MODES).default('launch_daemon'),
        unattended_subscriptions: z.enum(SERVICE_UNATTENDED_SUBSCRIPTIONS_MODES).default('allow'),
      })
      .prefault({}),
    /**
     * What `ot tui` does before it opens when no daemon is running (Phase 10, P3; architecture 10).
     * [proposta]
     * - `start_daemon`: `service` (default) starts the logon service, and starts a daemon child of
     *   the user's own when the service is not installed; `child` always starts the child; `off`
     *   starts nothing (the interface says there is no daemon, as before).
     * - `start_timeout`: how long it waits for the daemon to publish its API (default `15s`).
     * The child is detached: it stays when the interface closes, as the service would.
     */
    tui: z
      .strictObject({
        start_daemon: z.enum(TUI_START_DAEMON_MODES).default('service'),
        start_timeout: DurationSchema.prefault('15s'),
      })
      .prefault({}),
    log: z
      .strictObject({
        level: z.enum(LOG_LEVELS).default('info'),
        destination: z.enum(LOG_DESTINATIONS).default('file'),
        /**
         * The rotation of `daemon.log` (Phase 8, P8; [proposta]). `mode: size` (default): when the
         * file would pass `max_mb` it becomes `daemon.log.1` (the older copies move up) and a new
         * file starts; `keep` copies stay (`0`: none, the full file is dropped); `off`: it grows.
         */
        rotate: z
          .strictObject({
            mode: z.enum(LOG_ROTATE_MODES).default('size'),
            max_mb: z.int().min(1).max(10_240).default(20),
            keep: z.int().min(0).max(100).default(5),
          })
          .prefault({}),
      })
      .prefault({}),
    updates: UpdatesConfigSchema.prefault({}),
    /**
     * The faults of the chaos tests (Phase 11, P1; docs/23). [proposta]
     * - `inject`: `off` (default) makes every crash point and fail point do nothing; `env` reads
     *   `OT_TEST_CRASH_AT` and `OT_TEST_FAULT`; `plan` reads the JSON file `plan_file`. In the
     *   release build the value is ignored and the points always do nothing (as `OT_TEST_MIGRATION`).
     * - `plan_file`: the plan of `inject: plan`, relative to the data directory (or absolute).
     * It exists for the tests and for the manual roteiro of the owner; a normal install never sets it.
     */
    faults: z
      .strictObject({
        inject: z.enum(FAULT_INJECT_MODES).default('off'),
        plan_file: z.string().min(1).default(DEFAULT_FAULT_PLAN_FILE),
      })
      .prefault({}),
    /**
     * The full disk (Phase 11, P5; N279; `disk/settings.ts` has the long text of each key).
     * - `on_full`: `pause` (default, N279), `stop` or `continue`.
     * - `min_free`: the free space below which the disk counts as full, or `off`. [proposta]
     * - `notify`: `once` (default), `every_hour` or `off`. [proposta]
     * - `check_every`: how often the space is read and the way back is tried. [proposta]
     */
    disk: z
      .strictObject({
        on_full: z.enum(DISK_ON_FULL_MODES).default('pause'),
        min_free: z
          .union([z.literal('off').transform(() => null), SizeSchema])
          .prefault(DEFAULT_DISK_MIN_FREE),
        notify: z.enum(DISK_NOTIFY_MODES).default('once'),
        check_every: DurationSchema.prefault(DEFAULT_DISK_CHECK_EVERY),
      })
      .prefault({}),
    /**
     * The schedule (Phase 9b, docs/30). The keys of P4 (D6/N361), P5, P6, P7 and P9 are here.
     * - `preset` ([proposta], P6, N13; default `balanced`): `balanced` (missed window 12h, quota
     *   deadline 6h), `conservative` (2h, 2h) or `relaxed` (24h, until the reset, no cap). It fills
     *   `missed.window` and `quota.max_delay` when they are absent; see `scheduler/policy.ts`.
     * - `missed` ([proposta], P6): what the daemon does with a moment it found already past (it was
     *   off, or the computer slept). `window` (default from the preset): up to how late a moment still
     *   runs; later than that it is skipped and recorded. `mode` (default `run_once`): `run_once` runs
     *   the latest missed moment only, `skip` never runs a missed moment, `run_all` runs each one, one
     *   after the other. `grace` (default `1m`): lateness below it is not a miss. `max_moments`
     *   (default 100): the most moments one catch-up counts.
     * - `overlap` ([proposta], P6; default `skip`): when the last run of the schedule is still going,
     *   `skip` records the moment and runs nothing, `queue` runs it when the last one ends, `replace`
     *   cancels the last one and runs the new one.
     * - `quota.max_delay` ([proposta], P6; default from the preset, or `unlimited`): how long a run
     *   waits for the quota to come back; after it the moment is skipped and the owner is notified.
     * - `check_every` ([proposta], P6; default `10s`): the longest the loop sleeps; it also reads the
     *   runs that ended, the quota and the deferred moments.
     * - `keep_awake` (default `while_running`): see {@link KEEP_AWAKE_MODES}; the machine is held
     *   awake only while a scheduled workflow runs, and `off` never asks the system for it.
     * - `keep_awake_startup_check` ([proposta], default `500ms`; `0` does not wait): how long the
     *   daemon watches the system command after it starts, to tell a refusal from a hold.
     * - `keep_awake_release_grace` ([proposta], default `5s`): the wait between the polite signal and
     *   the forced kill when the hold is given back.
     * - `unattended_decision` ([proposta], P7, architecture 5.15, N13 and N30): what a scheduled task
     *   does with a question nobody answers; see `unattended/config.ts`.
     * - `os_trigger` ([proposta], P9, N358): `next_due` (default) keeps one trigger in the operating
     *   system (a timer of `systemd --user`, a task of the Task Scheduler, a LaunchAgent) that runs
     *   `ot run` at the next moment of any schedule, and writes it again when that moment changes;
     *   `per_task` keeps one for each active schedule; `off` keeps none and removes the ones left.
     *   A schedule may say its own mode in `rules.os_trigger`.
     * - `budget` (Phase 9b, P5, [proposta] all of it): the limits of the runs of the workflow engine.
     *   `budget.max_duration` and `budget.usd` are the ceiling of a SCHEDULED run whose definition
     *   has no `limits` of that kind; absent, the preset (`balanced`) gives 1 h and US$ 5
     *   (`resolveScheduleCeiling`, `workflows/limits.ts`). `budget.combine` (default `min`): how the
     *   `limits` of the definition and this ceiling become the limits of the run, see
     *   {@link SCHEDULE_LIMIT_COMBINE_MODES}. The scheduler (P6) reads them; the engine only holds a
     *   run to the limits it is given.
     */
    schedule: z
      .strictObject({
        preset: z.enum(SCHEDULE_PRESET_NAMES).default('balanced'),
        missed: z
          .strictObject({
            window: DurationSchema.optional(),
            mode: z.enum(SCHEDULE_MISSED_MODES).default('run_once'),
            grace: DurationSchema.prefault('1m'),
            max_moments: z.number().int().min(1).max(1000).default(100),
          })
          .prefault({}),
        overlap: z.enum(SCHEDULE_OVERLAP_MODES).default('skip'),
        quota: z
          .strictObject({
            max_delay: z
              .union([z.literal('unlimited').transform(() => null), DurationSchema])
              .optional(),
          })
          .prefault({}),
        check_every: DurationSchema.refine((value) => value >= 1000 && value <= 3_600_000, {
          message: 'schedule.check_every must be between 1s and 1h',
        }).prefault('10s'),
        unattended_decision: UnattendedDecisionConfigSchema,
        os_trigger: z.enum(SCHEDULE_OS_TRIGGER_MODES).default('next_due'),
        keep_awake: z.enum(KEEP_AWAKE_MODES).default(DEFAULT_KEEP_AWAKE_MODE),
        keep_awake_startup_check: z
          .union([z.literal(0), DurationSchema])
          .refine((value) => value <= KEEP_AWAKE_WAIT_MAX_MS, {
            message: 'schedule.keep_awake_startup_check must be 1m or less',
          })
          .prefault(DEFAULT_KEEP_AWAKE_STARTUP_CHECK),
        keep_awake_release_grace: DurationSchema.refine(
          (value) => value <= KEEP_AWAKE_WAIT_MAX_MS,
          {
            message: 'schedule.keep_awake_release_grace must be 1m or less',
          },
        ).prefault(DEFAULT_KEEP_AWAKE_RELEASE_GRACE),
        budget: z
          .strictObject({
            max_duration: DurationSchema.optional(),
            usd: z.number().positive().optional(),
            combine: z.enum(SCHEDULE_LIMIT_COMBINE_MODES).default('min'),
          })
          .prefault({}),
      })
      .prefault({}),
    /**
     * The orphan temporaries of the atomic writes (Phase 11, N306, continuation; [proposta] the whole
     * block). A process killed between the write of `<file>.<pid>.<hex>.tmp` and its rename leaves it.
     * - `cleanup` (default `pid`): `pid` removes a temporary whose pid is not a live process; `age`
     *   removes one older than `max_age`, whatever its pid says (for a folder that processes of other
     *   machines or containers write, where a pid means nothing); `off` removes nothing.
     * - `max_age` (default `1h`; from `1m` to `30d`): the age of `age`. Ignored by the other modes.
     * Only the names of the daemon's own files, in their exact shape, are ever touched. The key is read
     * when the daemon starts; the applier, the CLI and the TUI use the default.
     */
    temporaries: z
      .strictObject({
        cleanup: z.enum(TEMPORARY_CLEANUP_MODES).default(DEFAULT_TEMPORARY_CLEANUP_MODE),
        max_age: DurationSchema.refine(
          (value) => value >= TEMPORARY_MAX_AGE_MIN_MS && value <= TEMPORARY_MAX_AGE_MAX_MS,
          { message: 'temporaries.max_age must be between 1m and 30d' },
        ).prefault('1h'),
      })
      .prefault({}),
  })
  .refine(
    (config) => !(hasSecretPathEntries(config.security) && hasSecretPathEntries(config.browser)),
    {
      path: ['browser', 'secret_paths'],
      message:
        'browser.secret_paths is an alias of security.secret_paths: write the list in one of them, not in both',
    },
  )
  .superRefine((config, ctx) => {
    const problem = scenarioFlowProblem(config);
    if (problem !== undefined)
      ctx.addIssue({ code: 'custom', path: ['scenario', 'flow'], message: problem });
  });

/** Whether a block with a `secret_paths` key (`security`, `browser`) has an entry in it. */
function hasSecretPathEntries(block: {
  readonly secret_paths: { readonly add: readonly string[]; readonly remove: readonly string[] };
}): boolean {
  return block.secret_paths.add.length > 0 || block.secret_paths.remove.length > 0;
}

/**
 * The `add` and `remove` of the one list of secret paths (architecture 5.19): `security.secret_paths`,
 * or its alias `browser.secret_paths` when that is where the owner wrote it. The schema refuses both.
 */
export function secretPathEntries(config: Pick<DaemonConfig, 'security' | 'browser'>): {
  readonly add: readonly string[];
  readonly remove: readonly string[];
} {
  return hasSecretPathEntries(config.security)
    ? config.security.secret_paths
    : config.browser.secret_paths;
}

/** What a user may write (every key optional). */
export type DaemonConfigInput = z.input<typeof DaemonConfigSchema>;
/** The validated configuration with every default filled in. */
export type DaemonConfig = z.output<typeof DaemonConfigSchema>;
export type BackupSettings = DaemonConfig['backup'];

/** Message that points at the key, e.g. `backup.keep_days: Too small: ...`. */
export function describeZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.map(String).join('.');
      return path === '' ? issue.message : `${path}: ${issue.message}`;
    })
    .join('; ');
}

/** Parses the text of a `config.yaml`. `source` only names the file in the messages. */
export function parseConfig(text: string, source = 'config.yaml'): DaemonConfig {
  let raw: unknown;
  try {
    // YAML 1.2 (the library default): `03:00` stays a string, `no` stays a string.
    raw = parseYaml(text);
  } catch (error) {
    const detail = error instanceof YAMLParseError ? error.message : String(error);
    throw new InvalidInput(`${source}: not valid YAML: ${detail}`, { cause: error });
  }
  // An empty file (or only comments) parses as null: same as no file.
  const parsed = DaemonConfigSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new InvalidInput(`${source}: ${describeZodError(parsed.error)}${movedKeyHint(raw)}`, {
      cause: parsed.error,
    });
  }
  return parsed.data;
}

/**
 * [proposta] When the file still has `workflows.packages` (Phase 11b), says where it went: Phase
 * 11c moved it to `bundles.packages`, and `max_workflows` to `bundles.sections.workflows`.
 */
function movedKeyHint(raw: unknown): string {
  if (typeof raw !== 'object' || raw === null) return '';
  const workflows = (raw as Record<string, unknown>).workflows;
  if (typeof workflows !== 'object' || workflows === null || !('packages' in workflows)) return '';
  return ' (workflows.packages is now bundles.packages; max_workflows is now bundles.sections.workflows.max_workflows)';
}

/** Reads `config.yaml`; a missing file is the default configuration. */
export async function loadConfig(configPath: string): Promise<DaemonConfig> {
  let text: string;
  try {
    text = await readFile(configPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return parseConfig('', configPath);
    throw new InvalidInput(`Cannot read ${configPath}: ${String(error)}`, { cause: error });
  }
  return parseConfig(text, configPath);
}

/**
 * `K` of a client: `pool.<client>.sessions_per_process` (default 6 for Codex, 4 for OpenCode, N74),
 * or else the global `pool.sessions_per_process` for a client without one (Claude Code).
 */
export function sessionsPerProcessOf(pool: DaemonConfig['pool'], client: ClientId): number {
  return pool[client].sessions_per_process ?? pool.sessions_per_process;
}

/** `session_mb` of a client (`pool.<client>.session_mb`): a number of MB, or `auto`. */
export function sessionMbOf(pool: DaemonConfig['pool'], client: ClientId): number | 'auto' {
  return pool[client].session_mb;
}
