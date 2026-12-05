// SPDX-License-Identifier: MPL-2.0
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/*
 * The daemon of the acceptance e2e of the web (Phase 12, P21): the REAL daemon of `packages/daemon`,
 * in this process, with the fake agent as every role, the fake code host, an in-memory vault and a
 * real git repository in a temporary folder. It serves the build of `packages/web` itself
 * (`web.serve: daemon`), so the page that Playwright opens is the one `ot web` opens.
 *
 * The packages are loaded from their `dist` by file URL, like `tools/acceptance/chaos-daemon.mjs`
 * does: `@otheater/core/testing` may be imported only by `*.test.ts` files (rule
 * `testing-only-from-tests`) and the web may not depend on the daemon (rule
 * `web-only-client-protocol-and-ui-libs`), so the harness holds the few shapes it uses as local
 * interfaces. `pnpm build` of the repository comes first, then `pnpm --filter @otheater/web build`.
 *
 * Nothing real runs: temporary data folder, loopback only, fake code host, fake agent, no login, no
 * credential and no network beyond 127.0.0.1.
 */

const REPO_ROOT = resolve(import.meta.dirname, '..', '..', '..');

/** What the harness uses of the handle `startDaemon` returns. */
export interface DaemonLike {
  readonly api: { readonly url: string };
  readonly daemonId: string;
  readonly store: {
    readonly events: {
      readFrom(
        after: number,
        limit: number,
      ): Promise<readonly { id: number; type: string; playId?: string; payload: unknown }[]>;
    };
    readonly plays: { list(filter: { scenarioId?: string }): Promise<readonly PlayLike[]> };
    readonly attempts: {
      list(): Promise<readonly { attemptId: string; playId: string; state: string }[]>;
    };
    readonly profiles: {
      list(): Promise<readonly { client: string; name: string }[]>;
      create(profile: {
        client: string;
        name: string;
        kind: string;
        provider: string | null;
        dir: string;
        secretRef: string | null;
      }): Promise<unknown>;
    };
  };
  readonly producer?: {
    openChat(options: { repo?: string; type?: string; name?: string }): Promise<{
      scenarioId: string;
    }>;
  };
  stop(): Promise<void>;
}

export interface PlayLike {
  readonly id: string;
  readonly need: string;
  readonly state: string;
  readonly scenarioId: string;
}

export interface PullRequestLike {
  readonly head?: string;
  readonly branch?: string;
  readonly [key: string]: unknown;
}

interface CodeHostLike {
  readonly id: string;
  readonly implements: unknown;
  adoptLocal(repo: string, branch: string, sha: string): void;
  seedRemote(repo: string, branch: string): string;
  pullRequests(): readonly PullRequestLike[];
  pushRef(target: { repo: string; branch: string }): Promise<unknown>;
  [key: string]: unknown;
}

interface TestingModule {
  FakeCodeHost: new () => CodeHostLike;
  FakeClientAdapter: new (options: Record<string, unknown>) => unknown;
  InMemorySecretVault: new () => unknown;
}

interface DaemonModule {
  startDaemon: (options: Record<string, unknown>) => Promise<DaemonLike>;
}

interface ComposeModule {
  defaultLauncher: () => unknown;
  productionClients: (
    config: unknown,
    options?: unknown,
  ) => (parts: { launcher: unknown }) => readonly unknown[];
}

interface ConfigModule {
  parseConfig: (text: string) => unknown;
}

export interface HarnessOptions {
  /** Extra top-level YAML for the config of the daemon. */
  readonly extra?: string;
  /** Files committed to the repository of the scenario (path in the repository to the content). */
  readonly files?: Readonly<Record<string, string | Uint8Array>>;
  /** Extra things to run once the daemon is up (the first run, accounts and so on). */
  readonly prepare?: (harness: Harness) => Promise<void>;
  /** `delivery.mode` of the config (default `ask`: the Producer chooses on a card). */
  readonly deliveryMode?: 'ask' | 'pr';
  /** Opens the chat scenario of the repository once the daemon is up (default `false`). */
  readonly openChat?: boolean;
  /** Extra fake clients under other ids (`codex`, for the form that adds an account). */
  readonly extraClients?: readonly string[];
}

export interface Harness {
  readonly daemon: DaemonLike;
  readonly codeHost: CodeHostLike;
  /** `http://127.0.0.1:<port>`: the API and the web, on the same origin. */
  readonly url: string;
  readonly dataDir: string;
  /** The scenario `openChat` opened (empty when it did not). */
  scenarioId: string;
  readonly stateDir: string;
  /** The working repository (`origin` is the bare repository next to it). */
  readonly repo: string;
  /** A code the page trades for its session cookie (`ot web`, P4): the same call the command makes. */
  loginUrl(): Promise<string>;
  /** Polls until `read` gives something; fails after `timeoutMs`. */
  waitFor<T>(
    what: string,
    read: () => Promise<T | undefined | false>,
    timeoutMs?: number,
  ): Promise<T>;
  /** The events of the log of this type. */
  events(type: string): Promise<readonly { id: number; type: string; payload: unknown }[]>;
  git(...args: string[]): string;
  stop(): Promise<void>;
}

function assertBuilt(path: string, what: string): void {
  if (!existsSync(path)) {
    throw new Error(`${path} does not exist: run "pnpm build" before the e2e (${what})`);
  }
}

function runGit(cwd: string, args: readonly string[]): string {
  return execFileSync('git', [...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'OTheater acceptance',
      GIT_AUTHOR_EMAIL: 'acceptance@otheater.invalid',
      GIT_COMMITTER_NAME: 'OTheater acceptance',
      GIT_COMMITTER_EMAIL: 'acceptance@otheater.invalid',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
    },
  });
}

/** No real client is found and nothing leaves the machine (the `NO_CLIENTS` of the tests of the daemon). */
const NO_CLIENTS = {
  env: { PATH: '' },
  findExecutable: () => undefined,
  adapters: {
    fetch: (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
        return Promise.reject(new Error(`the e2e must not reach the network: ${url.origin}`));
      }
      return fetch(input, init);
    },
  },
};

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export async function startHarness(options: HarnessOptions = {}): Promise<Harness> {
  const daemonDist = join(REPO_ROOT, 'packages', 'daemon', 'dist');
  const fakeAgent = join(REPO_ROOT, 'packages', 'fake-agent', 'dist', 'cli.js');
  const testingIndex = join(REPO_ROOT, 'packages', 'core', 'dist', 'testing', 'index.js');
  assertBuilt(join(daemonDist, 'daemon.js'), 'the daemon');
  assertBuilt(fakeAgent, 'the fake agent');
  assertBuilt(testingIndex, 'the fakes of the core');
  assertBuilt(join(REPO_ROOT, 'packages', 'web', 'dist', 'index.html'), 'the build of the web');

  const testing = (await import(pathToFileURL(testingIndex).href)) as TestingModule;
  const { startDaemon } = (await import(
    pathToFileURL(join(daemonDist, 'daemon.js')).href
  )) as DaemonModule;
  const { defaultLauncher, productionClients } = (await import(
    pathToFileURL(join(daemonDist, 'compose.js')).href
  )) as ComposeModule;
  const { parseConfig } = (await import(
    pathToFileURL(join(daemonDist, 'config.js')).href
  )) as ConfigModule;

  const root = await realpath(await mkdtemp(join(tmpdir(), 'otheater-web-e2e-')));
  const dataDir = join(root, 'data');
  const stateDir = join(root, 'state');
  const repo = join(root, 'repo');
  const remote = join(root, 'remote.git');
  await mkdir(dataDir, { recursive: true });
  await mkdir(stateDir, { recursive: true });

  // A real repository with a bare `origin`: the plays work in worktrees of it.
  runGit(root, ['init', '--quiet', '--bare', '--initial-branch=main', remote]);
  runGit(root, ['init', '--quiet', '--initial-branch=main', repo]);
  await writeFile(join(repo, 'README.md'), '# acceptance\n');
  for (const [name, content] of Object.entries(options.files ?? {})) {
    const target = join(repo, name);
    await mkdir(resolve(target, '..'), { recursive: true });
    await writeFile(target, content);
  }
  runGit(repo, ['add', '.']);
  runGit(repo, ['commit', '--quiet', '-m', 'initial commit']);
  runGit(repo, ['remote', 'add', 'origin', remote]);
  runGit(repo, ['push', '--quiet', 'origin', 'main']);

  const launcher = defaultLauncher();
  if (launcher === undefined) throw new Error('this platform has no process launcher');

  const fake = new testing.FakeCodeHost();
  fake.seedRemote(repo, 'main');
  // The fake code host knows nothing of git: each push first tells it where the branch really is.
  const codeHost = new Proxy(fake, {
    get(target, property, receiver) {
      if (property === 'pushRef') {
        return async (pushTarget: { repo: string; branch: string }) => {
          const sha = runGit(pushTarget.repo, [
            'rev-parse',
            `refs/heads/${pushTarget.branch}`,
          ]).trim();
          target.adoptLocal(pushTarget.repo, pushTarget.branch, sha);
          return target.pushRef(pushTarget);
        };
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
    },
  });

  // The file the daemon reads on a hot reload and the one the setup assistant and Settings write: the
  // running config and the file start equal, as in a real install.
  const configYaml = `
backup:
  when: manual
security:
  unenforced: warn
  attachment_roots:
    mode: any
limits:
  submit_retries: 1
pool:
  max_sessions: 4
  admission:
    mode: slots
project:
  conventions: detect
delivery:
  mode: ${options.deliveryMode ?? 'ask'}
  allow_direct_merge: true
chat:
  presence: always
orchestration:
  executor:
    client: fake
    profile: one
    model: fake-model
scenarios:
  open:
    director: wait
${options.extra ?? ''}
`;
  await writeFile(join(dataDir, 'config.yaml'), configYaml);
  const config = parseConfig(configYaml);

  const daemon = await startDaemon({
    dataDir,
    config,
    overrides: {
      vault: new testing.InMemorySecretVault(),
      launcher,
      codeHost,
    },
    clients: (parts: { launcher: unknown }) => [
      ...productionClients(config, NO_CLIENTS)(parts),
      ...['fake', ...(options.extraClients ?? [])].map(
        (id) =>
          new testing.FakeClientAdapter({
            ...(id === 'fake' ? {} : { id }),
            launcher: parts.launcher,
            baseEnv: {},
            env: { FAKE_AGENT_SCRIPT: 'role-play', FAKE_AGENT_STATE_DIR: stateDir },
            adapterVersion: '1.0.0',
            command: { cmd: process.execPath, args: [fakeAgent] },
          }),
      ),
    ],
    version: '0.0.0-web-e2e',
  });

  const waitFor: Harness['waitFor'] = async (what, read, timeoutMs = 60_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = await read();
      if (found !== undefined && found !== false) return found;
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
      await sleep(50);
    }
  };

  const harness: Harness = {
    daemon,
    codeHost,
    url: daemon.api.url,
    dataDir,
    scenarioId: '',
    stateDir,
    repo,
    async loginUrl() {
      const token = (await readFile(join(dataDir, 'api-token'), 'utf8')).trim();
      const reply = await fetch(`${daemon.api.url}/v1/web/codes`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: '{}',
      });
      if (!reply.ok) throw new Error(`POST /v1/web/codes answered ${String(reply.status)}`);
      const { code } = (await reply.json()) as { code: string };
      return `${daemon.api.url}/?code=${encodeURIComponent(code)}`;
    },
    waitFor,
    async events(type) {
      return (await daemon.store.events.readFrom(0, 100_000)).filter(
        (event) => event.type === type,
      );
    },
    git: (...args) => runGit(repo, args),
    async stop() {
      await daemon.stop();
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
  if (options.openChat === true) {
    if (daemon.producer === undefined) throw new Error('the daemon has no Producer');
    harness.scenarioId = (await daemon.producer.openChat({ repo })).scenarioId;
  }
  if (options.prepare !== undefined) await options.prepare(harness);
  return harness;
}
