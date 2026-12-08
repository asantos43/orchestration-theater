// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the `daemon.notice`, `recovery.notice` and `scenario.notice` events (Phase 5, P24,
 * N146 and N149). Registered in `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1. Every
 * payload is a strict object. The owner's order of 2026-11-18: a situation the daemon only wrote to
 * the log is also an event, so hooks and plugins can extend the platform; the log line stays.
 * [proposta] The names, the kinds and the fields below.
 *
 * Text rule: `subject` and `detail` are short texts in English (`detail` is masked and cut by the
 * daemon with `eventErrorText`), never a credential, a token or a path of the secret list.
 */

const subject = z.string().min(1).max(256).nullable();
const detail = z.string().min(1).max(512).nullable();

/**
 * What a `daemon.notice` tells: the state of the daemon itself at start-up or while it runs.
 * - `vault_locked`: the vault stays locked (no prompt, or no master password given);
 * - `vault_wrong_password`: a wrong master password (`detail` says which try);
 * - `vault_fallback` (N323; [proposta]): `adapters.vault: auto` found no system keyring (no Secret
 *   Service, no access to the store) and uses the encrypted file instead (`subject`: `keyring`;
 *   `detail`: why the keyring could not be used). A locked keyring is not a fallback: it is used.
 * - `backup_unsupported`: the store cannot make copies, so the scheduled backups are off;
 * - `deprecated_config`: a configuration key that still works and has a new place;
 * - `execution_off`: the execution of attempts is off (`subject`: `no_launcher` or `no_client`);
 * - `sandbox_unavailable`: layer 3 is not there, so `writeScope` and `network` have no guarantee;
 * - `protection_reduced` (N334, 2026-11-26; [proposta]): told right after `sandbox_unavailable`,
 *   with what `security.unenforced` makes of it (`subject`: `refuse`, `warn` or `allow`; `detail`:
 *   with `refuse` the Director and every session that needs the layer do not open; with `warn` or
 *   `allow` they open with the protection reduced);
 * - `sandbox_nested`: `clients.codex.inner_sandbox: nested` weakens the write denies of the sandbox;
 * - `client_not_found`: a client is enabled by force and its executable is not in `PATH`
 *   (`subject`: the client id);
 * - `client_added` (P18, N321; [proposta]): a search for the clients after the start (the setup
 *   assistant opened, an account is being added, or the R key) found a client the pool did not
 *   have, and it was added without a restart (`subject`: the client id; `detail`: why it is on);
 * - `client_path_unreadable` (P18, N321; [proposta]): on Windows, with `clients.detection.path:
 *   merge`, the `Path` of the registry could not be read (`subject`: the registry key); the search
 *   goes on with the `PATH` the daemon got;
 * - `client_redetect_failed` (P18, N321; [proposta]): a search for the clients that the assistant
 *   or a new account started by itself failed (`detail`: the error); the call goes on with the
 *   clients the pool has;
 * - `client_warning`: the adapter of a client warned (`subject`: the client id; `detail`: the kind of
 *   the warning of N69 and its text);
 * - `browser_warning`: the browser adapter warned;
 * - `cross_check_unsatisfiable` (P15b, N150): with `selection.cross_check` strict, the list of the
 *   Reviewer or of the Critic (`subject`: the role) has Executors of one provider only (or, with
 *   `other_model`, of one model), so the cross-review cannot be met and falls to the provider of
 *   the work (`detail` says which mode and what the fall takes);
 * - `account_rotated` (P26, N157): `profiles.rotate_on_exhaustion.<provider>` is `on` and a
 *   subscription account of that provider ran out, so the work passed to another account of the
 *   same provider (`subject`: the role; `detail`: the provider, the profile that ran out and the
 *   profile that took the work; the envelope carries the play and the attempt) [proposta];
 * - `telemetry_receiver_unavailable` (P2 of Phase 8, N212): the OTLP receiver could not listen
 *   (`telemetry.receiver.port` is taken, or the system refused), so the clients start without
 *   telemetry; the daemon goes on (`subject`: `receiver`; `detail`: the reason, no token) [proposta].
 * - `telemetry_vault_unreadable` (N331; [proposta]): the redaction of the telemetry could not read
 *   the vault (most often it is locked), so the values it already had stand (`subject`: `vault`;
 *   `detail`: why). Told as `telemetry.vault_warning` says: once and again when the reason changes
 *   (`on_change`, the default), at each refresh (`every`), or not at all (`off`).
 * - `daemon_spans_failed` (Phase 8, P4, N214; [proposta]): the projector of the spans of the daemon
 *   could not read the log or write the base (`subject`: what failed; `detail`: why). It is told once
 *   per episode and the projector tries again; the orchestration does not depend on it.
 * - `analysis_failed` (Phase 8, P9, N55; [proposta]): the build of the daily aggregates failed for
 *   a day (`subject`: the day, `YYYY-MM-DD`, or `retention`; `detail`: why). The schedule tries the
 *   day again at the next start and at the next rollover; the raw telemetry stays where it is.
 * - `telemetry_purge_failed` (Phase 8, P8, N216; [proposta]): the purge of the raw telemetry could
 *   not run (`subject`: `purge` or `compact`; `detail`: why). The next pass tries again; the base
 *   keeps what it has.
 * - `telemetry_purge_blocked` (Phase 8, P8; [proposta]): the telemetry base is over a limit
 *   (`telemetry.retention.max_mb` or `.days`) and the purge may not remove more: the daily
 *   aggregates do not cover the oldest days yet (`subject`: `size` or `age`; `detail`: the numbers
 *   and the reason). Nothing is removed past the last day the aggregates cover.
 * - `log_rotate_failed` (Phase 8, P8; [proposta]): `daemon.log` could not be rotated (`subject`:
 *   `daemon.log`; `detail`: why). The daemon writes on to the same file and tries again later.
 * - `update_rejected` (Phase 10, P7; architecture 5.21; [proposta]): a new version was refused
 *   because it could not be trusted (`subject`: the version, or `none`; `detail`: the reason
 *   code of `daemon.update`). Nothing of it stays on disk. The same fact is the `daemon.update`
 *   event with `phase: rejected`; this notice is what reaches the global chat.
 * - `update_applied`, `update_rolled_back`, `update_failed`, `update_ask` (Phase 10, P8;
 *   [proposta]): what the global chat is told about the application of a version (`subject`: the
 *   version). `update_applied`: the new version came up and held (`detail`: the previous one).
 *   `update_rolled_back`: it did not, and the previous one is back (`detail`: the reason code of
 *   `daemon.update`). `update_failed`: it did not come up and `updates.rollback: off` left the
 *   state as it is (`detail`: the reason). `update_ask`: the `max_wait` of `idle` ended and the
 *   Producer chooses, by `POST /v1/updates/apply`, between `park` ("estaciona e aplica") and
 *   `wait` ("espera mais") (`detail`: the two options, `park|wait`).
 * - `update_no_expiry` (Phase 11, P8a; [proposta]): the manifest of the version that was acted on has
 *   no `expires` (a release made before the field existed), so it never runs out (`subject`: the
 *   version; `detail`: `updates.manifest_expiry`). With `require` it is refused instead
 *   (`update_rejected`, reason `bad_manifest`).
 * - `update_untrusted_journal` (Phase 11, P8a; [proposta]): the journal of an update, the file the
 *   applier and the daemon share, did not pass the checks (owner, permissions, a manifest signed by
 *   the embedded key that names the executable it points to), so nothing was done with it
 *   (`subject`: the version it names, or `none`; `detail`: the reason, `file`, `no_proof`,
 *   `proof_mismatch`, `bad_signature`, ...).
 * - `update_needs_elevation` (Phase 12, P23b; N413; [proposta]): the version is ready, but this is an
 *   install for all users on Windows, whose update runs the new `setup.exe` as the administrator
 *   (UAC), and `updates.elevation` says it is not done by itself (`subject`: the version; `detail`:
 *   `prompt`, which waits for the Producer to ask with `POST /v1/updates/apply`, or `never`, which
 *   never asks: the setup is run by hand). A refused UAC and a setup that failed are `update_failed`
 *   (`detail`: `elevation_denied`, `elevation_failed` or `setup_failed`).
 * - `update_setup_warning` (Phase 12, P23b; N413; [proposta]): the new setup.exe ended with the code
 *   of a warning (24 to 26: the service with no login was not whole), so the version is in place
 *   (`update_applied` is told too) but something is left to do (`subject`: the version; `detail`: the
 *   exit code of the setup).
 * - The desktop app in the update (Phase 13, P8; docs/33; [proposta]); `subject` is the version:
 *   - `update_desktop_busy`: the app is open and `app.desktop.update_restart` keeps it so (`detail`:
 *     `next_start`, the swap waits for the app to be closed), or it was asked to quit and did not in
 *     time (`detail`: `timeout`; the update is `daemon.update` `failed` with `desktop_busy`);
 *   - `update_desktop_missing`: the manifest brings the app, the installation has it, and its folder
 *     was not there when the swap needed it, so the daemon was updated alone (`detail`: where it
 *     was missed: `swap`, `staging`);
 *   - `update_desktop_rollback_failed`: the daemon went back to the old version and the app folder
 *     could not be put back, so the app stays at the new one (`detail`: the code of the error);
 *   - `update_desktop_relaunch_failed`: the app was open before the swap and could not be opened
 *     again (`detail`: the code of the error).
 * - The web interface in the update (Phase 13, P7b; [proposta]); `subject` is the version. The web never
 *   holds the swap of the daemon, so each of these is told with the daemon in place:
 *   - `update_web_not_placed`: the web of the release could not be taken out of its archive or put in
 *     place, so the web that was there (if any) stays (`detail`: `swap`);
 *   - `update_web_rollback_failed`: the daemon went back to the old version and the old web folder could
 *     not be put back, so the web stays at the new one (`detail`: `restore`).
 * - The managed ACP adapters (Phase 10, P13; N254 revised; [proposta]); `subject` is the adapter
 *   (`claude-agent-acp`, `codex-acp`) and `detail` says the rest:
 *   - `adapter_installing`: the official client is on `PATH`, the adapter is not installed and
 *     `clients.adapters.install` is `auto`, so the download of the pinned version has started
 *     (`detail`: the version and the registry);
 *   - `adapter_installed`: the install finished (`detail`: the version and where);
 *   - `adapter_install_failed`: it did not (`detail`: the code and the reason; nothing is left
 *     half-installed);
 *   - `adapter_missing`: the client is on `PATH`, the adapter is not installed, and the mode
 *     (`ask`, `command` or `off`) does not install it by itself (`detail`: what to run);
 *   - `adapter_fallback`: `clients.<id>.adapter: managed` could not be used and the one in `PATH`
 *     runs instead (`detail`: why);
 *   - `disk_full` (Phase 11, P5, N279): a write found no room (the database, the log, a backup) or
 *     the free space went below `disk.min_free`; `subject` is the area, `detail` what the daemon
 *     does about it (`disk.on_full`: it pauses new plays, stops, or goes on). Told as `disk.notify`
 *     says; with `off` it is only logged;
 *   - `disk_recovered`: the space came back; the daemon went back to work (the plays the full disk
 *     had stopped were resumed).
 * - The code host of the deliveries (Phase 11, P13, N289; [proposta]):
 *   - `delivery_without_pr`: a delivery ended with no host to open the pull request (`adapters.code_host`
 *     is `none`, or `auto` found no GitHub remote or no credential); the work is on the local branch
 *     (`subject`: the branch; `detail`: why there is no host);
 *   - `code_host_unavailable`: `adapters.code_host: github` could not be built (`detail`: why), and
 *     the deliveries end as with `none`.
 * - `issue_tracker_unavailable` (Phase 11b, P7, N313; [proposta]): `adapters.issue_tracker: github`
 *   could not be built (`detail`: why); the workflow steps that need issues find no tracker.
 * - `temporary_cleanup_failed` (Phase 11, N306; [proposta]): a temporary file a killed process left
 *   (`<file>.<pid>[.<hex>].tmp` of any file written by "a temporary, then a rename": `daemon-id`,
 *   `api-token`, `api.json`, `config.yaml`, `plugins.json`, the layout, the ATIF export, the journal
 *   of an update, the profile shims, or `.<addon>.<pid>.<hex>.tmp` of an extracted native addon) could
 *   not be removed (`subject`: the file name; `detail`: why). The write or the start goes on; the file
 *   stays, and the next cleaning tries again (by the `temporaries` key of the config).
 * - `workflow_migration_failed` (Phase 11b, P10b; [proposta]): a version of a workflow was activated,
 *   but asking the migration of its open runs failed (`workflows.running_on_change: migrate_at_safe_point`;
 *   `subject`: the workflow and the version; `detail`: why). The activation stands, and the runs stay
 *   where they are (as with `pin`); `activate` again asks it again.
 * - `no_session` (Phase 10b, P2; architecture 5.21; [proposta]): the daemon came up with no user
 *   session (a machine started with nobody logged in, the service of `service.autostart: boot`).
 *   `subject` is the system (`linux`, `windows` or `macos`) and `detail` the signal that told it
 *   (for example `no XDG_SESSION_ID and no session in loginctl`). The daemon goes on: it is the
 *   case the service without a login exists for; the notice is for hooks and plugins.
 * - `admission_ram_unknown` (N378, 2026-11-30; [proposta]): the free RAM could not be read, `pool.max_sessions`
 *   is `unlimited` and `pool.admission.unknown_ram` is `admit`, so the admission fell to the safety net
 *   `pool.admission.fallback_max_sessions` (`subject`: `pool.admission.fallback_max_sessions`; `detail`:
 *   the ceiling). Told once per episode: again only after the RAM was read and was lost again.
 * - `admission_unbounded` (N378, 2026-11-30; [proposta]): at start-up, `pool.admission.mode` is `slots`
 *   and `pool.max_sessions` is `unlimited`, so nothing limits the sessions but the safety net
 *   `pool.admission.fallback_max_sessions` (`subject`: `pool.max_sessions`; `detail`: what to set).
 * - `vault_credential_missing` and `vault_credential_failed` (Phase 10b, P3; `vault.unlock:
 *   service_credential`; [proposta]): the daemon asked the source of the system for the password
 *   of the encrypted-file vault before the prompt, and it found none (`missing`) or could not use
 *   it (`failed`: the source did not answer, or the password it gave does not open the vault).
 *   `subject` is the mechanism (`systemd-creds`, `dpapi`, `system-keychain`) and `detail` the
 *   reason, never the password. The daemon goes on to the prompt, which with no terminal ends in
 *   `vault_locked`; `ot vault seal` writes the credential.
 * - `os_trigger_off` (Phase 10b, P4; docs/31, D11; [proposta]): the wake-up trigger of the operating
 *   system (`schedule.os_trigger`) is off because the daemon runs as a service with no login and
 *   the system cannot hold it there: `service.linux_scope: system` and `service.macos_scope:
 *   launch_daemon` (a timer or LaunchAgent of the user needs the user's own manager),
 *   `service.windows_logon: password` (the daemon has no password to give the Task Scheduler), or
 *   the Task Scheduler refused the task of the S4U logon for lack of rights. `subject` is the key
 *   that decided it, `detail` says what happens (the scheduler of the daemon fires the schedules
 *   while it is up; a sleeping computer is not woken). Told once per reason.
 * - `web_dist_missing` (Phase 12, P4; docs/32, D4; [proposta]): `web.serve` is `daemon` but the folder
 *   of the built web interface was not found (`web.dist_dir` unset and no `dist` beside the binary or
 *   in the checkout, or the one named has no `index.html`), so `/` answers a plain "web not built"
 *   page (`subject`: `web.dist_dir`; `detail`: where it looked). The API and the TUI are not affected.
 * - `scm_*` (Phase 12, P23c; N413; [proposta] the names): the real Windows service in the SCM.
 *   `scm_password_changed` (the password the SCM keeps for the account was changed), `scm_fallback`
 *   (`service.windows_mode: auto` used the boot task: no host, no password source, or the host failed;
 *   `subject` is the reason), `scm_warning` (a part of the step did not happen: the right to log on as
 *   a service, the failure actions, the delayed start; `subject` is what), `scm_failed` (a step of the
 *   service in the SCM did not happen; `subject` is the verb), and the four of the host itself, told
 *   at the next start of the daemon from `service/scm-pending.jsonl`: `scm_daemon_exited` (the daemon
 *   ended on its own), `scm_stop_forced` (the stop ended it by force), `scm_stop_request_failed`
 *   (`POST /v1/daemon/stop` failed) and `scm_spawn_failed` (the daemon could not be started). Never a
 *   password in `detail`.
 * - `builtin_workflow_not_replaced` (owner's decision of 2026-11-28; [proposta] the name): at start-up
 *   the content of a ready workflow (`source: builtin`) differs from the one saved under the same
 *   `id@version`, and it was not replaced (`subject`: the workflow and the version; `detail`: why,
 *   `workflows.builtin.on_change: keep`, or a live run was born in that version). The old content
 *   stays and the start-up goes on.
 */
export const DAEMON_NOTICE_KINDS = [
  'vault_locked',
  'vault_wrong_password',
  'vault_fallback',
  'backup_unsupported',
  'deprecated_config',
  'execution_off',
  'sandbox_unavailable',
  'protection_reduced',
  'sandbox_nested',
  'client_not_found',
  'client_added',
  'client_path_unreadable',
  'client_redetect_failed',
  'client_warning',
  'browser_warning',
  'cross_check_unsatisfiable',
  'account_rotated',
  'telemetry_receiver_unavailable',
  'telemetry_vault_unreadable',
  'daemon_spans_failed',
  'analysis_failed',
  'telemetry_purge_failed',
  'telemetry_purge_blocked',
  'log_rotate_failed',
  'update_rejected',
  'update_applied',
  'update_rolled_back',
  'update_failed',
  'update_ask',
  'update_no_expiry',
  'update_untrusted_journal',
  'update_needs_elevation',
  'update_setup_warning',
  'update_desktop_busy',
  'update_desktop_missing',
  'update_desktop_rollback_failed',
  'update_desktop_relaunch_failed',
  'update_web_not_placed',
  'update_web_rollback_failed',
  'adapter_installing',
  'adapter_installed',
  'adapter_install_failed',
  'adapter_missing',
  'adapter_fallback',
  'disk_full',
  'disk_recovered',
  'delivery_without_pr',
  'code_host_unavailable',
  'issue_tracker_unavailable',
  'temporary_cleanup_failed',
  'workflow_migration_failed',
  'builtin_workflow_not_replaced',
  'no_session',
  'admission_ram_unknown',
  'admission_unbounded',
  'vault_credential_missing',
  'vault_credential_failed',
  'os_trigger_off',
  'web_dist_missing',
  'scm_password_changed',
  'scm_fallback',
  'scm_warning',
  'scm_failed',
  'scm_daemon_exited',
  'scm_stop_forced',
  'scm_stop_request_failed',
  'scm_spawn_failed',
] as const;
export type DaemonNoticeKind = (typeof DAEMON_NOTICE_KINDS)[number];

/**
 * `daemon.notice`: a situation of the daemon (not of a play or a profile) that it used to only log.
 * One written before `daemon.started` waits for it, so the log reads in the order it happened.
 */
export const DaemonNoticePayloadSchema = z.strictObject({
  kind: z.enum(DAEMON_NOTICE_KINDS),
  subject,
  detail,
});

/**
 * What a `recovery.notice` tells: backup and recovery (architecture 5.21) that went worse than
 * planned, and that no other event says.
 * - `backup_rotation_failed`: the new copy is good, but the rotation of the old ones failed;
 * - `backup_telemetry_failed` (P1 of Phase 8): `backup.telemetry: include` and the copy of the telemetry
 *   file failed; the copy of the store is good and carries no telemetry;
 * - `retention_remove_failed`: retention could not remove an old copy (`subject`: its folder name);
 * - `process_not_tracked`: a process a client started is not written down, so the next daemon cannot
 *   find it as an orphan;
 * - `effect_unsettled`: an effect with an intent and no end could not be settled by its verifier, so
 *   the Producer is asked (the play is the `playId` of the envelope);
 * - `direct_orphan_found` (P27, N206; [proposta]): at start-up, the worktree of a direct session
 *   with no live session was found and `direct_session.orphans` leaves it (`subject`: its branch;
 *   `detail`: where it is, under the data folder);
 * - `direct_orphan_removed` (P27): the same worktree was removed, with its branch;
 * - `direct_orphan_failed` (P27): it could not be removed, or it was not safe to remove (a link, a
 *   folder that git does not list, a branch that is not its own), so it was left alone;
 * - `orphan_left` (Phase 11, P3; [proposta]): `recovery.orphans: report` and a client process of the
 *   dead daemon is still alive, left as it is (`subject`: the client; `detail`: its session);
 * - `play_not_started` (Phase 11, P3; [proposta]): a play the dead daemon had created but not started
 *   (it was in NEED) could not be started at the restart (`subject`: the play; `detail`: why).
 * A failed backup is `daemon.backup` with `ok: false`, and the counts of a recovery are
 * `daemon.recovered`: neither is repeated here.
 */
export const RECOVERY_NOTICE_KINDS = [
  'backup_rotation_failed',
  'backup_telemetry_failed',
  'retention_remove_failed',
  'process_not_tracked',
  'effect_unsettled',
  'direct_orphan_found',
  'direct_orphan_removed',
  'direct_orphan_failed',
  'orphan_left',
  'play_not_started',
] as const;
export type RecoveryNoticeKind = (typeof RECOVERY_NOTICE_KINDS)[number];

/** `recovery.notice`: see {@link RECOVERY_NOTICE_KINDS}. The envelope carries `playId` when there is one. */
export const RecoveryNoticePayloadSchema = z.strictObject({
  kind: z.enum(RECOVERY_NOTICE_KINDS),
  subject,
  detail,
});

/**
 * What a `scenario.notice` tells: a situation of a scenario the daemon used to only log.
 * - `ideas_setting_ignored`: a key `ideas.*` of the override of the scenario is not used (`subject`: the problem);
 * - `idea_not_returned`: an idea of a group lost in a restart could not be given back (`subject`: the idea);
 * - `consult_worktree_stayed`: the worktree of a consultant could not be removed;
 * - `consult_files_refused`: the files of a consultant were not merged (`subject`: the branch; `detail`: why);
 * - `conventions_not_confirmed`: the confirmation of the conventions of the project failed;
 * - `direct_worktree_stayed`: the worktree of a direct session could not be removed (P19; `subject`: the branch);
 * - `direct_readonly_written` [proposta] (P15, N390): the folder changed while a readonly direct session ran, under `direct_session.readonly_sandbox: check_writes` (`subject`: the session);
 * - `init_ignored` [proposta] (N332): the `init` of an open was ignored because the folder already is a repository (`subject`: the folder).
 */
export const SCENARIO_NOTICE_KINDS = [
  'ideas_setting_ignored',
  'idea_not_returned',
  'consult_worktree_stayed',
  'consult_files_refused',
  'conventions_not_confirmed',
  'direct_worktree_stayed',
  'direct_readonly_written',
  'init_ignored',
] as const;
export type ScenarioNoticeKind = (typeof SCENARIO_NOTICE_KINDS)[number];

/** `scenario.notice`: see {@link SCENARIO_NOTICE_KINDS}. */
export const ScenarioNoticePayloadSchema = z.strictObject({
  scenarioId: z.string().min(1),
  kind: z.enum(SCENARIO_NOTICE_KINDS),
  subject,
  detail,
});
