// SPDX-License-Identifier: MPL-2.0
import { readApiToken, readDiscovery } from '../api/files.js';
import type { ApiFetch } from '../commands-api.js';
import { EXIT_FAILED, EXIT_OK, type CommandContext } from '../commands.js';
import { DaemonConfigSchema, type DaemonConfig } from '../config.js';
import { dataPaths } from '../paths.js';
import { ensureDaemon, type DaemonSpawn } from '../service/ensure-daemon.js';
import { daemonCommandOf } from '../service/self-command.js';
import type { ServiceCommand, ServiceManager } from '../service/types.js';
import type { Env } from '../paths.js';

/**
 * `ot run [task]` (Phase 9b, P9; N358): what the wake-up trigger of the operating system runs. With
 * no argument it asks the daemon to fire whatever is due; with `<task>` it fires that one schedule.
 * It first makes sure a daemon is up (the logon service when it is installed, else a detached
 * child, as `ot tui` does), then asks it, through the local API, to fire.
 *
 * [N] The route that fires (the scheduler loop is P6, the schedule routes are P10) does not exist
 * yet. {@link RUN_FIRE_ROUTE} is the minimal, isolated contract this command needs; P10 moves it
 * into `API_ROUTES` and the daemon implements it. Until then a daemon answers 404 and the command
 * says so (exit 1), so a trigger that rings early is not mistaken for one that worked.
 */
export const RUN_FIRE_ROUTE = { method: 'POST', path: '/v1/schedules/fire' } as const;

/** What the command sends: nothing for "whatever is due", or the schedule to fire. */
export interface RunFireRequest {
  readonly task?: string | undefined;
}

/** What the daemon answers on 200: how many schedules were fired (a body that is not this counts as 0). */
export interface RunFireResponse {
  readonly fired: number;
}

/** [proposta] How long the request may take: the daemon answers when it has started the runs, not when they end. */
const FIRE_REQUEST_MS = 30_000;

export interface RunCommandDeps {
  readonly env: Env;
  /** The manager of this platform; `undefined` where there is none. */
  readonly service: ServiceManager | undefined;
  /** What the service runs (see `resolveServiceCommand`); `undefined` when `ot` cannot say. */
  readonly self: ServiceCommand | undefined;
  readonly spawnDaemon: DaemonSpawn;
  /** Where the request goes (default: `fetch`). Tests give their own. */
  readonly fetch?: ApiFetch | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
  readonly alive?: ((pid: number) => boolean) | undefined;
}

export interface RunCommandOptions {
  /** The schedule to fire (`ot run <task>`); `undefined` fires whatever is due. */
  readonly task: string | undefined;
}

export async function runRunCommand(
  context: CommandContext,
  deps: RunCommandDeps,
  options: RunCommandOptions,
  config?: DaemonConfig['tui'],
): Promise<number> {
  const { t } = context;
  const paths = dataPaths(context.dataDir);
  const tui = config ?? DaemonConfigSchema.parse({}).tui;

  // The trigger rings with nobody in front of the screen: the daemon must be there to fire. The
  // mode is `service` (with the child as fallback) whatever `tui.start_daemon` says, because
  // `off` is a choice about the interface, not about a schedule that has to run. [proposta]
  const outcome = await ensureDaemon({
    dataDir: context.dataDir,
    discoveryFile: paths.apiDiscovery,
    mode: 'service',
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
    context.err(t(`run.startFailed_${outcome.reason}`, { detail: outcome.detail }));
    return EXIT_FAILED;
  }
  if (outcome.kind === 'started' && outcome.fallback?.reason === 'service_failed') {
    context.err(t('tui.serviceFallback', { detail: outcome.fallback.detail }));
  }

  const discovery = await readDiscovery(paths.apiDiscovery, deps.alive);
  if (discovery.kind !== 'live') {
    context.err(t('run.noApi'));
    return EXIT_FAILED;
  }
  const token = await readApiToken(paths.apiToken);
  if (token === undefined) {
    context.err(t('run.noToken'));
    return EXIT_FAILED;
  }

  const request: RunFireRequest = options.task === undefined ? {} : { task: options.task };
  let response: Response;
  try {
    response = await (deps.fetch ?? fetch)(`${discovery.info.url}${RUN_FIRE_ROUTE.path}`, {
      method: RUN_FIRE_ROUTE.method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(FIRE_REQUEST_MS),
    });
  } catch {
    context.err(t('run.unreachable', { url: discovery.info.url }));
    return EXIT_FAILED;
  }
  if (response.status === 401 || response.status === 403) {
    context.err(t('run.rejected', { status: response.status }));
    return EXIT_FAILED;
  }
  if (response.status === 404) {
    // 404 with a task is also what a daemon with the route says for a schedule it does not know.
    context.err(t(options.task === undefined ? 'run.noRoute' : 'run.noRouteOrTask'));
    return EXIT_FAILED;
  }
  if (!response.ok) {
    context.err(t('run.failed', { status: response.status }));
    return EXIT_FAILED;
  }
  const fired = await firedCount(response);
  context.out(t(fired === 0 ? 'run.nothingDue' : 'run.fired', { n: fired }));
  return EXIT_OK;
}

async function firedCount(response: Response): Promise<number> {
  try {
    const body = (await response.json()) as Partial<RunFireResponse> | null;
    const fired = body?.fired;
    return typeof fired === 'number' && Number.isInteger(fired) && fired > 0 ? fired : 0;
  } catch {
    return 0;
  }
}
