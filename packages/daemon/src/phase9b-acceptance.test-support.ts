// SPDX-License-Identifier: MPL-2.0
// Shared by the acceptance of Phase 9b only (excluded from the build of the package).
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EventEnvelope, ScheduleRunRecord } from '@otheater/core';
import type { PullRequest } from '@otheater/core';
import pino from 'pino';
import { expect, vi } from 'vitest';
import { closeRigs, makeRig, type Rig } from './api/routes/schedules.test-support.js';
import { parseConfig } from './config.js';
import { createQuotaGate } from './scheduler/quota-gate.js';
import { ScheduleRepository } from './scheduler/schedule-repository.js';
import { SchedulerService } from './scheduler/service.js';
import { CODE_HOST_REPO, ExampleTools } from './tasks/examples.test-support.js';
import { createUnattended } from './unattended/service.js';
import { DEFAULT_WORKFLOW_RUNTIME } from './workflows/runtime-config.js';
import type { WorkflowRuntime } from './workflows/runtime.js';
import { makeRuntime, makeWorld, publish, type World } from './workflows/runtime.test-support.js';

/**
 * The rig of the acceptance of Phase 9b (P15): the real {@link SchedulerService} and the real
 * `WorkflowRuntime` over the clock of the world (a `FakeClock`), the REST routes of the schedules in
 * front of them, and the fakes of the world outside: the code host (`FakeCodeHost`), the e-mail
 * plugin, the quota, the notifier and the hold on the machine. Nothing here sleeps in real time.
 */

export const MINUTE = 60_000;
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** 2026-01-01T00:00:00Z, where the clock of the world starts. */
export const WORLD_START = Date.parse('2026-01-01T00:00:00Z');
/** `0 9 * * *` in São Paulo (UTC-3, no summer time in 2026) is 12:00Z: the first moment after the start. */
export const FIRST_MOMENT = Date.parse('2026-01-01T12:00:00Z');
export const SAO_PAULO = 'America/Sao_Paulo';
export const DAILY_AT_NINE = { kind: 'cron', expression: '0 9 * * *' } as const;

/** The scenario every scheduled run starts in: a task, so the unattended rule is `schedule.unattended_decision`. */
export const TASK_SCENARIO = 'scn-scheduled-task';

/** The workflows of the library of the rig. */
export const DAILY_REPORT = 'daily-report';
export const HELD_REPORT = 'held-report';
export const GATED_PUBLISH = 'gated-publish';
export const GATED_PUBLISH_IRREVERSIBLE = 'gated-publish-irreversible';

/** What the rig puts in the config of the daemon: a run may last, and the quota may be waited for, long enough for a test day. */
export const RIG_CONFIG = [
  'schedule:',
  '  budget:',
  '    max_duration: 12h',
  '  quota:',
  '    max_delay: 6h',
  '',
].join('\n');

interface WorkflowSource {
  readonly id: string;
  readonly version: string;
  readonly engine: string;
  readonly inputs: Record<string, unknown>;
  readonly nodes: Record<string, unknown>;
  readonly edges: string[];
}

const REPORT_INPUTS = {
  edition: { type: 'string', default: 'e0' },
  file: { type: 'string', default: '' },
};

/** The call that opens the pull request of a report at the fake code host. */
const OPEN_REPORT_PR = {
  step: 'call_tool',
  params: {
    tool: 'codehost__open_pr',
    args: {
      repo: CODE_HOST_REPO,
      base: 'main',
      branch: 'reports/${inputs.edition}',
      title: 'Daily report ${inputs.edition}',
      path: 'reports/${inputs.edition}.md',
      file: '${inputs.file}',
    },
  },
};

/** One node: it opens the pull request of the report. */
function dailyReport(): WorkflowSource {
  return {
    id: DAILY_REPORT,
    version: '1.0.0',
    engine: '>=1 <2',
    inputs: REPORT_INPUTS,
    nodes: { open_pr: OPEN_REPORT_PR },
    edges: ['open_pr -> done when output.ok', 'open_pr -> failed'],
  };
}

/** A workflow that waits for an answer with no deadline: a run that stays open until the test ends it. */
function heldReport(): WorkflowSource {
  return {
    id: HELD_REPORT,
    version: '1.0.0',
    engine: '>=1 <2',
    inputs: REPORT_INPUTS,
    nodes: { ask: { step: 'approval', params: { prompt: 'Go on with the report?' } } },
    edges: ['ask -> done when output.approved', 'ask -> cancelled'],
  };
}

/**
 * Asks before it publishes, and when nobody answers goes on by the rule of the scheduled tasks:
 * the recommended option at the deadline of the node (30 min), or the safe option when the
 * question is `irreversible`.
 */
function gatedPublish(irreversible: boolean): WorkflowSource {
  return {
    id: irreversible ? GATED_PUBLISH_IRREVERSIBLE : GATED_PUBLISH,
    version: '1.0.0',
    engine: '>=1 <2',
    inputs: REPORT_INPUTS,
    nodes: {
      ask: {
        step: 'approval',
        params: {
          prompt: 'Publish the report?',
          on_timeout: 'recommended',
          timeout: '30m',
          recommended: 'allow',
          ...(irreversible ? { irreversible: true, safe_option: 'deny' } : {}),
        },
      },
      publish: OPEN_REPORT_PR,
    },
    edges: [
      'ask -> publish when output.approved',
      'ask -> cancelled',
      'publish -> done when output.ok',
      'publish -> failed',
    ],
  };
}

/** What `POST /v1/schedules` takes, for one of the workflows above. */
export interface ScheduleBody {
  readonly target: string;
  readonly trigger: { readonly kind: 'cron'; readonly expression: string };
  readonly timezone: string;
  readonly rules: Record<string, unknown>;
}

/** The rig. `reportFile` is the file the pull request carries. */
export interface SchedulerRig {
  readonly world: World;
  readonly tools: ExampleTools;
  readonly repository: ScheduleRepository;
  readonly scheduler: SchedulerService;
  readonly runtime: WorkflowRuntime;
  readonly api: Rig;
  readonly reportFile: string;
  /** What the quota says; the test changes it. */
  readonly quota: { state: 'ok' | 'exhausted'; untilReset: number | null };
  readonly notifier: { readonly notify: ReturnType<typeof vi.fn> };
  readonly keepAwake: {
    readonly acquire: ReturnType<typeof vi.fn>;
    readonly releaseAll: ReturnType<typeof vi.fn>;
    readonly leases: { release: ReturnType<typeof vi.fn> }[];
  };
  /** The body of a schedule of `target`, with the rules the scheduler needs. */
  body(
    target: string,
    options?: { trigger?: ScheduleBody['trigger']; inputs?: Record<string, unknown> },
  ): ScheduleBody;
  /** `POST /v1/schedules` with `confirm: true`: the id of the schedule saved. */
  create(body: ScheduleBody): Promise<string>;
  /** Every event of the log of this type (of the run `playId`, when given). */
  events(type: string, playId?: string): Promise<EventEnvelope[]>;
  /** The rows of `schedule_runs` of a schedule, oldest moment first. */
  runs(scheduleId?: string): Promise<readonly ScheduleRunRecord[]>;
  /** The pull requests the fake code host holds. */
  pullRequests(): readonly PullRequest[];
  /** The state of the play of a workflow run. */
  playState(runId: string): Promise<string | undefined>;
  /** Waits for the engine to be quiet (every run is done or waiting on something that needs the clock). */
  idle(): Promise<void>;
  /** Waits until a run has opened its `count`-th question. */
  untilAsking(count?: number): Promise<void>;
  /** Waits until a run holds the deadline of its question (the sleep of the limit plus the sleep of the deadline). */
  untilDeadlineSet(): Promise<void>;
}

const open: { dir: string; scheduler: SchedulerService; runtime: WorkflowRuntime }[] = [];

/** Stops every rig made since the last call (use it in `afterEach`). */
export async function closeSchedulerRigs(): Promise<void> {
  for (const rig of open.splice(0)) {
    await rig.scheduler.stop();
    await rig.runtime.stop();
    await rm(rig.dir, { recursive: true, force: true });
  }
  await closeRigs();
}

export async function makeSchedulerRig(options: { config?: string } = {}): Promise<SchedulerRig> {
  const configText = options.config ?? RIG_CONFIG;
  const parsed = parseConfig(configText);
  const dir = await mkdtemp(join(tmpdir(), 'ot-phase9b-'));
  const reportFile = join(dir, 'report.md');
  await writeFile(reportFile, '# Daily report\n');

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
  await world.store.scenarios.create({
    id: TASK_SCENARIO,
    kind: 'task',
    flowId: 'task',
    name: 'Scheduled task',
    folder: '/x',
  });

  // The library of the scheduler: the workflows above, each at 1.0.0, also known to the runtime.
  const sources = new Map<string, WorkflowSource>();
  for (const source of [
    dailyReport(),
    heldReport(),
    gatedPublish(false),
    gatedPublish(true),
  ] as const) {
    sources.set(source.id, source);
    publish(world, source);
  }
  const library = {
    resolve: (id: string) =>
      Promise.resolve(
        sources.has(id)
          ? ({ id, version: '1.0.0', definition: sources.get(id) } as never)
          : undefined,
      ),
  };

  const unattended = createUnattended({
    store: world.store,
    clock: world.clock,
    settings: () => ({
      chat: parsed.chat.unanswered,
      schedule: parsed.schedule.unattended_decision,
    }),
  });
  const runtime = makeRuntime(world, {
    tools,
    settings: DEFAULT_WORKFLOW_RUNTIME,
    unattended,
  });

  const quota: SchedulerRig['quota'] = { state: 'ok', untilReset: null };
  const gate = createQuotaGate({
    profiles: () => Promise.resolve([{ client: 'claude-code', profile: 'main' }]),
    quota: {
      statusOf: () =>
        Promise.resolve({
          state: quota.state,
          untilReset: quota.untilReset,
          windows: quota.untilReset === null ? [] : [{ resetsAt: quota.untilReset }],
        } as never),
    },
    clock: world.clock,
  });

  const notifier = { notify: vi.fn(() => Promise.resolve({ deliveries: [] } as never)) };
  const leases: { release: ReturnType<typeof vi.fn> }[] = [];
  const keepAwake = {
    acquire: vi.fn(() => {
      const lease = { release: vi.fn(() => Promise.resolve()) };
      leases.push(lease);
      return Promise.resolve(lease);
    }),
    releaseAll: vi.fn(() => Promise.resolve()),
    leases,
  };

  const repository = new ScheduleRepository({ store: world.store, clock: world.clock });
  const scheduler = new SchedulerService({
    clock: world.clock,
    repository,
    settings: () => parseConfig(configText).schedule,
    runtime,
    library,
    plays: world.store.plays,
    events: world.store.events,
    logger: pino({ level: 'silent' }),
    notifier,
    keepAwake,
    quota: gate,
  });
  const api = await makeRig({
    clock: world.clock,
    store: world.store,
    scheduler,
    library,
  });
  open.push({ dir, scheduler, runtime });

  const rig: SchedulerRig = {
    world,
    tools,
    repository,
    scheduler,
    runtime,
    api,
    reportFile,
    quota,
    notifier,
    keepAwake,
    body(target, bodyOptions = {}) {
      return {
        target,
        trigger: bodyOptions.trigger ?? DAILY_AT_NINE,
        timezone: SAO_PAULO,
        rules: {
          scenario: TASK_SCENARIO,
          inputs: { edition: '2026-01-01', file: reportFile, ...bodyOptions.inputs },
        },
      };
    },
    async create(body) {
      const saved = await api.call('POST', '/v1/schedules', { ...body, confirm: true });
      expect(saved.status).toBe(200);
      const json = saved.json as { confirmed: boolean; schedule: { id: string } };
      expect(json.confirmed).toBe(true);
      return json.schedule.id;
    },
    async events(type, playId) {
      const all = await world.store.events.readFrom(0, 20_000);
      return all.filter(
        (event) => event.type === type && (playId === undefined || event.playId === playId),
      );
    },
    runs(scheduleId = 'SCH1') {
      return repository.listRuns({ scheduleId });
    },
    pullRequests() {
      return tools.codeHost.host.pullRequests();
    },
    async playState(runId) {
      return (await world.store.plays.get(runId))?.state;
    },
    idle() {
      return runtime.idle();
    },
    async untilAsking(count = 1) {
      await vi.waitFor(() => {
        expect(world.asks.opened.length).toBeGreaterThanOrEqual(count);
      });
    },
    async untilDeadlineSet() {
      await vi.waitFor(() => {
        expect(world.asks.opened.length).toBeGreaterThan(0);
        expect(world.clock.pendingSleeps).toBeGreaterThanOrEqual(2);
      });
    },
  };
  return rig;
}
