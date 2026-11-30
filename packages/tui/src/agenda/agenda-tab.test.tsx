// SPDX-License-Identifier: MPL-2.0
import { ApiRequestError } from '@otheater/client';
import type { ApiEventEnvelope, ApiSchedule, ApiScheduleRun } from '@otheater/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupApps, renderApp, TEST_UI_SETTINGS, type RenderedApp } from '../ink.test-support.js';
import { fakeOnline, seedStores, type FakeOnline } from '../layout.test-support.js';
import type { UiSettings } from '../settings.js';
import type { AgendaApi } from './api.js';
import { createAgendaTab } from './agenda-tab.js';

/**
 * The tab Agenda over a fake API (P12 of Phase 9b): fake tasks, no daemon and no scheduler. What the
 * screen asks of the daemon is recorded, so a test says what was sent and in which order. The real
 * routes are tested in `agenda-tab.integration.test.tsx`.
 */

afterEach(cleanupApps);

const F9 = '\x1b[20~';
/** 2026-12-01 12:00 UTC, that is 09:00 in São Paulo. */
const NEXT = Date.UTC(2026, 11, 1, 12, 0);
/** 2026-11-30 12:00 UTC, that is 09:00 in São Paulo. */
const BEFORE = Date.UTC(2026, 10, 30, 12, 0);
const ZONE = 'America/Sao_Paulo';

function scheduleOf(id: string, target: string, overrides: Partial<ApiSchedule> = {}): ApiSchedule {
  return {
    id,
    target,
    trigger: { kind: 'cron', expression: '0 9 * * *' },
    timezone: ZONE,
    state: 'active',
    rules: { scenario: 'S1' },
    nextFireAt: NEXT,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function runOf(
  id: string,
  scheduleId: string,
  overrides: Partial<ApiScheduleRun> = {},
): ApiScheduleRun {
  return {
    id,
    scheduleId,
    scheduledFor: BEFORE,
    firedAt: BEFORE,
    finishedAt: BEFORE + 60_000,
    state: 'finished',
    reason: null,
    workflowRunId: null,
    ...overrides,
  };
}

function requestError(code: string, status: number, message: string): ApiRequestError {
  return new ApiRequestError({ status, body: { code, message } } as never, {
    routeId: 'pauseSchedule',
  });
}

class FakeAgendaApi implements AgendaApi {
  schedules: ApiSchedule[] = [];
  /** The history of each task, the newest first. */
  history = new Map<string, ApiScheduleRun[]>();
  listError: Error | undefined;
  commandError: Error | undefined;
  /** What `runNow` answers: 1 when the moment started a run, 0 when it only left a record. */
  started = 1;
  calls: string[] = [];
  /** The `limit` of every read of the history, with the task it was for. */
  limits: { id: string; limit: number }[] = [];

  list(): Promise<readonly ApiSchedule[]> {
    this.calls.push('list');
    if (this.listError !== undefined) return Promise.reject(this.listError);
    return Promise.resolve(this.schedules);
  }
  runs(scheduleId: string, limit: number): Promise<readonly ApiScheduleRun[]> {
    this.calls.push(`runs ${scheduleId}`);
    this.limits.push({ id: scheduleId, limit });
    return Promise.resolve((this.history.get(scheduleId) ?? []).slice(0, limit));
  }
  pause(scheduleId: string): Promise<ApiSchedule> {
    this.calls.push(`pause ${scheduleId}`);
    if (this.commandError !== undefined) return Promise.reject(this.commandError);
    return Promise.resolve(this.set(scheduleId, 'paused'));
  }
  resume(scheduleId: string): Promise<ApiSchedule> {
    this.calls.push(`resume ${scheduleId}`);
    if (this.commandError !== undefined) return Promise.reject(this.commandError);
    return Promise.resolve(this.set(scheduleId, 'active'));
  }
  runNow(scheduleId: string): Promise<number> {
    this.calls.push(`run ${scheduleId}`);
    if (this.commandError !== undefined) return Promise.reject(this.commandError);
    return Promise.resolve(this.started);
  }
  private set(scheduleId: string, state: ApiSchedule['state']): ApiSchedule {
    const found = this.schedules.find((schedule) => schedule.id === scheduleId);
    if (found === undefined) throw new Error('no schedule');
    const next = { ...found, state };
    this.schedules = this.schedules.map((schedule) =>
      schedule.id === scheduleId ? next : schedule,
    );
    return next;
  }
  count(call: string): number {
    return this.calls.filter((entry) => entry === call).length;
  }
}

let eventId = 0;
function emit(online: FakeOnline, type: string, payload: Record<string, unknown>): void {
  eventId += 1;
  const events = online.stores.events.getState().events;
  online.stores.events.setState({
    events: [
      ...events,
      { id: eventId + 9000, type, payload, timestamp: 1 } as unknown as ApiEventEnvelope,
    ],
  } as never);
}

async function waitUntil(check: () => boolean, ms = 3000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('timeout waiting for the condition');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function key(app: RenderedApp, sequence: string): Promise<string> {
  app.press(sequence);
  return app.settle();
}

interface Opened {
  readonly app: RenderedApp;
  readonly online: FakeOnline;
}

interface OpenOptions {
  readonly settings?: UiSettings;
  readonly systemLocale?: string;
  readonly ready?: string;
}

/** Opens the app on the tab Agenda with the fake API and waits for `wait` (a text of the tab). */
async function open(api: FakeAgendaApi, wait: string, options: OpenOptions = {}): Promise<Opened> {
  const online = fakeOnline();
  seedStores(online.stores);
  const app = await renderApp({
    connector: online.connector,
    size: { columns: 260, rows: 60 },
    tabContent: { agenda: createAgendaTab({ api }) },
    ...(options.settings === undefined ? {} : { settings: options.settings }),
    ...(options.systemLocale === undefined ? {} : { systemLocale: options.systemLocale }),
  });
  await app.waitForText(options.ready ?? 'SCENARIOS');
  app.press(F9);
  await app.waitForText(wait);
  return { app, online };
}

function standard(api: FakeAgendaApi): void {
  api.schedules = [
    scheduleOf('SCH1', 'nightly'),
    scheduleOf('SCH2', 'weekly-report', {
      trigger: { kind: 'interval', everyMs: 2 * 3_600_000 },
      rules: {},
    }),
    scheduleOf('SCH3', 'old-job', {
      state: 'paused',
      trigger: { kind: 'once', at: BEFORE },
      nextFireAt: null,
    }),
  ];
  api.history.set('SCH1', [
    runOf('SCR2', 'SCH1', { state: 'failed', reason: 'step failed', workflowRunId: 'R2' }),
    runOf('SCR1', 'SCH1'),
  ]);
  api.history.set('SCH3', [
    runOf('SCR3', 'SCH3', { firedAt: null, finishedAt: null, state: 'skipped', reason: 'paused' }),
  ]);
}

function withAgenda(agenda: Partial<UiSettings['agenda']>): UiSettings {
  return { ...TEST_UI_SETTINGS, agenda: { ...TEST_UI_SETTINGS.agenda, ...agenda } };
}

describe('the tab Agenda', () => {
  it('lists the tasks with state, next moment and last run, and the details and history of the one under the cursor', async () => {
    const api = new FakeAgendaApi();
    standard(api);
    const { app } = await open(api, 'nightly');
    await waitUntil(() => app.frame().includes('step failed'));
    const frame = app.frame();
    expect(frame).toContain('Scheduled tasks');
    expect(frame).toMatch(
      /nightly\s+active\s+next 2026-12-01 09:00\s+last failed 2026-11-30 09:00/,
    );
    expect(frame).toMatch(/weekly-report\s+active\s+next 2026-12-01 09:00\s+never ran/);
    expect(frame).toMatch(/old-job\s+paused\s+next not firing\s+last skipped 2026-11-30 09:00/);
    // The details of the first one.
    expect(frame).toContain('Workflow: nightly');
    expect(frame).toContain('Scenario: S1');
    expect(frame).toContain('Trigger: cron 0 9 * * * (America/Sao_Paulo)');
    expect(frame).toContain('Next moment: 2026-12-01 09:00');
    // Its history, the newest first.
    expect(frame).toMatch(/2026-11-30 09:00\s+failed\s+\(step failed\)\s+run R2/);
    expect(frame).toMatch(/2026-11-30 09:00\s+finished/);
    // The keys are in the screen, from the registry.
    expect(frame).toContain('K/J walk, P pause, E resume, N run now, R read again');
  });

  it('walks the tasks and reads the history of the one the cursor reaches', async () => {
    const api = new FakeAgendaApi();
    standard(api);
    const { app } = await open(api, 'nightly');
    await waitUntil(() => app.frame().includes('step failed'));
    await key(app, 'j');
    await waitUntil(() => app.frame().includes('Workflow: weekly-report'));
    expect(app.frame()).toContain('Trigger: every 2h after each run (America/Sao_Paulo)');
    expect(app.frame()).not.toContain('Scenario:');
    await waitUntil(() => app.frame().includes('No moment recorded yet.'));
    await key(app, 'j');
    await waitUntil(() => app.frame().includes('Workflow: old-job'));
    expect(app.frame()).toContain('Trigger: once at 2026-11-30 09:00');
    expect(app.frame()).toContain('Next moment: not firing');
    await waitUntil(() => /skipped\s+\(paused\)/.test(app.frame()));
    // The cursor stops at the end and `k` goes back.
    await key(app, 'j');
    expect(app.frame()).toContain('Workflow: old-job');
    await key(app, 'k');
    await key(app, 'k');
    await waitUntil(() => app.frame().includes('Workflow: nightly'));
    expect(api.limits.some((entry) => entry.id === 'SCH2' && entry.limit === 10)).toBe(true);
  });

  it('asks the history of the selected task for as many rows as ui.agenda.historyRows says', async () => {
    const api = new FakeAgendaApi();
    standard(api);
    const { app } = await open(api, 'nightly', { settings: withAgenda({ historyRows: 1 }) });
    await waitUntil(() => app.frame().includes('step failed'));
    expect(api.limits.filter((entry) => entry.limit === 10)).toEqual([]);
    expect(api.limits.some((entry) => entry.id === 'SCH1' && entry.limit === 1)).toBe(true);
    // Only the newest moment of the task is in the history.
    expect(app.frame()).not.toMatch(/2026-11-30 09:00\s+finished/);
  });

  it('says there is no task and how to create one, and reads again on R', async () => {
    const api = new FakeAgendaApi();
    const { app } = await open(api, 'No scheduled task');
    expect(app.frame()).toContain('ot schedule add');
    const reads = api.count('list');
    api.schedules = [scheduleOf('SCH9', 'late-job')];
    await key(app, 'r');
    await app.waitForText('late-job');
    expect(api.count('list')).toBeGreaterThan(reads);
  });

  it('says the schedule could not be read, and recovers on R', async () => {
    const api = new FakeAgendaApi();
    api.listError = requestError('unavailable', 503, 'the scheduler is off');
    const { app } = await open(api, 'Could not read the schedule');
    expect(app.frame()).toContain('the scheduler is off');
    api.listError = undefined;
    standard(api);
    await key(app, 'r');
    await app.waitForText('nightly');
  });

  it('asks before it pauses, and y pauses the task and says so', async () => {
    const api = new FakeAgendaApi();
    standard(api);
    const { app } = await open(api, 'nightly');
    await key(app, 'p');
    await app.waitForText('Pause nightly?');
    expect(app.frame()).toContain('y confirms, any other key cancels');
    // Nothing was sent before the answer.
    expect(api.calls.some((call) => call.startsWith('pause'))).toBe(false);
    await key(app, 'y');
    await waitUntil(() => api.calls.includes('pause SCH1'));
    await app.waitForText('nightly paused.');
    await waitUntil(() => /nightly\s+paused\s+next not firing/.test(app.frame()));
    expect(app.frame()).not.toContain('Pause nightly?');
  });

  it('cancels the question on any key but y, and the key does nothing else', async () => {
    const api = new FakeAgendaApi();
    standard(api);
    const { app } = await open(api, 'nightly');
    await key(app, 'p');
    await app.waitForText('Pause nightly?');
    await key(app, 'n');
    await waitUntil(() => !app.frame().includes('Pause nightly?'));
    expect(api.calls.some((call) => call.startsWith('pause'))).toBe(false);
    // The key that cancels is not a command of the tab: the cursor did not move.
    await key(app, 'p');
    await app.waitForText('Pause nightly?');
    await key(app, 'j');
    await waitUntil(() => !app.frame().includes('Pause nightly?'));
    expect(app.frame()).toContain('Workflow: nightly');
    expect(api.calls.some((call) => call.startsWith('pause'))).toBe(false);
  });

  it('pauses at once when ui.agenda.confirm is direct', async () => {
    const api = new FakeAgendaApi();
    standard(api);
    const { app } = await open(api, 'nightly', { settings: withAgenda({ confirm: 'direct' }) });
    await key(app, 'p');
    await waitUntil(() => api.calls.includes('pause SCH1'));
    await app.waitForText('nightly paused.');
    expect(app.frame()).not.toContain('Pause nightly?');
  });

  it('does not ask before it resumes, and a paused task fires again', async () => {
    const api = new FakeAgendaApi();
    standard(api);
    const { app } = await open(api, 'nightly');
    await key(app, 'j');
    await key(app, 'j');
    await app.waitForText('Workflow: old-job');
    await key(app, 'e');
    await waitUntil(() => api.calls.includes('resume SCH3'));
    await app.waitForText('old-job resumed.');
    await waitUntil(() => /old-job\s+active/.test(app.frame()));
  });

  it('says what cannot be done with the task as it stands, without asking the daemon', async () => {
    const api = new FakeAgendaApi();
    standard(api);
    api.schedules = [
      ...api.schedules,
      scheduleOf('SCH4', 'done-job', { state: 'completed', nextFireAt: null }),
    ];
    const { app } = await open(api, 'nightly');
    // Resume an active task.
    await key(app, 'e');
    await app.waitForText('nightly is not paused.');
    // Pause a paused one.
    await key(app, 'j');
    await key(app, 'j');
    await app.waitForText('Workflow: old-job');
    await key(app, 'p');
    await app.waitForText('old-job is already paused.');
    // A completed one has nothing to pause or resume.
    await key(app, 'j');
    await app.waitForText('Workflow: done-job');
    await key(app, 'p');
    await app.waitForText('done-job is completed');
    await key(app, 'e');
    await app.waitForText('done-job is completed');
    expect(api.calls.some((call) => /^(pause|resume)/.test(call))).toBe(false);
  });

  it('asks before it runs now, and y starts the run', async () => {
    const api = new FakeAgendaApi();
    standard(api);
    const { app } = await open(api, 'nightly');
    await key(app, 'n');
    await app.waitForText('Run nightly now?');
    expect(api.calls.some((call) => call.startsWith('run '))).toBe(false);
    await key(app, 'y');
    await waitUntil(() => api.calls.includes('run SCH1'));
    await app.waitForText('nightly started a run.');
  });

  it('says a run now that only left a record did not start a run', async () => {
    const api = new FakeAgendaApi();
    standard(api);
    api.started = 0;
    const { app } = await open(api, 'nightly', { settings: withAgenda({ confirm: 'direct' }) });
    await key(app, 'n');
    await waitUntil(() => api.calls.includes('run SCH1'));
    await app.waitForText('nightly did not start a run: see the history.');
  });

  it('shows why a command failed, with nothing the daemon wrote that could move the cursor', async () => {
    const api = new FakeAgendaApi();
    standard(api);
    api.commandError = requestError('conflict', 409, 'busy\u001b[2J\u0007now');
    const { app } = await open(api, 'nightly', { settings: withAgenda({ confirm: 'direct' }) });
    await key(app, 'p');
    await app.waitForText('Failed:');
    const frame = app.frame();
    expect(frame).not.toContain('\u001b');
    expect(frame).not.toContain('\u0007');
  });

  it('reads again when a schedule event arrives, and ignores the events of other things', async () => {
    const api = new FakeAgendaApi();
    standard(api);
    const { app, online } = await open(api, 'nightly');
    await waitUntil(() => app.frame().includes('step failed'));
    const reads = api.count('list');
    emit(online, 'plugin.installed', { plugin: 'x' });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(api.count('list')).toBe(reads);
    // A task came from the terminal and a moment of another one fired.
    api.schedules = [...api.schedules, scheduleOf('SCH7', 'from-terminal')];
    emit(online, 'schedule.created', { schedule: 'SCH7' });
    await app.waitForText('from-terminal');
    expect(api.count('list')).toBeGreaterThan(reads);
    api.history.set('SCH1', [
      runOf('SCR8', 'SCH1', { state: 'missed', reason: 'daemon was off' }),
      ...(api.history.get('SCH1') ?? []),
    ]);
    emit(online, 'schedule.missed', { schedule: 'SCH1' });
    await app.waitForText('daemon was off');
  });

  it('merges a burst of events into one read', async () => {
    const api = new FakeAgendaApi();
    standard(api);
    const { app, online } = await open(api, 'nightly');
    await waitUntil(() => app.frame().includes('step failed'));
    const reads = api.count('list');
    for (let n = 0; n < 5; n += 1) emit(online, 'schedule.fired', { schedule: 'SCH1' });
    await waitUntil(() => api.count('list') > reads);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(api.count('list')).toBe(reads + 1);
  });

  it('never draws a control sequence a task name or a reason carries', async () => {
    const api = new FakeAgendaApi();
    api.schedules = [scheduleOf('SCH1', 'bad\u001b]0;pwn\u0007name\u001b[2J')];
    api.history.set('SCH1', [runOf('SCR1', 'SCH1', { state: 'failed', reason: 'x\u001b[31my' })]);
    const { app } = await open(api, 'badname');
    await app.waitForText('xy');
    expect(app.frame()).not.toContain('\u001b');
    expect(app.frame()).not.toContain('\u0007');
  });

  it('speaks Portuguese and takes s as the yes', async () => {
    const api = new FakeAgendaApi();
    standard(api);
    const { app } = await open(api, 'Tarefas agendadas', {
      systemLocale: 'pt_BR.UTF-8',
      ready: 'CENÁRIOS',
    });
    const frame = app.frame();
    expect(frame).toMatch(/nightly\s+ativa\s+próxima 2026-12-01 09:00\s+última falhou/);
    expect(frame).toMatch(/weekly-report\s+ativa\s+próxima 2026-12-01 09:00\s+nunca rodou/);
    expect(frame).toContain('Detalhes');
    expect(frame).toContain('Histórico');
    await key(app, 'p');
    await app.waitForText('Pausar nightly?');
    expect(app.frame()).toContain('s confirma, qualquer outra tecla cancela');
    await key(app, 's');
    await waitUntil(() => api.calls.includes('pause SCH1'));
    await app.waitForText('nightly pausada.');
  });
});
