// SPDX-License-Identifier: MPL-2.0
import {
  Conflict,
  formatInTimezone,
  InvalidInput,
  NotFound,
  TimezoneSchema,
  zonedTimeToEpoch,
  type JsonObject,
  type ScheduleSpecInput,
  type Store,
} from '@otheater/core';
import type { ApiSchedule, ApiScheduleDraft } from '@otheater/protocol';
import { z } from 'zod';
import { answersOf, type AskApproval } from '../browser/approval.js';
import { parseDuration } from '../config.js';
import { ToolFailure, type ToolCall, type ToolHandlers } from '../mcp/handlers.js';
import type { ScheduleManager } from './manage.js';

/** The two answers of the question that asks the Producer to save a schedule. */
export const SAVE_LABEL = 'Save';
export const CANCEL_LABEL = 'Cancel';
/** The yes of the question that asks the Producer to pause one (the no is {@link CANCEL_LABEL}). */
export const PAUSE_LABEL = 'Pause';

/** What the tools use of the manager: the one door of the registry of schedules. */
export type ScheduleDoor = Pick<ScheduleManager, 'create' | 'list' | 'pause'>;

const text = z.string().trim();

/** [proposta] The shape of the call; the core registry holds the same one for the MCP schema. */
const ScheduleInputSchema = z.strictObject({
  target: text.min(1).max(256),
  scenario: text.min(1).max(256),
  kind: z.enum(['once', 'cron', 'interval', 'after_reset']),
  at: text.min(1).optional(),
  cron: text.min(1).max(200).optional(),
  every: text.min(1).optional(),
  profile: text.min(1).optional(),
  window: text.min(1).optional(),
  wait: text.min(1).optional(),
  timezone: text.min(1).max(64),
  inputs: z.record(z.string(), z.json()).optional(),
  rules: z.record(z.string(), z.json()).optional(),
  paused: z.boolean().optional(),
});
type ScheduleInput = z.infer<typeof ScheduleInputSchema>;

const ListInputSchema = z.strictObject({
  state: z.enum(['active', 'paused', 'completed']).optional(),
  target: text.min(1).max(256).optional(),
});

const PauseInputSchema = z.strictObject({ scheduleId: text.min(1).max(64) });

/** The fields of the input that belong to one `kind` only. */
const FIELDS_OF_KIND: Readonly<Record<ScheduleInput['kind'], readonly (keyof ScheduleInput)[]>> = {
  once: ['at'],
  cron: ['cron'],
  interval: ['every'],
  after_reset: ['profile', 'window', 'wait'],
};

/**
 * The tools of the agenda that the Director has (Phase 9b, P11; architecture 5.20): `schedule`,
 * `list_schedules` and `pause_schedule`. They go through the {@link ScheduleManager}, the one door
 * of the registry, so a schedule made here leaves the same traces as one made over REST (the event
 * `schedule.created` carries the source `mcp`). The server is up before the scheduler is (the
 * daemon builds the handlers early), so the manager is bound late: until then a call answers
 * `unavailable`.
 *
 * [proposta] `schedule` is ONE call that asks and waits, the pattern of `ask_producer` and of the
 * approvals of the browser, instead of two calls (`draft` then `confirm`): there is no `confirm`
 * argument a model could pass by itself, so a schedule is saved only after the Producer answers
 * {@link SAVE_LABEL}. Every other answer (the other option, free text, both, none, the call
 * aborted, nobody to ask) saves nothing. `pause_schedule` is the same pattern (the prompt of the
 * Director says both go through the Producer): one call that asks and waits, and only the exact
 * {@link PAUSE_LABEL} pauses; any other end answers `paused: false` and writes nothing.
 */
export class ScheduleTools {
  #door: ScheduleDoor | undefined;

  constructor(
    private readonly store: Pick<Store, 'plays'>,
    /** Where the question goes; read at each call, because the orchestration starts late. */
    private readonly ask: () => AskApproval | undefined,
  ) {}

  /** Registers the handlers of `schedule`, `list_schedules` and `pause_schedule`. */
  register(handlers: ToolHandlers): void {
    handlers.register('schedule', (call) => this.#schedule(call));
    handlers.register('list_schedules', (call) => this.#list(call));
    handlers.register('pause_schedule', (call) => this.#pause(call));
  }

  /** Gives the tools the manager they call. */
  bind(door: ScheduleDoor): void {
    this.#door = door;
  }

  #doorOf(): ScheduleDoor {
    if (this.#door === undefined) {
      throw new ToolFailure('unavailable', 'The agenda is not up yet; try again in a moment.');
    }
    return this.#door;
  }

  async #schedule(call: ToolCall): Promise<Record<string, unknown>> {
    const input = parse(ScheduleInputSchema, call.input);
    const door = this.#doorOf();
    const scenarioId = await this.#scenarioOf(call);
    const schedule = scheduleOf(input);
    // The draft: validated, with its first moment, and nothing written.
    const draft = await guarded(() => door.create(schedule, { source: 'mcp' }));
    const view = draftView(draft.draft);
    const verdict = await this.#verdict(call, scenarioId, {
      question: questionText(input, draft.draft),
      yes: { label: SAVE_LABEL, description: 'Save the schedule; it fires from the next moment.' },
      no: { label: CANCEL_LABEL, description: 'Do not save it.' },
    });
    if (verdict === 'unavailable') {
      throw new ToolFailure(
        'producer_unavailable',
        'There is nobody to ask yet, so the schedule was not saved.',
        view,
      );
    }
    if (verdict === 'cancelled') {
      throw new ToolFailure('cancelled', 'The question was not answered, so nothing was saved.');
    }
    if (verdict === 'no') return { saved: false, ...view };
    const saved = await guarded(() => door.create(schedule, { confirm: true, source: 'mcp' }));
    const record = saved.schedule;
    if (record === undefined) {
      throw new ToolFailure('internal_error', 'The schedule was confirmed but not saved.');
    }
    return {
      saved: true,
      scheduleId: record.id,
      draft: view.draft,
      nextFireAt: record.nextFireAt,
      nextFireText: nextText(record.nextFireAt, record.timezone),
    };
  }

  async #list(call: ToolCall): Promise<readonly ApiSchedule[]> {
    const input = parse(ListInputSchema, call.input);
    return await guarded(() =>
      this.#doorOf().list({
        ...(input.state === undefined ? {} : { state: input.state }),
        ...(input.target === undefined ? {} : { target: input.target }),
      }),
    );
  }

  async #pause(call: ToolCall): Promise<Record<string, unknown>> {
    const input = parse(PauseInputSchema, call.input);
    const door = this.#doorOf();
    const scenarioId = await this.#scenarioOf(call);
    const current = (await guarded(() => door.list({}))).find(
      (item) => item.id === input.scheduleId,
    );
    if (current === undefined) {
      throw new ToolFailure('not_found', `There is no schedule ${input.scheduleId}.`);
    }
    const verdict = await this.#verdict(call, scenarioId, {
      question: pauseQuestionText(current),
      yes: { label: PAUSE_LABEL, description: 'Pause the schedule; it stops firing.' },
      no: { label: CANCEL_LABEL, description: 'Leave it as it is.' },
    });
    if (verdict !== 'yes') {
      // Not an error: the Producer (or the lack of one) said no, and nothing was written.
      return { paused: false, scheduleId: current.id, state: current.state, reason: verdict };
    }
    const paused = await guarded(() => door.pause(input.scheduleId, { source: 'mcp' }));
    return { paused: true, scheduleId: paused.id, state: paused.state };
  }

  /**
   * Asks the Producer a yes or no and waits. `yes` only when the answer is the label of the yes
   * alone: "no" next to it, free text, an empty answer all mean `no`. `unavailable` when nobody
   * can be asked; `cancelled` when the question fails or the call is aborted.
   */
  async #verdict(
    call: ToolCall,
    scenarioId: string,
    ask: {
      question: string;
      yes: { label: string; description: string };
      no: { label: string; description: string };
    },
  ): Promise<'yes' | 'no' | 'unavailable' | 'cancelled'> {
    const asker = this.ask();
    if (asker === undefined) return 'unavailable';
    const asked = await asker(scenarioId, {
      questions: [
        {
          question: ask.question,
          options: [ask.yes, ask.no],
          multi_select: false,
          open: false,
        },
      ],
    });
    if (asked === undefined) return 'unavailable';
    let answers: string[];
    try {
      answers = answersOf(await untilAborted(asked.answer, call.caller.signal)).map((entry) =>
        entry.trim().toLowerCase(),
      );
    } catch {
      return 'cancelled';
    }
    return answers.includes(ask.yes.label.toLowerCase()) &&
      !answers.includes(ask.no.label.toLowerCase())
      ? 'yes'
      : 'no';
  }

  /** The scenario of the chat the call comes from: where the question to the Producer appears. */
  async #scenarioOf(call: ToolCall): Promise<string> {
    const { playId } = call.caller.correlation;
    const play = playId === undefined ? undefined : await this.store.plays.get(playId);
    if (play === undefined) {
      throw new ToolFailure('scenario_required', 'This session is not in a play of a chat.');
    }
    return play.scenarioId;
  }
}

function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ToolFailure('invalid_input', parsed.error.issues[0]?.message ?? 'invalid input');
  }
  return parsed.data;
}

/** Runs a call to the manager and turns what it refuses into the error of the tool. */
async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof InvalidInput) throw new ToolFailure('invalid_input', error.message);
    if (error instanceof NotFound) throw new ToolFailure('not_found', error.message);
    if (error instanceof Conflict) throw new ToolFailure('conflict', error.message);
    throw error;
  }
}

/** Waits for the answer, or stops waiting when the call is aborted (the schedule is then not saved). */
function untilAborted<T>(answer: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return answer;
  if (signal.aborted)
    return Promise.reject(new ToolFailure('cancelled', 'The call was cancelled.'));
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => {
      reject(new ToolFailure('cancelled', 'The call was cancelled, so nothing was saved.'));
    };
    signal.addEventListener('abort', abort, { once: true });
    answer.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** `2026-12-01 09:00` as a wall time in the zone of the schedule, or an instant with its own offset. */
function instantOf(value: string, timezone: string): number {
  const wall = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(value);
  if (wall !== null) {
    return zonedTimeToEpoch(
      {
        year: Number(wall[1]),
        month: Number(wall[2]),
        day: Number(wall[3]),
        hour: Number(wall[4]),
        minute: Number(wall[5]),
      },
      timezone,
    );
  }
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  throw new ToolFailure(
    'invalid_input',
    '`at` must be "YYYY-MM-DD HH:mm" in the time zone, or an instant with its own offset.',
  );
}

function durationOf(field: string, value: string): number {
  const ms = parseDuration(value);
  if (ms === undefined || ms <= 0) {
    throw new ToolFailure(
      'invalid_input',
      `\`${field}\` must be a duration such as "30m" or "2h" (one unit: ms, s, m, h or d).`,
    );
  }
  return ms;
}

/** The trigger the fields of the `kind` say; a field of another kind is a mistake, not ignored. */
function triggerOf(input: ScheduleInput): ScheduleSpecInput {
  for (const [kind, fields] of Object.entries(FIELDS_OF_KIND)) {
    if (kind === input.kind) continue;
    for (const field of fields) {
      if (input[field] !== undefined) {
        throw new ToolFailure(
          'invalid_input',
          `\`${field}\` does not go with the kind ${input.kind}.`,
        );
      }
    }
  }
  const need = <T>(value: T | undefined, field: string): T => {
    if (value === undefined) {
      throw new ToolFailure('invalid_input', `The kind ${input.kind} needs \`${field}\`.`);
    }
    return value;
  };
  switch (input.kind) {
    case 'once':
      return { kind: 'once', at: instantOf(need(input.at, 'at'), input.timezone) };
    case 'cron':
      return { kind: 'cron', expression: need(input.cron, 'cron') };
    case 'interval':
      return { kind: 'interval', everyMs: durationOf('every', need(input.every, 'every')) };
    case 'after_reset':
      return {
        kind: 'after_reset',
        profileId: need(input.profile, 'profile'),
        ...(input.window === undefined ? {} : { window: input.window }),
        delayMs: input.wait === undefined ? 0 : durationOf('wait', input.wait),
      };
  }
}

/** What the manager takes for a create: the target, the trigger, the zone and the rules. */
function scheduleOf(input: ScheduleInput): {
  target: string;
  trigger: ScheduleSpecInput;
  timezone: string;
  rules: JsonObject;
  paused: boolean;
} {
  const zone = TimezoneSchema.safeParse(input.timezone);
  if (!zone.success) {
    throw new ToolFailure('invalid_input', 'Unknown time zone (use an IANA name).');
  }
  const trigger = triggerOf(input);
  return {
    target: input.target,
    trigger,
    timezone: input.timezone,
    // The top-level fields win over the same keys inside `rules`.
    rules: {
      ...(input.rules ?? {}),
      scenario: input.scenario,
      ...(input.inputs === undefined ? {} : { inputs: input.inputs }),
    },
    paused: input.paused === true,
  };
}

function nextText(nextFireAt: number | null, timezone: string): string | null {
  return nextFireAt === null ? null : `${formatInTimezone(nextFireAt, timezone)} (${timezone})`;
}

/** The draft as the tool answers it, with the next moment also as text in the zone of the schedule. */
function draftView(draft: ApiScheduleDraft): {
  draft: JsonObject;
  nextFireAt: number | null;
  nextFireText: string | null;
} {
  return {
    draft: JSON.parse(JSON.stringify(draft)) as JsonObject,
    nextFireAt: draft.nextFireAt,
    nextFireText: nextText(draft.nextFireAt, draft.timezone),
  };
}

/** `90000` as `1m30s`. */
function spanText(ms: number): string {
  if (ms <= 0) return '0s';
  const parts: string[] = [];
  let rest = ms;
  for (const [unit, size] of [
    ['d', 86_400_000],
    ['h', 3_600_000],
    ['m', 60_000],
    ['s', 1000],
    ['ms', 1],
  ] as const) {
    const count = Math.floor(rest / size);
    if (count > 0) {
      parts.push(`${String(count)}${unit}`);
      rest -= count * size;
    }
  }
  return parts.join('');
}

function triggerText(draft: Pick<ApiScheduleDraft, 'trigger' | 'timezone'>): string {
  const { trigger, timezone } = draft;
  switch (trigger.kind) {
    case 'once':
      return `once at ${formatInTimezone(trigger.at, timezone)}`;
    case 'cron':
      return `cron ${trigger.expression}`;
    case 'interval':
      return `every ${spanText(trigger.everyMs)} after the end of each run`;
    case 'after_reset':
      return `${spanText(trigger.delayMs)} after the quota reset of ${trigger.profileId}${trigger.window === undefined ? '' : ` (${trigger.window})`}`;
  }
}

const QUESTION_MAX = 500;

/** The question the Producer answers: what would be saved, in a few lines. */
function questionText(input: ScheduleInput, draft: ApiScheduleDraft): string {
  const { scenario, inputs, ...others } = draft.rules;
  const lines = [
    'Save this schedule?',
    `Workflow: ${draft.target} (scenario ${typeof scenario === 'string' ? scenario : input.scenario})`,
    `Trigger: ${triggerText(draft)}`,
    `Time zone: ${draft.timezone}`,
    `Next run: ${nextText(draft.nextFireAt, draft.timezone) ?? 'none yet'}`,
    ...(draft.state === 'paused' ? ['It is saved paused.'] : []),
    ...(inputs === undefined ? [] : [`Inputs: ${JSON.stringify(inputs)}`]),
    ...Object.entries(others).map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
  ];
  const body = lines.join('\n');
  return body.length <= QUESTION_MAX ? body : `${body.slice(0, QUESTION_MAX - 1)}…`;
}

/** The question of the pause: which schedule, what it starts and when it would fire next. */
function pauseQuestionText(schedule: ApiSchedule): string {
  const lines = [
    `Pause the schedule ${schedule.id}?`,
    `Workflow: ${schedule.target}`,
    `Trigger: ${triggerText(schedule)}`,
    `Time zone: ${schedule.timezone}`,
    `State: ${schedule.state}`,
    `Next run: ${nextText(schedule.nextFireAt, schedule.timezone) ?? 'none yet'}`,
  ];
  return lines.join('\n');
}
