// SPDX-License-Identifier: MPL-2.0
import type { JsonValue } from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import pino from 'pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AskApproval } from '../browser/approval.js';
import { ToolFailure, ToolHandlers, type ToolCall } from '../mcp/handlers.js';
import { ScheduleManager } from './manage.js';
import { ScheduleRepository } from './schedule-repository.js';
import { CANCEL_LABEL, PAUSE_LABEL, SAVE_LABEL, ScheduleTools } from './tools.js';

const START = Date.parse('2026-05-10T12:00:00Z');
const SP = 'America/Sao_Paulo';

interface Asked {
  readonly scenarioId: string;
  readonly question: string;
  readonly labels: readonly string[];
  readonly recommended: string | undefined;
}

interface SetupOptions {
  /** What the Producer answers (default: a Save); a function to answer later. */
  readonly answer?: JsonValue | (() => Promise<JsonValue>);
  /** There is nothing to ask with. */
  readonly noAsk?: boolean;
  /** The ask comes back `undefined` (the orchestration is not up). */
  readonly notUp?: boolean;
}

async function setup(options: SetupOptions = {}) {
  const clock = new FakeClock(START);
  const store = new InMemoryStore({ clock });
  await store.scenarios.create({
    id: 'talk-1',
    kind: 'chat',
    flowId: 'chat',
    name: 'Talk',
    folder: '/tmp/ot-schedule-tools/talk-1',
    profile: null,
    baseBranch: null,
  });
  await store.plays.create({
    id: 'play-chat',
    scenarioId: 'talk-1',
    need: 'chat',
    flowId: 'chat',
    flowVersion: 1,
    state: 'open',
    snapshot: {},
    counters: {},
    parentPlayId: null,
  });
  const repository = new ScheduleRepository({ store, clock });
  const wake = vi.fn();
  const manager = new ScheduleManager({
    clock,
    repository,
    scheduler: { wake, fire: () => Promise.resolve(1) },
    osTrigger: { reconcile: () => Promise.resolve({}) },
    library: {
      resolve: (id: string) => Promise.resolve(id === 'nightly' ? ({ id } as never) : undefined),
    },
    quota: { nextReset: () => Promise.resolve(null) },
    events: store.events,
    logger: pino({ level: 'silent' }),
  });
  const asked: Asked[] = [];
  const ask: AskApproval = (scenarioId, input) => {
    if (options.notUp === true) return Promise.resolve(undefined);
    const [question] = input.questions;
    asked.push({
      scenarioId,
      question: question?.question ?? '',
      labels: (question?.options ?? []).map((option) => option.label),
      recommended: question?.recommended,
    });
    // `in`, not `??`: a `null` answer is an answer too.
    const answer = 'answer' in options ? options.answer : SAVE_LABEL;
    return Promise.resolve({
      decisionId: `d${String(asked.length)}`,
      answer: typeof answer === 'function' ? answer() : Promise.resolve(answer),
    });
  };
  const handlers = new ToolHandlers();
  const tools = new ScheduleTools(store, () => (options.noAsk === true ? undefined : ask));
  tools.register(handlers);
  const events = async () => (await store.events.readFrom(0, 100)).map((event) => ({ ...event }));
  const types = async () => (await events()).map((event) => event.type);
  return { handlers, tools, manager, repository, asked, events, types, wake };
}

function callOf(
  tool: string,
  input: unknown,
  extra: { playId?: string | undefined; signal?: AbortSignal } = {},
): ToolCall {
  const playId = 'playId' in extra ? extra.playId : 'play-chat';
  return {
    tool: { name: tool } as never,
    input,
    caller: {
      role: 'director',
      attemptId: 'attempt-1',
      sessionId: undefined,
      correlation: playId === undefined ? {} : { playId },
      record: () => Promise.resolve(),
      ...(extra.signal === undefined ? {} : { signal: extra.signal }),
    },
  };
}

async function invoke(
  handlers: ToolHandlers,
  tool: string,
  input: unknown,
  extra?: Parameters<typeof callOf>[2],
): Promise<unknown> {
  const handler = handlers.get(tool);
  if (handler === undefined) throw new Error(`no handler ${tool}`);
  return await handler(callOf(tool, input, extra));
}

async function failure(work: Promise<unknown>): Promise<ToolFailure> {
  try {
    await work;
  } catch (error) {
    if (error instanceof ToolFailure) return error;
    throw error;
  }
  throw new Error('it did not refuse');
}

const daily = {
  target: 'nightly',
  scenario: 'S1',
  kind: 'cron',
  cron: '0 9 * * *',
  timezone: SP,
} as const;

describe('the tools schedule, list_schedules and pause_schedule', () => {
  let t: Awaited<ReturnType<typeof setup>>;

  beforeEach(async () => {
    t = await setup();
  });

  it('registers the three handlers', () => {
    for (const name of ['schedule', 'list_schedules', 'pause_schedule']) {
      expect(t.handlers.has(name), name).toBe(true);
    }
  });

  it('answers unavailable until the manager is bound, and asks nothing', async () => {
    for (const [tool, input] of [
      ['schedule', daily],
      ['list_schedules', {}],
      ['pause_schedule', { scheduleId: 'SCH1' }],
    ] as const) {
      expect((await failure(invoke(t.handlers, tool, input))).code, tool).toBe('unavailable');
    }
    expect(t.asked).toEqual([]);
  });

  describe('schedule', () => {
    beforeEach(() => {
      t.tools.bind(t.manager);
    });

    it('asks the Producer in the scenario of the chat, with what would be saved and the next run', async () => {
      await invoke(t.handlers, 'schedule', { ...daily, inputs: { depth: 2 } });
      expect(t.asked).toHaveLength(1);
      const [asked] = t.asked;
      expect(asked?.scenarioId).toBe('talk-1');
      expect(asked?.labels).toEqual([SAVE_LABEL, CANCEL_LABEL]);
      // Nothing is pre-selected: a yes is never the default.
      expect(asked?.recommended).toBeUndefined();
      expect(asked?.question).toContain('nightly');
      expect(asked?.question).toContain('cron 0 9 * * *');
      expect(asked?.question).toContain(SP);
      expect(asked?.question).toContain('2026-05-11 09:00');
      expect(asked?.question).toContain('"depth":2');
    });

    it('the draft saves nothing while the Producer has not answered', async () => {
      let answer: (value: JsonValue) => void = () => undefined;
      const waiting = await setup({
        answer: () =>
          new Promise<JsonValue>((resolve) => {
            answer = resolve;
          }),
      });
      waiting.tools.bind(waiting.manager);
      const pending = invoke(waiting.handlers, 'schedule', daily);
      await vi.waitFor(() => {
        expect(waiting.asked).toHaveLength(1);
      });
      expect(await waiting.repository.list()).toEqual([]);
      expect(await waiting.events()).toEqual([]);
      expect(waiting.wake).not.toHaveBeenCalled();
      answer(SAVE_LABEL);
      expect(await pending).toMatchObject({ saved: true });
    });

    it('saves after a Save: the schedule, the event schedule.created with the source mcp, the next run', async () => {
      const result = (await invoke(t.handlers, 'schedule', daily)) as Record<string, unknown>;
      expect(result).toMatchObject({
        saved: true,
        scheduleId: 'SCH1',
        nextFireAt: Date.parse('2026-05-11T12:00:00Z'),
      });
      expect(String(result.nextFireText)).toContain('2026-05-11 09:00');
      expect(result.draft).toMatchObject({ target: 'nightly', state: 'active', timezone: SP });
      const saved = await t.repository.list();
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({ id: 'SCH1', target: 'nightly' });
      const [created] = await t.events();
      expect(created).toMatchObject({
        type: 'schedule.created',
        payload: { schedule: 'SCH1', target: 'nightly', kind: 'cron', source: 'mcp' },
      });
      expect(t.wake).toHaveBeenCalledTimes(1);
    });

    it('takes the answer in the shapes the channel gives it', async () => {
      for (const answer of [{ selected: [SAVE_LABEL] }, { answers: [[' save ']] }]) {
        const run = await setup({ answer });
        run.tools.bind(run.manager);
        expect(await invoke(run.handlers, 'schedule', daily)).toMatchObject({ saved: true });
        expect(await run.repository.list()).toHaveLength(1);
      }
    });

    it('saves nothing when the Producer cancels, and says so', async () => {
      const run = await setup({ answer: CANCEL_LABEL });
      run.tools.bind(run.manager);
      const result = (await invoke(run.handlers, 'schedule', daily)) as Record<string, unknown>;
      expect(result).toMatchObject({ saved: false });
      expect(result.scheduleId).toBeUndefined();
      // The draft still comes back, so the Director can say what was declined.
      expect(result.draft).toMatchObject({ target: 'nightly' });
      expect(await run.repository.list()).toEqual([]);
      expect(await run.events()).toEqual([]);
      expect(run.wake).not.toHaveBeenCalled();
    });

    it('saves nothing for an answer that is not exactly a Save', async () => {
      const answers: JsonValue[] = [
        '',
        'ok',
        'sure, go ahead',
        [],
        null,
        {},
        [SAVE_LABEL, CANCEL_LABEL],
        { selected: ['Save', 'Cancel'] },
        `${SAVE_LABEL} it later`,
      ];
      for (const answer of answers) {
        const run = await setup({ answer });
        run.tools.bind(run.manager);
        expect(await invoke(run.handlers, 'schedule', daily), JSON.stringify(answer)).toMatchObject(
          { saved: false },
        );
        expect(await run.repository.list(), JSON.stringify(answer)).toEqual([]);
        expect(await run.types()).toEqual([]);
      }
    });

    it('saves nothing when nobody can be asked', async () => {
      for (const options of [{ noAsk: true }, { notUp: true }]) {
        const run = await setup(options);
        run.tools.bind(run.manager);
        const refused = await failure(invoke(run.handlers, 'schedule', daily));
        expect(refused.code).toBe('producer_unavailable');
        expect(await run.repository.list()).toEqual([]);
        expect(await run.types()).toEqual([]);
      }
    });

    it('saves nothing when the question is cancelled or the call is aborted while waiting', async () => {
      const rejected = await setup({ answer: () => Promise.reject(new Error('daemon stopping')) });
      rejected.tools.bind(rejected.manager);
      expect((await failure(invoke(rejected.handlers, 'schedule', daily))).code).toBe('cancelled');
      expect(await rejected.repository.list()).toEqual([]);

      const controller = new AbortController();
      const never = await setup({ answer: () => new Promise<JsonValue>(() => undefined) });
      never.tools.bind(never.manager);
      const pending = failure(
        invoke(never.handlers, 'schedule', daily, { signal: controller.signal }),
      );
      await vi.waitFor(() => {
        expect(never.asked).toHaveLength(1);
      });
      controller.abort();
      expect((await pending).code).toBe('cancelled');
      expect(await never.repository.list()).toEqual([]);
      expect(await never.types()).toEqual([]);
    });

    it('does not ask for a call that is not in a chat', async () => {
      const refused = await failure(invoke(t.handlers, 'schedule', daily, { playId: undefined }));
      expect(refused.code).toBe('scenario_required');
      expect(t.asked).toEqual([]);
    });

    it('refuses a bad draft before asking anyone, and writes nothing', async () => {
      const cases: [string, Record<string, unknown>][] = [
        ['a workflow the library does not know', { ...daily, target: 'ghost' }],
        ['a time zone that does not exist', { ...daily, timezone: 'Mars/Olympus' }],
        ['a cron with nothing in it', { ...daily, cron: undefined }],
        ['a cron expression that is not cron', { ...daily, cron: 'every morning' }],
        ['a field of another kind', { ...daily, every: '30m' }],
        [
          'an interval that is not a duration',
          { ...daily, kind: 'interval', cron: undefined, every: 'soon' },
        ],
        [
          'a once with a time it cannot read',
          { ...daily, kind: 'once', cron: undefined, at: 'tomorrow' },
        ],
        ['an after_reset with no profile', { ...daily, kind: 'after_reset', cron: undefined }],
        ['a rule the scheduler does not read', { ...daily, rules: { colour: 'blue' } }],
        ['a field that does not exist', { ...daily, confirm: true }],
      ];
      for (const [name, input] of cases) {
        const refused = await failure(invoke(t.handlers, 'schedule', input));
        expect(refused.code, name).toBe('invalid_input');
      }
      expect(t.asked).toEqual([]);
      expect(await t.repository.list()).toEqual([]);
      expect(await t.types()).toEqual([]);
    });

    it('builds the other triggers: a wall time, an interval, a quota reset', async () => {
      const once = (await invoke(t.handlers, 'schedule', {
        target: 'nightly',
        scenario: 'S1',
        kind: 'once',
        at: '2026-06-01 09:00',
        timezone: SP,
      })) as Record<string, unknown>;
      expect(once).toMatchObject({ saved: true, nextFireAt: Date.parse('2026-06-01T12:00:00Z') });

      const interval = await invoke(t.handlers, 'schedule', {
        target: 'nightly',
        scenario: 'S1',
        kind: 'interval',
        every: '90m',
        timezone: SP,
        paused: true,
      });
      expect(interval).toMatchObject({ saved: true, draft: { state: 'paused' } });

      const reset = await invoke(t.handlers, 'schedule', {
        target: 'nightly',
        scenario: 'S1',
        kind: 'after_reset',
        profile: 'work',
        window: '5h',
        wait: '5m',
        timezone: SP,
      });
      expect(reset).toMatchObject({
        saved: true,
        draft: {
          trigger: { kind: 'after_reset', profileId: 'work', window: '5h', delayMs: 300_000 },
        },
      });
      expect(await t.repository.list()).toHaveLength(3);
    });
  });

  describe('list_schedules and pause_schedule', () => {
    beforeEach(async () => {
      t.tools.bind(t.manager);
      await t.manager.create(
        {
          target: 'nightly',
          trigger: { kind: 'cron', expression: '0 9 * * *' },
          timezone: SP,
          rules: { scenario: 'S1' },
        },
        { confirm: true },
      );
      await t.manager.create(
        {
          target: 'nightly',
          trigger: { kind: 'interval', everyMs: 3_600_000 },
          timezone: SP,
          rules: { scenario: 'S2' },
        },
        { confirm: true },
      );
    });

    it('lists the schedules, the oldest first, and filters by state and target', async () => {
      const all = (await invoke(t.handlers, 'list_schedules', {})) as { id: string }[];
      expect(all.map((item) => item.id)).toEqual(['SCH1', 'SCH2']);
      expect(all[0]).toMatchObject({ target: 'nightly', state: 'active', timezone: SP });
      await t.manager.pause('SCH2');
      const paused = (await invoke(t.handlers, 'list_schedules', { state: 'paused' })) as {
        id: string;
      }[];
      expect(paused.map((item) => item.id)).toEqual(['SCH2']);
      expect(await invoke(t.handlers, 'list_schedules', { target: 'ghost' })).toEqual([]);
    });

    /** The same two schedules, with a Producer that answers `answer`. */
    async function pausing(answer?: SetupOptions['answer'], rest: SetupOptions = {}) {
      const other = await setup({ ...rest, ...(answer === undefined ? {} : { answer }) });
      other.tools.bind(other.manager);
      await other.manager.create(
        {
          target: 'nightly',
          trigger: { kind: 'cron', expression: '0 9 * * *' },
          timezone: SP,
          rules: { scenario: 'S1' },
        },
        { confirm: true },
      );
      return other;
    }

    it('asks the Producer first and pauses only after Pause, writing schedule.paused with the source mcp', async () => {
      const p = await pausing(PAUSE_LABEL);
      const pending = invoke(p.handlers, 'pause_schedule', { scheduleId: 'SCH1' });
      const result = await pending;
      expect(result).toEqual({ paused: true, scheduleId: 'SCH1', state: 'paused' });
      expect(p.asked).toHaveLength(1);
      expect(p.asked[0]).toMatchObject({
        scenarioId: 'talk-1',
        labels: [PAUSE_LABEL, CANCEL_LABEL],
        recommended: undefined,
      });
      expect(p.asked[0]?.question).toContain('SCH1');
      expect(p.asked[0]?.question).toContain('nightly');
      expect((await p.repository.list())[0]?.state).toBe('paused');
      expect((await p.events()).at(-1)).toMatchObject({
        type: 'schedule.paused',
        payload: { schedule: 'SCH1', source: 'mcp' },
      });
    });

    it('does not pause while the Producer has not answered', async () => {
      let release: (value: JsonValue) => void = () => undefined;
      const p = await pausing(
        () =>
          new Promise<JsonValue>((resolve) => {
            release = resolve;
          }),
      );
      const pending = invoke(p.handlers, 'pause_schedule', { scheduleId: 'SCH1' });
      await vi.waitFor(() => {
        expect(p.asked).toHaveLength(1);
      });
      expect((await p.repository.list())[0]?.state).toBe('active');
      expect(await p.types()).not.toContain('schedule.paused');
      release(PAUSE_LABEL);
      expect(await pending).toMatchObject({ paused: true });
    });

    it('does not pause on Cancel, on both, on another text, on a null answer or on none', async () => {
      const answers: [string, JsonValue][] = [
        ['Cancel', CANCEL_LABEL],
        ['both', [PAUSE_LABEL, CANCEL_LABEL]],
        ['free text', 'pause it, please'],
        ['a null', null],
        ['an empty list', []],
      ];
      for (const [name, answer] of answers) {
        const p = await pausing(answer);
        const result = await invoke(p.handlers, 'pause_schedule', { scheduleId: 'SCH1' });
        expect(result, name).toMatchObject({ paused: false, scheduleId: 'SCH1', state: 'active' });
        expect((await p.repository.list())[0]?.state, name).toBe('active');
        expect(await p.types(), name).not.toContain('schedule.paused');
      }
    });

    it('answers paused false, and writes nothing, when the question fails, the call is aborted or nobody can be asked', async () => {
      const failing = await pausing(() => Promise.reject(new Error('the chat closed')));
      expect(
        await invoke(failing.handlers, 'pause_schedule', { scheduleId: 'SCH1' }),
      ).toMatchObject({ paused: false, reason: 'cancelled' });
      expect(await failing.types()).not.toContain('schedule.paused');

      const controller = new AbortController();
      const waiting = await pausing(() => new Promise<JsonValue>(() => undefined));
      const pending = invoke(
        waiting.handlers,
        'pause_schedule',
        { scheduleId: 'SCH1' },
        { signal: controller.signal },
      );
      await vi.waitFor(() => {
        expect(waiting.asked).toHaveLength(1);
      });
      controller.abort();
      expect(await pending).toMatchObject({ paused: false, reason: 'cancelled' });
      expect((await waiting.repository.list())[0]?.state).toBe('active');

      for (const rest of [{ noAsk: true }, { notUp: true }]) {
        const p = await pausing(undefined, rest);
        expect(await invoke(p.handlers, 'pause_schedule', { scheduleId: 'SCH1' })).toMatchObject({
          paused: false,
          reason: 'unavailable',
        });
        expect((await p.repository.list())[0]?.state).toBe('active');
        expect(await p.types()).not.toContain('schedule.paused');
      }
    });

    it('does not ask for an id that is not there, and needs the chat to ask in', async () => {
      const p = await pausing(PAUSE_LABEL);
      expect(
        (await failure(invoke(p.handlers, 'pause_schedule', { scheduleId: 'SCH99' }))).code,
      ).toBe('not_found');
      expect(p.asked).toEqual([]);
      const nowhere = await failure(
        invoke(p.handlers, 'pause_schedule', { scheduleId: 'SCH1' }, { playId: undefined }),
      );
      expect(nowhere.code).toBe('scenario_required');
      expect(p.asked).toEqual([]);
    });

    it('answers not_found for an id that is not there, and invalid_input for a bad call', async () => {
      expect(
        (await failure(invoke(t.handlers, 'pause_schedule', { scheduleId: 'SCH99' }))).code,
      ).toBe('not_found');
      expect((await failure(invoke(t.handlers, 'pause_schedule', {}))).code).toBe('invalid_input');
      expect((await failure(invoke(t.handlers, 'list_schedules', { state: 'later' }))).code).toBe(
        'invalid_input',
      );
    });
  });
});
