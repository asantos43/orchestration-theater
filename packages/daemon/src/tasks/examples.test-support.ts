// SPDX-License-Identifier: MPL-2.0
// Shared by the tests of the example tasks only (excluded from the build of the package).
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import {
  Cancelled,
  type Clock,
  type EventEnvelope,
  type JsonObject,
  type SideEffectRecord,
  type Store,
} from '@otheater/core';
import { FakeCodeHost, InMemoryStore } from '@otheater/core/testing';
import pino from 'pino';
import type { ValidateOptions } from '@otheater/workflows';
import { defaultLauncher } from '../compose.js';
import { parseConfig } from '../config.js';
import { ScheduleManager } from '../scheduler/manage.js';
import { ScheduleRepository } from '../scheduler/schedule-repository.js';
import { SchedulerService } from '../scheduler/service.js';
import { taskBaseIdOf } from '../scenarios/service.js';
import { DEFAULT_WORKFLOW_RUNTIME } from '../workflows/runtime-config.js';
import type { WorkflowRuntime } from '../workflows/runtime.js';
import { realClock } from '../tools/tools-fixture.js';
import { makeRuntime, makeWorld, type World } from '../workflows/runtime.test-support.js';
import { simulateWithFakeAgent, type SimulationEnvironment } from '../workflows/simulate-run.js';
import { FakeAgentRunPort } from '../workflows/steps/agent/agent.test-support.js';
import { createCodeStep, createModelStep, GENERIC_STEP_RUNNERS } from '../workflows/steps/index.js';
import type { ToolCaller, ToolCallResult, ToolRef } from '../workflows/steps/types.js';
import type { EffectVerdict } from '../workspace/effects.js';
import { createScheduledTasks } from './scheduled.js';
import {
  TaskService,
  taskRunFolderOf,
  type TaskRehearse,
  type TaskServiceOptions,
} from './service.js';
import { DEFAULT_TASK_SETTINGS, type TaskSettings } from './settings.js';
import { TaskStore } from './store.js';

/** The two example tasks of `examples/tasks/`. */
export const EXAMPLE_NAMES = ['daily-headlines', 'daily-consolidation'] as const;
export type ExampleName = (typeof EXAMPLE_NAMES)[number];

/**
 * The real time, as the timeouts of the engine expect it: an aborted sleep rejects with `Cancelled`,
 * as `SystemClock` does (the `realClock` of the tools rig rejects with a plain error, which
 * `withDeadline` does not take as a cancellation and leaves as an unhandled rejection).
 */
const exampleClock: Clock = {
  now: () => realClock.now(),
  sleep: async (ms, signal) => {
    try {
      await realClock.sleep(ms, signal);
    } catch (error) {
      throw new Cancelled('sleep cancelled', { cause: error });
    }
  },
};

const EXAMPLES_DIR = fileURLToPath(new URL('../../../../examples/tasks/', import.meta.url));

/** The folders of `examples/tasks/`: every example there must have its tests. */
export async function exampleFolders(): Promise<string[]> {
  const entries = await readdir(EXAMPLES_DIR, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/** The text of a file of an example (`README.md`, `scripts/fetch.mjs`). */
export async function exampleText(name: ExampleName, file: string): Promise<string> {
  return await readFile(join(EXAMPLES_DIR, name, file), 'utf8');
}

/** The definition of an example, as `task.define` takes it. */
export async function exampleDefinition(name: ExampleName): Promise<JsonObject> {
  return JSON.parse(
    await readFile(join(EXAMPLES_DIR, name, 'definition.json'), 'utf8'),
  ) as JsonObject;
}

/** The name the task is promoted with: its id is `task-<name>`. */
export function exampleTaskName(name: ExampleName): string {
  return name.replaceAll('-', ' ');
}

/**
 * The credential of the fake e-mail plugin. A test value that is not a secret of anything. It lives
 * in the `secrets` of the plugin and nowhere else: no argument, result, event or request of an
 * agent may carry it, and the tests look for it.
 */
export const TEST_SMTP_SECRET = 'smtp-test-value-0f3a9c1d';

/** The only places the fake e-mail plugin sends to (the allow-list of the plugin; the recipient is fixed in the definition). */
export const MAIL_ALLOWED: readonly string[] = ['reader@example.invalid', 'owner@example.invalid'];

export const CODE_HOST_REPO = 'example/daily-reports';

/** What the fake e-mail plugin sent. */
export interface SentMail {
  readonly to: string;
  readonly subject: string;
  /** The path the tool was given: the artifact of the task. */
  readonly path: string;
  readonly name: string;
  readonly body: Buffer;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * The attachment of `mail__send` is a descriptor `{path, name, type}`: an object, so the delivery
 * of a rehearsal (where a code step answers an empty `path`) is not an empty artifact.
 */
function attachmentPath(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  return textOf((value as { path?: unknown }).path);
}

/** `mail__send`: an e-mail plugin in memory. The credential stays in `#secrets`; the outbox is what it "sent". */
export class FakeMailPlugin {
  readonly outbox: SentMail[] = [];
  /** How many times the plugin logged in with its own credential. */
  logins = 0;
  readonly #secrets: Readonly<Record<string, string>> = { smtp_password: TEST_SMTP_SECRET };

  async send(args: Record<string, unknown>): Promise<ToolCallResult> {
    const to = textOf(args.to);
    const path = attachmentPath(args.attachment);
    if (to === undefined || path === undefined) {
      return { ok: false, result: { error: 'bad_arguments' }, code: 'plugin_failed' };
    }
    if (!MAIL_ALLOWED.includes(to)) {
      return { ok: false, result: { error: 'recipient_not_allowed' }, code: 'plugin_failed' };
    }
    let body: Buffer;
    try {
      body = await readFile(path);
    } catch {
      return { ok: false, result: { error: 'file_unreadable' }, code: 'plugin_failed' };
    }
    if (this.#secrets.smtp_password === undefined) {
      return { ok: false, result: { error: 'no_credential' }, code: 'plugin_failed' };
    }
    this.logins += 1;
    this.outbox.push({
      to,
      subject: textOf(args.subject) ?? '',
      path,
      name: basename(path),
      body,
    });
    return { ok: true, result: { queued: true, bytes: body.length } };
  }

  /** The verifier of `mail.send`: done when the outbox has that file for that recipient. */
  verify(record: SideEffectRecord): Promise<EffectVerdict> {
    const args = (record.params?.args ?? {}) as Record<string, unknown>;
    const path = attachmentPath(args.attachment);
    const sent = this.outbox.find((mail) => mail.to === args.to && mail.path === path);
    return Promise.resolve(
      sent === undefined
        ? { verdict: 'not_done' }
        : {
            verdict: 'done',
            result: { ok: true, result: { queued: true, bytes: sent.body.length } },
          },
    );
  }
}

/** `codehost__open_pr`: a plugin of a code host over the fake of the core: a commit, a push, a pull request. */
export class FakeCodeHostPlugin {
  readonly host = new FakeCodeHost();
  /** What each pull request carries: `<repo>:<branch>:<path>` to the text of the file. */
  readonly files = new Map<string, string>();

  constructor(seed: { readonly repo: string; readonly base: string }) {
    this.host.seedRemote(seed.repo, seed.base);
  }

  async openPr(args: Record<string, unknown>): Promise<ToolCallResult> {
    const repo = textOf(args.repo);
    const base = textOf(args.base);
    const branch = textOf(args.branch);
    const title = textOf(args.title);
    const path = textOf(args.path);
    const file = textOf(args.file);
    if (
      repo === undefined ||
      base === undefined ||
      branch === undefined ||
      title === undefined ||
      path === undefined ||
      file === undefined
    ) {
      return { ok: false, result: { error: 'bad_arguments' }, code: 'plugin_failed' };
    }
    try {
      const text = await readFile(file, 'utf8');
      this.host.commitLocal(repo, branch);
      await this.host.pushRef({ repo, branch });
      const pull = await this.host.openPullRequest({
        repo,
        head: branch,
        base,
        title,
        body: `Adds ${path}`,
      });
      this.files.set(`${repo}:${branch}:${path}`, text);
      return { ok: true, result: { number: pull.number, url: pull.url } };
    } catch (error) {
      return {
        ok: false,
        result: { error: error instanceof Error ? error.message : String(error) },
        code: 'plugin_failed',
      };
    }
  }

  /** The verifier of `codehost.open_pr`: done when a pull request is open for that branch. */
  async verify(record: SideEffectRecord): Promise<EffectVerdict> {
    const args = (record.params?.args ?? {}) as Record<string, unknown>;
    const repo = textOf(args.repo);
    const branch = textOf(args.branch);
    if (repo === undefined || branch === undefined) return { verdict: 'not_done' };
    const found = await this.host.findPullRequest({ repo, head: branch });
    return found === undefined
      ? { verdict: 'not_done' }
      : { verdict: 'done', result: { ok: true, result: { number: found.number, url: found.url } } };
  }
}

/** The tools the examples call, as the aggregator would hand them to the engine. */
export class ExampleTools implements ToolCaller {
  /** Every call that reached a tool, in order (`<plugin>__<tool>`). */
  readonly calls: string[] = [];
  /** The arguments of every call, as the tool got them. */
  readonly callArgs: Record<string, unknown>[] = [];
  readonly mail = new FakeMailPlugin();
  readonly codeHost = new FakeCodeHostPlugin({ repo: CODE_HOST_REPO, base: 'main' });

  find(_project: string, name: string): ToolRef | undefined {
    if (name === 'mail__send') return { plugin: 'mail', tool: 'send', effects: 'external_write' };
    if (name === 'codehost__open_pr') {
      return { plugin: 'codehost', tool: 'open_pr', effects: 'external_write' };
    }
    return undefined;
  }

  async call(
    _project: string,
    ref: ToolRef,
    args: Record<string, unknown>,
  ): Promise<ToolCallResult> {
    this.calls.push(`${ref.plugin}__${ref.tool}`);
    this.callArgs.push(args);
    if (ref.plugin === 'mail') return await this.mail.send(args);
    return await this.codeHost.openPr(args);
  }
}

/** What the validator is told is installed: the two plugins above. */
export const EXAMPLE_VALIDATE: ValidateOptions = {
  installed: { plugins: ['mail', 'codehost'], tools: ['mail__send', 'codehost__open_pr'] },
};

/** A simulation over memory, as the rehearsal needs. */
class MemoryEnvironment implements SimulationEnvironment {
  open(clock: Clock): Promise<{ store: Store; close: () => Promise<void> }> {
    return Promise.resolve({
      store: new InMemoryStore({ clock }),
      close: () => Promise.resolve(),
    });
  }
}

/** The rehearsal of `task.define` over the fake agent, as the daemon wires it (no script runs in it). */
export const rehearseExample: TaskRehearse = async (workflow) => {
  const result = await simulateWithFakeAgent(workflow, {
    maxSteps: 50,
    onLimit: 'truncate',
    validate: EXAMPLE_VALIDATE,
    environment: new MemoryEnvironment(),
  });
  return result.ok
    ? { ok: true, status: result.status, steps: result.path.length }
    : { ok: false, detail: result.detail };
};

export interface ExampleHarness {
  readonly dir: string;
  readonly world: World;
  readonly files: TaskStore;
  readonly tools: ExampleTools;
  /** The fake agent: what `model` steps ask goes here. */
  readonly port: FakeAgentRunPort;
  readonly runtime: WorkflowRuntime;
  readonly service: TaskService;
  /** Promotes a chat to the task of an example, confirms it and puts its scripts in the task folder. */
  makeTask(
    name: ExampleName,
    edit?: (definition: JsonObject) => void,
  ): Promise<{ taskId: string; rehearsal: unknown }>;
  /** Runs a task to its end and writes its record. */
  runToEnd(
    taskId: string,
    inputs?: Record<string, unknown>,
  ): Promise<{ n: number; folder: string; record: Awaited<ReturnType<TaskService['settle']>> }>;
  /** Every event of the log whose type starts with `prefix`. */
  events(prefix: string): Promise<EventEnvelope[]>;
  close(): Promise<void>;
}

const CHAT = 'talk-examples';

/** The task service, the engine and the fakes of the plugins, over a temp folder, with no scheduler. */
export async function exampleHarness(
  options: {
    rehearsal?: TaskSettings['rehearsal'];
    /** The Director a failed `code` step wakes (Phase 9b, P14); none by default. */
    director?: TaskServiceOptions['director'];
  } = {},
): Promise<ExampleHarness> {
  const dir = await mkdtemp(join(tmpdir(), 'ot-examples-'));
  const world = makeWorld();
  const tools = new ExampleTools();
  world.pluginEffects.register('mail', {
    type: 'mail.send',
    verify: (record) => tools.mail.verify(record),
  });
  world.pluginEffects.register('codehost', {
    type: 'codehost.open_pr',
    verify: (record) => tools.codeHost.verify(record),
  });
  const files = new TaskStore({ scenariosDir: dir });
  await world.store.scenarios.create({
    id: CHAT,
    kind: 'chat',
    flowId: 'chat',
    name: 'Talk',
    folder: join(dir, CHAT),
    profile: null,
    baseBranch: null,
  });
  const port = new FakeAgentRunPort();
  const launcher = defaultLauncher();
  const runtime = makeRuntime(world, {
    tools,
    // The scripts are real processes: the engine waits on them in real time.
    clock: exampleClock,
    settings: {
      ...DEFAULT_WORKFLOW_RUNTIME,
      // The scripts of the examples are `.mjs`: the interpreter of the tests is the node that runs them.
      codeInterpreters: { '.mjs': [process.execPath] },
    },
    validate: EXAMPLE_VALIDATE,
    steps: [
      ...GENERIC_STEP_RUNNERS,
      createModelStep(port),
      createCodeStep({
        launcher,
        env: () => ({ PATH: process.env.PATH ?? '' }),
        taskFolder: (scenarioId) => Promise.resolve(files.folderOf(scenarioId)),
        workflowFolder: (id) => join(dir, 'workflows', id),
        runFolder: (scenarioId, runId) => taskRunFolderOf(files, scenarioId, runId),
      }),
    ],
  });
  const taskSettings: TaskSettings = {
    ...DEFAULT_TASK_SETTINGS,
    rehearsal: options.rehearsal ?? 'required',
  };
  const service = new TaskService({
    store: world.store,
    files,
    runtime,
    settings: () => taskSettings,
    validate: () => EXAMPLE_VALIDATE,
    rehearse: rehearseExample,
    createTask: async ({ name, originScenarioId }) => {
      const id = taskBaseIdOf(name);
      const scenario = await world.store.scenarios.create({
        id,
        kind: 'task',
        flowId: 'task.define',
        name,
        folder: files.folderOf(id),
        profile: null,
        baseBranch: null,
        originScenarioId,
      });
      return { scenario };
    },
    prospectiveId: taskBaseIdOf,
    clock: world.clock,
    logger: { warn: () => undefined },
    watch: false,
    ...(options.director === undefined ? {} : { director: options.director }),
  });

  const harness: ExampleHarness = {
    dir,
    world,
    files,
    tools,
    port,
    runtime,
    service,
    async makeTask(name, edit) {
      const taskName = exampleTaskName(name);
      const definition = await exampleDefinition(name);
      edit?.(definition);
      const draft = await service.promote({
        originScenarioId: CHAT,
        name: taskName,
        definition,
      });
      const confirmed = await service.confirm(draft.draftId);
      const taskId = taskBaseIdOf(taskName);
      if (confirmed.taskId !== taskId) throw new Error(`the task is ${confirmed.taskId}`);
      await cp(join(EXAMPLES_DIR, name, 'scripts'), join(files.folderOf(taskId), 'scripts'), {
        recursive: true,
      });
      const saved = await files.latest(taskId);
      if (saved === undefined) throw new Error('the definition was not saved');
      const workflow = (saved.definition as { workflow: JsonObject }).workflow;
      world.definitions.set(`${taskId}@${saved.version}`, workflow);
      return { taskId, rehearsal: draft.rehearsal };
    },
    async runToEnd(taskId, inputs) {
      const started = await service.run({ taskId, ...(inputs === undefined ? {} : { inputs }) });
      await runtime.idle();
      const record = await service.settle(taskId, started.n);
      return { n: started.n, folder: started.folder, record };
    },
    async events(prefix) {
      const all = await world.store.events.readFrom(0, 20_000);
      return all.filter((event) => event.type.startsWith(prefix));
    },
    async close() {
      service.stop();
      await runtime.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
  return harness;
}

// ---- a local server for the sources and the archive ----

export interface FixtureRoute {
  readonly type: string;
  readonly body: string | Buffer;
  readonly status?: number;
}

export interface FixtureServer {
  /** `http://127.0.0.1:<port>`. */
  readonly origin: string;
  /** The paths that were asked for, in order. */
  readonly hits: string[];
  close(): Promise<void>;
}

/** A server on the loopback address: the only network the examples touch in the tests. */
export async function fixtureServer(
  routes: Readonly<Record<string, FixtureRoute>>,
): Promise<FixtureServer> {
  const hits: string[] = [];
  const server: Server = createServer((request, response) => {
    const path = request.url ?? '/';
    hits.push(path);
    const route = routes[path];
    if (route === undefined) {
      response.writeHead(404).end('not found');
      return;
    }
    response.writeHead(route.status ?? 200, { 'content-type': route.type }).end(route.body);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    hits,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}

/** A feed of RSS 2.0 with the items given. */
export function rssOf(
  title: string,
  items: readonly { title: string; link: string; published: string }[],
): string {
  const body = items
    .map(
      (item) =>
        `<item><title>${item.title}</title><link>${item.link}</link><pubDate>${item.published}</pubDate></item>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${title}</title>${body}</channel></rss>`;
}

/** The entries of a zip (stored or deflated), read apart from the reader of the example. */
export function entriesOfZip(zip: Buffer): Map<string, Buffer> {
  const found = new Map<string, Buffer>();
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('not a zip');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let index = 0; index < count; index += 1) {
    const method = zip.readUInt16LE(at + 10);
    const packedSize = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const packed = zip.subarray(start, start + packedSize);
    found.set(name, method === 8 ? inflateRawSync(packed) : Buffer.from(packed));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return found;
}

/**
 * A zip made here, apart from the reader of the example, so the two do not agree by a shared
 * mistake. The names are written as given: a test can make an entry that leaves the folder.
 */
export function zipOf(entries: readonly { name: string; data: string | Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const body = Buffer.from(data);
    const packed = deflateRawSync(body);
    const label = Buffer.from(name, 'utf8');
    const crc = crc32(body);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(label.length, 26);
    parts.push(local, label, packed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(0x21, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(body.length, 24);
    entry.writeUInt16LE(label.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, label);
    offset += local.length + label.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

// ---- the scheduler over the same harness (Fase 9b, P15b) ----

/**
 * The scheduler and the manager of the schedules over a harness of the examples: the same store, the
 * same clock (the FakeClock of the world), and the tasks started by the path of `run_task`.
 */
export function scheduleOver(harness: ExampleHarness): {
  readonly repository: ScheduleRepository;
  readonly scheduler: SchedulerService;
  readonly manager: ScheduleManager;
} {
  const { world } = harness;
  const repository = new ScheduleRepository({ store: world.store, clock: world.clock });
  const settings = parseConfig('').schedule;
  const scheduledTasks = createScheduledTasks({
    service: harness.service,
    files: harness.files,
    scenarios: world.store.scenarios,
  });
  const logger = pino({ level: 'silent' });
  const scheduler = new SchedulerService({
    clock: world.clock,
    repository,
    settings: () => settings,
    runtime: harness.runtime,
    library: { resolve: () => Promise.resolve(undefined) },
    taskRunner: scheduledTasks,
    plays: world.store.plays,
    events: world.store.events,
    logger,
  });
  const manager = new ScheduleManager({
    clock: world.clock,
    repository,
    scheduler,
    library: { resolve: () => Promise.resolve(undefined) },
    tasks: scheduledTasks,
    events: world.store.events,
    logger,
  });
  return { repository, scheduler, manager };
}
