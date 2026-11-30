// SPDX-License-Identifier: MPL-2.0
import { ApiRequestError, type ApiClient } from '@otheater/client';
import {
  formatInTimezone,
  isKnownTimezone,
  SCHEDULE_STATES,
  zonedTimeToEpoch,
  type JsonObject,
} from '@otheater/core';
import type { ApiSchedule, CreateScheduleBody } from '@otheater/protocol';
import type { TFunction } from 'i18next';
import { connectLocal } from '../chat-command.js';
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE, type CommandContext } from '../commands.js';
import {
  parseDuration,
  SCHEDULE_MISSED_MODES,
  SCHEDULE_OS_TRIGGER_MODES,
  SCHEDULE_OVERLAP_MODES,
} from '../config.js';

/**
 * `ot schedule <action>` (Phase 9b, P10): the schedules over the API of the running daemon, on the
 * methods of `@otheater/client`. The plan says `ot schedule list|add|pause|resume|rm`; `show` and
 * `run` are [proposta], and so is everything below that the plan does not state:
 * - `add <workflow>` takes exactly one trigger (`--cron`, `--at`, `--every` or `--after-reset`), the
 *   scenario the runs belong to (`--scenario`, required) and the rules as options. It first asks
 *   the daemon for the draft, shows it with the first moment, and saves only after the Producer
 *   confirms (`--yes`, or the answer in a terminal): criterion 6 of the phase;
 * - the time zone is `--tz`, and when it is missing the zone of this machine, said in the draft;
 * - `--at` is a wall time (`2026-12-01 09:00`) in that zone, or an instant with an offset;
 * - `rm` asks in a terminal and does not ask when nobody can answer (a script); `run` is the
 *   route of `ot run <id>` seen from here, and fires the schedule now.
 */

export const SCHEDULE_ACTIONS = ['add', 'list', 'show', 'pause', 'resume', 'rm', 'run'] as const;
export type ScheduleAction = (typeof SCHEDULE_ACTIONS)[number];

export function isScheduleAction(name: string): name is ScheduleAction {
  return (SCHEDULE_ACTIONS as readonly string[]).includes(name);
}

/** What `ot schedule` takes from the command line (parsed by `cli.ts`). */
export interface ScheduleOptions {
  readonly json: boolean;
  readonly yes: boolean;
  /** `add`: save it paused. */
  readonly paused: boolean;
  /** `add`: a cron expression (five fields or an `@` nickname). */
  readonly cron?: string | undefined;
  /** `add`: one instant, `YYYY-MM-DD HH:MM` in `--tz`, or with an offset. */
  readonly at?: string | undefined;
  /** `add`: a duration counted from the end of each run (`30m`, `2h`). */
  readonly every?: string | undefined;
  /** `add`: the profile whose quota window is followed. */
  readonly afterReset?: string | undefined;
  /** `add --after-reset`: the extra wait after the reset (a duration). */
  readonly wait?: string | undefined;
  /** `add --after-reset`: the window of the account (`5h`, `weekly`...); default: any. */
  readonly window?: string | undefined;
  readonly tz?: string | undefined;
  /** `add`: the scenario the scheduled runs belong to. */
  readonly scenario?: string | undefined;
  /** `add`: the values of the inputs of the workflow, as a JSON object. */
  readonly input?: string | undefined;
  /** `add`: the range of versions (default: the active one). */
  readonly range?: string | undefined;
  readonly overlap?: string | undefined;
  readonly missedMode?: string | undefined;
  readonly missedWindow?: string | undefined;
  readonly maxDelay?: string | undefined;
  readonly osTrigger?: string | undefined;
  /** `list`: only this state. */
  readonly state?: string | undefined;
  /** `list`: only the schedules of this workflow. */
  readonly target?: string | undefined;
}

export interface ScheduleDeps {
  /** The client of the daemon; without it the command connects to the daemon of the data folder. */
  readonly client?: ApiClient | undefined;
  readonly signal?: AbortSignal | undefined;
  /** Asks the Producer in a terminal; absent when nobody can answer. */
  readonly confirm?: ((question: string) => Promise<boolean>) | undefined;
  /** The time zone of this machine (default: the runtime's). */
  readonly machineZone?: (() => string) | undefined;
}

/** A problem with an option, said to the Producer as wrong usage (`usage.scheduleReason.<reason>`). */
class ScheduleUsage extends Error {
  constructor(
    readonly option: string,
    readonly reason:
      'present' | 'json' | 'object' | 'choice' | 'duration' | 'time' | 'zone' | 'one',
    readonly detail = '',
  ) {
    super(`--${option}: ${reason}`);
  }
}

const defaultZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

function expectedArgs(action: ScheduleAction): { count: number; shape: string } {
  return action === 'list'
    ? { count: 0, shape: '' }
    : { count: 1, shape: action === 'add' ? '<workflow>' : '<id>' };
}

function choiceOf(
  option: string,
  value: string | undefined,
  choices: readonly string[],
): string | undefined {
  if (value === undefined) return undefined;
  if (!choices.includes(value)) throw new ScheduleUsage(option, 'choice', choices.join(', '));
  return value;
}

function durationOf(option: string, text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const ms = parseDuration(text);
  if (ms === undefined || ms <= 0) throw new ScheduleUsage(option, 'duration');
  return ms;
}

/** `--at`: a wall time in the zone of the schedule, or an instant that carries its own offset. */
function instantOf(text: string, timezone: string): number {
  const value = text.trim();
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
  throw new ScheduleUsage('at', 'time');
}

/** The body of the create call for the options of `ot schedule add`. */
function createBody(workflow: string, options: ScheduleOptions, zone: string): CreateScheduleBody {
  const triggers = [options.cron, options.at, options.every, options.afterReset].filter(
    (value) => value !== undefined,
  );
  if (triggers.length !== 1) throw new ScheduleUsage('cron', 'one');
  if (!isKnownTimezone(zone)) throw new ScheduleUsage('tz', 'zone');
  let trigger: CreateScheduleBody['trigger'];
  if (options.cron !== undefined) trigger = { kind: 'cron', expression: options.cron };
  else if (options.at !== undefined) trigger = { kind: 'once', at: instantOf(options.at, zone) };
  else if (options.every !== undefined) {
    trigger = { kind: 'interval', everyMs: durationOf('every', options.every) ?? 0 };
  } else {
    trigger = {
      kind: 'after_reset',
      profileId: options.afterReset ?? '',
      ...(options.window === undefined ? {} : { window: options.window }),
      delayMs: durationOf('wait', options.wait) ?? 0,
    };
  }
  if (options.scenario === undefined) throw new ScheduleUsage('scenario', 'present');
  let inputs: JsonObject | undefined;
  if (options.input !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(options.input);
    } catch (error) {
      throw new ScheduleUsage(
        'input',
        'json',
        error instanceof Error ? error.message : String(error),
      );
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new ScheduleUsage('input', 'object');
    }
    inputs = parsed as JsonObject;
  }
  const rules: JsonObject = {
    scenario: options.scenario,
    ...(inputs === undefined ? {} : { inputs }),
    ...(options.range === undefined ? {} : { version_range: options.range }),
    ...ruleOf('overlap', choiceOf('overlap', options.overlap, SCHEDULE_OVERLAP_MODES)),
    ...ruleOf('missed_mode', choiceOf('missed-mode', options.missedMode, SCHEDULE_MISSED_MODES)),
    ...ruleOf('os_trigger', choiceOf('os-trigger', options.osTrigger, SCHEDULE_OS_TRIGGER_MODES)),
    ...durationRule('missed_window', 'missed-window', options.missedWindow),
    ...maxDelayRule(options.maxDelay),
  };
  return {
    target: workflow,
    trigger,
    timezone: zone,
    rules,
    ...(options.paused ? { paused: true } : {}),
  };
}

function ruleOf(key: string, value: string | undefined): JsonObject {
  return value === undefined ? {} : { [key]: value };
}

/** A rule whose value is a duration written as text (the daemon keeps the text). */
function durationRule(key: string, option: string, text: string | undefined): JsonObject {
  if (text === undefined) return {};
  durationOf(option, text);
  return { [key]: text };
}

/** `--max-delay`: a duration or `unlimited`. */
function maxDelayRule(text: string | undefined): JsonObject {
  if (text === undefined) return {};
  return text === 'unlimited'
    ? { quota_max_delay: text }
    : durationRule('quota_max_delay', 'max-delay', text);
}

/** `90000` as `1m30s`: the longest units that fit, for the triggers shown. */
export function formatSpan(ms: number): string {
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

function triggerText(
  t: TFunction,
  item: { trigger: ApiSchedule['trigger']; timezone: string },
): string {
  const { trigger, timezone } = item;
  switch (trigger.kind) {
    case 'cron':
      return t('schedule.trigger.cron', { expression: trigger.expression });
    case 'once':
      return t('schedule.trigger.once', { at: formatInTimezone(trigger.at, timezone) });
    case 'interval':
      return t('schedule.trigger.interval', { every: formatSpan(trigger.everyMs) });
    case 'after_reset':
      return t('schedule.trigger.afterReset', {
        profile: trigger.profileId,
        wait: formatSpan(trigger.delayMs),
      });
  }
}

function nextText(t: TFunction, item: { nextFireAt: number | null; timezone: string }): string {
  return item.nextFireAt === null
    ? t('schedule.nextNone')
    : t('schedule.next', {
        at: formatInTimezone(item.nextFireAt, item.timezone),
        timezone: item.timezone,
      });
}

/** The lines that describe a draft or a saved schedule. */
function describe(
  t: TFunction,
  item: Pick<ApiSchedule, 'target' | 'trigger' | 'timezone' | 'state' | 'rules' | 'nextFireAt'>,
): string[] {
  const { scenario, ...others } = item.rules;
  const lines = [
    t('schedule.fields.target', { value: item.target }),
    t('schedule.fields.trigger', { value: triggerText(t, item) }),
    t('schedule.fields.timezone', { value: item.timezone }),
    t('schedule.fields.state', { value: t(`schedule.state.${item.state}`) }),
    t('schedule.fields.scenario', { value: typeof scenario === 'string' ? scenario : '-' }),
  ];
  if (Object.keys(others).length > 0) {
    lines.push(t('schedule.fields.rules', { value: JSON.stringify(others) }));
  }
  lines.push(t('schedule.fields.next', { value: nextText(t, item) }));
  return lines;
}

function normalizeId(id: string): string {
  return id.trim().toUpperCase();
}

export async function runScheduleCommand(
  context: CommandContext,
  deps: ScheduleDeps,
  action: ScheduleAction,
  args: readonly string[],
  options: ScheduleOptions,
): Promise<number> {
  const { t, out, err } = context;
  const usage = (key: string, params: Record<string, string | number>): number => {
    err(t(key, params));
    err(t('usage.hint'));
    return EXIT_USAGE;
  };

  const expected = expectedArgs(action);
  if (args.length !== expected.count) {
    return usage('usage.scheduleArguments', { action, shape: expected.shape });
  }
  const word = args[0] ?? '';

  // The options are checked before the daemon is called.
  let body: CreateScheduleBody | undefined;
  let state: (typeof SCHEDULE_STATES)[number] | undefined;
  let zone = options.tz ?? (deps.machineZone ?? defaultZone)();
  try {
    if (action === 'add') {
      zone = options.tz ?? (deps.machineZone ?? defaultZone)();
      body = createBody(word, options, zone);
    }
    if (action === 'list') {
      state = choiceOf('state', options.state, SCHEDULE_STATES) as typeof state;
    }
  } catch (error) {
    if (!(error instanceof ScheduleUsage)) throw error;
    return usage('usage.scheduleBadOption', {
      option: error.option,
      reason: t(`usage.scheduleReason.${error.reason}`, { detail: error.detail }),
    });
  }

  const client = deps.client ?? (await connectLocal(context, deps.signal))?.client;
  if (client === undefined) return EXIT_FAILED;
  const json = (value: unknown): void => {
    out(JSON.stringify(value, null, 2));
  };
  try {
    switch (action) {
      case 'add': {
        const request = body;
        if (request === undefined) return EXIT_USAGE; // unreachable: `add` always builds the body
        const draft = await client.createSchedule({ ...request, confirm: false });
        if (options.json && !options.yes) {
          json(draft);
          return EXIT_OK;
        }
        if (!options.json) {
          out(t('schedule.draft.head'));
          for (const line of describe(t, draft.draft)) out(`  ${line}`);
          if (options.tz === undefined) out(t('schedule.draft.machineZone', { timezone: zone }));
        }
        let confirmed = options.yes;
        if (!confirmed) {
          if (deps.confirm === undefined) {
            err(t('schedule.add.needsYes'));
            return EXIT_USAGE;
          }
          confirmed = await deps.confirm(t('schedule.add.confirm'));
          if (!confirmed) {
            out(t('schedule.add.notSaved'));
            return EXIT_OK;
          }
        }
        const saved = await client.createSchedule({ ...request, confirm: true });
        if (options.json) {
          json(saved);
          return EXIT_OK;
        }
        const schedule = saved.schedule;
        out(
          t('schedule.add.saved', {
            id: schedule?.id ?? '',
            next: schedule === undefined ? '' : nextText(t, schedule),
          }),
        );
        return EXIT_OK;
      }
      case 'list': {
        const items: ApiSchedule[] = [];
        let after: string | undefined;
        do {
          const page = await client.listSchedules({
            ...(state === undefined ? {} : { state }),
            ...(options.target === undefined ? {} : { target: options.target }),
            ...(after === undefined ? {} : { after }),
          });
          items.push(...page.items);
          after = page.nextCursor ?? undefined;
        } while (after !== undefined);
        if (options.json) {
          json({ items });
          return EXIT_OK;
        }
        if (items.length === 0) {
          out(t('schedule.list.empty'));
          return EXIT_OK;
        }
        for (const item of items) {
          out(
            t('schedule.list.row', {
              id: item.id.padEnd(6),
              state: t(`schedule.state.${item.state}`).padEnd(9),
              target: item.target,
              trigger: triggerText(t, item),
              next: nextText(t, item),
            }),
          );
        }
        return EXIT_OK;
      }
      case 'show': {
        const { schedule } = await client.getSchedule(normalizeId(word));
        if (options.json) {
          json({ schedule });
          return EXIT_OK;
        }
        out(t('schedule.show.head', { id: schedule.id }));
        for (const line of describe(t, schedule)) out(`  ${line}`);
        return EXIT_OK;
      }
      case 'pause': {
        const { schedule } = await client.pauseSchedule(normalizeId(word));
        if (options.json) json({ schedule });
        else out(t('schedule.pause.done', { id: schedule.id }));
        return EXIT_OK;
      }
      case 'resume': {
        const { schedule } = await client.resumeSchedule(normalizeId(word));
        if (options.json) json({ schedule });
        else out(t('schedule.resume.done', { id: schedule.id, next: nextText(t, schedule) }));
        return EXIT_OK;
      }
      case 'rm': {
        const id = normalizeId(word);
        if (!options.yes && deps.confirm !== undefined) {
          if (!(await deps.confirm(t('schedule.rm.confirm', { id })))) {
            out(t('schedule.rm.kept', { id }));
            return EXIT_OK;
          }
        }
        const result = await client.deleteSchedule(id);
        if (options.json) json(result);
        else out(t('schedule.rm.done', { id: result.removed }));
        return EXIT_OK;
      }
      case 'run': {
        const result = await client.runSchedule(normalizeId(word));
        if (options.json) json(result);
        else if (result.started > 0) {
          out(t('schedule.run.started', { id: result.schedule, count: result.started }));
        } else out(t('schedule.run.none', { id: result.schedule }));
        return EXIT_OK;
      }
    }
  } catch (error) {
    if (!(error instanceof ApiRequestError)) throw error;
    err(
      t('schedule.refused', {
        code: error.code,
        message: error.message.replace(/^[^:]*: \w+ \(HTTP \d+\): /, ''),
      }),
    );
    return EXIT_FAILED;
  }
}
