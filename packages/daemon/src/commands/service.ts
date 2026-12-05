// SPDX-License-Identifier: MPL-2.0
import { access, rm, stat } from 'node:fs/promises';
import { homedir as osHomedir, userInfo } from 'node:os';
import { isAbsolute, parse, relative, resolve } from 'node:path';
import { hasErrorCode } from '@otheater/core';
import { API_ROUTES } from '@otheater/protocol';
import { isProcessAlive, readApiToken, readDiscovery } from '../api/files.js';
import type { FindExecutable } from '../clients.js';
import type { ApiFetch } from '../commands-api.js';
import { EXIT_FAILED, EXIT_OK, type CommandContext } from '../commands.js';
import { serviceCredentialUnitOf } from '../compose.js';
import { editConfigFile } from '../config-edit.js';
import {
  DaemonConfigSchema,
  loadConfig,
  SERVICE_AUTOSTART_MODES,
  type DaemonConfig,
} from '../config.js';
import { InstanceLock, readLockInfo } from '../instance-lock.js';
import { dataPaths, ensureDataDir, type DataPaths } from '../paths.js';
import type { ServiceElevator } from '../service/elevator-port.js';
import { ServiceElevationError } from '../service/elevation-error.js';
import { ensureDaemon, type DaemonSpawn } from '../service/ensure-daemon.js';
import { appendScmPending, type ScmPendingLine } from '../service/scm-pending.js';
import { daemonCommandOf } from '../service/self-command.js';
import {
  SERVICE_EXIT,
  ScmServiceError,
  ServiceError,
  type ServiceCommand,
  type ServiceInstallContext,
  type ServiceScope,
  type ServiceManager,
  type ServiceSpec,
} from '../service/types.js';
import type { Env } from '../paths.js';

export const SERVICE_ACTIONS = [
  'install',
  'uninstall',
  'status',
  'start',
  'stop',
  // Phase 12, P23c ([proposta]): changes the password the SCM keeps for the account of the service.
  'set-password',
] as const;
export type ServiceAction = (typeof SERVICE_ACTIONS)[number];
export type ServiceAutostart = DaemonConfig['service']['autostart'];

export function isServiceAutostart(name: string): name is ServiceAutostart {
  return (SERVICE_AUTOSTART_MODES as readonly string[]).includes(name);
}

/**
 * Where the service lives (Phase 10b, P2): `system` only in `boot` mode, on Linux with
 * `service.linux_scope: system` and on macOS with `service.macos_scope: launch_daemon`; everywhere
 * else, and in every other mode, `user`. [proposta]
 */
function scopeOf(config: DaemonConfig, platform: NodeJS.Platform): ServiceScope {
  if (config.service.autostart !== 'boot') return 'user';
  if (platform === 'linux') return config.service.linux_scope === 'system' ? 'system' : 'user';
  if (platform === 'darwin') {
    return config.service.macos_scope === 'launch_daemon' ? 'system' : 'user';
  }
  return 'user';
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

export function isServiceAction(name: string): name is ServiceAction {
  return (SERVICE_ACTIONS as readonly string[]).includes(name);
}

export interface ServiceCommandDeps {
  readonly platform: NodeJS.Platform;
  readonly env: Env;
  /** The manager of this platform; `undefined` where there is none. */
  readonly service: ServiceManager | undefined;
  /** What the service runs (see `resolveServiceCommand`); `undefined` when `ot` cannot say. */
  readonly self: ServiceCommand | undefined;
  /**
   * The elevator of the install (`service.elevate`, Phase 10b): what asks the system for the
   * administrator when a step needs it. Absent, the manager runs the step as it is.
   */
  readonly elevatorFor?: ((service: DaemonConfig['service']) => ServiceElevator) | undefined;
  /** Asks a yes or no in the terminal; none without a terminal. */
  readonly confirm?: ((question: string) => Promise<boolean>) | undefined;
  readonly homedir?: string | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
  readonly alive?: ((pid: number) => boolean) | undefined;
  /** How the stop reaches the API of the daemon (N323; default: `fetch`). */
  readonly fetch?: ApiFetch | undefined;
  /** How a daemon that did not stop is ended, as a last resort (default: `process.kill`). */
  readonly kill?: ((pid: number, signal: NodeJS.Signals) => void) | undefined;
  /** Phase 10b, P2c: the name of the user, for the `UserName` of a LaunchDaemon (default: the system's). */
  readonly userName?: string | undefined;
  /**
   * Phase 12, P23c: a person is at a terminal, so the host of the real Windows service may ask for
   * the password of the account there (the command itself never reads it).
   */
  readonly hasTerminal?: boolean | undefined;
}

export interface ServiceOptions {
  /** `install`: do not start the daemon now. */
  readonly noStart: boolean;
  readonly json: boolean;
  /**
   * `install`: writes `service.autostart` to the `config.yaml` of the user before installing, and
   * keeps the rest of the file (`editConfigFile`, like `ot vault use`). [proposta] Phase 10b, P5:
   * the installers (install.sh, the setup.exe) choose the mode without editing the YAML themselves.
   */
  readonly autostart?: ServiceAutostart | undefined;
  /** `install`, with `autostart`: writes the configuration and installs nothing (no elevation). */
  readonly configOnly?: boolean | undefined;
}

/** How long `stop` waits for the daemon to go away (a clean stop closes the store and the sessions). */
const STOP_WAIT_MS = 15_000;
/** [proposta] How long a daemon that did not stop is given after SIGTERM, and then after SIGKILL. */
const KILL_WAIT_MS = 5_000;
/** [proposta] How long the request to the stop route may take (a hung daemon must not hang `stop`). */
const STOP_REQUEST_MS = 5_000;
const POLL_MS = 100;

/**
 * `DOMAIN\user` on Windows; on macOS the name of the user, for the `UserName` of a LaunchDaemon
 * (Phase 10b, P2c); unknown on Linux.
 */
function userIdOf(deps: ServiceCommandDeps): string | undefined {
  const { platform, env } = deps;
  if (platform === 'darwin') {
    const name = deps.userName ?? env.USER ?? env.LOGNAME;
    if (name !== undefined && name !== '') return name;
    try {
      return userInfo().username;
    } catch {
      return undefined;
    }
  }
  if (platform !== 'win32') return undefined;
  const user = env.USERNAME;
  if (user === undefined || user === '') return undefined;
  const domain = env.USERDOMAIN;
  return domain === undefined || domain === '' ? user : `${domain}\\${user}`;
}

function describeFailure(error: unknown): string {
  if (error instanceof ServiceError) {
    return error.detail === '' ? error.message : `${error.message}: ${error.detail}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * `ot service install | uninstall | status | start | stop` (Phase 10, P3). It runs without the
 * daemon and emits no event: the registry of the service is the system's, not the store's.
 * `uninstall` removes only the definition; the data folder is never touched here.
 */
export async function runServiceCommand(
  context: CommandContext,
  deps: ServiceCommandDeps,
  action: ServiceAction,
  options: ServiceOptions,
): Promise<number> {
  const { t } = context;
  if (deps.service === undefined) {
    context.err(t('service.unsupported', { platform: deps.platform }));
    return EXIT_FAILED;
  }
  const service = deps.service;
  const discoveryFile = dataPaths(context.dataDir).apiDiscovery;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const now = deps.now ?? Date.now;
  const isLive = async (): Promise<boolean> =>
    (await readDiscovery(discoveryFile, deps.alive)).kind === 'live';
  const tools = (installed: boolean): StopTools => ({
    paths: dataPaths(context.dataDir),
    service,
    installed,
    sleep,
    now,
    alive: deps.alive ?? isProcessAlive,
    fetch: deps.fetch ?? fetch,
    kill: deps.kill ?? ((pid, signal) => process.kill(pid, signal)),
    callContext: () => callContextOf(context, deps),
  });
  /** Says how the stop went; `false` when the daemon is still running (an error, never "stopped"). */
  const report = (outcome: StopOutcome): boolean => {
    if (outcome.forcedPid !== undefined) {
      context.err(t('service.forcedStop', { pid: outcome.forcedPid }));
    }
    if (outcome.stopped) return true;
    context.err(
      outcome.pid === undefined
        ? t('service.stillRunningNoPid')
        : t('service.stillRunning', { pid: outcome.pid }),
    );
    return false;
  };

  try {
    switch (action) {
      case 'install': {
        if (options.autostart !== undefined) {
          const written = await writeAutostart(context, options.autostart);
          if (written !== EXIT_OK) return written;
          if (options.configOnly === true) {
            context.out(t('service.configOnlyDone'));
            return EXIT_OK;
          }
        }
        if (deps.self === undefined) {
          context.err(t('service.noEntry'));
          return EXIT_FAILED;
        }
        const config = await loadConfig(dataPaths(context.dataDir).config);
        // Phase 10b, P2 (docs/31): the key and the exit code are here; the backends bring `boot`
        // in P2a (Linux), P2b (Windows) and P2c (macOS), and each removes this refusal for its
        // system. [proposta] Nothing is written before the refusal.
        // TODO(docs/31, D12, N373): the read point of `service.unattended_subscriptions` is the
        // install in `boot` mode (`require_ack` asks for and records the acknowledgement) and the
        // choice of the profile in the daemon with no session (`api_only` skips the subscription
        // profiles and writes `daemon.notice`). Both come with the steps above; with `allow`, the
        // default, nothing changes.
        // P2a brought `boot` to Linux, P2b to Windows and P2c to macOS: any other system refuses it.
        if (
          config.service.autostart === 'boot' &&
          deps.platform !== 'linux' &&
          deps.platform !== 'win32' &&
          deps.platform !== 'darwin'
        ) {
          context.err(t('service.bootUnavailable'));
          return SERVICE_EXIT.boot_unavailable;
        }
        const scope = scopeOf(config, deps.platform);
        // [proposta] The unit of the system loads the sealed password only if it is sealed now.
        const credentialUnit =
          scope === 'system'
            ? serviceCredentialUnitOf(config, context.dataDir, deps.platform)
            : undefined;
        const credential =
          credentialUnit !== undefined && (await exists(credentialUnit.path))
            ? credentialUnit
            : undefined;
        const spec: ServiceSpec = {
          id: service.id,
          command: daemonCommandOf(deps.self, context.dataDir),
          dataDir: context.dataDir,
          restart: config.service.restart,
          autostart: config.service.autostart,
          scope,
          credential,
          logon: deps.platform === 'win32' ? config.service.windows_logon : undefined,
          console: config.service.console,
          userId: userIdOf(deps),
          scm:
            deps.platform === 'win32'
              ? {
                  mode: config.service.windows_mode,
                  passwordEnv: config.service.windows_scm_password_env,
                  start: config.service.windows_scm_start,
                  stopTimeoutSeconds: Math.ceil(config.service.windows_scm_stop_timeout / 1000),
                  hasTerminal: deps.hasTerminal === true,
                }
              : undefined,
          path: deps.platform === 'win32' ? undefined : deps.env.PATH,
        };
        const callContext = installContextOf(deps, config.service);
        const result = await service.install(spec, callContext);
        context.out(t('service.installed', { location: result.location }));
        for (const note of result.notes) context.out(t(`service.note_${note}`));
        for (const situation of result.situations ?? []) {
          // Phase 12, P23c: the daemon records the event (and the notice) at its next start.
          await appendScmPending(context.dataDir, situation, now);
          if (situation.kind === 'warning') {
            context.err(
              t('service.scmWarning', {
                what: situation.payload.what,
                code: situation.payload.win32 ?? 0,
              }),
            );
          }
        }
        // A LaunchDaemon (`boot`, scope `system`) is started by loading it: `RunAtLoad`. On macOS
        // `boot` with the LaunchAgent (`macos_scope: launch_agent`) is the login mode, and says so.
        const isDarwin = deps.platform === 'darwin';
        const startedByLoading = isDarwin && spec.autostart === 'boot' && spec.scope === 'system';
        const loginOnly = isDarwin && spec.autostart === 'boot' && spec.scope !== 'system';
        context.out(
          startedByLoading
            ? t('service.autostartBootDaemon', { user: spec.userId ?? '' })
            : t(AUTOSTART_MESSAGES[loginOnly ? 'logon' : spec.autostart]),
        );
        if (credentialUnit !== undefined && credential === undefined) {
          context.out(t('service.credentialNotSealed'));
        }
        if (deps.platform === 'linux' && spec.autostart !== 'boot') {
          context.out(t('service.lingerNote'));
        }
        if (spec.autostart !== 'manual' && !startedByLoading && !options.noStart) {
          if (await isLive()) {
            context.out(t('service.alreadyRunning'));
          } else {
            try {
              await service.start(callContext);
              context.out(t('service.started'));
            } catch (error) {
              // Installed is installed: a daemon that cannot start now is a warning, not a failure.
              context.err(t('service.startFailed', { detail: describeFailure(error) }));
              if (error instanceof ScmServiceError)
                await appendScmPending(context.dataDir, failedLineOf(error), now);
            }
          }
        }
        return EXIT_OK;
      }
      case 'uninstall': {
        const before = await service.status(await callContextOf(context, deps));
        // [proposta] A daemon started without the service (`ot daemon`, the one `ot tui` starts) is
        // stopped too: the program is going away. A stop that fails does not keep the definition.
        const outcome = await stopTheDaemon(tools(before.installed));
        await service.uninstall(await callContextOf(context, deps));
        if (before.installed && before.backend === 'scm') {
          await appendScmPending(
            context.dataDir,
            { kind: 'uninstalled', payload: { wasInstalled: true } },
            now,
          );
        }
        context.out(t(before.installed ? 'service.uninstalled' : 'service.wasNotInstalled'));
        return report(outcome) ? EXIT_OK : EXIT_FAILED;
      }
      case 'status': {
        const status = await service.status(await callContextOf(context, deps));
        const reading = await readDiscovery(discoveryFile, deps.alive);
        // A daemon that holds the lock but has not published its API yet (it is starting, or
        // waiting for the master password) is running all the same (N323 (5)).
        const held = reading.kind === 'live' ? true : await lockHeld(dataPaths(context.dataDir));
        const daemon =
          reading.kind === 'live'
            ? { running: true, pid: reading.info.pid, url: reading.info.url }
            : { running: held };
        // N323 (5): a manager that cannot tell whether the service runs (the Task Scheduler of
        // Windows) is answered by the daemon of this data folder: its lock and its `api.json`.
        // [proposta] It does not tell the service's daemon from one started by hand.
        const fromDaemon =
          status.installed && status.active === undefined && status.note !== 'no_session';
        const shown = fromDaemon
          ? { ...status, active: held, activeFrom: 'daemon' as const }
          : status;
        if (options.json) {
          context.out(JSON.stringify({ service: { kind: service.kind, ...shown }, daemon }));
          return EXIT_OK;
        }
        if (!status.installed) {
          context.out(t('service.statusNotInstalled', { location: status.location }));
        } else {
          context.out(t('service.statusInstalled', { location: status.location }));
          if (status.backend === 'scm') context.out(t('service.statusBackendScm'));
          if (status.note === 'no_session') context.out(t('service.noSession'));
          else {
            context.out(t('service.statusEnabled', { value: yesNo(t, status.enabled) }));
            context.out(
              t(fromDaemon ? 'service.statusActiveFromDaemon' : 'service.statusActive', {
                value: yesNo(t, shown.active),
              }),
            );
          }
        }
        context.out(
          reading.kind === 'live'
            ? t('service.statusDaemonRunning', { pid: reading.info.pid, url: reading.info.url })
            : t(held ? 'service.statusDaemonNoApi' : 'service.statusDaemonStopped'),
        );
        if (status.scope === 'system') {
          context.out(t('service.statusScopeSystem'));
        } else if (deps.platform === 'linux' && status.installed) {
          context.out(t(status.linger === true ? 'service.statusLingerOn' : 'service.lingerNote'));
        }
        return EXIT_OK;
      }
      case 'start': {
        if (await isLive()) {
          context.out(t('service.alreadyRunning'));
          return EXIT_OK;
        }
        await service.start(await callContextOf(context, deps));
        context.out(t('service.startedNow'));
        return EXIT_OK;
      }
      case 'set-password': {
        // The password is never read here: the host of the service reads it from the variable of
        // `service.windows_scm_password_env` or asks for it on its own console (Phase 12, P23c).
        if (service.setPassword === undefined) {
          context.err(t('service.setPasswordUnsupported'));
          return EXIT_FAILED;
        }
        await service.setPassword(await callContextOf(context, deps));
        await appendScmPending(context.dataDir, { kind: 'password_changed', payload: {} }, now);
        context.out(t('service.passwordChanged'));
        return EXIT_OK;
      }
      case 'stop': {
        const outcome = await stopTheDaemon(tools(true));
        const failure = outcome.serviceError;
        // Without the service and with nothing running, "not installed" is still the answer.
        if (failure !== undefined && !(isNotInstalled(failure) && outcome.wasRunning))
          throw failure;
        if (!report(outcome)) return EXIT_FAILED;
        context.out(t('service.stopped'));
        return EXIT_OK;
      }
    }
  } catch (error) {
    if (error instanceof ServiceElevationError) return reportElevation(context, error);
    if (error instanceof ScmServiceError) {
      await appendScmPending(context.dataDir, failedLineOf(error), now);
      context.err(t('service.failed', { detail: describeFailure(error) }));
      context.err(t(`service.scmHint_${error.reason}`));
      return EXIT_FAILED;
    }
    if (error instanceof ServiceError && error.code === 'not_installed') {
      context.err(t('service.notInstalled'));
    } else if (error instanceof ServiceError && error.code === 'unavailable') {
      context.err(t('service.unavailable', { detail: describeFailure(error) }));
    } else {
      context.err(t('service.failed', { detail: describeFailure(error) }));
    }
    return EXIT_FAILED;
  }
}

/** Writes `service.autostart` of the config of this data folder; the rest of the file stays. */
async function writeAutostart(context: CommandContext, mode: ServiceAutostart): Promise<number> {
  const { t } = context;
  const path = dataPaths(context.dataDir).config;
  try {
    // A first install writes the choice before the daemon ever ran: the folder may not exist yet.
    await ensureDataDir(context.dataDir);
    await editConfigFile(path, (editor) => {
      editor.set(['service', 'autostart'], mode);
    });
  } catch (error) {
    context.err(
      t('service.autostartWriteFailed', {
        path,
        reason: error instanceof Error ? error.message : String(error),
      }),
    );
    return EXIT_FAILED;
  }
  context.out(t('service.autostartWritten', { mode, path }));
  return EXIT_OK;
}

const AUTOSTART_MESSAGES = {
  logon: 'service.autostartLogon',
  boot: 'service.autostartBoot',
  manual: 'service.autostartManual',
} as const;

const DEFAULT_CONFIG = (): DaemonConfig => DaemonConfigSchema.parse({});

/** The line `ot service` hands the daemon when a step of the real Windows service failed. */
function failedLineOf(error: ScmServiceError): ScmPendingLine {
  return {
    kind: 'failed',
    payload: {
      action: error.action,
      reason: error.reason,
      ...(error.win32 === undefined ? {} : { win32: error.win32 }),
    },
  };
}

function installContextOf(
  deps: ServiceCommandDeps,
  service: DaemonConfig['service'],
): ServiceInstallContext {
  return {
    elevator: deps.elevatorFor?.(service),
    scmHostPath: service.windows_scm_host_path,
    scmPasswordEnv: service.windows_scm_password_env,
  };
}

/**
 * The context of a call that has no loaded config (`uninstall`, `start`, `stop`; Phase 10b, P2a).
 * A config that cannot be read gives the defaults: these calls must not depend on it.
 */
async function callContextOf(
  context: CommandContext,
  deps: ServiceCommandDeps,
): Promise<ServiceInstallContext> {
  const config = await loadConfig(dataPaths(context.dataDir).config).catch(() => undefined);
  return installContextOf(deps, (config ?? DEFAULT_CONFIG()).service);
}

/** Says how a step that needed the administrator ended (Phase 10b) and gives its exit code. */
function reportElevation(context: CommandContext, error: ServiceElevationError): number {
  const { t } = context;
  const outcome = error.outcome;
  if (outcome.kind === 'printed') {
    context.out(t('service.elevationPrinted'));
    context.out(outcome.line);
    return outcome.exitCode;
  }
  const detail = outcome.detail ?? '';
  switch (outcome.reason) {
    case 'denied':
      context.err(t('service.elevationDenied', { method: outcome.method, detail }));
      break;
    case 'no_helper':
      context.err(t('service.elevationNoHelper', { method: outcome.method }));
      break;
    case 'unsupported':
      context.err(t('service.elevationUnsupported'));
      break;
    case 'failed':
      context.err(t('service.elevationFailed', { method: outcome.method, detail }));
      break;
  }
  return outcome.exitCode;
}

function yesNo(t: CommandContext['t'], value: boolean | undefined): string {
  if (value === undefined) return t('service.unknown');
  return t(value ? 'service.yes' : 'service.no');
}

function isNotInstalled(error: unknown): boolean {
  return error instanceof ServiceError && error.code === 'not_installed';
}

interface StopTools {
  readonly paths: DataPaths;
  readonly service: ServiceManager;
  /** Whether to ask the manager first; a daemon started without the service is stopped all the same. */
  readonly installed: boolean;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => number;
  readonly alive: (pid: number) => boolean;
  readonly fetch: ApiFetch;
  readonly kill: (pid: number, signal: NodeJS.Signals) => void;
  /** Phase 10b, P2a: the context of the call (a unit of the system is stopped by the administrator). */
  readonly callContext: () => Promise<ServiceInstallContext>;
}

interface StopOutcome {
  /** A daemon held the data folder when the stop began. */
  readonly wasRunning: boolean;
  /** No daemon holds the data folder now: the instance lock is free and `api.json` is gone. */
  readonly stopped: boolean;
  /** The pid that had to be ended by a signal, when the clean stop did not finish in time. */
  readonly forcedPid?: number | undefined;
  /** The pid of the daemon that is still running, when it is known. */
  readonly pid?: number | undefined;
  /** What the manager answered to its stop, when it failed (the stop goes on without it). */
  readonly serviceError?: Error | undefined;
}

/**
 * Stops the daemon of the data folder (N323) and says whether it is really gone. In order: the
 * manager stops the service (SIGTERM on Linux and macOS; on Windows ending the scheduled task does
 * not reach the daemon), the API route `stopDaemon` asks the daemon itself, then the instance lock
 * says when it is gone. A daemon that still holds the lock after {@link STOP_WAIT_MS} is ended by
 * its pid (SIGTERM, then SIGKILL), but only when the lock info and `api.json` agree on that pid,
 * it is alive and it is not this process. [proposta] The forced end happens in the command, with
 * no daemon to record it, so it is a message on stderr and no event.
 */
async function stopTheDaemon(tools: StopTools): Promise<StopOutcome> {
  const running = (): Promise<boolean> => daemonRunning(tools);
  const wasRunning = await running();
  let serviceError: Error | undefined;
  if (tools.installed) {
    try {
      await tools.service.stop(await tools.callContext());
    } catch (error) {
      serviceError = error instanceof Error ? error : new Error(String(error));
    }
  }
  if (!wasRunning) return { wasRunning, stopped: !(await running()), serviceError };

  await requestStop(tools);
  if (await waitUntilGone(tools, running, STOP_WAIT_MS))
    return { wasRunning, stopped: true, serviceError };

  const pid = await holderPid(tools);
  if (pid === undefined) return { wasRunning, stopped: false, serviceError };
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    try {
      tools.kill(pid, signal);
    } catch {
      // Gone between the check and the signal (ESRCH): the wait below says so.
    }
    if (await waitUntilGone(tools, running, KILL_WAIT_MS)) {
      return { wasRunning, stopped: true, forcedPid: pid, serviceError };
    }
  }
  return { wasRunning, stopped: false, pid, serviceError };
}

/** A daemon holds the data folder: its instance lock is taken, or `api.json` names a live pid. */
async function daemonRunning(tools: StopTools): Promise<boolean> {
  if ((await readDiscovery(tools.paths.apiDiscovery, tools.alive)).kind === 'live') return true;
  return lockHeld(tools.paths);
}

async function lockHeld(paths: DataPaths): Promise<boolean> {
  // No lock file: no daemon ever ran here (and `stop` must not create one).
  if (
    !(await access(paths.lock).then(
      () => true,
      () => false,
    ))
  )
    return false;
  try {
    const lock = await InstanceLock.acquire(paths.lock, paths.lockInfo);
    await lock.release();
    return false;
  } catch (error) {
    if (hasErrorCode(error, 'CONFLICT')) return true;
    throw error;
  }
}

/** Asks the daemon to stop through its API. Any failure is left to the wait that follows. */
async function requestStop(tools: StopTools): Promise<void> {
  const reading = await readDiscovery(tools.paths.apiDiscovery, tools.alive);
  if (reading.kind !== 'live') return;
  const token = await readApiToken(tools.paths.apiToken);
  if (token === undefined) return;
  const route = API_ROUTES.stopDaemon;
  try {
    const response = await tools.fetch(`${reading.info.url}${route.path}`, {
      method: route.method,
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(STOP_REQUEST_MS),
    });
    await response.body?.cancel();
  } catch {
    // The daemon may close the connection as it goes; a refused one is a daemon already going.
  }
}

async function waitUntilGone(
  tools: StopTools,
  running: () => Promise<boolean>,
  waitMs: number,
): Promise<boolean> {
  const deadline = tools.now() + waitMs;
  for (;;) {
    if (!(await running())) return true;
    if (tools.now() >= deadline) return false;
    await tools.sleep(POLL_MS);
  }
}

/** The pid that holds the data folder, only when nothing contradicts it. */
async function holderPid(tools: StopTools): Promise<number | undefined> {
  const info = await readLockInfo(tools.paths.lockInfo);
  const reading = await readDiscovery(tools.paths.apiDiscovery, tools.alive);
  const listed = reading.kind === 'live' ? reading.info.pid : undefined;
  const pid = info?.pid ?? listed;
  if (pid === undefined || pid === process.pid || !tools.alive(pid)) return undefined;
  if (info !== undefined && listed !== undefined && info.pid !== listed) return undefined;
  return pid;
}

export interface UninstallOptions {
  /** [proposta] Also delete the whole data folder. Never the default. */
  readonly purgeData: boolean;
  readonly yes: boolean;
}

/** Why a data folder is not deleted (a message key of `uninstall.refused_*`). */
export type PurgeRefusal = 'root' | 'home' | 'not_data';

/**
 * Whether `dir` may be deleted as the data folder. [proposta] Refuses the root of a drive, the
 * home folder (and any folder above it), and a folder that does not look like an OTheater data
 * folder (none of `config.yaml`, `store.sqlite`, `daemon-id`): a wrong `--data-dir` must not become
 * a deletion of something else.
 */
export async function purgeRefusalOf(dir: string, home: string): Promise<PurgeRefusal | undefined> {
  const target = resolve(dir);
  if (target === parse(target).root) return 'root';
  const fromTarget = relative(target, resolve(home));
  // The home folder is the target, or lies inside it (the target is above the home).
  if (fromTarget === '' || (!fromTarget.startsWith('..') && !isAbsolute(fromTarget))) return 'home';
  const paths = dataPaths(target);
  for (const marker of [paths.config, paths.store, paths.daemonId]) {
    try {
      await stat(marker);
      return undefined;
    } catch {
      // Try the next marker.
    }
  }
  return 'not_data';
}

/**
 * `ot uninstall [--purge-data] [--yes]` (Phase 10, P3). Removes the logon service and keeps the
 * data. With `--purge-data` it also deletes the data folder, after a question (or `--yes`), and
 * never while a daemon holds the instance lock. The keyring entries are not touched.
 */
export async function runUninstallCommand(
  context: CommandContext,
  deps: ServiceCommandDeps,
  options: UninstallOptions,
): Promise<number> {
  const { t } = context;
  const dir = resolve(context.dataDir);
  const home = deps.homedir ?? osHomedir();

  if (options.purgeData) {
    const refusal = await purgeRefusalOf(dir, home);
    if (refusal !== undefined) {
      context.err(t(`uninstall.refused_${refusal}`, { dir }));
      return EXIT_FAILED;
    }
    if (!options.yes) {
      if (deps.confirm === undefined) {
        context.err(t('uninstall.needYes'));
        return EXIT_FAILED;
      }
      if (!(await deps.confirm(t('uninstall.confirmPurge', { dir })))) {
        context.out(t('uninstall.cancelled'));
        return EXIT_FAILED;
      }
    }
  }

  // The service first: it also stops the daemon, which the deletion needs.
  const code = await runServiceCommand(context, deps, 'uninstall', { noStart: false, json: false });
  if (code !== EXIT_OK) return code;
  if (!options.purgeData) {
    context.out(t('uninstall.keptData', { dir }));
    return EXIT_OK;
  }

  const paths = dataPaths(dir);
  let lock: InstanceLock | undefined;
  try {
    lock = await InstanceLock.acquire(paths.lock, paths.lockInfo);
  } catch (error) {
    if (!hasErrorCode(error, 'CONFLICT')) throw error;
    context.err(t('uninstall.refused_running', { dir }));
    return EXIT_FAILED;
  }
  await lock.release();
  // `force` makes a folder that is already gone a success; the parent is never touched.
  await rm(dir, { recursive: true, force: true });
  context.out(t('uninstall.purged', { dir }));
  return EXIT_OK;
}

/**
 * What `main` is given to work with services: the manager of the platform, and how to start a
 * daemon child. The entry point builds the real ones; a test gives fakes; without it `ot service`
 * says there is none and `ot tui` starts nothing (so no test reaches the real manager by accident).
 */
export interface ServiceHost {
  readonly manager: ServiceManager | undefined;
  readonly spawnDaemon: DaemonSpawn;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
  readonly alive?: ((pid: number) => boolean) | undefined;
  /** `ot service stop`: how the stop reaches the API, and how a daemon that does not stop is ended. */
  readonly fetch?: ApiFetch | undefined;
  readonly kill?: ((pid: number, signal: NodeJS.Signals) => void) | undefined;
  /** `ot service install`: the elevator of the install (default: the real one of the platform). */
  readonly elevatorFor?: ServiceCommandDeps['elevatorFor'];
  /** `ot init`: how a command is looked up in `PATH` (default: the file system; a test says what is installed). */
  readonly find?: FindExecutable | undefined;
}

/**
 * Before the terminal interface opens: starts the daemon if it is not running (`tui.start_daemon`).
 * A daemon that does not come up is a warning on stderr, never a failure: the interface opens
 * anyway and says there is no daemon, as it did before this step.
 */
export async function startDaemonForTui(
  context: Pick<CommandContext, 'dataDir' | 't' | 'err'>,
  deps: ServiceCommandDeps & { readonly spawnDaemon: DaemonSpawn },
  config: DaemonConfig['tui'] | undefined,
): Promise<void> {
  const tui = config ?? DaemonConfigSchema.parse({}).tui;
  const { t } = context;
  const outcome = await ensureDaemon({
    dataDir: context.dataDir,
    discoveryFile: dataPaths(context.dataDir).apiDiscovery,
    mode: tui.start_daemon,
    timeoutMs: tui.start_timeout,
    daemonCommand:
      deps.self === undefined ? undefined : daemonCommandOf(deps.self, context.dataDir),
    service: deps.service,
    spawnDaemon: deps.spawnDaemon,
    env: deps.env,
    sleep: deps.sleep,
    now: deps.now,
    alive: deps.alive,
  });
  if (outcome.kind === 'failed') {
    context.err(t(`tui.startFailed_${outcome.reason}`, { detail: outcome.detail }));
  } else if (outcome.kind === 'started' && outcome.fallback?.reason === 'service_failed') {
    context.err(t('tui.serviceFallback', { detail: outcome.fallback.detail }));
  }
}
