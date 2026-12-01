// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, @typescript-eslint/restrict-template-expressions -- a plain script that imports the compiled package at run time: there are no types to check against */
// The simulated boot of the acceptance of Phase 10b (P6b; docs/31, D6). Started by
// `.github/workflows/dist-no-session.yml` on a DISPOSABLE CI runner (ubuntu, windows or macos), never by
// hand and never on a developer machine: it installs a real service, seals a credential in the system
// and ends the sessions of the user. It refuses to run without `CI=true`.
//
//   node no-session.mjs run [--linux-scope user_linger|system]
//   node no-session.mjs cleanup
//
// `run` makes the day of the criterion of the phase (docs/31, "Critério de aceite") in miniature:
//
// 1. a run folder with a git repository, the config of the `boot` mode (`service.autostart: boot`,
//    `adapters.vault: encrypted-file`, `vault.unlock: service_credential`, a cheap scrypt) and the
//    fake agent as the Executor;
// 2. the SEED: a test daemon (`chaos-daemon.mjs`, fake vault, fault plan `crash-push`) opens a chat,
//    installs the workflow `boot-alert` and starts a play, and kills itself at the push, which leaves a
//    play to be resumed (`seed.mjs`);
// 3. the fake notification plugin (`fake-notify-server.mjs`) is installed and enabled for that chat;
// 4. the master password of the vault (an obvious test one) is SEALED by `ot vault seal`: from here on
//    nobody types it;
// 5. the service is installed with `autostart: boot` and a TEST id (never the one of the product), is
//    stopped, and a schedule that falls due while it is stopped goes into the store;
// 6. everything of the seed is killed, the other sessions of the user end (Linux) and the BOOT is
//    simulated: `systemctl restart user@<uid>.service` (Linux, `user_linger`), the unit restart (Linux,
//    `system`), `schtasks /Run` of the boot task (Windows) or `launchctl kickstart system/<id>` (macOS);
// 7. it waits and CHECKS, reading `store.sqlite` and the log of the plugin. Each of these failing fails
//    the job: the vault opened by the credential of the service (`vault.unlocked` with the mechanism
//    `systemd-creds`, `dpapi` or `system-keychain`, and no `vault_*` notice), the schedule fired, the
//    reconciliation resumed the interrupted play (`daemon.recovered`), the notification reached the
//    plugin;
// 8. it uninstalls and checks that nothing is left.
//
// The result goes to `$GITHUB_STEP_SUMMARY` and to `result.json` (the artifact of the job). Nothing is
// published and no secret is used: the password is `PASSWORD` below, a test value.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  existsSync,
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

/** An obvious test value: it protects a vault of a disposable runner that holds nothing. */
const PASSWORD = 'acceptance-test-password-not-a-secret';
const PLUGIN_ID = 'fake-notify';
const WORKFLOW_ID = 'boot-alert';
const CREDENTIAL_MECHANISMS = ['systemd-creds', 'dpapi', 'system-keychain'];
const platform = process.platform;

const here = import.meta.dirname;
const root = resolve(here, '..', '..', '..');
const tools = join(root, 'tools', 'acceptance');
const cli = join(root, 'packages', 'daemon', 'dist', 'cli.js');
const chaosDaemon = join(tools, 'chaos-daemon.mjs');
const base = join(process.env.RUNNER_TEMP ?? tmpdir(), 'otheater-no-session');
const statePath = join(base, 'state.json');
const resultPath = join(base, 'result.json');
const distUrl = (file) => pathToFileURL(join(root, 'packages', 'daemon', 'dist', file)).href;

const logLines = [];
const checks = [];
const log = (text) => {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${text}`;
  console.log(line);
  logLines.push(line);
};
const check = (name, ok, detail = '') => {
  checks.push({ name, ok, detail });
  log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail === '' ? '' : ` (${detail})`}`);
  return ok;
};
/** A list for a message: its items, or `none`. */
const list = (items) => (items.length === 0 ? 'none' : items.join(','));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Runs a program with no shell; never throws. `input` goes to its standard input. */
function sh(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: options.timeout ?? 120_000,
    input: options.input,
    cwd: options.cwd,
    env: options.env ?? process.env,
  });
  return {
    code: result.status ?? -1,
    out: `${result.stdout}${result.stderr}`.trim(),
  };
}
function must(command, args, options) {
  const result = sh(command, args, options);
  if (result.code !== 0) {
    throw new Error(
      `${command} ${args.slice(0, 3).join(' ')} failed (${result.code}): ${result.out}`,
    );
  }
  return result.out;
}

// --- arguments -----------------------------------------------------------------------------------------

const [action = 'run', ...rest] = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = rest.indexOf(`--${name}`);
  return at === -1 ? fallback : (rest[at + 1] ?? fallback);
};
const linuxScope = flag('linux-scope', 'user_linger');
// [proposta] `--stop-after plugin`: a smoke test of steps 1 to 3 only (nothing is installed or sealed), for
// whoever works on this script. The modes: `none` (the default, the whole run) and `plugin`.
const stopAfter = flag('stop-after', 'none');
if (!['run', 'cleanup'].includes(action) || !['user_linger', 'system'].includes(linuxScope)) {
  console.error(
    'usage: no-session.mjs <run|cleanup> [--linux-scope user_linger|system] [--stop-after none|plugin]',
  );
  process.exit(2);
}
if (process.env.CI !== 'true' && process.env.OT_NO_SESSION_DISPOSABLE !== '1') {
  console.error(
    'refusing to run: this installs a real service and seals a credential, only for a disposable CI runner (CI=true)',
  );
  process.exit(2);
}

// --- the service of the product, with a test id -----------------------------------------------------------

const service = await import(distUrl('service/index.js'));
const compose = await import(distUrl('compose.js'));
const { parseConfig } = await import(distUrl('config.js'));

function managerOf(id) {
  const manager = service.createServiceManager({
    platform,
    env: process.env,
    homedir: homedir(),
    uid: process.getuid?.(),
    run: service.execRunner,
    tmpDir: tmpdir(),
    id,
  });
  if (manager === undefined) throw new Error(`no service manager for ${platform}`);
  return manager;
}
const context = () => ({
  elevator: service.createServiceElevator({
    platform,
    mode: 'run',
    run: service.execRunner,
    hasTerminal: true,
    timeoutMs: 120_000,
  }),
});

// --- the run folder ------------------------------------------------------------------------------------

function newId() {
  const suffix = Math.random().toString(16).slice(2, 8);
  return platform === 'darwin'
    ? `com.otheater.test.nosession${suffix}`
    : `otheater-test-nosession-${suffix}`;
}

function configOf(runDir, scope) {
  return {
    ui: { locale: 'en' },
    adapters: { vault: 'encrypted-file' },
    // A cheap scrypt: the test is about who opens the vault, not about how hard it is to guess.
    vault: { unlock: 'service_credential', scrypt: { N: 16384, r: 8, p: 1 } },
    service: { autostart: 'boot', linux_scope: scope },
    notification: { channels: ['chat', 'plugin'], os: 'off' },
    backup: { when: 'manual' },
    security: { unenforced: 'warn' },
    limits: { submit_retries: 1 },
    orchestration: { executor: { client: 'fake', profile: 'one', model: 'fake-model' } },
    clients: {
      adapters: { install: 'off' },
      'claude-code': { enabled: false },
      codex: { enabled: false },
      opencode: { enabled: false },
    },
    faults: { inject: 'plan', plan_file: join(runDir, 'fault-plan.json') },
    resume: { stuck: { no_event_for: '10m' }, transient_backoff: ['3s', '6s', '12s'] },
  };
}

function prepare(scope) {
  mkdirSync(base, { recursive: true });
  const runDir = mkdtempSync(join(base, 'run-'));
  const dataDir = join(runDir, 'data');
  for (const dir of [dataDir, join(runDir, 'state', 'pids'), join(runDir, 'control')]) {
    mkdirSync(dir, { recursive: true });
  }
  chmodSync(dataDir, 0o700);
  writeFileSync(join(runDir, 'provider-mode'), 'ok\n');
  // The config is read from two places: the test daemon reads `<run>/config.yaml`, `ot` reads
  // `<data>/config.yaml`. JSON is YAML, so one text serves both.
  const text = `${JSON.stringify(configOf(runDir, scope), null, 2)}\n`;
  writeFileSync(join(runDir, 'config.yaml'), text);
  writeFileSync(join(dataDir, 'config.yaml'), text);

  const identity = [
    '-c',
    'user.name=OTheater acceptance',
    '-c',
    'user.email=acceptance@otheater.invalid',
  ];
  const remote = join(runDir, 'remote.git');
  const repo = join(runDir, 'repo');
  must('git', [...identity, 'init', '--quiet', '--bare', '--initial-branch=main', remote]);
  must('git', [...identity, 'init', '--quiet', '--initial-branch=main', repo]);
  writeFileSync(join(repo, 'shared.txt'), 'base\n');
  must('git', [...identity, '-C', repo, 'add', 'shared.txt']);
  must('git', [...identity, '-C', repo, 'commit', '--quiet', '-m', 'initial commit']);
  must('git', [...identity, '-C', repo, 'remote', 'add', 'origin', remote]);
  must('git', [...identity, '-C', repo, 'push', '--quiet', 'origin', 'main']);
  // A service has no environment variables: the identity for the commits of the plays is in the repo.
  must('git', ['-C', repo, 'config', '--local', 'user.name', 'OTheater acceptance']);
  must('git', ['-C', repo, 'config', '--local', 'user.email', 'acceptance@otheater.invalid']);
  return { runDir, dataDir };
}

function writePlan(runDir, plan) {
  writeFileSync(
    join(runDir, 'fault-plan.json'),
    plan === 'crash-push'
      ? '{"crash":[{"point":"effects.after_execute","detail":"git_push","nth":1}],"fail":[]}\n'
      : '{"crash":[],"fail":[]}\n',
  );
}

/** `ot <args> --data-dir <data>`, the compiled CLI. */
const ot = (dataDir, args, options) =>
  sh(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', cli, ...args, '--data-dir', dataDir],
    options,
  );

// --- the store -----------------------------------------------------------------------------------------

function withStore(dataDir, work) {
  let db;
  try {
    db = new DatabaseSync(join(dataDir, 'store.sqlite'), { readOnly: true });
    return work(db);
  } catch {
    return undefined;
  } finally {
    try {
      db?.close();
    } catch {
      // closing a store that never opened
    }
  }
}
const lastEventId = (dataDir) =>
  withStore(dataDir, (db) => db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM events').get().n) ??
  0;

function observe(dataDir, runDir, afterEvent, interrupted) {
  const store = withStore(dataDir, (db) => {
    const events = db
      .prepare('SELECT id, type, payload FROM events WHERE id > ? ORDER BY id')
      .all(afterEvent)
      .map((row) => ({ id: row.id, type: row.type, payload: JSON.parse(row.payload) }));
    return { events, runs: db.prepare('SELECT COUNT(*) AS n FROM schedule_runs').get().n };
  });
  const events = store?.events ?? [];
  const unlocked = events
    .filter((event) => event.type === 'vault.unlocked')
    .map((event) => event.payload.mechanism);
  const notices = events
    .filter(
      (event) => event.type === 'daemon.notice' && String(event.payload.kind).startsWith('vault_'),
    )
    .map((event) => event.payload.kind);
  const fired = events.filter((event) => event.type === 'schedule.fired').length;
  const resumed = events
    .filter((event) => event.type === 'daemon.recovered')
    .flatMap((event) => event.payload.playsResumed ?? []);
  // P6c: what the daemon said about the notifications, so the next failure is readable: the channel, the
  // plugin and the reason of each delivery, and the payload of every limit that was reached.
  const notifications = events
    .filter((event) => event.type === 'notification.sent' || event.type === 'notification.failed')
    .map((event) => ({
      type: event.type,
      channel: event.payload.channel,
      plugin: event.payload.plugin,
      reason: event.payload.reason,
      detail: event.payload.detail,
      kind: event.payload.kind,
      title: event.payload.title,
      scenarioId: event.payload.scenarioId,
      playId: event.payload.playId,
    }));
  const limits = events.filter((event) => event.type === 'limits.exceeded').map((e) => e.payload);
  const notifyLog = join(runDir, 'notify.jsonl');
  const notified = existsSync(notifyLog)
    ? readFileSync(notifyLog, 'utf8')
        .split('\n')
        .filter((line) => line.trim() !== '').length
    : 0;
  return {
    storeReadable: store !== undefined,
    unlocked,
    notices,
    fired,
    runs: store?.runs ?? 0,
    resumed,
    resumedInterrupted: interrupted.some((id) => resumed.includes(id)),
    notified,
    notifications,
    limits,
    types: events.map((event) => event.type),
  };
}
/** One line per delivery of the Notifier (`channel/plugin: sent|reason`), for the detail of a check. */
function describeNotifications(seen) {
  if (seen.notifications.length === 0) return 'none';
  return seen.notifications
    .map(
      (n) =>
        `${n.channel}${n.plugin ? `/${n.plugin}` : ''}: ${n.type === 'notification.sent' ? 'sent' : `${n.reason}${n.detail ? ` (${n.detail})` : ''}`}`,
    )
    .join('; ');
}
const complete = (seen) =>
  seen.unlocked.some((mechanism) => CREDENTIAL_MECHANISMS.includes(mechanism)) &&
  seen.fired >= 1 &&
  seen.runs >= 1 &&
  seen.resumedInterrupted &&
  seen.notified >= 1;

// --- the phases -----------------------------------------------------------------------------------------

/** The seed daemon: opens the chat, installs the workflow, starts a play and dies at its push. */
function seed(runDir, dataDir) {
  writePlan(runDir, 'crash-push');
  const logPath = join(runDir, 'seed.log');
  // The log is a file, not a pipe: the fake agent outlives the daemon that dies (it holds the pipe).
  const fd = openSync(logPath, 'a');
  try {
    spawnSync(
      process.execPath,
      [
        '--disable-warning=ExperimentalWarning',
        chaosDaemon,
        runDir,
        '--after-start',
        join(here, 'seed.mjs'),
      ],
      {
        stdio: ['ignore', fd, fd],
        timeout: 150_000,
        env: {
          ...process.env,
          OT_CHAOS_MAX_MINUTES: '5',
          GIT_AUTHOR_NAME: 'OTheater acceptance',
          GIT_AUTHOR_EMAIL: 'acceptance@otheater.invalid',
          GIT_COMMITTER_NAME: 'OTheater acceptance',
          GIT_COMMITTER_EMAIL: 'acceptance@otheater.invalid',
        },
      },
    );
  } finally {
    closeSync(fd);
  }
  const output = readFileSync(logPath, 'utf8');
  const scenarioFile = join(runDir, 'scenario.json');
  const scenarioId = existsSync(scenarioFile)
    ? JSON.parse(readFileSync(scenarioFile, 'utf8')).scenarioId
    : undefined;
  const plays =
    withStore(dataDir, (db) =>
      db
        .prepare('SELECT id FROM plays ORDER BY id')
        .all()
        .map((row) => row.id),
    ) ?? [];
  killSurvivors(runDir);
  writePlan(runDir, 'none');
  return { output, scenarioId, plays };
}

/** Ends what the seed left alive (the clients of the dead daemon), by the pids it wrote itself. */
function killSurvivors(runDir) {
  const pids = join(runDir, 'state', 'pids');
  for (const name of existsSync(pids) ? readdirSync(pids) : []) {
    if (name.startsWith('daemon-') || !name.endsWith('.pid')) continue;
    const pid = Number(readFileSync(join(pids, name), 'utf8').trim());
    if (!Number.isInteger(pid) || pid <= 1) continue;
    try {
      process.kill(pid, 'SIGKILL');
      log(`ended the client left by the seed: ${name}`);
    } catch {
      // already gone
    }
  }
}

function installPlugin(runDir, dataDir, scenarioId) {
  const folder = join(runDir, 'plugin');
  mkdirSync(folder, { recursive: true });
  // JSON is YAML. The command is absolute: the daemon starts the plugin with a minimal environment.
  const manifest = {
    manifest_version: 1,
    id: PLUGIN_ID,
    version: '1.0.0',
    description:
      'A fake notification plugin of the acceptance: it writes what it is told to a file.',
    server: {
      type: 'stdio',
      command: [
        process.execPath,
        join(here, 'fake-notify-server.mjs'),
        join(runDir, 'notify.jsonl'),
      ],
    },
    tools: [
      {
        name: 'notify',
        roles: [],
        effects: 'external_write',
        description: 'Records the notification in a file.',
      },
    ],
    capabilities: ['notification'],
  };
  writeFileSync(join(folder, 'plugin.yaml'), `${JSON.stringify(manifest, null, 2)}\n`);
  const installed = ot(dataDir, ['plugin', 'install', folder]);
  if (installed.code !== 0) throw new Error(`ot plugin install failed: ${installed.out}`);
  const enabled = ot(dataDir, ['plugin', 'enable', PLUGIN_ID, '--project', scenarioId, '--yes']);
  if (enabled.code !== 0) throw new Error(`ot plugin enable failed: ${enabled.out}`);
}

function insertSchedule(dataDir, scenarioId, at) {
  const db = new DatabaseSync(join(dataDir, 'store.sqlite'));
  try {
    const now = Date.now();
    db.prepare(
      "INSERT INTO schedules (id, seq, target, kind, params, timezone, state, rules, next_fire_at, created_at, updated_at) VALUES ('SCH1', 1, ?, 'once', ?, 'UTC', 'active', ?, ?, ?, ?)",
    ).run(
      WORKFLOW_ID,
      JSON.stringify({ at }),
      JSON.stringify({ scenario: scenarioId }),
      at,
      now,
      now,
    );
  } finally {
    db.close();
  }
}

/** Linux: ends the sessions of the user but the ones of this job (its ancestors). */
function endOtherSessions() {
  const ancestors = new Set();
  for (let pid = process.pid; pid > 1;) {
    ancestors.add(String(pid));
    pid = Number(sh('ps', ['-o', 'ppid=', '-p', String(pid)]).out.trim()) || 0;
  }
  const sessions = sh('loginctl', ['list-sessions', '--no-legend'])
    .out.split('\n')
    .map((line) => line.trim().split(/\s+/)[0])
    .filter(Boolean);
  for (const session of sessions) {
    const leader = sh('loginctl', ['show-session', session, '-p', 'Leader', '--value']).out.trim();
    if (ancestors.has(leader)) log(`session ${session} is the one of the job: it stays`);
    else {
      log(`ending session ${session}`);
      sh('sudo', ['-n', 'loginctl', 'terminate-session', session]);
    }
  }
}

async function bootService(state, manager) {
  if (platform === 'linux') {
    endOtherSessions();
    const unit = `${state.id}.service`;
    if (state.scope === 'system') {
      must('sudo', ['-n', 'systemctl', 'start', unit]);
    } else {
      must('sudo', ['-n', 'systemctl', 'restart', `user@${process.getuid()}.service`]);
    }
  } else {
    // Windows: `schtasks /Run` of the boot task. macOS: `launchctl kickstart system/<id>`.
    await manager.start(context());
  }
}

// --- run ---------------------------------------------------------------------------------------------------

async function run() {
  const state = {
    id: newId(),
    platform,
    scope: platform === 'linux' ? linuxScope : platform === 'darwin' ? 'system' : 'user',
  };
  const started = new Date().toISOString();
  let interrupted = [];
  let seen;
  try {
    log(`platform ${platform}, id ${state.id}, scope ${state.scope}`);
    const { runDir, dataDir } = prepare(linuxScope);
    Object.assign(state, { runDir, dataDir });
    mkdirSync(base, { recursive: true });
    writeFileSync(statePath, JSON.stringify(state));
    const manager = managerOf(state.id);

    // 2. The seed.
    const seeded = seed(runDir, dataDir);
    check(
      'the seed left a play interrupted at its push',
      seeded.output.includes('CRASHPOINT') && seeded.plays.length > 0,
      `plays: ${list(seeded.plays)}`,
    );
    if (seeded.scenarioId === undefined)
      throw new Error(`the seed made no chat:\n${seeded.output.slice(-1500)}`);
    interrupted = seeded.plays;

    // 3. The plugin.
    installPlugin(runDir, dataDir, seeded.scenarioId);
    log(`the plugin ${PLUGIN_ID} is installed and enabled for ${seeded.scenarioId}`);
    if (stopAfter === 'plugin') {
      // Nothing of the system was touched: only the run folder goes.
      rmSync(statePath, { force: true });
      rmSync(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
      log('stopped after the plugin, as asked (--stop-after plugin)');
      return;
    }

    // 4. The seal.
    if (platform === 'linux' && linuxScope === 'user_linger') {
      sh('sudo', ['-n', 'loginctl', 'disable-linger', userInfo().username]);
      sh('sudo', ['-n', 'systemctl', 'start', `user@${process.getuid()}.service`]);
      process.env.XDG_RUNTIME_DIR = `/run/user/${process.getuid()}`;
      process.env.DBUS_SESSION_BUS_ADDRESS = `unix:path=/run/user/${process.getuid()}/bus`;
      for (let i = 0; i < 20 && !existsSync(`${process.env.XDG_RUNTIME_DIR}/bus`); i += 1)
        await sleep(1000);
    }
    const sealed = ot(dataDir, ['vault', 'seal', '--password-stdin'], { input: `${PASSWORD}\n` });
    if (
      !check(
        'the master password is sealed by ot vault seal',
        sealed.code === 0,
        sealed.code === 0 ? '' : sealed.out.slice(-400),
      )
    ) {
      throw new Error('nothing to boot without the sealed password');
    }

    // 5. The install, the stop and the schedule.
    const config = parseConfig(readFileSync(join(dataDir, 'config.yaml'), 'utf8'));
    const unit =
      state.scope === 'system' && platform === 'linux'
        ? compose.serviceCredentialUnitOf(config, dataDir, platform)
        : undefined;
    const credential = unit !== undefined && existsSync(unit.path) ? unit : undefined;
    const me = userInfo().username;
    const spec = {
      id: state.id,
      command: {
        command: process.execPath,
        args: ['--disable-warning=ExperimentalWarning', chaosDaemon, runDir, '--real-vault'],
      },
      dataDir,
      restart: 'on_failure',
      autostart: 'boot',
      scope: state.scope === 'system' ? 'system' : 'user',
      credential,
      logon: platform === 'win32' ? config.service.windows_logon : undefined,
      console: 'hidden',
      userId:
        platform === 'darwin'
          ? me
          : platform === 'win32' && process.env.USERNAME
            ? `${process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\` : ''}${process.env.USERNAME}`
            : undefined,
      path: platform === 'win32' ? undefined : process.env.PATH,
    };
    const installed = await manager.install(spec, context());
    log(`installed: ${installed.location}; notes: ${list(installed.notes)}`);
    try {
      await manager.stop(context());
    } catch (error) {
      log(`stop after the install: ${String(error)}`);
    }
    await sleep(2000);

    const at = Date.now() + 2500;
    insertSchedule(dataDir, seeded.scenarioId, at);
    log('a schedule was written to the stopped store, due in a moment');
    while (Date.now() < at + 1000) await sleep(100);

    // 6. The boot.
    const before = lastEventId(dataDir);
    log('simulating the boot: sessions ended, the service started by the way of the system');
    await bootService(state, manager);

    // 7. The wait and the checks.
    const waitSeconds = platform === 'win32' ? 240 : 150;
    const deadline = Date.now() + waitSeconds * 1000;
    do {
      await sleep(3000);
      seen = observe(dataDir, runDir, before, interrupted);
    } while (!complete(seen) && Date.now() < deadline);
    check(
      'the vault opened by the credential of the service (vault.unlocked)',
      seen.unlocked.some((m) => CREDENTIAL_MECHANISMS.includes(m)) && !seen.notices.length,
      `mechanisms: ${list(seen.unlocked)}; notices: ${list(seen.notices)}`,
    );
    check(
      'the schedule that fell due fired (schedule.fired and a schedule_runs row)',
      seen.fired >= 1 && seen.runs >= 1,
      `fired: ${seen.fired}, runs: ${seen.runs}`,
    );
    check(
      'the reconciliation resumed the interrupted play (daemon.recovered)',
      seen.resumedInterrupted,
      `interrupted: ${interrupted.join(',')}; resumed: ${list(seen.resumed)}`,
    );
    check(
      'the notification reached the fake plugin',
      seen.notified >= 1,
      `${seen.notified} line(s) in notify.jsonl; deliveries: ${describeNotifications(seen)}; limits reached: ${seen.limits.length}`,
    );
    if (!checks.every((entry) => entry.ok)) diagnostics(state, seen);

    // 8. The uninstall.
    await manager.uninstall(context());
    const after = await manager.status();
    // P6c: the file is looked for in the scope of the install (the unit of the system under
    // `/etc/systemd/system`, not the one of the user), besides the status the manager gives.
    const leftover = installedFileOf(state, installed.location);
    check(
      'the uninstall left no service',
      after.installed === false && (leftover === undefined || !existsSync(leftover)),
      `status: ${JSON.stringify(after)}; file of the install (${state.scope}): ${leftover ?? 'n/a'}`,
    );
  } catch (error) {
    check(
      'the acceptance ran to the end',
      false,
      error instanceof Error ? error.message : String(error),
    );
    diagnostics(state, seen);
  } finally {
    await cleanup();
    report({ state, started, seen, interrupted });
  }
  process.exit(checks.every((entry) => entry.ok) ? 0 : 1);
}

/** Where the install wrote the definition of the service, in the scope of the install (undefined: not a file). */
function installedFileOf(state, location) {
  if (platform === 'linux' && state.scope === 'system')
    return `/etc/systemd/system/${state.id}.service`;
  return typeof location === 'string' && isAbsolute(location) ? location : undefined;
}

function diagnostics(state, seen) {
  if (state.dataDir === undefined) return;
  log('--- diagnostics ---');
  if (seen !== undefined) {
    log(`notifications: ${JSON.stringify(seen.notifications)}`);
    log(`limits.exceeded: ${JSON.stringify(seen.limits)}`);
  }
  const logFile = join(state.dataDir, 'logs', 'daemon.log');
  if (existsSync(logFile)) {
    log(`tail of ${logFile}:`);
    log(readFileSync(logFile, 'utf8').split('\n').slice(-40).join('\n'));
  }
  if (platform === 'linux') {
    const journal =
      state.scope === 'system'
        ? sh('sudo', ['-n', 'journalctl', '-u', `${state.id}.service`, '--no-pager', '-n', '40'])
        : sh('journalctl', ['--user', '-u', `${state.id}.service`, '--no-pager', '-n', '40']);
    log(`journal:\n${journal.out}`);
  }
}

// --- cleanup (idempotent; also the `if: always()` step of the workflow) -----------------------------------

async function cleanup() {
  if (!existsSync(statePath)) return;
  const state = JSON.parse(readFileSync(statePath, 'utf8'));
  log(`cleanup of ${state.id}`);
  const manager = managerOf(state.id);
  try {
    await manager.uninstall(context());
  } catch (error) {
    log(`uninstall: ${String(error)}`);
  }
  // What an uninstall that failed half way may leave: the definition of the service, by the id.
  if (platform === 'linux') {
    sh('sudo', ['-n', 'rm', '-f', `/etc/systemd/system/${state.id}.service`]);
    sh('sudo', ['-n', 'systemctl', 'daemon-reload']);
    if (state.scope !== 'system')
      sh('sudo', ['-n', 'loginctl', 'disable-linger', userInfo().username]);
  } else if (platform === 'darwin') {
    sh('sudo', ['-n', 'launchctl', 'bootout', `system/${state.id}`]);
    sh('sudo', ['-n', 'rm', '-f', `/Library/LaunchDaemons/${state.id}.plist`]);
  } else if (platform === 'win32') {
    sh('schtasks.exe', ['/Delete', '/TN', state.id, '/F']);
  }
  if (state.dataDir !== undefined && existsSync(state.dataDir)) {
    // Forgets the sealed password (the blob, the item of the Keychain): the runner is thrown away,
    // but a run that is repeated on a runner that is not must not find the old one.
    ot(state.dataDir, ['vault', 'seal', '--remove']);
  }
  if (state.runDir !== undefined) {
    const pidFile = join(state.runDir, 'daemon.pid');
    if (existsSync(pidFile)) {
      const pid = Number(readFileSync(pidFile, 'utf8').trim());
      if (Number.isInteger(pid) && pid > 1) {
        try {
          process.kill(pid, 'SIGTERM');
          await sleep(1500);
          process.kill(pid, 'SIGKILL');
        } catch {
          // gone
        }
      }
    }
    killSurvivors(state.runDir);
    rmSync(state.runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
  rmSync(statePath, { force: true });
}

// --- the report ---------------------------------------------------------------------------------------------

function report({ state, started, seen, interrupted }) {
  const ok = checks.every((entry) => entry.ok);
  mkdirSync(base, { recursive: true });
  writeFileSync(
    resultPath,
    `${JSON.stringify({ ok, platform, id: state.id, scope: state.scope, started, finished: new Date().toISOString(), checks, interrupted, seen, log: logLines }, null, 2)}\n`,
  );
  const lines = [
    `### no-session (${platform}, scope ${state.scope})`,
    '',
    '| Check | Result | Detail |',
    '|---|---|---|',
    ...checks.map(
      (entry) =>
        `| ${entry.name} | ${entry.ok ? 'ok' : '**FAILED**'} | ${entry.detail.replaceAll('|', '/').replaceAll('\n', ' ')} |`,
    ),
    '',
    `Result: ${ok ? 'ok' : '**FAILED**'}`,
    '',
  ];
  if (!ok)
    lines.push(
      '<details><summary>log</summary>',
      '',
      '```',
      ...logLines.slice(-120),
      '```',
      '</details>',
      '',
    );
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
}

if (action === 'cleanup') {
  await cleanup();
  process.exit(0);
} else {
  await run();
}
